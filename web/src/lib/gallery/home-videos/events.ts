import { videoRequest } from '#lib/gallery/home-videos/request.ts';
import { QueryKeys } from '#lib/queries/query-keys.ts';
import { AssetTypeEnum, AssetVisibility, TimeBucketSize, getTimeBuckets } from '@immich/sdk';
import { queryOptions } from '@tanstack/svelte-query';

// Conservative SigLIP2 cutoffs. Event views should be allowed to return zero videos.
export const events = {
  birthdays: { label: 'home_video_birthdays', query: 'birthday party cake candles', distance: 0.94 },
  holidays: { label: 'home_video_holidays', query: 'holiday celebration decorations gifts', distance: 0.935 },
  concerts: { label: 'home_video_concerts', query: 'live music concert on stage', distance: 0.925 },
  recitals: { label: 'home_video_recitals', query: 'a school recital', distance: 0.89 },
} as const;
export type EventKind = keyof typeof events;
export type Day = { date: string; count: number };

const videoBuckets = {
  bucketSize: TimeBucketSize.Day,
  $type: AssetTypeEnum.Video,
  visibility: AssetVisibility.Timeline,
  withStacked: false,
  withSharedSpaces: true,
  withPartners: true,
};

export async function recordedDays(signal: AbortSignal): Promise<Day[]> {
  const buckets = await getTimeBuckets(videoBuckets, videoRequest(signal));
  return buckets
    .filter(({ count }) => count > 0)
    .map(({ timeBucket, count }) => ({ date: timeBucket.slice(0, 10), count }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export const recordedDaysQuery = (revision: number) =>
  queryOptions({
    queryKey: [...QueryKeys.timeBuckets(videoBuckets), 'poolnoodle', revision],
    queryFn: ({ signal }) => recordedDays(signal),
    staleTime: 0,
    gcTime: 0,
  });

// Gregorian Easter, using the Meeus / Jones / Butcher algorithm.
function easter(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Math.floor(n / 31) * 100 + (n % 31) + 1;
}

// Use the recorded local date, not the browser time zone or the federal day off.
export function isHoliday(iso: string) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = month * 100 + day;
  if ([101, 214, 704, 1031, 1224, 1225, 1231].includes(date) || date === easter(year)) return true;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return (
    (month === 11 && weekday === 4 && day >= 22 && day <= 28) || // Thanksgiving
    (month === 5 && weekday === 1 && day >= 25) || // Memorial Day
    (month === 9 && weekday === 1 && day <= 7)
  ); // Labor Day
}

// Metadata search uses UTC fileCreatedAt. Widen to cover every possible recording zone,
// then check localDateTime exactly before a card can reach playback or an album.
export function dayWindow(iso: string) {
  const start = Date.parse(iso + 'T00:00:00Z');
  const hour = 3_600_000;
  return { gte: new Date(start - 14 * hour).toISOString(), lt: new Date(start + 36 * hour).toISOString() };
}

// Compare calendar days in the recording's own year. Check both adjacent years
// so the window remains continuous across New Year. Clamp Feb 29 to Feb 28.
export function inSeason(iso: string, today: Date) {
  const year = Number(iso.slice(0, 4));
  const month = today.getMonth();
  return [year - 1, year, year + 1].some((y) => {
    const day = Math.min(today.getDate(), new Date(Date.UTC(y, month + 1, 0)).getUTCDate());
    return Math.abs(Date.parse(iso) - Date.UTC(y, month, day)) <= 30 * 86_400_000;
  });
}

export function recentWindow(now: Date) {
  const start = new Date(now);
  start.setDate(1);
  start.setMonth(start.getMonth() - 5);
  start.setDate(Math.min(now.getDate(), new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()));
  return { gte: start.toISOString(), lte: now.toISOString() };
}

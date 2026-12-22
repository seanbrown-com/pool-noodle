import { AssetTypeEnum, AssetVisibility, TimeBucketSize, getTimeBuckets } from '@immich/sdk';

// Conservative SigLIP2 cutoffs. Event views should be allowed to return zero videos.
export const events = {
  birthdays: { label: 'home_video_birthdays', query: 'birthday party cake candles', distance: 0.94 },
  holidays: { label: 'home_video_holidays', query: 'holiday celebration decorations gifts', distance: 0.935 },
  concerts: { label: 'home_video_concerts', query: 'live music concert on stage', distance: 0.925 },
  recitals: { label: 'home_video_recitals', query: 'a school recital', distance: 0.89 },
} as const;
export type EventKind = keyof typeof events;
export type Day = { date: string; count: number };

export async function recordedDays(signal: AbortSignal): Promise<Day[]> {
  const buckets = await getTimeBuckets(
    {
      bucketSize: TimeBucketSize.Day,
      $type: AssetTypeEnum.Video,
      visibility: AssetVisibility.Timeline,
      withStacked: false,
      withSharedSpaces: true,
      withPartners: true,
    },
    { signal },
  );
  return buckets
    .filter(({ count }) => count > 0)
    .map(({ timeBucket, count }) => ({ date: timeBucket.slice(0, 10), count }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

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

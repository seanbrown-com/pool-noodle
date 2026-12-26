import { buildFilterContext, createFilterState, type FilterState } from '#lib/components/filter-panel/filter-panel.ts';
import {
  dayWindow,
  events,
  inSeason,
  isHoliday,
  recordedDays,
  type EventKind,
} from '#lib/gallery/home-videos/events.ts';
import { directoryFilter, inFolder, onlineVideos } from '#lib/gallery/home-videos/folders.ts';
import { videoHeaders, videoRequest } from '#lib/gallery/home-videos/request.ts';
import { createUrl } from '#lib/utils.ts';
import {
  AssetOrder,
  AssetTypeEnum,
  SearchOrderField,
  searchAssets,
  searchSmart,
  type AssetResponseDto,
  type SearchFilter,
} from '@immich/sdk';
import { infiniteQueryOptions } from '@tanstack/svelte-query';
import { shuffle } from 'lodash-es';

export type Movie = {
  id: string;
  name: string;
  date?: string;
  duration?: number | null;
  thumbhash?: string | null;
  isEdited?: boolean;
  startMs?: number;
  text?: string;
};

const movieFromAsset = (asset: AssetResponseDto): Movie => ({
  id: asset.id,
  name: asset.originalFileName,
  isEdited: asset.isEdited,
  date: asset.localDateTime.slice(0, 10),
  duration: asset.duration,
  thumbhash: asset.thumbhash,
});

export type Selection = {
  mode: 'visual' | 'speech' | 'smart' | 'description' | 'ocr';
  locationIds?: string[];
  includeKeywords?: boolean;
  recent?: { gte: string; lte: string };
  season?: string;
  query: string;
  event?: EventKind;
  weaker?: boolean;
  holidayDates?: string[];
  birthdaySpeech?: boolean;
  word?: boolean;
  tag?: { id: string; label: string };
  people: string[];
  album?: string;
  favorites?: boolean;
  folder?: string;
  year?: number;
  day?: string;
  ascending: boolean;
};

type Cursor = string | number | { dates?: string; visual?: string; speech?: number; keywords?: number } | undefined;
type MoviePage = { items: Movie[]; cursor?: Cursor };

export const videoDates = ({ year, day }: Selection): FilterState => ({
  ...createFilterState(),
  mediaType: 'video',
  selectedYear: year,
  dateAfter: day,
  dateBefore: day,
});

export const movieFilter = (selection: Selection): SearchFilter => {
  const { people, album } = selection;
  const dates = buildFilterContext(videoDates(selection));
  return {
    ...onlineVideos,
    ...(selection.folder && { originalPath: directoryFilter(selection.folder) }),
    ...(selection.mode === 'description' && selection.query && { description: { like: selection.query } }),
    ...(selection.mode === 'ocr' && selection.query && { ocr: { matches: selection.query } }),
    ...(selection.recent && { takenAt: selection.recent }),
    ...(dates?.takenAfter && {
      takenAt: selection.day ? dayWindow(selection.day) : { gte: dates.takenAfter, lt: dates.takenBefore },
    }),
    ...(people.length > 0 && { personIds: { all: people } }),
    ...(selection.favorites && { isFavorite: { eq: true } }),
    ...(album && { albumIds: { all: [album] } }),
  };
};

export const fetchMovies = async (selection: Selection, cursor: Cursor, signal: AbortSignal): Promise<MoviePage> => {
  const { query, mode, ascending, tag } = selection;
  const filter = movieFilter(selection);
  if (selection.locationIds) {
    // A map selection must never fall back to an unfiltered search, even for an empty cluster.
    const start = typeof cursor === 'number' ? cursor : 0;
    const batch = selection.locationIds.slice(start, start + 100);
    if (batch.length === 0) return { items: [] };
    filter.or = batch.map((id) => ({ id: { eq: id } }));
    const { assets } = await searchAssets(
      {
        metadataSearchDto: {
          size: batch.length,
          filter,
          orderBy: { field: SearchOrderField.LocalDateTime, direction: AssetOrder.Desc },
        },
      },
      videoRequest(signal),
    );
    const end = start + batch.length;
    return {
      items: assets.items
        .filter((asset) => batch.includes(asset.id) && asset.type === AssetTypeEnum.Video)
        .map((asset) => movieFromAsset(asset)),
      cursor: end < selection.locationIds.length ? end : undefined,
    };
  }
  // Scene keywords stay exact. Semantic ranking is opt-in for Smart search and events.
  if (selection.season) {
    const today = new Date(selection.season);
    const allDays = await recordedDays(signal);
    const days = allDays.filter(({ date }) => inSeason(date, today));
    if (days.length === 0) return { items: [] };
    // Bound the number of OR branches by years, even for daily recordings.
    const ranges = new Map<string, ReturnType<typeof dayWindow>>();
    for (const { date } of days) {
      const key = date.slice(0, 4) + (date.slice(5, 7) <= '06' ? 'a' : 'b');
      const range = dayWindow(date);
      const first = ranges.get(key);
      ranges.set(key, { gte: first?.gte ?? range.gte, lt: range.lt });
    }
    filter.or = [...ranges.values()].map((takenAt) => ({ takenAt }));
  }
  if (mode === 'speech' || (mode === 'visual' && !selection.event && (query || tag))) {
    const speech = mode === 'speech';
    const response = await fetch(createUrl(speech ? '/home-videos/speech' : '/home-videos/scenes'), {
      method: 'POST',
      headers: { ...videoHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        speech
          ? { phrase: query, before: cursor, word: selection.word }
          : {
              phrase: tag?.label ?? query,
              tag: !!tag,
              before: cursor,
              ascending,
              people: selection.people,
              album: selection.album,
              favorites: selection.favorites,
              takenAt: filter.takenAt,
              day: selection.day,
            },
      ),
      signal,
    });
    if (!response.ok) {
      throw new Error('Home video search unavailable');
    }
    const { items, before } = await response.json();
    return { items, cursor: before ?? undefined };
  }
  const event = selection.event;
  const orderBy = { field: SearchOrderField.LocalDateTime, direction: ascending ? AssetOrder.Asc : AssetOrder.Desc };
  const next = typeof cursor === 'object' ? cursor : undefined;
  const page: MoviePage = { items: [] };
  // Anything keeps manually tagged and indexed matches even when the visual model ranks them below its cutoff.
  if (mode === 'smart' && selection.includeKeywords && query && (!cursor || next?.keywords)) {
    try {
      const matches = await fetchMovies({ ...selection, mode: 'visual' }, next?.keywords, signal);
      page.items.push(...matches.items);
      if (typeof matches.cursor === 'number') page.cursor = { keywords: matches.cursor };
    } catch (error) {
      if (signal.aborted) throw error;
      // A server without the optional keyword index can still run smart search.
    }
  }
  const dateMatches = event === 'holidays' && !selection.day && !selection.year;
  const spoken = event === 'birthdays' && selection.birthdaySpeech && !selection.day && !selection.year;
  // Run independent pages for calendar, spoken and visual evidence. Never request an empty OR
  // (which would return the entire library). Keep only exact local dates around UTC boundaries.
  if (dateMatches && (!cursor || next?.dates)) {
    let dates = selection.holidayDates;
    if (!dates) {
      const days = await recordedDays(signal);
      dates = days.map((day) => day.date).filter(isHoliday);
    }
    if (dates.length > 0) {
      const { assets } = await searchAssets(
        {
          metadataSearchDto: {
            size: 100,
            orderBy,
            filter: { ...filter, or: dates.map((date) => ({ takenAt: dayWindow(date) })) },
            cursor: next?.dates,
          },
        },
        videoRequest(signal),
      );
      for (const asset of assets.items) {
        const date = asset.localDateTime.slice(0, 10);
        if (dates.includes(date)) page.items.push(movieFromAsset(asset));
      }
      if (assets.nextCursor) page.cursor = { dates: assets.nextCursor };
    }
  }
  if (spoken && (!cursor || next?.speech)) {
    const response = await fetch(createUrl('/home-videos/speech'), {
      method: 'POST',
      headers: { ...videoHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ phrase: 'birthday', word: true, before: next?.speech }),
      signal,
    });
    if (response.ok) {
      const { items, before } = await response.json();
      for (const item of items) page.items.push({ id: item.id, name: item.name });
      if (before) page.cursor = { speech: before };
    }
  }
  if (!next || next.visual) {
    const options = { size: 36, filter, cursor: typeof cursor === 'string' ? cursor : next?.visual };
    const maxDistance = event && !selection.weaker ? events[event].distance : mode === 'smart' ? 0.93 : undefined;
    const { assets } =
      event || mode === 'smart'
        ? await searchSmart({ smartSearchDto: { ...options, query, maxDistance } }, videoRequest(signal))
        : await searchAssets({ metadataSearchDto: { ...options, orderBy } }, videoRequest(signal));
    for (const asset of assets.items) {
      const date = asset.localDateTime.slice(0, 10);
      if (
        (!selection.folder || inFolder(asset, selection.folder)) &&
        (!selection.day || date === selection.day) &&
        (!selection.season || inSeason(date, new Date(selection.season)))
      )
        page.items.push(movieFromAsset(asset));
    }
    if (assets.nextCursor) {
      page.cursor = { ...(typeof page.cursor === 'object' && page.cursor), visual: assets.nextCursor };
    }
  }
  return page;
};

export const eventMovies = (items: Movie[]) => {
  const unique = new Map<string, Movie>();
  for (const item of items) if (!unique.has(item.id) || !unique.get(item.id)?.date) unique.set(item.id, item);
  return [...unique.values()];
};

export const moviesQuery = (selection: Selection) =>
  infiniteQueryOptions({
    queryKey: ['home-videos', selection],
    initialPageParam: undefined as Cursor,
    queryFn: ({ pageParam, signal }) => fetchMovies(selection, pageParam, signal),
    getNextPageParam: (page: MoviePage) => page.cursor,
    refetchOnWindowFocus: false,
    gcTime: 0,
    retry: false,
  });

// Capture the loaded result set at click time. Preserve the first cue for each video in a shuffle.
export function playbackQueue(movies: Movie[], random: boolean): Movie[] {
  if (!random) return [...movies];
  const seen = new Set<string>();
  return shuffle(
    movies.filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    }),
  );
}

export const playlistIds = (movies: Movie[]) => [...new Set(movies.map(({ id }) => id))];

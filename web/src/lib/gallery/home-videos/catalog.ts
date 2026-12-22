import { buildFilterContext, createFilterState, type FilterState } from '#lib/components/filter-panel/filter-panel.ts';
import { dayWindow, events, isHoliday, recordedDays, type EventKind } from '#lib/gallery/home-videos/events.ts';
import { createUrl } from '#lib/utils.ts';
import {
  AssetOrder,
  AssetTypeEnum,
  AssetVisibility,
  SearchOrderField,
  searchAssets,
  searchSmart,
  type SearchFilter,
} from '@immich/sdk';
import { infiniteQueryOptions } from '@tanstack/svelte-query';
import { shuffle } from 'lodash-es';

export type Movie = {
  id: string;
  name: string;
  date?: string;
  duration?: number | null;
  startMs?: number;
  text?: string;
};

export type Selection = {
  mode: 'visual' | 'speech';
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
  year?: number;
  day?: string;
  ascending: boolean;
};

type Cursor = string | number | { dates?: string; visual?: string; speech?: number } | undefined;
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
    type: { eq: AssetTypeEnum.Video },
    visibility: { eq: AssetVisibility.Timeline },
    isOffline: { eq: false },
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
  // A free-text search needs a keyword match. Only the event presets use vector ranking.
  if (mode === 'speech' || (!selection.event && (query || tag))) {
    const speech = mode === 'speech';
    const response = await fetch(createUrl(speech ? '/home-videos/speech' : '/home-videos/scenes'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
        { signal },
      );
      for (const asset of assets.items) {
        const date = asset.localDateTime.slice(0, 10);
        if (dates.includes(date))
          page.items.push({ id: asset.id, name: asset.originalFileName, date, duration: asset.duration });
      }
      if (assets.nextCursor) page.cursor = { dates: assets.nextCursor };
    }
  }
  if (spoken && (!cursor || next?.speech)) {
    const response = await fetch(createUrl('/home-videos/speech'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    const maxDistance = event && !selection.weaker ? events[event].distance : undefined;
    const { assets } = event
      ? await searchSmart({ smartSearchDto: { ...options, query, maxDistance } }, { signal })
      : await searchAssets({ metadataSearchDto: { ...options, orderBy } }, { signal });
    for (const asset of assets.items) {
      const date = asset.localDateTime.slice(0, 10);
      if (!selection.day || date === selection.day)
        page.items.push({ id: asset.id, name: asset.originalFileName, date, duration: asset.duration });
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

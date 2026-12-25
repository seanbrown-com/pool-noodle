<script lang="ts">
  import ImageThumbnail from '#lib/components/assets/thumbnail/ImageThumbnail.svelte';
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import { formatSightingTime } from '#lib/gallery/asset-viewer/video-seek.ts';
  import AlbumCover from '#lib/gallery/home-videos/AlbumCover.svelte';
  import Captions from '#lib/gallery/home-videos/Captions.svelte';
  import CardActions from '#lib/gallery/home-videos/CardActions.svelte';
  import Cloud from '#lib/gallery/home-videos/Cloud.svelte';
  import FolderBrowser from '#lib/gallery/home-videos/FolderBrowser.svelte';
  import Poster from '#lib/gallery/home-videos/Poster.svelte';
  import RecordingTimeline from '#lib/gallery/home-videos/RecordingTimeline.svelte';
  import Tonight from '#lib/gallery/home-videos/Tonight.svelte';
  import VideoMap from '#lib/gallery/home-videos/VideoMap.svelte';
  import {
    eventMovies,
    moviesQuery,
    playbackQueue,
    playlistIds,
    type Movie,
    type Selection,
  } from '#lib/gallery/home-videos/catalog.ts';
  import { loadTags, loadWords, packCloud, type CloudLayout, type Term } from '#lib/gallery/home-videos/cloud.ts';
  import {
    events,
    isHoliday,
    recentWindow,
    recordedDaysQuery,
    type EventKind,
  } from '#lib/gallery/home-videos/events.ts';
  import { foldersQuery } from '#lib/gallery/home-videos/folders.ts';
  import { detectIndex, previewSource } from '#lib/gallery/home-videos/media.ts';
  import { links, sections, type Section } from '#lib/gallery/home-videos/navigation.ts';
  import { moveFocus } from '#lib/gallery/home-videos/remote.ts';
  import { datedFilename, loadTitles } from '#lib/gallery/home-videos/titles.ts';
  import { createAlbumMutation, getAllAlbumsQuery } from '#lib/queries/album.query.ts';
  import { createInfiniteQuery, createPreloadedQuery, createQuery, executeMutation } from '#lib/queries/client.ts';
  import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
  import { getAllPeoplePagesQuery } from '#lib/queries/person.query.ts';
  import { Route } from '#lib/route.ts';
  import { getAssetPlaybackUrl } from '#lib/utils.ts';
  import { getGlobalPersonThumbnailUrl } from '#lib/utils/global-person-route.ts';
  import { Icon, modalManager } from '@immich/ui';
  import {
    mdiArrowLeft,
    mdiCakeVariantOutline,
    mdiCalendarMonthOutline,
    mdiCheckCircle,
    mdiDotsVertical,
    mdiDramaMasks,
    mdiGuitarElectric,
    mdiMagnify,
    mdiMenu,
    mdiPineTree,
    mdiPlay,
    mdiShuffle,
  } from '@mdi/js';
  import { onMount, tick } from 'svelte';
  import { t } from 'svelte-i18n';

  const recent: Selection = { mode: 'visual', query: '', people: [], ascending: false };
  const albums = createPreloadedQuery(() => getAllAlbumsQuery());
  const config = createPreloadedQuery(() => getUserConfigQuery());
  let selection = $state(recent);
  let input = $state('');
  const modes = {
    smart: 'home_video_anything',
    description: 'description',
    ocr: 'home_video_on_screen',
    speech: 'home_video_spoken_word',
  } as const;
  let mode = $state<keyof typeof modes>('smart');
  let section = $state<Section>('tonight');
  let expanded = $state(false);
  let searchBox = $state<HTMLInputElement>();
  const searching = $derived(section === 'search');
  const mapping = $derived(section === 'map' && !selection.locationIds);
  let visibilityRevision = $state(0);
  const inFolders = $derived(section === 'folders');
  const folders = createQuery(() => ({ ...foldersQuery(visibilityRevision), enabled: inFolders }));
  const trail = $derived(folders.data?.trail(selection.folder ?? '') ?? []);
  const waiting = $derived(mapping || (searching && !selection.query) || (inFolders && !trail.at(-1)?.hasAssets));
  let mapBack = $state<HTMLButtonElement>();
  let indexed = $state(false);
  type Directory = 'people' | 'albums';
  let panel = $state<Directory | 'timeline' | 'save' | 'date' | 'words' | 'tags'>();
  let hoveredAlbum = $state<string>();
  let picking = $state<string[]>();
  const directory = $derived(panel === 'people' || panel === 'albums');
  const detail = $derived(selection.album ? 'albums' : selection.people.length > 0 ? 'people' : undefined);
  let words = $state.raw<CloudLayout | null>();
  let tags = $state.raw<CloudLayout | null>();
  const inCloud = $derived(panel === 'words' || panel === 'tags');
  let year = $state<number>();
  let day = $state('');
  let albumName = $state('');
  let saving = $state(false);
  let saved = $state<string>();
  let excluded = $state<string[]>([]);
  let position = $state<number>();
  let hovered = $state<number>();
  let player = $state<HTMLVideoElement>();
  let captions = $state(false);
  let playbackError = $state(false);
  let screen: HTMLElement;
  const focusLink = () =>
    screen.querySelector<HTMLButtonElement>(':scope .rail [aria-current="page"]')?.focus({ preventScroll: true });
  let lastFocus: HTMLElement | undefined;
  // The structured video filter takes personal group UUIDs, not shared identity tokens.
  const people = createInfiniteQuery(() => ({
    ...getAllPeoplePagesQuery({ withHidden: false, size: 100 }),
    enabled: panel === 'people',
  }));
  const faces = $derived(people.data?.pages.flatMap((page) => page.people).filter((person) => !person.isHidden) ?? []);
  const names = $derived(new Map(faces.map((person) => [person.id, person.name || $t('cmdk_unnamed_person')])));
  const peopleTitle = $derived(selection.people.map((id) => names.get(id) ?? $t('cmdk_unnamed_person')).join(' · '));
  // An external scan creates assets before it knows their recording date or Live Photo pairing.
  // Keep the player and the selection for a new album stable while the import runs.
  const canRefresh = $derived(position === undefined && panel !== 'save');
  const timeline = createQuery(() => ({
    ...recordedDaysQuery(visibilityRevision),
    refetchInterval: section === 'timeline' && canRefresh ? 60_000 : false,
  }));
  const results = createInfiniteQuery(() => ({
    ...moviesQuery(selection),
    enabled: !directory && !inCloud && !waiting,
    staleTime: 0,
    refetchOnWindowFocus: canRefresh && section === 'timeline',
    refetchInterval: (query) =>
      canRefresh &&
      (selection.day || query.state.data?.pages.some((page) => page.items.some((movie) => movie.thumbhash === null)))
        ? 60_000
        : false,
  }));
  const items = $derived(results.data?.pages.flatMap((page) => page.items) ?? []);
  const movies = $derived(selection.event || selection.mode === 'smart' ? eventMovies(items) : items);
  const titleIds = $derived(playlistIds(movies));
  // A day search and the buckets can straddle an import. Only a complete, successful
  // local-day result is authoritative. A partial page can also include adjacent UTC dates.
  const days = $derived.by(() => {
    const date = selection.day;
    const buckets = timeline.data;
    if (!date || !buckets || !results.isSuccess || results.hasNextPage) return buckets;
    return buckets.map((day) => (day.date === date ? { date, count: titleIds.length } : day));
  });
  const titles = createQuery(() => ({
    queryKey: ['home-video-titles', titleIds],
    queryFn: ({ signal }) => loadTitles(titleIds, signal),
    enabled: !directory && !inCloud && !waiting && indexed && titleIds.length > 0,
    retry: false,
    gcTime: 0,
    refetchInterval: 60_000,
  }));
  let queue = $state.raw<Movie[]>();
  const playback = $derived(queue ?? movies);
  const playing = $derived(position === undefined ? undefined : playback[position]);
  const ids = $derived(playlistIds(movies).filter((id) => !excluded.includes(id)));
  const icons = {
    birthdays: mdiCakeVariantOutline,
    holidays: mdiPineTree,
    concerts: mdiGuitarElectric,
    recitals: mdiDramaMasks,
  };
  const kinds = Object.keys(events) as EventKind[];
  const selectEvent = (event: EventKind) => {
    const theme = events[event];
    browse(
      {
        ...recent,
        event,
        query: theme.query,
        holidayDates: event === 'holidays' ? days?.map((d) => d.date).filter(isHoliday) : undefined,
        birthdaySpeech: event === 'birthdays' && indexed,
      },
      $t(theme.label),
    );
  };

  const refresh = (visibilityChanged: boolean) => {
    if (visibilityChanged) visibilityRevision++;
    void results.refetch();
  };

  $effect(() => {
    // Refresh the cloud counts after archive or undo.
    void visibilityRevision;
    const controller = new AbortController();
    const { signal } = controller;
    const narrow = matchMedia('(max-width: 680px)');
    const prepare = async (request: Promise<Term[]>, set: (value: CloudLayout | null) => void) => {
      try {
        const terms = await request;
        if (signal.aborted) return;
        const place = () => set(packCloud(terms, narrow.matches));
        place();
        narrow.addEventListener('change', place, { signal });
      } catch {
        if (!signal.aborted) set(null);
      }
    };
    // Preload and lay out both clouds once per viewer/page, before either control is pressed.
    void detectIndex(signal).then((ready) => {
      indexed = ready;
      if (!signal.aborted) {
        void prepare(ready ? loadTags(signal) : Promise.resolve([]), (layout) => (tags = layout));
        void prepare(ready ? loadWords(signal) : Promise.resolve([]), (layout) => (words = layout));
      }
    });
    return () => controller.abort();
  });

  onMount(() => {
    const link = new URLSearchParams(location.hash.slice(1));
    const tag = link.get('tag') && (link.get('label') || link.get('tag'));
    const word = link.get('word');
    if (tag && tag.length <= 160) {
      browse({ ...recent, tag: { id: tag, label: tag } }, tag);
    } else if (word && word.length <= 160) {
      browse({ ...recent, mode: 'speech', query: word, word: true });
    }
    focusLink();
  });

  function sectionFor(next: Selection): Section {
    if (next.event) return 'events';
    if (next.favorites) return 'favorites';
    if (next.album) return 'albums';
    if (next.folder !== undefined) return 'folders';
    if (next.people.length > 0) return 'people';
    if (next.tag) return 'tags';
    if (next.word) return 'words';
    if (next.locationIds) return 'map';
    if (next.query || next.mode !== 'visual') return 'search';
    if (next.recent) return 'recent';
    if (next.season) return 'seasonal';
    return 'timeline';
  }

  const browse = (next: Selection, name = '') => {
    selection = next.mode === 'smart' ? { ...next, includeKeywords: indexed } : next;
    saved = undefined;
    excluded = [];
    panel = undefined;
    hovered = undefined;
    hoveredAlbum = undefined;
    picking = undefined;
    input = next.event ? '' : next.query;
    mode = next.mode === 'visual' ? 'smart' : next.mode;
    section = sectionFor(next);
    albumName = name || next.query;
  };

  const navigate = async (target: Section) => {
    expanded = false;
    screen.scrollTop = 0;
    if (target === 'people' || target === 'albums') return openDirectory(target);
    if (target === 'folders') return openFolder();
    if (target === 'timeline') {
      void timeline.refetch();
      return openTimeline();
    }
    if (target === 'events') return selectEvent(selection.event ?? 'birthdays');
    if (target === 'favorites') return browse({ ...recent, favorites: true }, $t('favorites'));
    if (target === 'recent') return browse({ ...recent, recent: recentWindow(new Date()) }, $t('home_video_recent'));
    if (target === 'seasonal')
      return browse({ ...recent, season: new Date().toISOString() }, $t('home_video_seasonal'));
    if (target === 'map') {
      browse(recent);
      section = 'map';
      return;
    }
    if (target === 'search') {
      browse({ ...recent, mode: 'smart' });
      await tick();
      searchBox?.focus();
      return;
    }
    browse(recent);
    section = target;
    if (target !== 'tonight') panel = target;
  };

  const choose = ({ id, label }: Term) => {
    if (id) {
      browse({ ...recent, tag: { id, label } }, label);
    } else {
      browse({ ...recent, mode: 'speech', query: label, word: true });
    }
    focusLink();
  };

  const openTimeline = (day?: string, year?: number) => {
    browse({ ...recent, day, year, ascending: panel === 'timeline' && selection.ascending }, day ?? year?.toString());
    panel = 'timeline';
  };

  const openFolder = async (folder = '') => {
    browse({ ...recent, folder });
    await tick();
    screen.scrollTop = 0;
    screen.querySelector<HTMLElement>('[data-folder-heading]')?.focus({ preventScroll: true });
  };

  const openDirectory = async (view: Directory, multiple = false) => {
    const previous = selection.album ?? selection.people[0];
    const selected = selection.people;
    browse(recent);
    section = view;
    panel = view;
    if (multiple) picking = [...selected];
    await tick();
    const tile = [...screen.querySelectorAll<HTMLButtonElement>('[data-entry]')].find(
      (item) => item.dataset.entry === previous,
    );
    if (tile) tile.focus();
    else screen.scrollTop = 0;
  };

  const openVideos = async (next: Selection, name = '') => {
    browse(next, name);
    await tick();
    screen.scrollTop = 0;
    screen.querySelector<HTMLButtonElement>('.back')?.focus();
  };

  const choosePerson = (id: string) => {
    if (picking) {
      picking = picking.includes(id) ? picking.filter((value) => value !== id) : [...picking, id];
    } else {
      void openVideos({ ...recent, people: [id] });
    }
  };

  const save = async () => {
    if (!albumName.trim() || saving || ids.length === 0) {
      return;
    }
    saving = true;
    const album = await executeMutation(createAlbumMutation, [
      { createAlbumDto: { albumName: albumName.trim(), assetIds: ids } },
    ]);
    saving = false;
    if (album && panel === 'save') {
      saved = album.id;
    }
  };

  const watch = async (index: number) => {
    if (position === undefined) {
      lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      captions = selection.mode === 'speech';
    }
    hovered = undefined;
    playbackError = false;
    position = index;
    await tick();
    screen.querySelector<HTMLButtonElement>(':scope .player .close')?.focus();
  };

  const playAll = (random: boolean) => {
    queue = playbackQueue(movies, random);
    void watch(0);
  };

  const close = async () => {
    position = undefined;
    queue = undefined;
    await tick();
    lastFocus?.focus();
  };

  const advance = async () => {
    if (position === undefined) {
      return;
    }
    const next = position + 1;
    if (!queue && next === movies.length && results.hasNextPage) {
      await results.fetchNextPage();
      await tick();
    }
    if (position === next - 1) {
      await (next < playback.length ? watch(next) : close());
    }
  };

  const keydown = (event: KeyboardEvent) => {
    if (expanded && event.key === 'Escape') {
      expanded = false;
      event.preventDefault();
      return;
    }
    if (event.defaultPrevented || !screen || modalManager.isOpen()) {
      return;
    }
    if (
      ['Escape', 'BrowserBack', 'GoBack'].includes(event.key) &&
      (playing || panel || detail || selection.locationIds || inFolders)
    ) {
      event.preventDefault();
      if (playing) {
        void close();
      } else if (picking && panel === 'people') {
        picking = undefined;
      } else if (inFolders && selection.folder) {
        void openFolder(trail.at(-2)?.path);
      } else if (selection.locationIds && !panel) {
        void navigate('map');
        focusLink();
      } else if (detail && !panel) {
        void openDirectory(detail);
      } else {
        if (panel === 'date' || panel === 'save') panel = section === 'timeline' ? 'timeline' : undefined;
        else void navigate('tonight');
        focusLink();
      }
      return;
    }
    if (playing && player) {
      if (event.key === 'MediaPlayPause' || event.key === ' ') {
        event.preventDefault();
        if (player.paused) {
          void player.play().catch(() => (playbackError = true));
        } else {
          player.pause();
        }
      } else if (event.key === 'MediaTrackNext') {
        void advance();
      } else if (event.target !== player) {
        moveFocus(event, screen.querySelector('.player')!);
      }
    } else if (!mapping || !(event.target instanceof Element && event.target.closest('.video-map'))) {
      moveFocus(event, screen);
    }
  };
</script>

<svelte:window onkeydown={keydown} />

<main bind:this={screen}>
  <div class="layout" inert={!!playing}>
    <nav class="rail" class:expanded aria-label="PoolNoodle">
      <button
        type="button"
        class="toggle"
        aria-expanded={expanded}
        aria-label="PoolNoodle"
        onclick={() => (expanded = !expanded)}
      >
        <Icon icon={mdiMenu} size="24" />
      </button>
      <div class="brand"><img src="/poolnoodle.png" alt="" width="36" height="36" /><span>PoolNoodle</span></div>
      {#each links.filter((key) => key !== 'map' || config.data.map.enabled) as key (key)}
        <button
          type="button"
          aria-label={$t(sections[key][1])}
          title={$t(sections[key][1])}
          aria-current={section === key ? 'page' : undefined}
          onclick={() => navigate(key)}
        >
          <Icon icon={sections[key][0]} size="23" /><span>{$t(sections[key][1])}</span>
        </button>
      {/each}
      <a href={Route.explore()} aria-label={$t('explore')} title={$t('explore')}>
        <Icon icon={mdiArrowLeft} size="23" /><span>{$t('explore')}</span>
      </a>
    </nav>
    {#if expanded}<button type="button" class="shade" aria-label={$t('close')} onclick={() => (expanded = false)}
      ></button>{/if}
    <div class="content">
      {#if section === 'timeline'}
        <header>
          <h2>{$t('timeline')}</h2>
          <button
            type="button"
            aria-expanded={panel === 'date'}
            onclick={() => {
              year = selection.year;
              day = selection.day ?? '';
              panel = panel === 'date' ? 'timeline' : 'date';
            }}
          >
            <Icon icon={mdiCalendarMonthOutline} size="22" />{selection.day || selection.year || $t('date')}
          </button>
        </header>
      {/if}
      {#if searching}
        <h2>{$t('search')}</h2>
        <form
          class="search"
          onsubmit={(event) => {
            event.preventDefault();
            if (input.trim()) browse({ ...recent, mode, query: input.trim() });
          }}
        >
          <select
            aria-label={$t('home_video_search_in')}
            bind:value={mode}
            onchange={(event) => {
              const selected = event.currentTarget.value as keyof typeof modes;
              browse({ ...recent, mode: selected, query: input.trim() });
              searchBox?.focus();
            }}
          >
            {#each Object.entries(modes) as [value, label] (value)}
              <option {value}>{$t(label)}</option>
            {/each}
          </select>
          <input
            type="search"
            bind:this={searchBox}
            bind:value={input}
            aria-label={$t('search')}
            placeholder={$t('search')}
            maxlength="160"
          />
          <button type="submit" aria-label={$t('home_video_submit')}><Icon icon={mdiMagnify} size="22" /></button>
        </form>
      {/if}
      {#if inFolders}
        {#if folders.isError}
          <p role="alert">{$t('failed_to_load_folder')}</p>
          <button type="button" onclick={() => folders.refetch()}>{$t('retry')}</button>
        {:else if folders.isPending}
          <p>{$t('loading')}</p>
        {:else}
          <FolderBrowser
            roots={folders.data.roots}
            {trail}
            open={openFolder}
            viewAlbum={(album) => void openVideos({ ...recent, album })}
          />
        {/if}
      {/if}
      {#if section === 'map'}
        <div class="video-map" hidden={!mapping}>
          <h2>{$t('map')}</h2>
          <VideoMap
            revision={visibilityRevision}
            open={async (locationIds) => {
              browse({ ...recent, locationIds }, $t('map'));
              await tick();
              mapBack?.focus();
            }}
          />
        </div>
      {/if}
      {#if section === 'tonight'}
        <Tonight
          {movies}
          title={movies.length > 0 ? titles.data?.[movies[0].id]?.title : undefined}
          play={() => playAll(false)}
          open={navigate}
        />
      {:else if section === 'seasonal'}
        <h2>{$t('home_video_seasonal')}</h2>
        <p>{$t('home_video_seasonal_range')}</p>
      {/if}
      {#if !inCloud && selection.event}
        <h2>{$t('home_video_events')}</h2>
        <nav class="options" aria-label={$t('home_video_events')}>
          {#each kinds as kind (kind)}
            <button type="button" aria-pressed={selection.event === kind} onclick={() => selectEvent(kind)}>
              <Icon icon={icons[kind]} size="22" />{$t(events[kind].label)}
            </button>
          {/each}
        </nav>
      {:else if panel === 'timeline' && days?.length}
        <RecordingTimeline {days} selected={selection.day} year={selection.year} choose={openTimeline} />
      {/if}
      {#if panel === 'date'}
        <form
          onsubmit={(event) => {
            event.preventDefault();
            openTimeline(day || undefined, year);
            focusLink();
          }}
        >
          <label for="year">{$t('year')}</label>
          <input id="year" type="number" min="1000" max="9998" bind:value={year} oninput={() => (day = '')} />
          <label for="day">{$t('day')}</label>
          <input
            id="day"
            type="date"
            min="1000-01-01"
            max="9998-12-31"
            bind:value={day}
            oninput={() => (year = undefined)}
          />
          <button type="submit">{$t('done')}</button>
          <button
            type="button"
            onclick={() => {
              openTimeline();
              focusLink();
            }}
          >
            {$t('clear')}
          </button>
        </form>
      {/if}
      {#if panel === 'people'}
        <section class="actions">
          <h2>{$t('people')}</h2>
          {#if picking}
            <button type="button" onclick={() => (picking = undefined)}>{$t('cancel')}</button>
            <button
              type="button"
              class="accent"
              disabled={picking.length === 0}
              onclick={() => picking && openVideos({ ...recent, people: picking })}
            >
              {$t('done')} ({picking.length})
            </button>
          {:else if faces.length > 0}
            <button type="button" onclick={() => (picking = [])}>{$t('select_people')}</button>
          {/if}
        </section>
        <section class="faces">
          {#each faces as person (person.id)}
            <button
              type="button"
              class="face"
              data-entry={person.id}
              aria-label={names.get(person.id)}
              aria-pressed={picking?.includes(person.id)}
              onclick={() => choosePerson(person.id)}
            >
              <span class="portrait">
                <ImageThumbnail
                  url={getGlobalPersonThumbnailUrl(person)}
                  altText=""
                  circle
                  widthStyle="100%"
                  heightStyle="100%"
                  preload={false}
                />
                {#if picking?.includes(person.id)}
                  <span class="selected"><Icon icon={mdiCheckCircle} size="28" /></span>
                {/if}
              </span>
              <span class="name">{names.get(person.id)}</span>
            </button>
          {/each}
        </section>
        {#if people.isPending}
          <p>{$t('loading')}</p>
        {:else if people.isError}
          <p role="alert">{$t('loading_search_results_failed')}</p>
        {:else if faces.length === 0 && !people.hasNextPage}
          <p>{$t('no_results')}</p>
        {/if}
        {#if people.hasNextPage}
          <button type="button" disabled={people.isFetchingNextPage} onclick={() => people.fetchNextPage()}>
            {$t('load_more')}
          </button>
        {/if}
      {:else if panel === 'albums'}
        <section class="actions">
          <h2>{$t('albums')}</h2>
          <button
            type="button"
            onclick={() => {
              browse(recent);
              panel = 'save';
              void tick().then(() => screen.querySelector<HTMLInputElement>('#playlist')?.focus());
            }}
          >
            {$t('create_album')}
          </button>
        </section>
        <section class="movies">
          {#each albums.data as album (album.id)}
            {const name = $derived(album.albumName || $t('create_album_page_untitled'))}
            <div class="tile">
              <button
                type="button"
                class="card album"
                data-entry={album.id}
                onmouseenter={() => (hoveredAlbum = album.id)}
                onmouseleave={() => (hoveredAlbum = undefined)}
                onclick={() => openVideos({ ...recent, album: album.id }, name)}
              >
                <span class="poster"><AlbumCover {album} hovered={hoveredAlbum === album.id} /></span>
                <strong title={name}>{name}</strong>
                <small>{$t('items_count', { values: { count: album.assetCount } })}</small>
              </button>
            </div>
          {:else}
            <p>{$t('no_albums_yet')}</p>
          {/each}
        </section>
      {:else if inCloud}
        <h2>{$t(panel === 'tags' ? 'home_video_tag_cloud' : 'home_video_word_cloud')}</h2>
        <Cloud layout={panel === 'tags' ? tags : words} tags={panel === 'tags'} {choose} />
      {:else if !waiting}
        <section class="actions">
          {#if selection.locationIds}
            <button type="button" bind:this={mapBack} onclick={() => navigate('map')}>
              <Icon icon={mdiArrowLeft} size="22" />{$t('map')}
            </button>
          {/if}
          {#if detail}
            <button type="button" class="back" onclick={() => detail && openDirectory(detail)}>
              <Icon icon={mdiArrowLeft} size="22" />{$t(detail)}
            </button>
          {/if}
          {#if section !== 'timeline' && section !== 'seasonal'}
            <h2>
              {section === 'recent'
                ? $t(sections[section][1])
                : selection.event
                  ? $t(events[selection.event].label)
                  : selection.album
                    ? albums.data.find((album) => album.id === selection.album)?.albumName ||
                      $t('create_album_page_untitled')
                    : peopleTitle ||
                      selection.tag?.label ||
                      selection.query ||
                      (selection.favorites ? $t('favorites') : $t('videos'))}
            </h2>
          {/if}
          {#if detail === 'people'}
            <button type="button" onclick={() => openDirectory('people', true)}>{$t('select_people')}</button>
          {/if}
          {#if selection.event === 'concerts'}
            <button
              type="button"
              aria-pressed={!!selection.weaker}
              onclick={() => browse({ ...selection, weaker: !selection.weaker }, albumName)}
            >
              {$t('home_video_include_weaker_matches')}
            </button>
          {/if}
          {#if !selection.query && !selection.locationIds}
            <button type="button" onclick={() => (selection = { ...selection, ascending: !selection.ascending })}>
              {selection.ascending ? $t('oldest_first') : $t('newest_first')}
            </button>
          {/if}
          {#if movies.length > 0}
            <button type="button" class="accent" onclick={() => playAll(false)}>
              <Icon icon={mdiPlay} size="24" />{$t('home_video_play_all')}
            </button>
            <button type="button" onclick={() => playAll(true)}>
              <Icon icon={mdiShuffle} size="24" />{$t('home_video_shuffle_all')}
            </button>
            {#if !inFolders}
              <button
                type="button"
                aria-expanded={panel === 'save'}
                onclick={() => (panel = panel === 'save' ? undefined : 'save')}
              >
                {$t('create_album')}
              </button>
            {/if}
          {/if}
        </section>
        {#if panel === 'save'}
          <form
            onsubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label for="playlist">{$t('home_video_playlist', { values: { count: ids.length } })}</label>
            <input id="playlist" bind:value={albumName} placeholder={$t('album_name')} maxlength="150" />
            {#if saved}
              <a href={Route.viewAlbum({ id: saved })}>{$t('view_album')}</a>
            {:else}
              <button type="submit" disabled={saving || !albumName.trim() || ids.length === 0}>{$t('save')}</button>
            {/if}
          </form>
        {/if}
        <section class="movies">
          {#each movies as movie, index (movie.id + '-' + index)}
            {const metadata = $derived(titles.data?.[movie.id])}
            <div class="tile">
              <button
                type="button"
                class="card"
                onmouseenter={() => (hovered = index)}
                onmouseleave={() => (hovered = undefined)}
                onfocus={() => (hovered = index)}
                onblur={() => (hovered = undefined)}
                aria-pressed={panel === 'save' && !saved ? !excluded.includes(movie.id) : undefined}
                onclick={() => {
                  if (panel === 'save' && !saved) {
                    excluded = excluded.includes(movie.id)
                      ? excluded.filter((id) => id !== movie.id)
                      : [...excluded, movie.id];
                  } else {
                    void watch(index);
                  }
                }}
              >
                <span class="poster">
                  <Poster id={movie.id} thumbhash={movie.thumbhash} duration={movie.duration} titled={!!metadata} />
                  {#if hovered === index}
                    <video
                      muted
                      autoplay
                      loop
                      playsinline
                      preload="none"
                      {@attach previewSource(movie.id, getAssetPlaybackUrl({ id: movie.id }))}
                    ></video>
                  {/if}
                  {#if movie.startMs !== undefined || movie.duration}
                    <span class="time">{formatSightingTime((movie.startMs ?? movie.duration ?? 0) / 1000)}</span>
                  {/if}
                </span>
                <strong title={metadata?.title ?? movie.name}>{metadata?.title ?? movie.name}</strong>
                {#if movie.text}<small class="quote" title={movie.text}>{movie.text}</small>{/if}
                <small>{metadata ? datedFilename(movie.name, metadata.date || movie.date) : (movie.date ?? '')}</small>
              </button>
              <div class="card-options">
                <ButtonContextMenu
                  icon={mdiDotsVertical}
                  title={$t('options') + ' · ' + movie.name}
                  direction="left"
                  size="medium"
                  variant="ghost"
                  color="secondary"
                  buttonClass="text-white hover:bg-white/15"
                  hideContent
                >
                  <CardActions id={movie.id} {refresh} />
                </ButtonContextMenu>
              </div>
            </div>
          {/each}
        </section>
        {#if results.isError}
          <p role="alert">{$t('loading_search_results_failed')}</p>
        {:else if results.isPending}
          <p>{$t('loading')}</p>
        {:else if movies.length === 0 && !results.hasNextPage}
          <p>{$t('no_results')}</p>
        {/if}
        {#if results.hasNextPage}
          <button type="button" disabled={results.isFetchingNextPage} onclick={() => results.fetchNextPage()}>
            {$t('load_more')}
          </button>
        {/if}
      {/if}
    </div>
  </div>
  {#if playing && position !== undefined}
    <section class="player">
      {#key position}
        <!-- svelte-ignore a11y_media_has_caption (Captions loads the indexed track after the server checks access) -->
        <video
          bind:this={player}
          controls
          playsinline
          autoplay
          src={getAssetPlaybackUrl({ id: playing.id })}
          onloadedmetadata={({ currentTarget }) => {
            currentTarget.currentTime = (playing?.startMs ?? 0) / 1000;
          }}
          onerror={() => (playbackError = true)}
          onended={advance}
        ></video>
      {/key}
      <nav>
        <button type="button" class="close" onclick={close}>{$t('close')}</button>
        <button type="button" disabled={!position} onclick={() => watch(position! - 1)}>{$t('previous')}</button>
        <button
          type="button"
          disabled={position + 1 >= playback.length && (!!queue || !results.hasNextPage)}
          onclick={advance}
        >
          {$t('next')}
        </button>
        <Captions id={playing.id} video={player} bind:enabled={captions} />
        <div class="now">
          {const currentTitle = $derived(titles.data?.[playing.id])}
          <strong>{currentTitle?.title ?? playing.name}</strong>
          {#if currentTitle}
            <small>{datedFilename(playing.name, currentTitle.date || playing.date)}</small>
          {:else if playing.date}
            <small>{playing.date}</small>
          {/if}
        </div>
      </nav>
      {#if playbackError}<p role="alert">{$t('home_video_playback_error')}</p>{/if}
    </section>
  {/if}
</main>

<style>
  main {
    background: radial-gradient(ellipse at top right, #183444 0, transparent 46%), #0c1119;
    color: #f5f7fb;
    font-size: clamp(16px, 1.14vw, 25px);
    box-sizing: border-box;
    height: 100vh;
    height: 100dvh;
    overflow: auto;
  }
  .layout {
    display: grid;
    grid-template-columns: 15.5em minmax(0, 1fr);
    min-height: 100%;
  }
  .content {
    min-width: 0;
    padding: 3vh 3vw 8vh;
  }
  .rail {
    align-self: start;
    position: sticky;
    inset-block-start: 0;
    height: 100dvh;
    overflow: auto;
    display: flex;
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: stretch;
    gap: 0.2em;
    padding: 1em 0.7em;
    margin: 0;
    background: #0b121d;
    border-inline-end: 1px solid #243343;
    z-index: 4;
  }
  .rail button,
  .rail a,
  .brand {
    display: flex;
    align-items: center;
    gap: 0.8em;
    flex-wrap: nowrap;
    flex-shrink: 0;
    background: transparent;
    padding: 0.7em 0.8em;
    text-align: start;
    font-size: 0.95em;
  }
  .rail :global(svg) {
    flex-shrink: 0;
  }
  .brand {
    font-weight: 700;
    font-size: 1.2em;
    letter-spacing: -0.03em;
  }
  .rail button:hover,
  .rail a:hover {
    background: #233446;
  }
  .rail button[aria-current] {
    background: #95e8d8;
    color: #0c2032;
  }
  .rail .toggle,
  .shade {
    display: none;
  }
  .search select {
    background: #243343;
    color-scheme: dark;
    border-radius: 0.72em;
    font: inherit;
    padding: 0.68em;
    min-width: 0;
    cursor: pointer;
  }
  .search {
    margin-top: 1em;
  }
  @media (max-width: 950px) {
    .layout {
      grid-template-columns: 3.75em minmax(0, 1fr);
    }
    .rail {
      padding: 0.6em 0.4em;
    }
    .rail .toggle {
      display: flex;
    }
    .rail:not(.expanded) span,
    .rail:not(.expanded) .brand {
      display: none;
    }
    .rail:not(.expanded) button,
    .rail:not(.expanded) a {
      justify-content: center;
    }
    .rail.expanded {
      width: min(17em, 90vw);
    }
    .shade {
      position: fixed;
      inset: 0;
      background: #0008;
      display: block;
      z-index: 3;
    }
  }
  @media (max-width: 680px) {
    .content {
      font-size: 14px;
    }
    .content input {
      min-width: 6em;
    }
    .content .search {
      display: grid;
      grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr) auto;
      gap: 0.35em;
      padding: 0.4em;
    }
    .content .search input,
    .content .search select {
      min-width: 0;
      padding-inline: 0.35em;
    }
    .search button {
      padding: 0.65em;
      justify-content: center;
    }
    .content .actions h2 {
      flex-basis: 100%;
    }
    .content .actions button {
      padding: 0.6em 0.7em;
    }
    .content .movies {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 14em), 1fr));
    }
  }
  header,
  nav,
  form,
  .options,
  .actions,
  button,
  a {
    display: flex;
    align-items: center;
    gap: 0.65em;
    flex-wrap: wrap;
  }
  header {
    justify-content: flex-end;
    margin-bottom: 1.1em;
  }
  .actions {
    justify-content: space-between;
    margin-bottom: 1.1em;
  }
  h2 {
    flex: 1;
    font-size: 1.22em;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  form,
  .options {
    border-radius: 1em;
    background: #182332;
    padding: 0.7em;
    margin-bottom: 1em;
  }
  nav,
  .actions {
    margin: 1.25em 0;
  }
  button,
  a,
  input {
    gap: 0.45em;
    padding: 0.68em 1em;
    border-radius: 0.72em;
    border: 0;
    color: inherit;
    font: inherit;
    text-decoration: none;
    font-weight: 500;
    background: #243343;
    cursor: pointer;
  }
  input {
    min-width: 10em;
    flex: 1;
    color: white;
    background: #0c1622;
    cursor: text;
    color-scheme: dark;
  }
  button:disabled {
    opacity: 0.45;
  }
  button:hover,
  a:hover {
    background: #3a5065;
  }
  main :global(:focus-visible) {
    outline: 0.18em solid #ffe4a8;
    outline-offset: 0.18em;
  }
  button[aria-pressed='true'],
  button[aria-expanded='true'],
  .accent {
    background: #95e8d8;
    color: #0c2032;
  }
  .faces {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 7.75em), 1fr));
    gap: 1.35em 1em;
    margin-bottom: 1.2em;
  }
  .face,
  .face[aria-pressed] {
    min-width: 0;
    padding: 0.45em;
    background: transparent;
    color: inherit;
    flex-direction: column;
    flex-wrap: nowrap;
    justify-content: start;
  }
  .portrait {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
    border-radius: 50%;
    background: #203040;
  }
  .face:hover .portrait,
  .face[aria-pressed='true'] .portrait {
    box-shadow: 0 0 0 0.2em #95e8d8;
  }
  .selected {
    position: absolute;
    right: 2%;
    bottom: 2%;
    border-radius: 50%;
    background: #0c2032;
    color: #95e8d8;
  }
  .name {
    width: 100%;
    text-align: center;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .album strong,
  .album small {
    padding-inline: 0.8em;
  }
  .movies {
    display: grid;
    gap: 1.25em;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 15em), 1fr));
    margin-bottom: 1.2em;
  }
  .tile {
    position: relative;
    min-width: 0;
  }
  .card-options {
    position: absolute;
    inset-inline-end: 0.35rem;
    bottom: 0.45rem;
  }
  .card-options :global(button[aria-haspopup]) {
    width: 2.75rem;
    height: 2.75rem;
  }
  .card-options :global(button[aria-haspopup] svg) {
    width: 1.5rem;
    height: 1.5rem;
  }
  .card {
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    text-align: start;
    padding: 0 0 0.65em;
    overflow: hidden;
    gap: 0.28em;
    background: #182332;
  }
  .card[aria-pressed='false'] {
    opacity: 0.48;
  }
  .card[aria-pressed='true'] {
    box-shadow: inset 0 0 0 3px #95e8d8;
    background: #21413e;
    color: white;
  }
  .card[aria-pressed='true'] .poster::after {
    content: '✓';
    position: absolute;
    top: 0.5em;
    left: 0.5em;
    padding: 0.1em 0.5em;
    border-radius: 50%;
    background: #95e8d8;
    color: #0c2032;
  }
  .poster {
    display: block;
    position: relative;
    aspect-ratio: 16/9;
    background: black;
    margin-bottom: 0.35em;
  }
  .poster video {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .poster video:not([src]) {
    visibility: hidden;
  }
  .time {
    position: absolute;
    right: 0.5em;
    bottom: 0.5em;
    background: #000c;
    padding: 0.18em 0.48em;
    border-radius: 0.35em;
    font-size: 0.85em;
  }
  strong,
  small {
    display: block;
    padding-inline: 0.8em 3.6rem;
    text-overflow: ellipsis;
    overflow: hidden;
    white-space: nowrap;
    min-width: 0;
  }
  small {
    color: #b1becd;
  }
  .player {
    position: fixed;
    inset: 0;
    background: black;
    z-index: 20;
    display: flex;
    flex-direction: column;
  }
  .quote {
    color: #e1edfa;
  }
  .card strong {
    display: -webkit-box;
    white-space: normal;
    overflow-wrap: anywhere;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.25;
    min-height: 2.5em;
  }
  .card small {
    font-size: max(0.8em, 12px);
  }
  .now {
    min-width: 0;
    max-width: 100%;
    flex: 1 1 14em;
  }
  .now strong,
  .now small {
    padding-inline: 0;
  }
  .player nav {
    order: -1;
    padding-inline: 4vw;
  }
  .player video {
    width: 100%;
    flex: 1;
    min-height: 0;
  }
  .player p {
    position: absolute;
    top: 50%;
    align-self: center;
  }
</style>

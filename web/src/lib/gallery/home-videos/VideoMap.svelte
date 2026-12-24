<script lang="ts">
  import { videoRequest } from '#lib/gallery/home-videos/request.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { lazyComponent } from '#lib/utils/lazy-component.svelte.ts';
  import { MapMediaType, getFilteredMapMarkers } from '@immich/sdk';
  import { t } from 'svelte-i18n';

  let { revision, open }: { revision: number; open: (ids: string[]) => void } = $props();
  const LazyMap = lazyComponent(() => import('#lib/components/shared-components/map/Map.svelte'));
  const markers = createQuery(() => ({
    queryKey: ['home-video-map', revision],
    queryFn: ({ signal }) =>
      getFilteredMapMarkers({ $type: MapMediaType.Video, withSharedSpaces: true }, videoRequest(signal)),
    retry: false,
    gcTime: 0,
  }));
  const select = (ids: string[]) => {
    const chosen = new Set(ids);
    const videos = markers.data?.filter((marker) => chosen.has(marker.id)).map((marker) => marker.id);
    if (videos?.length) open([...new Set(videos)]);
  };
</script>

{#if markers.isError}
  <p role="alert">{$t('loading_search_results_failed')}</p>
  <button type="button" onclick={() => markers.refetch()}>{$t('retry')}</button>
{:else if markers.isPending}
  <p>{$t('loading')}</p>
{:else if !markers.data?.length}
  <p>{$t('home_video_no_locations')}</p>
{:else}
  <div class="canvas">
    {#if LazyMap.current}
      <LazyMap.current
        mapMarkers={markers.data}
        showSettings={false}
        rounded
        onSelect={select}
        onRefreshMarkers={() => markers.refetch()}
      />
    {:else}
      <p>{$t('loading')}</p>
    {/if}
  </div>
{/if}

<style>
  .canvas :global(.maplibregl-map) {
    height: 100%;
    width: 100%;
  }
  .canvas {
    height: max(18rem, calc(100dvh - 11rem));
    margin-top: 0.8em;
    isolation: isolate;
    position: relative;
    border-radius: 1em;
    overflow: hidden;
    background: #152333;
  }
</style>

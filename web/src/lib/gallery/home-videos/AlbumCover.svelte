<script lang="ts">
  import Poster from '#lib/gallery/home-videos/Poster.svelte';
  import { movieFilter, type Selection } from '#lib/gallery/home-videos/catalog.ts';
  import { videoRequest } from '#lib/gallery/home-videos/request.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { getAssetMediaUrl } from '#lib/utils.ts';
  import {
    AssetMediaSize,
    AssetOrder,
    SearchOrderField,
    searchAssets,
    searchRandom,
    type AlbumResponseDto,
  } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiFolderPlayOutline } from '@mdi/js';
  import { onMount } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';

  const { album, hovered }: { album: AlbumResponseDto; hovered: boolean } = $props();
  const selection = $derived<Selection>({ album: album.id, mode: 'visual', query: '', people: [], ascending: false });
  const filter = $derived(movieFilter(selection));
  let container: HTMLSpanElement;
  let visible = $state(false);

  // An album's configured cover can be a photo. Only request a video still for visible tiles.
  onMount(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          visible = true;
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(container);
    return () => observer.disconnect();
  });
  const cover = createQuery(() => ({
    queryKey: ['home-video-album-cover', album.id, album.updatedAt, album.assetCount],
    enabled: visible && album.assetCount > 0,
    queryFn: async ({ signal }) => {
      const orderBy = { field: SearchOrderField.LocalDateTime, direction: AssetOrder.Desc };
      const { assets } = await searchAssets({ metadataSearchDto: { filter, size: 1, orderBy } }, videoRequest(signal));
      return assets.items[0]?.id ?? null;
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    retry: false,
  }));

  // Keep the last decoded frame underneath the incoming still while it loads and fades in.
  let frames = $state.raw<string[]>([]);
  let imageComplete: ((loaded: boolean) => void) | undefined;
  $effect(() => {
    const first = cover.data;
    if (!hovered || !first || album.assetCount < 2 || prefersReducedMotion.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let previous: string | undefined;
    const start = async () => {
      try {
        const sample = await searchRandom({ randomSearchDto: { filter, size: 12 } }, videoRequest(signal));
        if (signal.aborted) return;
        const ids = [...new Set([first, ...sample.map((asset) => asset.id)])];
        if (ids.length < 2) return;
        let index = 1;
        const next = () => {
          const id = ids[index];
          index = (index + 1) % ids.length;
          if (id === previous) {
            next();
            return;
          }
          frames = previous ? [previous, id] : [id];
          imageComplete = (loaded) => {
            imageComplete = undefined;
            if (loaded) previous = id;
            timer = setTimeout(next, loaded ? 2600 : 700);
          };
        };
        next();
      } catch {
        // Keep showing the original poster if random search isn't available.
      }
    };
    timer = setTimeout(() => void start(), 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
      imageComplete = undefined;
      frames = [];
    };
  });
</script>

<span class="album-cover" bind:this={container}>
  {#if cover.data}
    {#key cover.data}<Poster id={cover.data} />{/key}
    {#each frames as id (id)}
      <img
        src={getAssetMediaUrl({ id, size: AssetMediaSize.Thumbnail })}
        alt=""
        onload={(event) => {
          event.currentTarget.classList.add('ready');
          imageComplete?.(true);
        }}
        onerror={() => imageComplete?.(false)}
      />
    {/each}
  {:else}
    <Icon icon={mdiFolderPlayOutline} size="44" />
  {/if}
</span>

<style>
  .album-cover {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: #203040;
    color: #95e8d8;
  }
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
  }
  img:global(.ready) {
    animation: reveal 550ms ease-in-out forwards;
  }
  @keyframes reveal {
    to {
      opacity: 1;
    }
  }
</style>

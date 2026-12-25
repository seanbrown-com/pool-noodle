<script lang="ts">
  import { createUrl, getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiImageOutline, mdiVideoOffOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  const {
    id,
    thumbhash,
    duration,
    titled = false,
  }: {
    id: string;
    thumbhash?: string | null;
    duration?: number | null;
    titled?: boolean;
  } = $props();
  const sources = $derived.by(() => {
    const thumbnail = getAssetMediaUrl({ id, size: AssetMediaSize.Thumbnail, cacheKey: thumbhash });
    const preview = getAssetMediaUrl({ id, size: AssetMediaSize.Preview, cacheKey: thumbhash });
    const poster = createUrl(`/home-videos/${id}/poster`);
    // The indexer writes the title and poster together. It can finish before Immich.
    return thumbhash === null && titled ? [poster, thumbnail, preview] : [thumbnail, preview, poster];
  });
  // Start with the new thumbnail when Immich finishes generating it, even if
  // the previous set of URLs failed while this card was on screen.
  let index = $derived.by(() => {
    void sources;
    return 0;
  });
</script>

{#if index < sources.length}
  <img src={sources[index]} loading="lazy" alt="" onerror={() => index++} />
{:else if thumbhash === null && duration === null}
  <span class="missing"><Icon icon={mdiImageOutline} size="30" />{$t('home_video_no_preview')}</span>
{:else}
  <span class="missing"><Icon icon={mdiVideoOffOutline} size="30" />{$t('errors.failed_to_load_asset')}</span>
{/if}

<style>
  img,
  .missing {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .missing {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    background: #203040;
    color: #b1becd;
    font-size: 0.88em;
    gap: 0.55em;
  }
</style>

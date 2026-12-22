<script lang="ts">
  import { createUrl, getAssetMediaUrl } from '#lib/utils.ts';
  import { AssetMediaSize } from '@immich/sdk';
  import { Icon } from '@immich/ui';
  import { mdiVideoOffOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  const { id }: { id: string } = $props();
  const sources = $derived([
    getAssetMediaUrl({ id, size: AssetMediaSize.Thumbnail }),
    getAssetMediaUrl({ id, size: AssetMediaSize.Preview }),
    createUrl(`/home-videos/${id}/poster`),
  ]);
  let index = $state(0);
</script>

{#if index < sources.length}
  <img src={sources[index]} loading="lazy" alt="" onerror={() => index++} />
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

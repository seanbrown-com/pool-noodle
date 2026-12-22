<script lang="ts">
  import { datedFilename, loadTitles } from '#lib/gallery/home-videos/titles.ts';
  import { createQuery } from '#lib/queries/client.ts';
  import { truncateMiddle } from '#lib/utils.ts';
  import { AssetTypeEnum, type AssetResponseDto } from '@immich/sdk';

  let { asset, enabled }: { asset: AssetResponseDto; enabled: boolean } = $props();
  const query = createQuery(() => ({
    queryKey: ['home-video-titles', [asset.id]],
    queryFn: ({ signal }) => loadTitles([asset.id], signal),
    enabled: enabled && asset.type === AssetTypeEnum.Video,
    gcTime: 0,
    retry: false,
  }));
  const video = $derived(enabled && query.data?.[asset.id]);
</script>

{#if video}
  <span class="block wrap-anywhere break-normal">
    {video.title}<small class="block">{datedFilename(asset.originalFileName, video.date)}</small>
  </span>
{:else}
  <span title={asset.originalFileName}>{truncateMiddle(asset.originalFileName)}</span>
{/if}

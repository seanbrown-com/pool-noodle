<script lang="ts">
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import VideoTags from '#lib/gallery/home-videos/VideoTags.svelte';
  import { favoriteMutation } from '#lib/gallery/home-videos/favorites.ts';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { getAssetInfoQuery, updateAssetMutation } from '#lib/queries/asset.query.ts';
  import { createQuery, executeMutation } from '#lib/queries/client.ts';
  import { handleDownloadAsset } from '#lib/services/asset.service.ts';
  import { canEditAsset } from '#lib/utils/asset-editability.ts';
  import { AssetVisibility } from '@immich/sdk';
  import { modalManager, toastManager } from '@immich/ui';
  import { mdiDownload, mdiEyeOffOutline, mdiHeart, mdiHeartOutline, mdiTagOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let { id, refresh }: { id: string; refresh: (visibilityChanged: boolean) => void } = $props();
  // This component only mounts while the menu is open, even on a long timeline.
  const detail = createQuery(() => getAssetInfoQuery({ id }));

  const favorite = async (target: string, add: boolean) => {
    const changed = await executeMutation(favoriteMutation, [
      { id: target, userId: authManager.user.id, favorite: add },
    ]);
    if (changed) {
      toastManager.primary($t(add ? 'added_to_favorites' : 'removed_from_favorites'));
      refresh(false);
    }
  };

  const archive = async (target: string, hide: boolean) => {
    const visibility = hide ? AssetVisibility.Archive : AssetVisibility.Timeline;
    const changed = await executeMutation(updateAssetMutation, [{ id: target, updateAssetDto: { visibility } }]);
    if (!changed) return;
    refresh(true);
    if (hide) {
      toastManager.primary({
        description: $t('archived_count', { values: { count: 1 } }),
        button: (close) => ({
          label: $t('undo'),
          onclick: () => {
            close();
            void archive(target, false);
          },
        }),
      });
    }
  };
</script>

{#if detail.data}
  {const asset = $derived(detail.data)}
  <MenuOption
    icon={mdiTagOutline}
    text={$t('tag_add_edit')}
    disabled={!canEditAsset(asset, { userId: authManager.user.id })}
    onClick={async () => {
      if (await modalManager.show(VideoTags, { id: asset.id })) refresh(false);
    }}
  />
  <MenuOption
    icon={mdiEyeOffOutline}
    text={$t('home_video_hide')}
    subtitle={$t('archive')}
    disabled={asset.ownerId !== authManager.user.id}
    onClick={() => void archive(asset.id, true)}
  />
  <MenuOption
    icon={asset.isFavorite ? mdiHeart : mdiHeartOutline}
    text={$t(asset.isFavorite ? 'remove_from_favorites' : 'favorite')}
    onClick={() => void favorite(asset.id, !asset.isFavorite)}
  />
  <MenuOption
    icon={mdiDownload}
    text={$t('download')}
    onClick={() => void handleDownloadAsset(asset, { edited: true })}
  />
{:else}
  <li class="px-4 py-3">{$t(detail.isError ? 'loading_search_results_failed' : 'loading')}</li>
{/if}

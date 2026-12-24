<script lang="ts">
  import { folderVideoIds } from '#lib/gallery/home-videos/folders.ts';
  import { createAlbumMutation } from '#lib/queries/album.query.ts';
  import { createQuery, executeMutation } from '#lib/queries/client.ts';
  import type { TreeNode } from '#lib/utils/tree-utils.ts';
  import { FormModal, toastManager } from '@immich/ui';
  import { mdiFolderPlayOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  const { folder, onClose }: { folder: TreeNode; onClose: (id?: string) => void } = $props();
  const inputId = $props.id();
  let name = $derived(folder.value.slice(0, 150));
  let recursive = $derived(folder.size > 0);
  let saving = $state(false);
  const videos = createQuery(() => {
    const includeChildren = recursive;
    return {
      queryKey: ['home-video-folder-album', folder.path, includeChildren],
      queryFn: ({ signal }) => folderVideoIds(folder.path, includeChildren, signal),
      gcTime: 0,
      retry: false,
      refetchOnWindowFocus: false,
    };
  });

  const save = async () => {
    const assetIds = videos.data;
    const albumName = name.trim();
    if (!albumName || !assetIds?.length || saving || videos.isFetching || videos.isError) return;
    saving = true;
    try {
      const album = await executeMutation(createAlbumMutation, [{ createAlbumDto: { albumName, assetIds } }]);
      if (album) {
        if (album.assetCount < assetIds.length) {
          toastManager.warning(
            $t('assets_added_to_album_partial_count', {
              values: { successCount: album.assetCount, totalCount: assetIds.length },
            }),
          );
        }
        onClose(album.id);
      }
    } finally {
      saving = false;
    }
  };
</script>

<FormModal
  size="small"
  title={$t('create_album')}
  icon={mdiFolderPlayOutline}
  {onClose}
  onSubmit={save}
  submitText={$t('save')}
  disabled={saving || !name.trim() || videos.isFetching || videos.isError || !videos.data?.length}
>
  <div class="flex flex-col gap-3 py-3">
    <label for={inputId}>{$t('album_name')}</label>
    <input
      id={inputId}
      type="text"
      bind:value={name}
      maxlength="150"
      required
      disabled={saving}
      class="w-full rounded-xl border border-current/40 bg-transparent px-3 py-2"
    />
    {#if folder.size > 0}
      <label class="flex items-center gap-2">
        <input type="checkbox" bind:checked={recursive} disabled={saving || !folder.hasAssets} />
        {$t('home_video_include_subfolders')}
      </label>
    {/if}
    {#if videos.isError}
      <p role="alert">{$t('failed_to_load_folder')}</p>
      <button type="button" onclick={() => videos.refetch()}>{$t('retry')}</button>
    {:else}
      <p role="status">
        {videos.isFetching ? $t('loading') : $t('home_video_playlist', { values: { count: videos.data?.length ?? 0 } })}
      </p>
    {/if}
  </div>
</FormModal>

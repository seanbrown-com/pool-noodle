import { eventManager } from '#lib/managers/event-manager.svelte.ts';
import { invalidateAlbums } from '#lib/queries/album.query.ts';
import { getAssetInfoQuery } from '#lib/queries/asset.query.ts';
import { asMutation, queryClient } from '#lib/queries/client.ts';
import {
  AlbumUserRole,
  BulkIdErrorReason,
  addAssetsToAlbum,
  createAlbum,
  getAlbumInfo,
  getAllAlbums,
  removeAssetFromAlbum,
  updateAssetFavorites,
  type AlbumResponseDto,
} from '@immich/sdk';

const title = 'Favorites';

// Never put a private recording into a shared album or another user's album with the same name.
export const privateFavorites = (albums: AlbumResponseDto[], owner: string) =>
  albums.find(
    (album) =>
      album.albumName === title &&
      !album.shared &&
      !album.hasSharedLink &&
      !album.sharedSpaceLinks?.length &&
      album.albumUsers.length === 1 &&
      album.albumUsers[0].role === AlbumUserRole.Owner &&
      album.albumUsers[0].user.id === owner,
  );

type Change = { id: string; userId: string; favorite: boolean };

const findOrCreateFavorites = async ({ id, userId, favorite }: Change) => {
  const albums = await getAllAlbums(favorite ? { name: title, isOwned: true } : { assetId: id });
  // The album list omits space links. Only the detail endpoint includes them for the owner.
  for (const candidate of albums) {
    if (privateFavorites([candidate], userId)) {
      const details = await getAlbumInfo({ id: candidate.id });
      if (privateFavorites([details], userId)) return details;
    }
  }
  if (favorite) return createAlbum({ createAlbumDto: { albumName: title } });
};

export const changeFavorite = async (options: Change) => {
  const { id, favorite } = options;
  const album = await findOrCreateFavorites(options);
  const membership = async (add: boolean) => {
    if (!album) return false;
    const change = add ? addAssetsToAlbum : removeAssetFromAlbum;
    const [result] = await change({ id: album.id, bulkIdsDto: { ids: [id] } });
    if (result?.success) return true;
    if (add && result?.error === BulkIdErrorReason.Duplicate) return false;
    throw new Error('Favorites album update failed');
  };

  const changed = await membership(favorite);
  try {
    await updateAssetFavorites({ assetFavoriteUpdateDto: { ids: [id], isFavorite: favorite } });
  } catch (error) {
    if (changed) await membership(!favorite);
    throw error;
  }
  eventManager.emit('AssetsUpdate', { ids: [id], isFavorite: favorite });
  return true;
};

export const favoriteMutation = () => ({
  ...asMutation(changeFavorite, {
    onSettled: async (_data, _error, [{ id }]) => {
      await Promise.all([
        invalidateAlbums(),
        queryClient.invalidateQueries({ queryKey: getAssetInfoQuery({ id }).queryKey }),
      ]);
    },
  }),
  // Two fast clicks on different videos must not create two empty albums.
  scope: { id: 'home-video-favorites' },
});

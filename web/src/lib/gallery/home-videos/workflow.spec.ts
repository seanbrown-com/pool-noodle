import CardActions from '#lib/gallery/home-videos/CardActions.svelte';
import PoolNoodleLink from '#lib/gallery/home-videos/PoolNoodleLink.svelte';
import VideoTags from '#lib/gallery/home-videos/VideoTags.svelte';
import { fetchMovies, movieFilter, type Selection } from '#lib/gallery/home-videos/catalog.ts';
import { loadTags, packCloud } from '#lib/gallery/home-videos/cloud.ts';
import { changeFavorite, privateFavorites } from '#lib/gallery/home-videos/favorites.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum, AssetVisibility } from '@immich/sdk';
import { modalManager } from '@immich/ui';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const selection: Selection = { mode: 'visual', query: 'propane', people: [], ascending: false };
const signal = new AbortController().signal;

test('scene search never falls through to a similarity ranking', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ items: [], before: null }));
  vi.stubGlobal('fetch', request);
  const result = await fetchMovies(selection, undefined, signal);
  expect(result.items).toEqual([]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toContain('/home-videos/scenes');
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({ phrase: 'propane', tag: false });
  request.mockResolvedValueOnce(new Response('', { status: 503 }));
  await expect(fetchMovies(selection, undefined, signal)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(2);
});

test('tag links use automatic labels and keep dates and people filters', async () => {
  const label = 'New York';
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json([{ label, id: label, count: 1 }]))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'clip' }], before: 43 }));
  vi.stubGlobal('fetch', request);
  const tags = await loadTags(signal);
  expect(request.mock.calls[0][0]).toContain('/home-videos/tags');
  expect(packCloud(tags, false).items[0].href).toContain('#tag=New+York');
  const result = await fetchMovies(
    { ...selection, query: '', tag: { id: label, label }, day: '2019-02-14', people: ['person'] },
    42,
    signal,
  );
  expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
    phrase: label,
    tag: true,
    day: '2019-02-14',
    people: ['person'],
    before: 42,
  });
  expect(result.cursor).toBe(43);
  expect(result.items).toHaveLength(1);
  expect(movieFilter({ ...selection, favorites: true }).isFavorite).toEqual({ eq: true });
});

const me = factory.user();
const asset = factory.asset({ ownerId: me.id, isFavorite: false });
const album = factory.album({ albumName: 'Favorites', albumUsers: factory.albumUsers({ owner: me }), shared: false });

test('only the private owner album can receive favorites', () => {
  expect(privateFavorites([album], me.id)).toBe(album);
  expect(privateFavorites([album], 'other')).toBeUndefined();
  for (const changes of [
    { shared: true },
    { hasSharedLink: true },
    { albumName: 'Elsewhere' },
    { albumUsers: factory.albumUsers({ owner: me, viewers: [factory.user()] }) },
  ]) {
    expect(privateFavorites([{ ...album, ...changes }], me.id)).toBeUndefined();
  }
});

test('create, reuse and remove a favorite with the per-user flag', async ({ api }) => {
  api.on({
    getAllAlbums: () => ({ json: [{ ...album, shared: true }] }),
    createAlbum: () => ({ status: 201, json: album }),
    addAssetsToAlbum: () => ({ json: [{ id: asset.id, success: true }] }),
    removeAssetFromAlbum: () => ({ json: [{ id: asset.id, success: true }] }),
    updateAssetFavorites: () => ({ status: 204 }),
  });
  const add = { id: asset.id, userId: me.id, favorite: true };
  await changeFavorite(add);
  expect(api.createAlbum).toHaveBeenCalledWith({ body: { albumName: 'Favorites' } });
  expect(api.addAssetsToAlbum).toHaveBeenCalledWith({ params: { id: album.id }, body: { ids: [asset.id] } });
  expect(api.updateAssetFavorites).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });
  api.on({ getAllAlbums: () => ({ json: [album] }), getAlbumInfo: () => ({ json: album }) });
  await changeFavorite(add);
  expect(api.createAlbum.calls).toHaveLength(1);
  expect(api.addAssetsToAlbum).toHaveBeenCalledWith({ params: { id: album.id }, body: { ids: [asset.id] } });
  expect(api.updateAssetFavorites).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });
  await changeFavorite({ ...add, favorite: false });
  expect(api.removeAssetFromAlbum).toHaveBeenCalledWith({ params: { id: album.id }, body: { ids: [asset.id] } });
  expect(api.updateAssetFavorites).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: false } });
});

test('a space-linked Favorites album is skipped even when the list looks private', async ({ api }) => {
  const linked = { ...album, id: factory.album().id };
  api.on({
    getAllAlbums: () => ({ json: [linked] }),
    getAlbumInfo: () => ({
      json: {
        ...linked,
        sharedSpaceLinks: [{ spaceId: 'space', spaceName: 'Family', linkedById: me.id, showInTimeline: true }],
      },
    }),
    createAlbum: () => ({ status: 201, json: album }),
    addAssetsToAlbum: () => ({ json: [{ id: asset.id, success: true }] }),
    updateAssetFavorites: () => ({ status: 204 }),
  });
  await changeFavorite({ id: asset.id, userId: me.id, favorite: true });
  expect(api.createAlbum).toHaveBeenCalledWith({ body: { albumName: 'Favorites' } });
  expect(api.addAssetsToAlbum).toHaveBeenCalledWith({ params: { id: album.id }, body: { ids: [asset.id] } });
  expect(api.updateAssetFavorites).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });
});

test('an unsuccessful favorite write rolls back new album membership', async ({ api }) => {
  api.on({
    getAllAlbums: () => ({ json: [album] }),
    getAlbumInfo: () => ({ json: album }),
    addAssetsToAlbum: () => ({ json: [{ id: asset.id, success: true }] }),
    removeAssetFromAlbum: () => ({ json: [{ id: asset.id, success: true }] }),
    updateAssetFavorites: () => ({ status: 403 }),
  });
  await expect(changeFavorite({ id: asset.id, userId: me.id, favorite: true })).rejects.toBeDefined();
  expect(api.addAssetsToAlbum).toHaveBeenCalledWith({ params: { id: album.id }, body: { ids: [asset.id] } });
  expect(api.updateAssetFavorites).toHaveBeenCalledWith({ body: { ids: [asset.id], isFavorite: true } });
  expect(api.removeAssetFromAlbum).toHaveBeenCalledWith({ params: { id: album.id }, body: { ids: [asset.id] } });
});

test('Explore links to the PoolNoodle sub-application', async () => {
  await render(PoolNoodleLink);
  await expect.element(page.getByRole('link', { name: 'PoolNoodle' })).toHaveAttribute('href', '/tv');
});

test('Download uses the signed-in original media URL and preserves the filename', async ({ api, settle }) => {
  authManager.setUser(me);
  authManager.setPreferences(factory.preferences());
  const video = factory.asset({ type: AssetTypeEnum.Video, originalFileName: 'Birthday party.mov', ownerId: me.id });
  api.on({ getAssetInfo: () => ({ json: video }) });
  const refresh = vi.fn();
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    await render(CardActions, { id: video.id, refresh });
    await settle();
    await page.getByRole('menuitem', { name: 'download' }).click();
    await settle();
    expect(click).toHaveBeenCalledTimes(1);
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe(video.originalFileName);
    const url = new URL(link.href);
    expect(url.pathname).toBe(`/api/assets/${video.id}/original`);
    expect(url.searchParams.get('download')).toBe('true');
    expect(refresh).not.toHaveBeenCalled();
  } finally {
    click.mockRestore();
  }
});

test('card options open the tag editor and hide through reversible Archive', async ({ api, settle }) => {
  authManager.setUser(me);
  authManager.setPreferences(factory.preferences());
  api.on({
    getAssetInfo: () => ({ json: asset }),
    updateAsset: () => ({ json: { ...asset, visibility: AssetVisibility.Archive } }),
  });
  const show = vi.spyOn(modalManager, 'show').mockResolvedValue(undefined as never);
  const refresh = vi.fn();
  await render(CardActions, { id: asset.id, refresh });
  await settle();
  const menu = (name: string) => page.getByRole('menuitem', { name: new RegExp(name) });
  await expect.element(menu('favorite')).toBeInTheDocument();
  await menu('tag_add_edit').click();
  expect(show).toHaveBeenCalledWith(VideoTags, { id: asset.id });
  await menu('home_video_hide').click();
  await settle();
  expect(api.updateAsset).toHaveBeenCalledWith({
    params: { id: asset.id },
    body: { visibility: AssetVisibility.Archive },
  });
  expect(refresh).toHaveBeenCalledWith(true);
});

test('Smart search opts into distance-limited video results and Seasonal handles empty and wrapped dates', async ({
  api,
}) => {
  const match = factory.asset({ localDateTime: '2020-12-30T23:00:00.000Z' });
  const other = factory.asset({ localDateTime: '2020-11-30T23:00:00.000Z' });
  const response = {
    json: {
      albums: { count: 0, facets: [], items: [], total: 0 },
      assets: { total: 2, count: 2, facets: [], items: [match, other], nextCursor: null, nextPage: null },
    },
  };
  api.on({ searchSmart: () => response, searchAssets: () => response, getTimeBuckets: () => ({ json: [] }) });
  await fetchMovies({ ...selection, mode: 'smart' }, undefined, signal);
  expect(api.searchSmart.calls[0].body).toMatchObject({
    query: 'propane',
    maxDistance: 0.93,
    filter: { type: { eq: 'VIDEO' } },
  });
  const seasonal = { ...selection, query: '', season: new Date(2026, 0, 1).toISOString() };
  const empty = await fetchMovies(seasonal, undefined, signal);
  expect(empty.items).toEqual([]);
  expect(api.searchAssets.calls).toHaveLength(0);
  api.on({ getTimeBuckets: () => ({ json: [{ timeBucket: match.localDateTime, count: 1 }] }) });
  const results = await fetchMovies(seasonal, undefined, signal);
  expect(results.items.map(({ id }) => id)).toEqual([match.id]);
  expect(api.searchAssets.calls[0].body.filter?.or).toHaveLength(1);
});

test('Description, on-screen text and map groups restrict the video filter', async ({ api }) => {
  expect(movieFilter({ ...selection, mode: 'description' }).description).toEqual({ like: 'propane' });
  expect(movieFilter({ ...selection, mode: 'ocr' }).ocr).toEqual({ matches: 'propane' });
  const current = { ...selection, query: '', locationIds: [] };
  const empty = await fetchMovies(current, undefined, signal);
  expect(empty.items).toEqual([]);
  expect(api.searchAssets.calls).toHaveLength(0);
  api.on({
    searchAssets: () => ({
      json: {
        albums: { total: 0, count: 0, facets: [], items: [] },
        assets: { total: 0, count: 0, facets: [], items: [], nextCursor: null, nextPage: null },
      },
    }),
  });
  const ids = Array.from({ length: 101 }, () => factory.asset().id);
  const result = await fetchMovies({ ...current, locationIds: ids }, undefined, signal);
  expect(result.cursor).toBe(100);
  await fetchMovies({ ...current, locationIds: ids }, result.cursor, signal);
  expect(api.searchAssets.calls.at(-1)?.body.filter?.or).toEqual([{ id: { eq: ids[100] } }]);
});

test('Anything keeps exact tag matches even when smart search is empty', async ({ api }) => {
  const apiFetch = fetch;
  vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) =>
    String(url).endsWith('/home-videos/scenes')
      ? Promise.resolve(Response.json({ items: [{ id: 'tagged', name: 'snow.mov' }], before: null }))
      : apiFetch(url, init),
  );
  const empty = { count: 0, total: 0, facets: [], items: [], nextCursor: null, nextPage: null };
  api.on({ searchSmart: () => ({ json: { assets: empty, albums: empty } }) });
  const result = await fetchMovies(
    { ...selection, mode: 'smart', includeKeywords: true, query: 'snow' },
    undefined,
    signal,
  );
  expect(result.items.map(({ id }) => id)).toEqual(['tagged']);
  expect(api.searchSmart.calls).toHaveLength(1);
});

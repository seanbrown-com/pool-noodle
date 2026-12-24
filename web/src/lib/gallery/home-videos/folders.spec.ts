import HomeVideos from '#lib/gallery/home-videos/HomeVideos.svelte';
import { directoryFilter, folderTree, folderVideoIds, inFolder } from '#lib/gallery/home-videos/folders.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { getAllAlbumsQuery } from '#lib/queries/album.query.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { renderWithTooltips } from '#test/unit/helpers.ts';
import { AssetTypeEnum, AssetVisibility } from '@immich/sdk';
import { modalManager } from '@immich/ui';
import { expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

const button = (name: string) => page.getByRole('button', { name, exact: true });
const root = '/mnt/home-videos';
const path = root + '/Family/Trips';
const movie = (originalPath: string) =>
  factory.asset({
    originalPath,
    originalFileName: originalPath.split('/').at(-1),
    type: AssetTypeEnum.Video,
    duration: 2200,
    visibility: AssetVisibility.Timeline,
    isOffline: false,
    isTrashed: false,
  });
const direct = movie(path + '/Lake.mov');
const child = movie(path + '/Sunset/Boat.mp4');
const sibling = movie(path + ' II/Other.mov');

test('retains every directory, including single children, in absolute and relative library paths', () => {
  const { roots, trail } = folderTree([path + '/Sunset', root + '/Friends/Trips', 'upload/Trips']);
  expect(roots.map((n) => n.value)).toEqual(['Family', 'Friends', 'upload']);
  expect(trail(path + '/Sunset').map((n) => n.value)).toEqual(['Family', 'Trips', 'Sunset']);
  expect(trail('upload/Trips').map((n) => n.path)).toEqual(['upload', 'upload/Trips']);
  expect(trail(path + '/missing')).toEqual([]);
  expect(folderTree([root, path]).roots[0].path).toBe(root);
  expect(folderTree([]).roots).toEqual([]);
});

test('escapes SQL patterns and enforces literal folder boundaries for albums and browsing', () => {
  expect(directoryFilter('/50%_off')).toEqual({ startsWith: '/50\\%\\_off/', notLike: '/50\\%\\_off/%/%' });
  expect(() => directoryFilter('')).toThrow();
  expect(inFolder(direct, path)).toBe(true);
  expect(inFolder(child, path)).toBe(false);
  expect(inFolder(child, path, true)).toBe(true);
  for (const other of [
    sibling,
    movie(path.toLowerCase() + '/Lake.mov'),
    { ...direct, isTrashed: true },
    { ...direct, isOffline: true },
    { ...direct, type: AssetTypeEnum.Image },
    { ...direct, visibility: AssetVisibility.Archive },
  ]) {
    expect(inFolder(other, path, true)).toBe(false);
  }
});

test('reads through the last page of the folder, de-duplicates and fails without writing on a late error', async ({
  api,
  data,
}) => {
  const signal = new AbortController().signal;
  let failed = false;
  api.on({
    searchAssets: ({ body }) => {
      if (body.cursor && failed) return { status: 500 };
      const result = data.searchAssets({});
      result.assets.items = body.cursor ? [direct, child, sibling] : [direct];
      result.assets.nextCursor = body.cursor ? null : 'second';
      return { json: result };
    },
  });
  expect(await folderVideoIds(path, true, signal)).toEqual([direct.id, child.id]);
  expect(api.searchAssets.calls.at(-1)?.body.filter?.originalPath).toEqual({ startsWith: path + '/' });
  failed = true;
  await expect(folderVideoIds(path, true, signal)).rejects.toBeDefined();
  expect(api.createAlbum).not.toHaveBeenCalled();
});

test('browses with breadcrumbs, saves from the menu, and opens the persisted album on the Albums page', async ({
  api,
  data,
  settle,
}) => {
  const original = fetch;
  const marked: string[] = [];
  vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith('/home-videos/status')) return Promise.resolve(new Response(null, { status: 404 }));
    if (new Headers(init?.headers).get('x-poolnoodle-web') === '1') marked.push(String(url));
    return original(url, init);
  });
  authManager.setUser(factory.user());
  queryClient.setQueryData(getUserConfigQuery().queryKey, data.userConfig);
  queryClient.setQueryData(getAllAlbumsQuery().queryKey, []);
  api.on({
    getTimeBuckets: () => ({ json: [] }),
    getUniqueOriginalPaths: () => ({ json: [path, path + '/Sunset', root + '/Friends/Trips'] }),
    searchAssets: ({ body }) => {
      const result = data.searchAssets({});
      result.assets.items = body.filter?.albumIds ? [direct] : [direct, child, sibling];
      return { json: result };
    },
  });
  try {
    await renderWithTooltips(HomeVideos, {});
    await settle();
    expect(api.getUniqueOriginalPaths).not.toHaveBeenCalled();
    await button('folders').click();
    await expect.element(button('Family')).toBeVisible();
    await expect.element(button('Friends')).toBeVisible();
    expect(page.getByText('Lake.mov').elements()).toHaveLength(0);
    await button('Family').click();
    await button('Trips').click();
    await expect.element(page.getByText('Lake.mov')).toBeVisible();
    expect(page.getByText('Boat.mp4').elements()).toHaveLength(0);
    expect(page.getByText('Other.mov').elements()).toHaveLength(0);
    await button('Sunset').click();
    await expect.element(page.getByText('Boat.mp4')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(button('Sunset')).toBeVisible();
    await button('Family').click();
    await button('options · Trips').click();
    await page.getByRole('menuitem', { name: 'create_album' }).click();
    const input = page.getByRole('textbox', { name: 'album_name' });
    await expect.element(input).toHaveValue('Trips');
    await input.fill('  Family trips  ');
    await expect.element(page.getByRole('checkbox')).toBeChecked();
    await page.getByRole('checkbox').click();
    await settle();
    await button('save').click();
    await settle();
    expect(api.createAlbum).toHaveBeenCalledWith(
      expect.objectContaining({ body: { albumName: 'Family trips', assetIds: [direct.id] } }),
    );
    await expect.element(page.getByRole('heading', { name: 'Family trips' })).toBeVisible();
    await page.getByRole('navigation', { name: 'PoolNoodle' }).getByRole('button', { name: 'albums' }).click();
    await page.getByRole('button', { name: /Family trips/ }).click();
    await expect.element(page.getByText('Lake.mov')).toBeVisible();
    expect(marked.some((url) => url.includes('/view/folder/unique-paths'))).toBe(true);
    expect(marked.some((url) => url.includes('/search/metadata'))).toBe(true);
    expect(marked.some((url) => url.includes('/timeline/buckets'))).toBe(true);
  } finally {
    await modalManager.closeAll();
  }
});

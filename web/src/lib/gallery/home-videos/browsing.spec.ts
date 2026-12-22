import HomeVideos from '#lib/gallery/home-videos/HomeVideos.svelte';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { getAllAlbumsQuery } from '#lib/queries/album.query.ts';
import { queryClient } from '#lib/queries/client.ts';
import { getUserConfigQuery } from '#lib/queries/config-user.query.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { renderWithTooltips } from '#test/unit/helpers.ts';
import { AssetTypeEnum, AssetVisibility } from '@immich/sdk';
import { expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';

const button = (name: string) => page.getByRole('button', { name, exact: true });
const heading = () => page.getByRole('heading', { level: 2 });
const ribbon = () => page.getByRole('region', { name: 'timeline' });
const album = factory.album({ albumName: 'Lake weekend', assetCount: 3, albumThumbnailAssetId: 'cover-photo' });
const clip = factory.asset({ type: AssetTypeEnum.Video, originalFileName: 'swim.mov' });
const other = factory.asset({ type: AssetTypeEnum.Video, originalFileName: 'canoe.mov' });
const faces = [
  factory.person({ name: 'Pat', filterId: 'person:pat' }),
  factory.person({ name: 'Kim' }),
  factory.person({ name: 'Hidden', isHidden: true }),
];

test.beforeEach(async ({ api, settle, data, logger }) => {
  const apiFetch = fetch;
  vi.stubGlobal('fetch', (url: RequestInfo | URL, init?: RequestInit) =>
    String(url).endsWith('/home-videos/status')
      ? Promise.resolve(new Response(null, { status: 404 }))
      : apiFetch(url, init),
  );
  authManager.setUser(factory.user());
  queryClient.setQueryData(getUserConfigQuery().queryKey, data.userConfig);
  queryClient.setQueryData(getAllAlbumsQuery().queryKey, [album]);
  api.on({
    getAllAlbums: () => ({ json: [album] }),
    getTimeBuckets: () => ({ json: [{ timeBucket: '2025-06-24T00:00:00.000Z', count: 1 }] }),
    getAllPeople: () => ({ json: { people: faces, total: 3, hidden: 1, hasNextPage: false } }),
    searchAssets: ({ body }) => ({
      json: {
        albums: { count: 0, facets: [], items: [], total: 0 },
        assets: {
          total: 1,
          count: 1,
          facets: [],
          items: [body.filter?.albumIds || body.filter?.personIds ? clip : other],
          nextCursor: null,
          nextPage: null,
        },
      },
    }),
    searchRandom: () => ({ json: [clip, other] }),
  });
  await renderWithTooltips(HomeVideos, {});
  await settle();
  expect(logger.error.calls).toEqual([]);
});

test('the picker is opt-in, and faces replace the timeline with a single or combined person view', async ({
  api,
  settle,
}) => {
  expect(ribbon().elements()).toHaveLength(0);
  await button('timeline').click();
  await expect.element(ribbon()).toBeVisible();
  await button('people').click();
  await settle();
  expect(ribbon().elements()).toHaveLength(0);
  expect(button('Hidden').elements()).toHaveLength(0);
  expect(page.getByText('canoe.mov').elements()).toHaveLength(0);
  await expect.element(button('Pat')).toBeVisible();
  expect(button('Pat').element().querySelector('img')?.src).toContain('/people/' + faces[0].id + '/thumbnail');
  await button('Pat').click();
  await expect.element(heading()).toHaveTextContent('Pat');
  await expect.element(page.getByText('swim.mov')).toBeVisible();
  expect(api.searchAssets.calls.at(-1)?.body.filter?.personIds).toEqual({ all: [faces[0].id] });
  expect(ribbon().elements()).toHaveLength(0);
  await button('select_people').click();
  await button('Kim').click();
  await button('done (2)').click();
  await settle();
  await expect.element(heading()).toHaveTextContent('Pat · Kim');
  expect(api.searchAssets.calls.at(-1)?.body.filter?.personIds).toEqual({ all: [faces[0].id, faces[1].id] });
  await userEvent.keyboard('{Escape}');
  await expect.element(button('Pat')).toHaveFocus();
  await button('timeline').click();
  await expect.element(ribbon()).toBeVisible();
  await button('favorites').click();
  expect(ribbon().elements()).toHaveLength(0);
});

test('album covers stay still until hover, use only album videos and open a named video grid', async ({
  api,
  settle,
}) => {
  const video = page.getByText('canoe.mov').element().closest('button')!.getBoundingClientRect();
  await button('timeline').click();
  await button('albums').click();
  const tile = page.getByRole('button', { name: /Lake weekend/ });
  await expect.element(tile).toBeVisible();
  expect(ribbon().elements()).toHaveLength(0);
  expect(page.getByText('canoe.mov').elements()).toHaveLength(0);
  expect(button('home_video_play_all').elements()).toHaveLength(0);
  const rect = tile.element().getBoundingClientRect();
  expect(rect.width).toBeCloseTo(video.width, 0);
  expect(rect.height).toBeCloseTo(video.height, 0);
  await vi.waitFor(() => expect(api.searchAssets.calls.at(-1)?.body.size).toBe(1));
  const filter = {
    albumIds: { all: [album.id] },
    type: { eq: AssetTypeEnum.Video },
    visibility: { eq: AssetVisibility.Timeline },
    isOffline: { eq: false },
  };
  expect(api.searchAssets.calls.at(-1)?.body.filter).toEqual(filter);
  await settle();
  (tile.element() as HTMLElement).focus();
  expect(api.searchRandom).not.toHaveBeenCalled();
  await tile.hover();
  await vi.waitFor(() => expect(api.searchRandom).toHaveBeenCalledWith({ body: { filter, size: 12 } }));
  await vi.waitFor(() => expect(tile.element().querySelector('img[src*="' + other.id + '"]')).not.toBeNull());
  const still = tile.element().querySelector('img[src*="' + other.id + '"]')!;
  // Chromium unit tests do not serve media. Signal the decode before inspecting the real fade.
  still.dispatchEvent(new Event('load'));
  await vi.waitFor(() => expect(getComputedStyle(still).animationDuration).toBe('0.55s'));
  expect(tile.element().querySelector('video')).toBeNull();
  await button('timeline').hover();
  await settle();
  expect(tile.element().querySelector('img[src*="' + other.id + '"]')).toBeNull();
  await tile.click();
  await expect.element(heading()).toHaveTextContent(album.albumName);
  await expect.element(page.getByText('swim.mov')).toBeVisible();
  expect(api.searchAssets.calls.at(-1)?.body.filter).toEqual(filter);
  expect(ribbon().elements()).toHaveLength(0);
  await page.getByRole('button', { name: 'albums', exact: true }).last().click();
  await expect.element(tile).toBeVisible();
  expect(page.getByText('swim.mov').elements()).toHaveLength(0);
});

test('an empty album directory can open the video selection form', async ({ settle }) => {
  queryClient.setQueryData(getAllAlbumsQuery().queryKey, []);
  await button('albums').click();
  await expect.element(page.getByText('no_albums_yet')).toBeVisible();
  await button('create_album').click();
  await settle();
  await expect.element(page.getByRole('textbox')).toHaveFocus();
  await expect.element(page.getByText('canoe.mov')).toBeVisible();
  expect(ribbon().elements()).toHaveLength(0);
});

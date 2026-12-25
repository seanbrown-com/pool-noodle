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

test('the day count follows the complete local-date result during an import, never a partial page', async ({
  api,
  data,
  settle,
}) => {
  const date = '2024-11-18';
  const videos = Array.from({ length: 6 }, (_, i) =>
    factory.asset({ type: AssetTypeEnum.Video, localDateTime: date + 'T03:00:00Z', originalFileName: `game-${i}.mov` }),
  );
  const previous = factory.asset({ type: AssetTypeEnum.Video, localDateTime: '2024-11-17T22:00:00Z' });
  let count = 19;
  api.on({
    getTimeBuckets: () => ({ json: [{ timeBucket: date, count }] }),
    searchAssets: ({ body }) => {
      const result = data.searchAssets({});
      result.assets.items = body.cursor ? videos.slice(3) : [previous, ...videos.slice(0, 3)];
      result.assets.nextCursor = body.cursor ? null : 'next';
      return { json: result };
    },
  });
  await button('timeline').click();
  const dayBar = (n: number) => button(`Nov 18, 2024 · ${n} videos`);
  await dayBar(19).click();
  await settle();
  await expect.element(dayBar(19)).toHaveAttribute('aria-pressed', 'true');
  await button('load_more').click();
  await settle();
  await expect.element(dayBar(6)).toHaveAttribute('aria-pressed', 'true');
  expect(page.getByText(/^game-\d\.mov$/).elements()).toHaveLength(6);
  count = 7;
  await button('timeline').click();
  await expect.element(dayBar(7)).toBeVisible();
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

test('Tonight links to video-only recent and seasonal views. Empty searches never show every video', async ({
  api,
  settle,
}) => {
  await expect.element(button('home_video_tonight')).toHaveAttribute('aria-current', 'page');
  expect(page.getByRole('searchbox').elements()).toHaveLength(0);
  await button('home_video_recent').click();
  await settle();
  const filter = api.searchAssets.calls.at(-1)?.body.filter;
  expect(filter?.type?.eq).toBe(AssetTypeEnum.Video);
  expect(filter?.takenAt?.gte).toBeTruthy();
  await button('home_video_seasonal').click();
  await expect.element(heading()).toHaveTextContent('home_video_seasonal');
  expect(heading().element().nextElementSibling).toHaveTextContent('home_video_seasonal_range');
  await button('search').click();
  expect(page.getByText('canoe.mov').elements()).toHaveLength(0);
  await expect.element(page.getByRole('searchbox')).toHaveFocus();
  const modes = page.getByRole('combobox', { name: 'home_video_search_in' });
  expect([...modes.element().querySelectorAll('option')].map((node) => node.textContent)).toEqual([
    'home_video_anything',
    'description',
    'home_video_on_screen',
    'home_video_spoken_word',
  ]);
  await userEvent.selectOptions(modes, 'speech');
  await expect.element(page.getByRole('searchbox')).toHaveFocus();
  await button('timeline').click();
  await expect.element(heading()).toHaveTextContent('timeline');
  await settle();
  expect(heading().element().compareDocumentPosition(ribbon().element())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await button('home_video_events').click();
  const events = page.getByRole('heading', { name: 'home_video_events' });
  await expect.element(events).toBeVisible();
  expect(events.element().nextElementSibling).toHaveRole('navigation');
});

test('a phone can expand the icon rail, choose a view and close the menu without horizontal scrolling', async () => {
  await page.viewport(390, 844);
  try {
    const menu = button('PoolNoodle');
    await expect.element(page.getByRole('heading', { name: 'home_videos' })).not.toBeInTheDocument();
    await expect.element(menu).toBeVisible();
    const root = page.getByRole('main').element();
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    await menu.click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'true');
    await button('timeline').click();
    await expect.element(menu).toHaveAttribute('aria-expanded', 'false');
    await expect.element(heading()).toHaveTextContent('timeline');
    expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
    await button('search').click();
    await expect.element(page.getByRole('searchbox')).toHaveFocus();
  } finally {
    await page.viewport(1280, 720);
  }
});

test('phone card menu offers Download and closes without opening the player', async ({ api, settle }) => {
  await page.viewport(390, 844);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  try {
    api.on({ getAssetInfo: () => ({ json: other }) });
    await button('timeline').click();
    await button('options · canoe.mov').click();
    await settle();
    const download = page.getByRole('menuitem', { name: 'download' });
    await expect.element(download).toBeVisible();
    await download.click();
    await settle();
    expect(click).toHaveBeenCalledTimes(1);
    const link = click.mock.contexts[0] as HTMLAnchorElement;
    expect(link.download).toBe('canoe.mov');
    expect(new URL(link.href).pathname).toBe(`/api/assets/${other.id}/original`);
    await expect.element(download).not.toBeInTheDocument();
    await expect.element(button('options · canoe.mov')).toHaveAttribute('aria-expanded', 'false');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  } finally {
    click.mockRestore();
    await page.viewport(1280, 720);
  }
});

test('Map stays inside Home videos and requests video markers only', async ({ api, data, settle }) => {
  queryClient.setQueryData(getUserConfigQuery().queryKey, {
    ...data.userConfig,
    map: { ...data.userConfig.map, enabled: true },
  });
  api.on({ getFilteredMapMarkers: () => ({ json: [] }) });
  await button('map').click();
  await settle();
  await expect.element(page.getByText('home_video_no_locations')).toBeVisible();
  await expect.element(button('map')).toHaveAttribute('aria-current', 'page');
  expect(api.getFilteredMapMarkers.calls[0].params).toMatchObject({ $type: 'VIDEO', withSharedSpaces: true });
  expect(page.getByText('canoe.mov').elements()).toHaveLength(0);
});

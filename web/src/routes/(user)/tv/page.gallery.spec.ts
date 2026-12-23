import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { AssetTypeEnum } from '@immich/sdk';
import { expect, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import Page from './+page.svelte';
import { load } from './+page.ts';

const button = (name: string) => page.getByRole('button', { name, exact: true });
const movie = factory.asset({ type: AssetTypeEnum.Video, originalFileName: 'Graduation.mov', duration: 4000 });

test.beforeEach(async ({ data, router, api }) => {
  api.on({ getTimeBuckets: () => ({ json: [] }) });
  data.addAssets(movie);
  await router.goto(Route.homeVideos());
  const original = fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('/home-videos/status') || String(input).endsWith('/captions')
      ? Promise.resolve(new Response(null, { status: 404 }))
      : original(input, init),
  );
});

test.afterEach(() => sessionStorage.removeItem('gallery-home-videos'));

test('preloads the two clouds and opens exact tag and distinct spoken-word results', async ({
  render,
  settle,
  api,
}) => {
  const tags = vi.fn(() => Response.json([{ id: 'Live music', label: 'Live music', count: 4 }]));
  const scenes = vi.fn((_: unknown) => Response.json({ items: [{ id: movie.id, name: movie.originalFileName }] }));
  const original = fetch;
  const words = vi.fn(() =>
    Response.json([
      { label: 'toy', count: 3 },
      { label: 'show', count: 1 },
    ]),
  );
  const speech = vi.fn((_: unknown) =>
    Response.json({ items: [{ id: movie.id, name: movie.originalFileName, startMs: 3400, text: 'A toy!' }] }),
  );
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/home-videos/status')) return Promise.resolve(Response.json({ version: 1 }));
    if (path.endsWith('/home-videos/words')) return Promise.resolve(words());
    if (path.endsWith('/home-videos/tags')) return Promise.resolve(tags());
    if (path.endsWith('/home-videos/scenes')) return Promise.resolve(scenes(JSON.parse(String(init?.body))));
    if (path.endsWith('/home-videos/titles')) return Promise.resolve(Response.json([]));
    if (path.endsWith('/home-videos/speech')) return Promise.resolve(speech(JSON.parse(String(init?.body))));
    if (path.endsWith('/preview')) return Promise.resolve(new Response(null, { status: 404 }));
    return original(input, init);
  });
  await render(Page, load);
  await settle();
  expect(words).toHaveBeenCalledOnce();
  expect(tags).toHaveBeenCalledOnce();
  await button('home_video_word_cloud').click();
  const toy = page.getByRole('link', { name: 'toy (3)' });
  await expect.element(toy).toHaveAttribute('href', '/tv#word=toy');
  await toy.click();
  await settle();
  expect(speech).toHaveBeenCalledWith({ phrase: 'toy', word: true });
  await expect.element(page.getByRole('button', { name: /A toy!/ })).toBeInTheDocument();
  await button('home_video_tag_cloud').click();
  await page.getByRole('link', { name: 'Live music (4)' }).click();
  await settle();
  expect(scenes).toHaveBeenCalledWith(expect.objectContaining({ phrase: 'Live music', tag: true }));
  await button('home_video_word_cloud').click();
  await expect.element(toy).toBeInTheDocument();
  expect(words).toHaveBeenCalledOnce();
  expect(tags).toHaveBeenCalledOnce();
  expect(api.getSearchOptions).not.toHaveBeenCalled();
});

test('empty clouds explain how to populate them', async ({ render, settle }) => {
  await render(Page, load);
  await settle();
  await button('home_video_tag_cloud').click();
  await expect.element(page.getByText('home_video_no_tags')).toBeInTheDocument();
  await button('home_video_word_cloud').click();
  await expect.element(page.getByText('home_video_no_words')).toBeInTheDocument();
});

test('without the index, browses videos, searches for a theme and saves the results as an album', async ({
  render,
  api,
  settle,
}) => {
  await render(Page, load);
  await settle();
  expect(api.searchAssets).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({
        filter: expect.objectContaining({ type: { eq: 'VIDEO' } }),
      }),
    }),
  );
  await expect.element(button('home_video_speech')).not.toBeInTheDocument();
  await expect.element(button('home_video_tonight')).toHaveFocus();
  await userEvent.keyboard('{ArrowDown}');
  await expect.element(button('search')).toHaveFocus();
  await button('home_video_events').click();
  await button('home_video_concerts').click();
  await settle();
  expect(api.searchSmart).toHaveBeenCalledWith(
    expect.objectContaining({
      body: expect.objectContaining({ query: 'live music concert on stage', maxDistance: 0.925 }),
    }),
  );
  await button('create_album').click();
  await button('save').click();
  await settle();
  expect(api.createAlbum).toHaveBeenCalledWith(
    expect.objectContaining({ body: { albumName: 'home_video_concerts', assetIds: [movie.id] } }),
  );
});

test('Concerts keeps playback and albums scoped to strong matches unless expanded', async ({
  render,
  api,
  data,
  settle,
}) => {
  const recital = factory.asset({ type: AssetTypeEnum.Video, originalFileName: 'Recital.mov' });
  api.on({
    searchSmart: ({ body }) => {
      const json = data.searchAssets(body);
      if (body.maxDistance === undefined || body.query === 'dance') {
        json.assets.items.push(recital);
      }
      return { json };
    },
  });
  await render(Page, load);
  await button('home_video_events').click();
  await button('home_video_concerts').click();
  await settle();
  const weaker = button('home_video_include_weaker_matches');
  const card = page.getByRole('button', { name: /^(?!options).*Recital\.mov/ });
  await expect.element(card).not.toBeInTheDocument();
  await button('home_video_play_all').click();
  await expect.element(button('next')).toBeDisabled();
  await button('close').click();
  await weaker.click();
  await settle();
  await expect.element(card).toBeInTheDocument();
  await weaker.click();
  await settle();
  await expect.element(card).not.toBeInTheDocument();
  await button('create_album').click();
  await button('save').click();
  await settle();
  expect(api.createAlbum).toHaveBeenCalledWith(
    expect.objectContaining({ body: { albumName: 'home_video_concerts', assetIds: [movie.id] } }),
  );
  await button('search').click();
  await page.getByRole('searchbox').fill('dance');
  await button('home_video_submit').click();
  await settle();
  await expect.element(weaker).not.toBeInTheDocument();
  await expect.element(card).toBeInTheDocument();
});

test('shows only strong event matches, combines exact holiday dates and excludes nearby dates', async ({
  render,
  api,
  data,
  settle,
}) => {
  const recorded = factory.asset({
    ...movie,
    id: crypto.randomUUID(),
    originalFileName: 'Turkey.mov',
    localDateTime: '2024-11-28T23:55:02.000Z',
  });
  api.on({
    getTimeBuckets: () => ({
      json: [
        { timeBucket: '2024-11-28', count: 2 },
        { timeBucket: '2024-11-29', count: 1 },
      ],
    }),
    searchSmart: ({ body }) => {
      const json = data.searchAssets(body);
      json.assets.items = [];
      return { json };
    },
    searchAssets: ({ body }) => {
      const json = data.searchAssets(body);
      json.assets.items = [recorded, movie];
      return { json };
    },
  });
  await render(Page, load);
  await settle();
  await expect.element(button('home_video_concerts')).not.toBeInTheDocument();
  await button('home_video_events').click();
  await settle();
  expect(api.searchSmart.calls.at(-1)?.body).toMatchObject({ maxDistance: 0.94 });
  await expect.element(page.getByText('no_results')).toBeInTheDocument();
  await button('home_video_holidays').click();
  await settle();
  expect(api.searchSmart.calls.at(-1)?.body).toMatchObject({ maxDistance: 0.935 });
  await expect.element(page.getByRole('button', { name: /^(?!options).*Turkey\.mov/ })).toBeInTheDocument();
  await expect.element(page.getByRole('button', { name: /^(?!options).*Graduation\.mov/ })).not.toBeInTheDocument();
  await button('home_video_recitals').click();
  await settle();
  expect(api.searchSmart.calls.at(-1)?.body).toMatchObject({ maxDistance: 0.89 });
  await button('timeline').click();
  await settle();
  const bar = page.getByRole('button', { name: /2 videos/ });
  await bar.click();
  await settle();
  await expect.element(bar).toHaveAttribute('aria-pressed', 'true');
  await expect.element(page.getByRole('button', { name: /^(?!options).*Turkey\.mov/ })).toBeInTheDocument();
  await expect.element(page.getByRole('button', { name: /^(?!options).*Graduation\.mov/ })).not.toBeInTheDocument();
  await button('next').click();
  await settle();
  await expect.element(page.getByText('no_results')).toBeInTheDocument();
});

test('Home videos streams a muted preview without an index and cleans up on leave', async ({ render, settle }) => {
  await render(Page, load);
  await settle();
  const card = page.getByRole('button', { name: /^(?!options).*Graduation\.mov/ });
  await card.hover();
  const preview = card.element().querySelector('video')!;
  expect(preview.muted).toBe(true);
  expect(preview.src).toContain('/assets/' + movie.id + '/video/playback');
  await button('timeline').hover();
  expect(preview.isConnected).toBe(false);
  expect(preview.getAttribute('src')).toBeNull();
});

test('uses all selected people together', async ({ render, data, settle, api }) => {
  const people = [factory.person({ name: 'Ann' }), factory.person({ name: 'Ben' })];
  data.addPeople(people);
  await render(Page, load);
  await button('people').click();
  await button('select_people').click();
  await button('Ann').click();
  await button('Ben').click();
  await button('done (2)').click();
  await expect.element(button('date')).not.toBeInTheDocument();
  await settle();
  expect(api.searchAssets.calls.at(-1)).toEqual(
    expect.objectContaining({
      body: expect.objectContaining({
        filter: expect.objectContaining({
          personIds: { all: people.map(({ id }) => id) },
        }),
      }),
    }),
  );
});

test('the date form filters Timeline by recording year', async ({ render, settle, api }) => {
  await render(Page, load);
  await button('timeline').click();
  await button('date').click();
  await page.getByRole('spinbutton', { name: 'year' }).fill('2024');
  await button('done').click();
  await settle();
  expect(api.searchAssets.calls.at(-1)?.body.filter?.takenAt).toEqual({
    gte: '2024-01-01T00:00:00.000Z',
    lt: '2025-01-01T00:00:00.000Z',
  });
});

test('finds speech by time, opens playback and returns focus to the match', async ({ render, settle }) => {
  const original = fetch;
  const speech = vi.fn(() =>
    Response.json({ items: [{ id: movie.id, name: 'Graduation.mov', startMs: 2200, text: 'Welcome home' }] }),
  );
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (path.endsWith('/home-videos/status')) {
      return Response.json({ version: 1 });
    }
    if (path.endsWith('/home-videos/speech')) {
      return speech();
    }
    if (path.endsWith('/home-videos/words')) {
      return Response.json([]);
    }
    if (path.includes('/home-videos/')) {
      return new Response(null, { status: 404 });
    }
    return original(input, init);
  });
  await render(Page, load);
  await settle();
  await button('search').click();
  await userEvent.selectOptions(page.getByRole('combobox', { name: 'home_video_search_in' }), 'speech');
  await page.getByRole('searchbox').fill('welcome');
  await button('home_video_submit').click();
  await settle();
  expect(speech).toHaveBeenCalledOnce();
  const match = page.getByRole('button', { name: /0:02.*Welcome home/ });
  await match.click();
  await expect.element(button('close')).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(match).toHaveFocus();
});

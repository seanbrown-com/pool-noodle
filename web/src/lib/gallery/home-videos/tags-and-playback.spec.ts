import VideoTags from '#lib/gallery/home-videos/VideoTags.svelte';
import { playbackQueue } from '#lib/gallery/home-videos/catalog.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';

const user = factory.user();
const id = 'asset-id';
const snow = factory.tag({ name: 'snow', value: 'snow', ownerId: user.id });
const field = () => page.getByRole('combobox');
const save = () => page.getByRole('button', { name: 'save_tags' });
const options = () => page.getByRole('option');
const pill = () => page.getByTestId('tag-pill-label');

test('no suggestions on open or focus, then prefix matches and Save persists the uncommitted text', async ({
  api,
  settle,
}) => {
  authManager.setUser(user);
  let assigned = false;
  api.on({
    getAllTags: () => ({ json: [snow, factory.tag({ name: 'Rain', value: 'Rain', ownerId: user.id })] }),
    queryTagsForAssets: () => ({ json: assigned ? [{ tagId: snow.id, assetIds: [id] }] : [] }),
    bulkTagAssets: () => {
      assigned = true;
      return { json: { count: 1 } };
    },
    bulkUntagAssets: () => {
      assigned = false;
      return { json: { count: 1 } };
    },
  });
  const onClose = vi.fn();
  const editor = await render(VideoTags, { id, onClose });
  await settle();
  expect(options().elements()).toHaveLength(0);
  await field().click();
  expect(options().elements()).toHaveLength(0);
  await field().fill('s');
  await expect.element(options()).toHaveTextContent('snow');
  await field().fill('Snow');
  await save().click();
  await settle();
  expect(api.bulkTagAssets).toHaveBeenCalledWith({ body: { assetIds: [id], tagIds: [snow.id] } });
  expect(api.upsertTags).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith(true));
  await editor.unmount();
  await render(VideoTags, { id, onClose });
  await settle();
  await expect.element(pill()).toHaveTextContent('snow');
  expect(options().elements()).toHaveLength(0);
  await page.getByTestId('tag-pill-remove-button').click();
  await save().click();
  await settle();
  expect(api.bulkUntagAssets).toHaveBeenCalledWith({ body: { assetIds: [id], tagIds: [snow.id] } });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
});

test('new and suggested tags are staged until Save, skipped writes keep the editor open', async ({ api, settle }) => {
  authManager.setUser(user);
  const ski = factory.tag({ name: 'Ski', value: 'Ski' });
  api.on({
    getAllTags: () => ({ json: [snow] }),
    queryTagsForAssets: () => ({ json: [] }),
    upsertTags: () => ({ json: [ski] }),
    bulkTagAssets: () => ({ json: { count: 0, skippedTagIds: [ski.id] } }),
  });
  const onClose = vi.fn();
  await render(VideoTags, { id, onClose });
  await settle();
  await field().fill('s');
  await options().click();
  await expect.element(pill()).toHaveTextContent('snow');
  await field().fill('Ski');
  await userEvent.keyboard('{Enter}');
  expect(pill().elements()).toHaveLength(2);
  expect(api.upsertTags).not.toHaveBeenCalled();
  await save().click();
  await settle();
  expect(api.upsertTags).toHaveBeenCalledWith({ body: { tags: ['Ski'] } });
  expect(api.bulkTagAssets).toHaveBeenCalledWith({ body: { assetIds: [id], tagIds: [snow.id, ski.id] } });
  await expect.element(page.getByRole('alert')).toHaveTextContent('errors.failed_to_tag_assets');
  expect(onClose).not.toHaveBeenCalled();
});

test('shuffle uses only the current results, each video once, with its first matching cue', () => {
  const rows = [
    { id: 'b', name: 'B', startMs: 25 },
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B', startMs: 50 },
  ];
  const original = structuredClone(rows);
  const queue = playbackQueue(rows, true);
  expect(queue).toHaveLength(2);
  expect(queue).toEqual(expect.arrayContaining(original.slice(0, 2)));
  expect(rows).toEqual(original);
  const normal = playbackQueue(rows, false);
  rows.push({ id: 'd', name: 'D' });
  expect(normal).toEqual(original);
  expect(queue).toHaveLength(2);
  expect(playbackQueue([], true)).toEqual([]);
  expect(playbackQueue([original[0]], true)).toEqual([original[0]]);
});

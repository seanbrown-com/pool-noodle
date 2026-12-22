import { datedFilename, loadTitles } from '#lib/gallery/home-videos/titles.ts';
import { test } from '#test/unit/fixtures.ts';
import { expect, vi } from 'vitest';

test('titles use bounded batches, preserving the original name and local date', async () => {
  const ids = Array.from({ length: 41 }, (_, i) => String(i));
  const first = { id: '0', title: 'Swimming', name: 'IMG_0420.MOV', date: '2019-07-04' };
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json([first, { ...first, id: 'unrelated' }]))
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal('fetch', request);
  const titles = await loadTitles([...ids, '0'], new AbortController().signal);
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.parse(request.mock.calls[0][1].body).ids).toEqual(ids.slice(0, 40));
  expect(JSON.parse(request.mock.calls[1][1].body).ids).toEqual(['40']);
  expect(titles).toEqual({ 0: first });
  expect(datedFilename(first.name, first.date)).toBe('(IMG_0420.MOV) 2019-07-04');
  expect(datedFilename(first.name)).toBe('(IMG_0420.MOV)');
});

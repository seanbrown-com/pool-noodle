import Captions from '#lib/gallery/home-videos/Captions.svelte';
import Poster from '#lib/gallery/home-videos/Poster.svelte';
import { detectIndex, fetchMedia, previewSource, thumbnailSource } from '#lib/gallery/home-videos/media.ts';
import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { Route } from '#lib/route.ts';
import { factory } from '#test/unit/factories.ts';
import { test } from '#test/unit/fixtures.ts';
import { tick } from 'svelte';
import { expect, onTestFinished, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';

const id = 'fa33b201-a7e1-4321-8552-ff9c0d584e66';
const url = `/api/assets/${id}/video/playback?c=123`;

test.afterEach(() => sessionStorage.removeItem('gallery-home-videos'));

test('a broken thumbnail tries the preview and indexed poster before showing an unavailable state', async () => {
  // Keep lazy loading out of the test so each failure can be triggered individually.
  const target = document.createElement('div');
  target.hidden = true;
  document.body.append(target);
  onTestFinished(() => target.remove());
  await render(Poster, { target, props: { id } });
  for (const source of ['size=thumbnail', 'size=preview', `/home-videos/${id}/poster`]) {
    const image = target.querySelector('img');
    expect(image?.src).toContain(source);
    image?.dispatchEvent(new Event('error'));
    await tick();
  }
  expect(target.querySelector('img')).toBeNull();
  expect(target.textContent).toContain('errors.failed_to_load_asset');
});

test('a video imported before metadata extraction recovers in place when a thumbnail arrives', async () => {
  const target = document.createElement('div');
  target.hidden = true;
  document.body.append(target);
  onTestFinished(() => target.remove());
  const view = await render(Poster, { target, props: { id, thumbhash: null, duration: null } });
  for (let i = 0; i < 3; i++) {
    target.querySelector('img')!.dispatchEvent(new Event('error'));
    await tick();
  }
  expect(target.textContent).toContain('home_video_no_preview');
  await view.rerender({ id, thumbhash: null, duration: null, titled: true });
  expect(target.querySelector('img')?.src).toContain(`/home-videos/${id}/poster`);
  await view.rerender({ id, thumbhash: 'ready', duration: 30_000, titled: true });
  const url = new URL(target.querySelector('img')!.src);
  expect(url.searchParams.get('size')).toBe('thumbnail');
  expect(url.searchParams.get('c')).toBe('ready');
});

test('a direct viewer can turn captions on and off and follows native track changes', async ({ settle }) => {
  authManager.setUser(factory.user());
  authManager.setPreferences(factory.preferences());
  const video = document.createElement('video');
  const request = vi
    .fn()
    .mockResolvedValue(
      new Response('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello\n\n', { headers: { 'Content-Type': 'text/vtt' } }),
    );
  vi.stubGlobal('fetch', request);
  await render(Captions, { id, video });
  await settle();
  const button = page.getByRole('button', { name: 'media_chrome.captions' });
  await expect.element(button).toHaveAttribute('aria-pressed', 'false');
  expect(request.mock.calls[0][0]).toContain(`/home-videos/${id}/captions`);
  await button.click();
  expect(video.textTracks[0].mode).toBe('showing');
  await button.click();
  expect(video.textTracks[0].mode).toBe('disabled');
  video.textTracks[0].mode = 'showing';
  await expect.element(button).toHaveAttribute('aria-pressed', 'true');
});

test('uses normal playback without a companion', async ({ router }) => {
  await router.goto(Route.homeVideos());
  const request = vi.fn().mockResolvedValue(Response.json({ version: 1 }));
  vi.stubGlobal('fetch', request);
  const video = document.createElement('video');
  const detach = thumbnailSource(url)(video);
  expect(video.src).toContain(url);
  expect(request).not.toHaveBeenCalled();
  detach?.();
});

test('uses the indexed clip on hover, releases it on exit and falls back on a missing clip', async ({ router }) => {
  await router.goto(Route.homeVideos());
  authManager.setUser(factory.user());
  authManager.setPreferences(factory.preferences());
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ version: 1 }))
    .mockResolvedValueOnce(new Response('clip', { headers: { 'Content-Type': 'video/mp4' } }))
    .mockResolvedValue(new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', request);
  expect(await detectIndex(new AbortController().signal)).toBe(true);
  const video = document.createElement('video');
  // Observe the source assignments without decoding the synthetic bytes.
  const setSource = vi.spyOn(video, 'src', 'set').mockImplementation(() => {});
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  const detach = thumbnailSource(url)(video);
  expect(authManager.authenticated).toBe(true);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(setSource).toHaveBeenCalledWith(expect.stringMatching(/^blob:/)));
  expect(request.mock.calls[1][0]).toContain(`/home-videos/${id}/preview`);
  const blobUrl = setSource.mock.calls[0][0];
  video.dispatchEvent(new Event('error'));
  expect(setSource).toHaveBeenLastCalledWith(url);
  detach?.();
  expect(revoke).toHaveBeenCalledWith(blobUrl);
  const second = document.createElement('video');
  const cleanup = previewSource(id, url)(second);
  await vi.waitFor(() => expect(second.src).toContain(url));
  cleanup?.();
  expect(await fetchMedia(id, 'captions', new AbortController().signal)).toBeUndefined();
});

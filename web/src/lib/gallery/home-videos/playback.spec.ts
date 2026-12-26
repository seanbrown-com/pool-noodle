import { moviePlayer, playbackSources } from '#lib/gallery/home-videos/playback.ts';
import { expect, test, vi } from 'vitest';

// Make the failure deterministic without a network request or Chromium codec assumptions.
vi.mock('hls.js', () => ({ default: { isSupported: () => false } }));

const movie = { id: 'fa33b201-a7e1-4321-8552-ff9c0d584e66', name: 'video.mov' };

test('only known unedited originals can use adaptive streaming', () => {
  expect(playbackSources({ ...movie, isEdited: false }, true)).toEqual(['original', 'adaptive', 'playback']);
  expect(playbackSources({ ...movie, isEdited: false }, false)).toEqual(['playback']);
  expect(playbackSources({ ...movie, isEdited: true }, true)).toEqual(['playback']);
  expect(playbackSources(movie, true)).toEqual(['playback']);
});

test('direct playback preserves speech offsets and cancels pending work when the player closes', () => {
  const video = document.createElement('video');
  const failed = vi.fn();
  const close = moviePlayer({ ...movie, isEdited: false, startMs: 4500 }, true, failed)(video);
  expect(video.src).toContain('/original');
  video.dispatchEvent(new Event('loadedmetadata'));
  expect(video.currentTime).toBe(4.5);
  close?.();
  video.dispatchEvent(new Event('error'));
  expect(video.hasAttribute('src')).toBe(false);
  expect(failed).not.toHaveBeenCalled();
});

test('an unavailable adaptive stream falls back once and restores the movie position', async () => {
  const video = document.createElement('video');
  vi.spyOn(video, 'play').mockResolvedValue();
  vi.spyOn(video, 'canPlayType').mockReturnValue('');
  Object.defineProperty(video, 'src', { value: '', writable: true });
  const failed = vi.fn();
  const close = moviePlayer({ ...movie, isEdited: false }, true, failed)(video);
  try {
    video.currentTime = 23;
    video.dispatchEvent(new Event('error'));
    await vi.waitFor(() => expect(video.src).toContain('/video/playback'), { timeout: 5000 });
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(video.currentTime).toBe(23);
    video.dispatchEvent(new Event('error'));
    expect(failed).toHaveBeenCalledOnce();
  } finally {
    close?.();
  }
});

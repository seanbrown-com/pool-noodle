import { authManager } from '#lib/managers/auth-manager.svelte.ts';
import { createUrl } from '#lib/utils.ts';
import type { Attachment } from 'svelte/attachments';

// Only thumbnail previews need prior discovery. A full player can open directly from any route.
const flag = 'gallery-home-videos';
export const detectIndex = async (signal: AbortSignal) => {
  try {
    const response = await fetch(createUrl('/home-videos/status'), { signal });
    const status = response.ok ? await response.json() : undefined;
    if (status?.version === 1 && !signal.aborted) {
      sessionStorage.setItem(flag, authManager.user.id);
      return true;
    }
  } catch {
    // An older server, or no companion.
  }
  if (!signal.aborted) {
    sessionStorage.removeItem(flag);
  }
  return false;
};

const available = () =>
  !authManager.isSharedLink && authManager.authenticated && sessionStorage.getItem(flag) === authManager.user.id;

export const fetchMedia = async (id: string, kind: 'preview' | 'captions', signal: AbortSignal) => {
  if (authManager.isSharedLink || !authManager.authenticated || (kind === 'preview' && !available())) {
    return;
  }
  try {
    const response = await fetch(createUrl(`/home-videos/${id}/${kind}`), { signal });
    if (
      response.ok &&
      response.headers.get('content-type')?.startsWith(kind === 'preview' ? 'video/mp4' : 'text/vtt')
    ) {
      return await response.blob();
    }
  } catch {
    // Hover ended, the service is offline or this asset has no derivative.
  }
};

// All grids can stream the playback URL while the preview worker catches up.
// Keep the fallback on the media element so it uses byte ranges instead of fetching a full movie.
export const previewSource =
  (id: string, fallback?: string): Attachment<HTMLVideoElement> =>
  (video) => {
    const controller = new AbortController();
    let url: string | undefined;
    const start = (src: string) => {
      video.muted = true;
      video.setAttribute('playsinline', '');
      video.src = src;
      if (video.isConnected)
        void video.play().catch(() => {
          /* The browser may block autoplay. */
        });
    };
    const restore = () => {
      if (fallback && video.src !== new URL(fallback, location.href).href) {
        start(fallback);
      }
    };
    const play = async () => {
      const clip = await fetchMedia(id, 'preview', controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      if (!clip) {
        restore();
        return;
      }
      url = URL.createObjectURL(clip);
      video.addEventListener('error', restore, { once: true });
      start(url);
    };
    if (id && available()) {
      void play();
    } else {
      restore();
    }
    return () => {
      controller.abort();
      video.removeEventListener('error', restore);
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (url) {
        URL.revokeObjectURL(url);
      }
    };
  };

export const thumbnailSource = (url: string) =>
  previewSource(/\/assets\/([\da-f-]+)\/video\/playback/i.exec(url)?.[1] ?? '', url);

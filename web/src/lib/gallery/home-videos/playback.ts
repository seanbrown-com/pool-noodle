import type { Movie } from '#lib/gallery/home-videos/catalog.ts';
import { getAssetHlsSessionUrl, getAssetHlsUrl, getAssetMediaUrl, getAssetPlaybackUrl } from '#lib/utils.ts';
import type Hls from 'hls.js';
import type { Attachment } from 'svelte/attachments';

export function playbackSources(movie: Movie, streaming: boolean) {
  // HLS reads the untrimmed original. Older index responses do not report edit state.
  return streaming && movie.isEdited === false
    ? (['original', 'adaptive', 'playback'] as const)
    : (['playback'] as const);
}

export const moviePlayer =
  (movie: Movie, streaming: boolean, failed: () => void): Attachment<HTMLVideoElement> =>
  (video) => {
    const { id } = movie;
    const sources = playbackSources(movie, streaming);
    let index = 0;
    let position = (movie.startMs ?? 0) / 1000;
    let hls: Hls | undefined;
    let session: string | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let listeners = new AbortController();
    let playing = true;

    const cancel = () => clearTimeout(timeout);
    const release = () => {
      listeners.abort();
      cancel();
      hls?.destroy();
      hls = undefined;
      if (session) {
        void fetch(getAssetHlsSessionUrl(id, session), { method: 'DELETE', keepalive: true }).catch(() => {});
        session = undefined;
      }
    };

    const start = async () => {
      listeners = new AbortController();
      const { signal } = listeners;
      const source = sources[index];
      const next = () => {
        if (signal.aborted) return;
        if (video.currentTime > 0) position = video.currentTime;
        release();
        video.removeAttribute('src');
        video.load();
        if (++index < sources.length) {
          void start();
        } else {
          failed();
        }
      };
      const wait = () => {
        cancel();
        if (source !== 'playback' && playing) {
          timeout = setTimeout(next, source === 'original' ? 8000 : 30_000);
        }
      };
      video.addEventListener('error', next, { signal });
      video.addEventListener('waiting', wait, { signal });
      video.addEventListener('playing', cancel, { signal });
      video.addEventListener('ended', cancel, { signal });
      video.addEventListener(
        'play',
        () => {
          playing = true;
          if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) wait();
        },
        { signal },
      );
      video.addEventListener(
        'pause',
        () => {
          if (!video.error) {
            playing = false;
            cancel();
          }
        },
        { signal },
      );
      video.addEventListener(
        'loadedmetadata',
        () => {
          // Some browsers accept the MOV audio track and silently discard HEVC.
          if (source === 'original' && video.videoWidth === 0 && video.readyState >= HTMLMediaElement.HAVE_METADATA) {
            next();
            return;
          }
          if (position > 0) video.currentTime = position;
        },
        { signal, once: true },
      );
      wait();

      try {
        if (source === 'adaptive') {
          const url = getAssetHlsUrl(id);
          const { default: Hls } = await import('hls.js');
          if (signal.aborted) return;
          if (Hls.isSupported()) {
            const stream = new Hls({ startPosition: position, maxBufferLength: 30 });
            hls = stream;
            stream.on(Hls.Events.LEVEL_LOADING, (_, data) => {
              session = /\/video\/stream\/([\da-f-]{36})\//i.exec(data.url)?.[1];
            });
            stream.on(Hls.Events.ERROR, (_, data) => {
              if (data.fatal) next();
            });
            stream.loadSource(url);
            stream.attachMedia(video);
          } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            video.src = url;
          } else {
            next();
            return;
          }
        } else {
          video.src = source === 'original' ? getAssetMediaUrl({ id, size: 'original' }) : getAssetPlaybackUrl({ id });
        }
        if (playing && !signal.aborted) {
          void video.play().catch((error) => {
            if (signal.aborted) return;
            if (error.name === 'NotAllowedError') cancel();
            else if (error.name !== 'AbortError') next();
          });
        }
      } catch {
        next();
      }
    };
    void start();
    return () => {
      release();
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  };

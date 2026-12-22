<script lang="ts">
  import { fetchMedia } from '#lib/gallery/home-videos/media.ts';
  import { Icon } from '@immich/ui';
  import { mdiClosedCaption, mdiClosedCaptionOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let { id, video, enabled = $bindable(false) }: { id: string; video?: HTMLVideoElement; enabled?: boolean } = $props();
  let track = $state<HTMLTrackElement>();
  $effect(() => {
    const target = video;
    if (!target || !id) {
      return;
    }
    const controller = new AbortController();
    const element = document.createElement('track');
    element.kind = 'captions';
    element.label = $t('media_chrome.captions');
    // The browser's own fullscreen / mobile track menu can also change the selected track.
    const sync = () => {
      if (element.parentElement === target) {
        enabled = element.track.mode === 'showing';
      }
    };
    void fetchMedia(id, 'captions', controller.signal).then((blob) => {
      if (!blob || controller.signal.aborted) {
        return;
      }
      element.src = URL.createObjectURL(blob);
      target.append(element);
      track = element;
      target.textTracks.addEventListener('change', sync, { signal: controller.signal });
    });
    return () => {
      controller.abort();
      element.remove();
      if (element.src) {
        URL.revokeObjectURL(element.src);
      }
      track = undefined;
    };
  });
  $effect(() => {
    if (track) {
      track.track.mode = enabled ? 'showing' : 'disabled';
    }
  });
</script>

{#if track}
  <button
    type="button"
    class="rounded-full p-2"
    aria-label={$t('media_chrome.captions')}
    title={$t('media_chrome.captions')}
    aria-pressed={enabled}
    onclick={() => (enabled = !enabled)}
  >
    <Icon icon={enabled ? mdiClosedCaption : mdiClosedCaptionOutline} size="24" />
  </button>
{/if}

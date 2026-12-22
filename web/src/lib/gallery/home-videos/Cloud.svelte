<script lang="ts">
  import type { CloudLayout, Term } from '#lib/gallery/home-videos/cloud.ts';
  import { t } from 'svelte-i18n';

  let {
    layout,
    tags,
    choose,
  }: {
    layout: CloudLayout | null | undefined;
    tags: boolean;
    choose: (term: Term) => void;
  } = $props();
  const colors = ['#063660', '#0272b7', '#0d598f', '#0482ad', '#154978', '#196cb5'];
</script>

<section class="cloud" aria-label={tags ? $t('home_video_tag_cloud') : $t('home_video_word_cloud')}>
  {#if layout === undefined}
    <p role="status">{$t('loading')}</p>
  {:else if layout === null}
    <p role="alert">{$t('loading_search_results_failed')}</p>
  {:else if layout.items.length === 0}
    <p role="status">{tags ? $t('home_video_no_tags') : $t('home_video_no_words')}</p>
  {:else}
    <div class="canvas" style:aspect-ratio={layout.width + ' / ' + layout.height}>
      {#each layout.items as term, i (term.href)}
        <a
          href={term.href}
          title={term.label + ' · ' + term.count}
          aria-label={term.label + ' (' + term.count + ')'}
          style:left={((term.x + term.w / 2) / layout.width) * 100 + '%'}
          style:top={((term.y + term.h / 2) / layout.height) * 100 + '%'}
          style:font-size={(term.font / layout.width) * 100 + 'cqw'}
          style:color={colors[i % colors.length]}
          style:transform={'translate(-50%, -50%) rotate(' + (term.rotate ? -90 : 0) + 'deg)'}
          onclick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            choose(term);
          }}
        >
          {term.label}
        </a>
      {/each}
    </div>
  {/if}
</section>

<style>
  .cloud {
    padding: 1.6%;
    border-radius: 1em;
    background: #f6fbff;
    color: #123d65;
    max-width: 92rem;
    margin: 0 auto;
  }
  p {
    padding: 1.2em;
    text-align: center;
  }
  .canvas {
    container-type: inline-size;
    position: relative;
  }
  a {
    position: absolute;
    font-family: Arial, sans-serif;
    font-weight: 900;
    line-height: 1;
    text-decoration: none;
    white-space: pre;
  }
  a:hover,
  a:focus-visible {
    background: #ffe2b6;
    border-radius: 0.09em;
    outline: 2px solid #e97821;
    z-index: 1;
  }
</style>

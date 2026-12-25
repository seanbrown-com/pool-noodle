<script lang="ts">
  import Poster from '#lib/gallery/home-videos/Poster.svelte';
  import type { Movie } from '#lib/gallery/home-videos/catalog.ts';
  import { sections, type Section } from '#lib/gallery/home-videos/navigation.ts';
  import { Icon } from '@immich/ui';
  import { mdiPlay } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let {
    movies,
    title,
    play,
    open,
  }: { movies: Movie[]; title?: string; play: () => void; open: (section: Section) => void } = $props();
  const shortcuts: Section[] = ['recent', 'seasonal', 'events', 'favorites', 'people', 'albums'];
</script>

<h2>{$t('home_video_tonight')}</h2>
<div class="board">
  {#if movies.length > 0}
    <button type="button" class="feature" onclick={play}>
      <Poster id={movies[0].id} thumbhash={movies[0].thumbhash} duration={movies[0].duration} titled={!!title} />
      <span><Icon icon={mdiPlay} size="32" />{title || $t('home_video_play_all')}</span>
    </button>
  {/if}
  {#each shortcuts as key (key)}
    <button
      type="button"
      onclick={() => open(key)}
      aria-label={$t('home_video_tonight') + ' · ' + $t(sections[key][1])}
    >
      <Icon icon={sections[key][0]} size="28" />
      <span>{$t(sections[key][1])}</span>
    </button>
  {/each}
</div>

<style>
  h2 {
    font-size: 1.55em;
    font-weight: 650;
    margin-bottom: 0.55em;
  }
  .board {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 0.7em;
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1em;
    background: linear-gradient(125deg, #28485a, #172432);
    color: #b5ede5;
    padding: 1em;
    border-radius: 1em;
    text-align: start;
    position: relative;
    overflow: hidden;
    cursor: pointer;
    transition: transform 0.16s;
  }
  button:nth-child(3n) {
    background: linear-gradient(120deg, #463d66, #202536);
    color: #e3ceff;
  }
  button:nth-child(3n + 1) {
    background: linear-gradient(120deg, #335452, #172632);
  }
  button:hover,
  button:focus-visible {
    transform: translateY(-2px);
    box-shadow: 0 0 0 2px currentColor;
  }
  span {
    font-weight: 620;
    color: white;
    overflow-wrap: anywhere;
  }
  .feature {
    grid-column: span 2;
    grid-row: span 2;
    justify-content: end;
    min-height: 12em;
    isolation: isolate;
  }
  .feature:after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(transparent 25%, #061323ee);
  }
  .feature span {
    display: flex;
    align-items: center;
    gap: 0.4em;
    font-size: 1.3em;
    z-index: 1;
  }
  @media (max-width: 1050px) {
    .board {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .feature {
      grid-column: span 3;
    }
  }
  @media (max-width: 650px) {
    .board {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .feature {
      grid-column: span 2;
    }
    button {
      padding: 0.85em;
      gap: 0.5em;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    button {
      transition: none;
    }
  }
</style>

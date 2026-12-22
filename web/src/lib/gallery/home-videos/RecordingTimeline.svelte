<script lang="ts">
  import type { Day } from '#lib/gallery/home-videos/events.ts';
  import { Icon } from '@immich/ui';
  import { mdiChevronLeft, mdiChevronRight } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let {
    days,
    selected,
    year,
    choose,
  }: { days: Day[]; selected?: string; year?: number; choose: (date?: string, year?: number) => void } = $props();
  let peek = $state<string>();
  let rail: HTMLDivElement;
  const years = $derived([...new Set(days.map((d) => d.date.slice(0, 4)))]);
  const focusYear = $derived(year?.toString() ?? selected?.slice(0, 4));
  // Limit the number of focusable elements for multi-decade collections.
  const windowYear = $derived(year?.toString() ?? (days.length > 200 ? (focusYear ?? years.at(-1)) : undefined));
  const visible = $derived(windowYear ? days.filter((d) => d.date.startsWith(windowYear!)) : days);
  const max = $derived(Math.max(1, ...visible.map((d) => d.count)));
  const index = $derived(days.findIndex((d) => d.date === selected));
  const active = $derived(visible.find((d) => d.date === (peek ?? selected)));
  const total = $derived(visible.reduce((sum, d) => sum + d.count, 0));
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const label = (day: Day) => dateLabel.format(new Date(day.date)) + ' · ' + day.count + ' ' + $t('videos');
  $effect(() => {
    const date = selected;
    if (rail && visible.length > 0) {
      const target = date ? rail.querySelector('[aria-pressed="true"]') : rail.lastElementChild;
      if (target instanceof HTMLElement)
        rail.scrollLeft = target.offsetLeft - (rail.clientWidth - target.clientWidth) / 2;
    }
  });
  const step = (direction: number) => {
    const target = index === -1 ? (direction > 0 ? visible[0] : visible.at(-1)) : days[index + direction];
    if (target) choose(target.date);
  };
</script>

<section aria-label={$t('timeline')}>
  <div class="tools">
    <select
      aria-label={$t('year')}
      value={windowYear ?? ''}
      onchange={(e) => choose(undefined, Number(e.currentTarget.value) || undefined)}
    >
      {#if days.length <= 200}<option value="">{$t('all')}</option>{/if}
      {#each years as y (y)}<option value={y}>{y}</option>{/each}
    </select>
    <span class="summary">
      {active
        ? label(active)
        : total + ' ' + $t('videos') + ' · ' + visible.length + ' ' + $t('home_video_recorded_days')}
    </span>
    {#if selected || year}<button type="button" onclick={() => choose()}>{$t('clear')}</button>{/if}
    <button type="button" aria-label={$t('previous')} disabled={index === 0} onclick={() => step(-1)}>
      <Icon icon={mdiChevronLeft} size="23" />
    </button>
    <button type="button" aria-label={$t('next')} disabled={index === days.length - 1} onclick={() => step(1)}>
      <Icon icon={mdiChevronRight} size="23" />
    </button>
  </div>
  <div class="rail" bind:this={rail}>
    {#each visible as day, i (day.date)}
      <button
        type="button"
        class="bar"
        class:start={!i || visible[i - 1].date.slice(0, 7) !== day.date.slice(0, 7)}
        aria-pressed={day.date === selected}
        title={label(day)}
        aria-label={label(day)}
        onmouseenter={() => (peek = day.date)}
        onmouseleave={() => (peek = undefined)}
        onfocus={() => (peek = day.date)}
        onblur={() => (peek = undefined)}
        onclick={() => {
          peek = undefined;
          choose(day.date === selected ? undefined : day.date);
        }}
      >
        <span style:height={Math.max(5, (day.count / max) * 100) + '%'}></span>
      </button>
    {/each}
  </div>
  {#if visible.length > 0}
    <div class="scale"><span>{visible[0].date}</span><span>{visible.at(-1)?.date}</span></div>
  {/if}
</section>

<style>
  section {
    padding: 0.75em 1em;
    background: #152333;
    border-radius: 1em;
    margin-bottom: 1.2em;
  }
  .tools,
  .scale,
  .rail {
    display: flex;
    align-items: center;
    gap: 0.45em;
  }
  .tools {
    flex-wrap: wrap;
  }
  .summary {
    flex: 1;
    font-size: 0.9em;
    font-weight: 550;
    min-width: 9em;
  }
  .tools button,
  select {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 2.2em;
    min-width: 2.2em;
    padding: 0 0.55em;
    border-radius: 0.55em;
    background: #283e53;
    color: inherit;
    cursor: pointer;
  }
  select {
    color-scheme: dark;
  }
  .tools button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .rail {
    overflow-x: auto;
    position: relative;
    gap: 0;
    scrollbar-width: thin;
    scrollbar-color: #52718b transparent;
    padding: 0.5em 0 0.3em;
  }
  .bar {
    background: none;
    border: none;
    padding: 0 2px;
    cursor: pointer;
    height: 3.8em;
    flex: 1 0 1.05em;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    outline-offset: -2px;
  }
  .bar.start {
    border-left: 1px solid #365064;
  }
  .bar span {
    display: block;
    min-height: 4px;
    width: 100%;
    max-width: 3em;
    background: #65b4d8;
    border-radius: 0.2em 0.2em 0 0;
  }
  .bar:is(:hover, :focus-visible, [aria-pressed='true']) {
    background: #284356;
  }
  .bar:is(:hover, :focus-visible, [aria-pressed='true']) span {
    background: #99f5de;
  }
  .scale {
    justify-content: space-between;
    font-size: 0.8em;
    color: #afc5d6;
    font-variant-numeric: tabular-nums;
  }
</style>

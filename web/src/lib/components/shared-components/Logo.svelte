<script lang="ts">
  type Props = {
    variant?: 'icon' | 'inline' | 'stacked';
    size?: 'tiny' | 'small' | 'medium' | 'large' | 'giant';
    transparent?: boolean;
    class?: string;
  };

  const { variant = 'icon', size = 'medium', class: className }: Props = $props();

  const sizeClasses: Record<string, string> = {
    tiny: 'h-8',
    small: 'h-10',
    medium: 'h-12',
    large: 'h-16',
    giant: 'h-24',
  };

  const name = 'PoolNoodle';
  const src = '/poolnoodle.png';
  const classes = $derived([sizeClasses[size], className].filter(Boolean).join(' '));
</script>

{#if variant === 'icon'}
  <img {src} class="aspect-square {classes}" alt="{name} logo" />
{:else}
  <span
    class="inline-flex items-center justify-center gap-2 align-middle font-bold tracking-tight text-immich-primary dark:text-immich-dark-primary {classes}"
    class:flex-col={variant === 'stacked'}
  >
    <img {src} class="aspect-square min-h-0 h-full" alt="" />
    <span dir="ltr" class="text-xl leading-none whitespace-nowrap">{name}</span>
  </span>
{/if}

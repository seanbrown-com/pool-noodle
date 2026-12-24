<script lang="ts">
  import ButtonContextMenu from '#lib/components/shared-components/context-menu/ButtonContextMenu.svelte';
  import MenuOption from '#lib/components/shared-components/context-menu/MenuOption.svelte';
  import FolderAlbum from '#lib/gallery/home-videos/FolderAlbum.svelte';
  import type { TreeNode } from '#lib/utils/tree-utils.ts';
  import { Icon, modalManager } from '@immich/ui';
  import { mdiChevronRight, mdiDotsVertical, mdiFolder, mdiFolderOpen, mdiFolderPlusOutline } from '@mdi/js';
  import { t } from 'svelte-i18n';

  const {
    roots,
    trail,
    open,
    viewAlbum,
  }: {
    roots: TreeNode[];
    trail: TreeNode[];
    open: (path?: string) => void;
    viewAlbum: (id: string) => void;
  } = $props();
  const current = $derived(trail.at(-1));
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const children = $derived([...(current?.children ?? roots)].sort((a, b) => collator.compare(a.value, b.value)));
  const create = async (folder: TreeNode) => {
    const id = await modalManager.show(FolderAlbum, { folder });
    if (id) viewAlbum(id);
  };
</script>

{#snippet menu(folder: TreeNode)}
  <ButtonContextMenu
    icon={mdiDotsVertical}
    title={$t('options') + ' · ' + folder.value}
    direction="left"
    size="medium"
    variant="ghost"
    color="secondary"
    buttonClass="text-white hover:bg-white/15"
    hideContent
  >
    <MenuOption icon={mdiFolderPlusOutline} text={$t('create_album')} onClick={() => void create(folder)} />
  </ButtonContextMenu>
{/snippet}

<div class="heading">
  <Icon icon={mdiFolderOpen} size="26" />
  <h2 tabindex="-1" data-folder-heading>{current?.value ?? $t('folders')}</h2>
  {#if current}{@render menu(current)}{/if}
</div>
{#if current}
  <nav aria-label={$t('folders')}>
    <button type="button" onclick={() => open()}>{$t('folders')}</button>
    {#each trail as step (step.path)}
      <Icon icon={mdiChevronRight} size="16" />
      {#if step.path === current.path}
        <span aria-current="page">{step.value}</span>
      {:else}
        <button type="button" onclick={() => open(step.path)}>{step.value}</button>
      {/if}
    {/each}
  </nav>
{/if}
<div class="folders">
  {#each children as child (child.path)}
    <div class="entry">
      <button type="button" class="open" title={child.value} aria-label={child.value} onclick={() => open(child.path)}>
        <Icon icon={mdiFolder} size="30" />
        <span>{child.value}</span>
      </button>
      {@render menu(child)}
    </div>
  {:else}
    {#if !current?.hasAssets}<p>{$t('empty_folder')}</p>{/if}
  {/each}
</div>

<style>
  .heading,
  .entry,
  nav,
  .open {
    display: flex;
    align-items: center;
    gap: 0.65em;
  }
  .heading {
    margin-bottom: 1em;
  }
  h2 {
    font-weight: 600;
    font-size: 1.22em;
    overflow-wrap: anywhere;
  }
  nav {
    flex-wrap: wrap;
    margin-bottom: 1em;
    gap: 0.45em;
    color: #b9cadd;
    font-size: 0.95em;
  }
  nav button,
  nav span {
    overflow-wrap: anywhere;
    max-width: 100%;
    padding: 0.25em 0;
  }
  nav button {
    color: #95e8d8;
    cursor: pointer;
  }
  nav button:hover {
    text-decoration: underline;
  }
  .folders {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 16em), 1fr));
    gap: 0.85em;
  }
  .entry {
    border-radius: 0.9em;
    background: #1a293b;
    box-shadow: inset 0 0 0 1px #304256;
    padding-inline-end: 0.45em;
  }
  .entry:hover,
  .entry:focus-within {
    background: #253c51;
  }
  .open {
    padding: 1.1em 0 1.1em 1em;
    flex: 1;
    min-width: 0;
    text-align: start;
    border-radius: 0.9em;
    cursor: pointer;
  }
  .open span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-weight: 550;
  }
  .heading :global(svg),
  .open :global(svg) {
    flex-shrink: 0;
    color: #95e8d8;
  }
</style>

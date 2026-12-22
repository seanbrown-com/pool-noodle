<script lang="ts">
  import TagPill from '#lib/components/shared-components/TagPill.svelte';
  import { authManager } from '#lib/managers/auth-manager.svelte.ts';
  import { createQuery, executeMutation } from '#lib/queries/client.ts';
  import {
    getAllTagsQuery,
    getTagsForAssetsQuery,
    updateAssetTagsMutation,
    upsertTagsMutation,
  } from '#lib/queries/tag.query.ts';
  import { queryTagsForAssets } from '@immich/sdk';
  import { FormModal, toastManager } from '@immich/ui';
  import { mdiTag } from '@mdi/js';
  import { t } from 'svelte-i18n';

  let { id, onClose }: { id: string; onClose: (updated?: boolean) => void } = $props();
  const tags = createQuery(getAllTagsQuery);
  const assignments = createQuery(() => getTagsForAssetsQuery([id]));
  const ready = $derived(tags.isSuccess && assignments.isSuccess);
  const assigned = $derived(
    new Set(assignments.data?.filter((item) => item.assetIds?.includes(id)).map((item) => item.tagId)),
  );
  const existing = $derived((tags.data ?? []).filter((tag) => assigned.has(tag.id)));
  const mine = $derived((tags.data ?? []).filter((tag) => !tag.ownerId || tag.ownerId === authManager.user.id));
  const key = (name: string) => name.trim().toLowerCase();
  const listId = $props.id();
  let draft = $state('');
  let added = $state<string[]>([]);
  let removed = $state<string[]>([]);
  let input: HTMLInputElement;
  let active = $state(-1);
  let open = $state(false);
  let saving = $state(false);
  let failed = $state(false);
  const retained = $derived(existing.filter((tag) => !removed.includes(tag.id)));
  const chosen = $derived(new Set([...retained.map((tag) => tag.value), ...added].map(key)));
  const term = $derived(key(draft));
  const suggestions = $derived(
    !open || !term
      ? []
      : mine
          .filter((tag) => key(tag.name).startsWith(term) || key(tag.value).startsWith(term))
          .filter((tag) => !chosen.has(key(tag.value)))
          .toSorted(
            (a, b) => Number(key(b.value) === term) - Number(key(a.value) === term) || a.value.localeCompare(b.value),
          )
          .slice(0, 6),
  );
  const pending = $derived(!!term && !chosen.has(term));

  function add(value: string) {
    const name = value.trim();
    const prior = existing.find((tag) => key(tag.value) === key(name));
    if (prior) removed = removed.filter((tagId) => tagId !== prior.id);
    else if (name && !chosen.has(key(name))) added = [...added, name];
    draft = '';
    active = -1;
    open = false;
    input.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    const n = suggestions.length;
    if (n && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      active = event.key === 'ArrowDown' ? (active + 1) % n : active <= 0 ? n - 1 : active - 1;
    } else if (event.key === 'Enter' && term) {
      event.preventDefault();
      add(suggestions[active]?.value ?? draft);
    } else if (event.key === 'Escape' && n) {
      event.preventDefault();
      event.stopPropagation();
      open = false;
    }
  }

  async function save() {
    if (!ready || saving) return;
    // The text in the input is part of Save, even without pressing Enter first.
    if (term) add(draft);
    const newNames: string[] = [];
    const tagIds: string[] = [];
    for (const name of added) {
      const match = mine.find((tag) => key(tag.value) === key(name));
      if (match) tagIds.push(match.id);
      else newNames.push(name);
    }
    saving = true;
    failed = false;
    try {
      if (newNames.length) {
        const created = await executeMutation(upsertTagsMutation, [{ tagUpsertDto: { tags: newNames } }]);
        if (!created || created.length !== newNames.length) throw new Error('Tag creation failed');
        tagIds.push(...created.map((tag) => tag.id));
      }
      if (!tagIds.length && !removed.length) return onClose(false);
      const assetIds = [id];
      const result = await executeMutation(updateAssetTagsMutation, [{ assetIds, tagIds, untagIds: removed }]);
      if (!result) throw new Error('Tag save failed');
      // Bulk tagging can skip a tag or an asset even on a successful HTTP response.
      const rows = await queryTagsForAssets({ tagsForAssetsDto: { assetIds } });
      const saved = new Set(rows.filter((item) => item.assetIds?.includes(id)).map((item) => item.tagId));
      if (tagIds.some((tagId) => !saved.has(tagId)) || removed.some((tagId) => saved.has(tagId))) {
        throw new Error('Tag assignment missing');
      }
      toastManager.primary($t(tagIds.length ? 'tagged_assets' : 'removed_tagged_assets', { values: { count: 1 } }));
      onClose(true);
    } catch {
      failed = true;
    } finally {
      saving = false;
    }
  }
</script>

<FormModal
  size="small"
  title={$t('tag_add_edit')}
  icon={mdiTag}
  {onClose}
  onSubmit={save}
  submitText={$t('save_tags')}
  disabled={!ready || saving || !(pending || added.length || removed.length)}
  onOpenAutoFocus={(event) => event.preventDefault()}
>
  <div class="flex flex-col gap-3 py-3">
    {#if failed || tags.isError || assignments.isError}
      <p role="alert">{$t('errors.failed_to_tag_assets')}</p>
    {/if}
    {#if retained.length || added.length}
      <section aria-label={$t('tags')} class="flex flex-wrap gap-2">
        {#each retained as tag (tag.id)}
          <TagPill
            label={tag.value}
            onRemove={() => {
              if (!saving) removed = [...removed, tag.id];
            }}
          />
        {/each}
        {#each added as name (name)}
          <TagPill
            label={name}
            onRemove={() => {
              if (!saving) added = added.filter((value) => value !== name);
            }}
          />
        {/each}
      </section>
    {/if}
    <div>
      <label for={listId + '-input'} class="mb-1 block text-sm">{$t('tag')}</label>
      <div class="flex gap-2">
        <input
          bind:this={input}
          id={listId + '-input'}
          type="text"
          role="combobox"
          autocomplete="off"
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          aria-controls={listId}
          aria-activedescendant={suggestions[active] ? listId + '-' + active : undefined}
          placeholder={$t('search_tags')}
          disabled={!ready || saving}
          bind:value={draft}
          oninput={() => {
            open = true;
            active = -1;
          }}
          onkeydown={handleKey}
          class="min-w-0 flex-1 rounded-lg border border-current/30 bg-transparent px-3 py-2 focus:outline-primary"
        />
        <button
          type="button"
          class="rounded-lg bg-primary/10 px-3 text-sm font-medium disabled:opacity-40"
          disabled={!pending || saving}
          onclick={() => add(draft)}
        >
          {$t('add_tag')}
        </button>
      </div>
      {#if suggestions.length}
        <div
          role="listbox"
          id={listId}
          aria-label={$t('tags')}
          class="mt-1 overflow-hidden rounded-lg border border-current/15"
        >
          {#each suggestions as tag, index (tag.id)}
            <button
              type="button"
              role="option"
              aria-selected={active === index}
              id={listId + '-' + index}
              tabindex="-1"
              class="block w-full truncate px-3 py-2 text-start text-sm hover:bg-primary/15 aria-selected:bg-primary/15"
              onmousedown={(event) => event.preventDefault()}
              onclick={() => add(tag.value)}
            >
              {tag.value}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>
</FormModal>

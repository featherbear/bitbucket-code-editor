<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { credential } from '$lib/auth/store';
  import { listWorkspaces, listRepositories } from '$lib/bitbucket/client';
  import type { Workspace, Repository } from '$lib/bitbucket/types';

  let workspaces = $state<Workspace[]>([]);
  let selected = $state<string | null>(null);
  let repos = $state<Repository[]>([]);
  let query = $state('');
  let loading = $state(false);
  let error = $state<string | null>(null);

  onMount(async () => {
    if (!$credential) {
      goto('/');
      return;
    }
    try {
      loading = true;
      workspaces = await listWorkspaces();
      if (workspaces.length === 1) await pick(workspaces[0].slug);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  });

  async function pick(slug: string) {
    selected = slug;
    loading = true;
    error = null;
    try {
      repos = await listRepositories(slug, query || undefined);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  async function search() {
    if (!selected) return;
    await pick(selected);
  }
</script>

<section class="max-w-5xl mx-auto w-full p-6 grid grid-cols-1 md:grid-cols-[260px_1fr] gap-6">
  <aside>
    <h2 class="font-semibold mb-2">Workspaces</h2>
    {#if loading && workspaces.length === 0}
      <p class="text-sm text-slate-500">Loading…</p>
    {:else if !loading && workspaces.length === 0 && !error}
      <div class="text-sm text-slate-600 space-y-2">
        <p>No workspaces returned.</p>
        <p class="text-xs">
          This usually means the token is missing the
          <code class="bg-slate-100 px-1 rounded">read:user:bitbucket</code> scope
          (required for <code class="bg-slate-100 px-1 rounded">/user/workspaces</code>).
          Re-create your API token with the prefilled link on the
          <a class="text-bbblue underline" href="/">connect page</a>.
        </p>
      </div>
    {/if}
    <ul class="space-y-1">
      {#each workspaces as w}
        <li>
          <button
            class="w-full text-left px-2 py-1 rounded hover:bg-slate-100 {selected === w.slug ? 'bg-slate-200 font-medium' : ''}"
            onclick={() => pick(w.slug)}
          >
            {w.name}
            <span class="text-xs text-slate-500 block">{w.slug}</span>
          </button>
        </li>
      {/each}
    </ul>
  </aside>

  <div>
    <div class="flex items-center gap-2 mb-3">
      <h2 class="font-semibold">Repositories</h2>
      {#if selected}
        <form class="ml-auto flex gap-2" onsubmit={(e) => { e.preventDefault(); search(); }}>
          <input
            class="border rounded px-2 py-1 text-sm"
            placeholder="Filter by name…"
            bind:value={query}
          />
          <button class="bg-bbblue text-white text-sm px-2 py-1 rounded">Search</button>
        </form>
      {/if}
    </div>

    {#if error}
      <div class="bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 rounded mb-3">
        {error}
      </div>
    {/if}

    {#if !selected}
      <p class="text-sm text-slate-500">Pick a workspace to list repositories.</p>
    {:else if loading}
      <p class="text-sm text-slate-500">Loading repositories…</p>
    {:else if repos.length === 0}
      <p class="text-sm text-slate-500">No repositories found.</p>
    {:else}
      <ul class="divide-y border rounded bg-white">
        {#each repos as r}
          <li class="p-3 flex items-center gap-3">
            <div class="flex-1 min-w-0">
              <a
                class="text-bbblue font-medium hover:underline"
                href={`/repo/${encodeURIComponent(r.workspace.slug)}/${encodeURIComponent(r.slug)}`}
              >
                {r.full_name}
              </a>
              {#if r.description}
                <p class="text-xs text-slate-500 truncate">{r.description}</p>
              {/if}
            </div>
            {#if r.mainbranch}
              <span class="text-xs bg-slate-100 px-2 py-0.5 rounded">{r.mainbranch.name}</span>
            {/if}
            {#if r.is_private}
              <span class="text-xs text-slate-500">private</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { credential } from '$lib/auth/store';
  import { listWorkspaces, streamRepositories } from '$lib/bitbucket/client';
  import type { Workspace, Repository } from '$lib/bitbucket/types';

  let workspaces = $state<Workspace[]>([]);
  let selected = $state<string | null>(null);
  let repos = $state<Repository[]>([]);
  let query = $state('');
  let loadingWorkspaces = $state(false);
  let loadingRepos = $state(false);
  /** Total repos reported by Bitbucket on the first page (when available). */
  let repoTotal = $state<number | null>(null);
  /** Number of pages fetched so far. Bitbucket caps `pagelen` at 100. */
  let pagesFetched = $state(0);
  let error = $state<string | null>(null);
  /** Used to cancel an in-flight stream when the user kicks off a new one. */
  let abortCtrl: AbortController | null = null;

  onMount(async () => {
    if (!$credential) {
      goto('/');
      return;
    }
    try {
      loadingWorkspaces = true;
      workspaces = await listWorkspaces();
      if (workspaces.length === 1) await pick(workspaces[0].slug);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loadingWorkspaces = false;
    }
  });

  async function pick(slug: string) {
    // Cancel any prior stream so progress numbers don't get mixed.
    abortCtrl?.abort();
    abortCtrl = new AbortController();

    selected = slug;
    loadingRepos = true;
    error = null;
    repos = [];
    repoTotal = null;
    pagesFetched = 0;

    const signal = abortCtrl.signal;
    try {
      for await (const page of streamRepositories(slug, query || undefined, signal)) {
        if (signal.aborted) break;
        // Append in place — Svelte 5 reactivity tracks the assignment.
        repos = repos.concat(page.values);
        pagesFetched = page.pageNumber;
        if (page.total != null) repoTotal = page.total;
      }
    } catch (e) {
      if (!signal.aborted) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (!signal.aborted) loadingRepos = false;
    }
  }

  function cancel() {
    abortCtrl?.abort();
    loadingRepos = false;
  }

  async function search() {
    if (!selected) return;
    await pick(selected);
  }
</script>

<!--
  `min-w-0` on the right column is what prevents long repo paths
  from forcing the grid wider than the viewport. Without it, the implicit
  `min-width: auto` on grid items lets their content push the column
  arbitrarily wide.
-->
<section
  class="max-w-5xl mx-auto w-full p-6 grid grid-cols-1 md:grid-cols-[260px_minmax(0,1fr)] gap-6"
>
  <aside class="min-w-0">
    <h2 class="font-semibold mb-2">Workspaces</h2>
    {#if loadingWorkspaces && workspaces.length === 0}
      <p class="text-sm text-slate-500">Loading…</p>
    {:else if !loadingWorkspaces && workspaces.length === 0 && !error}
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
            class="w-full text-left px-2 py-1 rounded hover:bg-slate-100 truncate {selected === w.slug ? 'bg-slate-200 font-medium' : ''}"
            onclick={() => pick(w.slug)}
            title={w.name}
          >
            <span class="block truncate">{w.name}</span>
            <span class="text-xs text-slate-500 block truncate">{w.slug}</span>
          </button>
        </li>
      {/each}
    </ul>
  </aside>

  <div class="min-w-0">
    <div class="flex items-center gap-2 mb-3 flex-wrap">
      <h2 class="font-semibold">Repositories</h2>

      <!-- Live progress while streaming. Bitbucket caps pagelen=100 so we
           show "Loaded N of M (page P)" rather than a fake percent. -->
      {#if loadingRepos}
        <div class="text-xs text-slate-500 flex items-center gap-2" aria-live="polite">
          <span
            class="inline-block w-3 h-3 border-2 border-bbblue border-t-transparent rounded-full animate-spin"
            aria-hidden="true"
          ></span>
          <span>
            Loaded {repos.length}{repoTotal != null ? ` of ${repoTotal}` : ''}
            {#if pagesFetched > 0}(page {pagesFetched}){/if}
          </span>
          <button
            type="button"
            class="text-bbblue hover:underline"
            onclick={cancel}
          >
            Cancel
          </button>
        </div>
      {:else if repos.length > 0}
        <span class="text-xs text-slate-500">{repos.length} repos</span>
      {/if}

      {#if selected}
        <form class="ml-auto flex gap-2" onsubmit={(e) => { e.preventDefault(); search(); }}>
          <input
            class="border rounded px-2 py-1 text-sm w-40 md:w-56"
            placeholder="Filter by name…"
            bind:value={query}
          />
          <button class="bg-bbblue text-white text-sm px-2 py-1 rounded">Search</button>
        </form>
      {/if}
    </div>

    {#if error}
      <div class="bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 rounded mb-3 break-words">
        {error}
      </div>
    {/if}

    {#if !selected}
      <p class="text-sm text-slate-500">Pick a workspace to list repositories.</p>
    {:else if repos.length === 0 && !loadingRepos}
      <p class="text-sm text-slate-500">No repositories found.</p>
    {:else if repos.length > 0}
      <!--
        `min-w-0` plus `truncate` on the link is what stops a long
        `workspace/long-repo-name` from pushing the column wider than the
        viewport. We also constrain the description with `truncate`.
      -->
      <ul class="divide-y border rounded bg-white overflow-hidden">
        {#each repos as r}
          <li class="p-3 flex items-center gap-3 min-w-0">
            <div class="flex-1 min-w-0">
              <a
                class="text-bbblue font-medium hover:underline block truncate"
                href={`/repo/${encodeURIComponent(r.workspace.slug)}/${encodeURIComponent(r.slug)}`}
                title={r.full_name}
              >
                {r.full_name}
              </a>
              {#if r.description}
                <p class="text-xs text-slate-500 truncate" title={r.description}>
                  {r.description}
                </p>
              {/if}
            </div>
            {#if r.mainbranch}
              <span class="text-xs bg-slate-100 px-2 py-0.5 rounded shrink-0">
                {r.mainbranch.name}
              </span>
            {/if}
            {#if r.is_private}
              <span class="text-xs text-slate-500 shrink-0">private</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

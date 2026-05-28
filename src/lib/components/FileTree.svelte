<script lang="ts">
  import { listSrc } from '$lib/bitbucket/client';
  import type { SrcEntry } from '$lib/bitbucket/types';
  import Self from './FileTree.svelte';

  interface Props {
    workspace: string;
    repo: string;
    commit: string;
    path?: string;
    onOpenFile: (path: string) => void;
    activePath?: string;
  }

  let { workspace, repo, commit, path = '', onOpenFile, activePath }: Props = $props();

  let entries = $state<SrcEntry[] | null>(null);
  let expanded = $state<Record<string, boolean>>({});
  let error = $state<string | null>(null);
  let loading = $state(false);

  async function load() {
    loading = true;
    error = null;
    try {
      const list = await listSrc(workspace, repo, commit, path);
      list.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'commit_directory' ? -1 : 1;
        return a.path.localeCompare(b.path);
      });
      entries = list;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void workspace;
    void repo;
    void commit;
    void path;
    entries = null;
    expanded = {};
    load();
  });

  function basename(p: string) {
    return p.replace(/\/$/, '').split('/').pop() ?? p;
  }
</script>

<div class="text-sm">
  {#if loading}
    <p class="text-slate-500 px-2 py-1">Loading…</p>
  {/if}
  {#if error}
    <p class="text-red-700 px-2 py-1">{error}</p>
  {/if}
  {#if entries}
    <ul>
      {#each entries as e}
        <li>
          {#if e.type === 'commit_directory'}
            <button
              class="w-full text-left px-2 py-0.5 hover:bg-slate-100 rounded flex items-center gap-1"
              onclick={() => (expanded[e.path] = !expanded[e.path])}
            >
              <span class="text-slate-500">{expanded[e.path] ? '▾' : '▸'}</span>
              <span>📁 {basename(e.path)}</span>
            </button>
            {#if expanded[e.path]}
              <div class="ml-4 border-l border-slate-200 pl-2">
                {#key e.path}
                  <Self
                    {workspace}
                    {repo}
                    {commit}
                    path={e.path}
                    {onOpenFile}
                    {activePath}
                  />
                {/key}
              </div>
            {/if}
          {:else}
            <button
              class="w-full text-left px-2 py-0.5 hover:bg-slate-100 rounded flex items-center gap-1 {activePath === e.path ? 'bg-blue-50 text-bbblue' : ''}"
              onclick={() => onOpenFile(e.path)}
            >
              <span class="opacity-0">▸</span>
              <span>📄 {basename(e.path)}</span>
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<script lang="ts">
  import { page } from '$app/stores';
  import { onMount } from 'svelte';
  import { credential } from '$lib/auth/store';
  import { goto } from '$app/navigation';
  import {
    getRepository,
    listBranches,
    getFileContent,
    BitbucketError
  } from '$lib/bitbucket/client';
  import type { Branch, Repository } from '$lib/bitbucket/types';
  import FileTree from '$lib/components/FileTree.svelte';
  import CodeEditor from '$lib/editor/CodeEditor.svelte';
  import {
    planSave,
    commitDirect,
    commitViaPullRequest,
    isBranchRestrictionError,
    suggestNewBranchName,
    type SavePlan
  } from '$lib/save/saveFlow';

  let workspace = $derived($page.params.workspace);
  let repoSlug = $derived($page.params.repo);

  let repo = $state<Repository | null>(null);
  let branches = $state<Branch[]>([]);
  let currentBranch = $state<string>('');
  let plan = $state<SavePlan | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);

  // Editor state
  let openPath = $state<string | null>(null);
  let originalContent = $state<string>('');
  let editorContent = $state<string>('');
  let fileLoading = $state(false);
  /**
   * True after the user has typed at least one character in the current
   * file. We can't rely on `editorContent !== originalContent` because
   * CodeMirror normalises whitespace (line endings, trailing newlines)
   * on document construction, which would falsely flag a freshly-loaded
   * file as dirty. Track explicit user input instead.
   */
  let userHasEdited = $state(false);
  let savingState = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let saveMessage = $state<string>('');
  let commitMessage = $state<string>('');
  // Surfaced in the success bar after a save:
  //   - lastCommitHash + lastCommitUrl → "Committed abc1234" (clickable)
  //   - lastPrId + lastPrUrl           → "Opened PR #42"     (clickable)
  let lastCommitHash = $state<string | null>(null);
  let lastCommitUrl = $state<string | null>(null);
  let lastPrId = $state<number | null>(null);
  let lastPrUrl = $state<string | null>(null);

  function bbCommitUrl(hash: string): string {
    return `https://bitbucket.org/${workspace}/${repoSlug}/commits/${hash}`;
  }

  // PR dialog
  let prDialog = $state<{
    open: boolean;
    mode: 'required' | 'optional';
    newBranch: string;
    title: string;
    description: string;
  }>({ open: false, mode: 'optional', newBranch: '', title: '', description: '' });

  onMount(async () => {
    if (!$credential) {
      goto('/');
      return;
    }
    await loadRepo();
  });

  async function loadRepo() {
    loading = true;
    error = null;
    try {
      repo = await getRepository(workspace, repoSlug);
      branches = await listBranches(workspace, repoSlug);
      currentBranch = repo.mainbranch?.name ?? branches[0]?.name ?? '';
      if (!currentBranch) {
        error = 'This repository has no branches yet.';
        return;
      }
      plan = await planSave(workspace, repoSlug, currentBranch);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  /**
   * Resolve a branch name to the commit hash at its tip.
   *
   * Required for branches containing a `/` (e.g. `feature/foo`) because
   * Bitbucket's `/src/{ref}` endpoint can't parse them — it treats the
   * segment before the first `/` as the full ref and 404s with
   * "Commit not found". Resolving to the actual hash from
   * `branches[].target.hash` avoids the bug. Falls back to the raw name
   * if the branch isn't in the loaded list (e.g. we picked a branch via
   * URL before `listBranches` resolved).
   */
  function branchTip(name: string): string {
    return branches.find((b) => b.name === name)?.target.hash ?? name;
  }


  async function changeBranch(name: string) {
    currentBranch = name;
    openPath = null;
    originalContent = '';
    editorContent = '';
    userHasEdited = false;
    plan = await planSave(workspace, repoSlug, currentBranch);
  }

  async function openFile(path: string) {
    if (editorContent !== originalContent && openPath) {
      const ok = confirm(
        `You have unsaved changes in ${openPath}. Discard and open ${path}?`
      );
      if (!ok) return;
    }
    openPath = path;
    savingState = 'idle';
    saveMessage = '';
    fileLoading = true;
    userHasEdited = false;
    commitMessage = '';
    // Wipe stale content while loading so the editor doesn't briefly
    // show the previous file's text behind the overlay.
    originalContent = '';
    editorContent = '';
    try {
      // Resolve branch name → commit hash. Bitbucket's /src/{ref} endpoint
      // cannot parse branch names that contain a slash (e.g. `feature/foo`)
      // — it treats the part before the first `/` as the ref and 404s with
      // "Commit not found". Resolving to the actual commit hash sidesteps
      // the bug entirely (and is also fine for slash-free branches).
      const content = await getFileContent(workspace, repoSlug, branchTip(currentBranch), path);
      // Guard against a race: if the user opened a different file while
      // this one was loading, drop the late response.
      if (openPath !== path) return;
      originalContent = content;
      editorContent = content;
      // Leave commitMessage blank until the user starts editing so the
      // commit-message box doesn't even appear on a pristine open.
    } catch (e) {
      if (openPath === path) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (openPath === path) fileLoading = false;
    }
  }

  function isDirty() {
    if (openPath === null || !userHasEdited) return false;
    return normaliseForCompare(editorContent) !== normaliseForCompare(originalContent);
  }

  /**
   * Strip differences CodeMirror introduces when it builds a doc from
   * a raw string: CRLF/CR are folded to LF, and the comparison is
   * insensitive to a single trailing newline. Without this, freshly
   * loaded files with Windows-style line endings or no trailing newline
   * would compare unequal to their editor-rendered form and falsely
   * flag as dirty.
   */
  function normaliseForCompare(s: string): string {
    return s.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  }

  function handleEditorChange(next: string) {
    if (userHasEdited) return;
    if (normaliseForCompare(next) === normaliseForCompare(originalContent)) return;
    userHasEdited = true;
    // Seed a friendly default commit message on first edit. The user
    // can edit it before saving.
    if (!commitMessage && openPath) commitMessage = `Update ${openPath}`;
  }

  async function attemptSave() {
    if (!openPath) return;
    if (!commitMessage.trim()) {
      saveMessage = 'Commit message is required.';
      savingState = 'error';
      return;
    }
    savingState = 'saving';
    saveMessage = '';
    lastCommitHash = null;
    lastCommitUrl = null;
    lastPrId = null;
    lastPrUrl = null;
    const ctx = {
      workspace,
      repo: repoSlug,
      branch: currentBranch,
      path: openPath,
      content: editorContent,
      message: commitMessage.trim()
    };

    // Try direct if planned, otherwise jump straight to PR.
    if (plan?.canWriteDirect) {
      try {
        const hash = await commitDirect(ctx);
        originalContent = editorContent;
        userHasEdited = false;
        savingState = 'saved';
        if (hash) {
          lastCommitHash = hash;
          lastCommitUrl = bbCommitUrl(hash);
        }
        saveMessage = `Committed to ${currentBranch}`;
        // Offer to create a PR from this branch.
        prDialog = {
          open: true,
          mode: 'optional',
          newBranch: currentBranch,
          title: commitMessage,
          description: ''
        };
        return;
      } catch (e) {
        if (isBranchRestrictionError(e)) {
          openPrDialog('required');
          return;
        }
        savingState = 'error';
        saveMessage = e instanceof Error ? e.message : String(e);
        return;
      }
    }
    // Fall back to PR flow.
    openPrDialog('required');
  }

  function openPrDialog(mode: 'required' | 'optional') {
    prDialog = {
      open: true,
      mode,
      newBranch: mode === 'required' ? suggestNewBranchName(openPath ?? 'change') : currentBranch,
      title: commitMessage || `Update ${openPath ?? ''}`,
      description: ''
    };
    savingState = 'idle';
    saveMessage = '';
  }

  async function submitPrDialog() {
    if (!openPath) return;
    const ctx = {
      workspace,
      repo: repoSlug,
      branch: currentBranch,
      path: openPath,
      content: editorContent,
      message: commitMessage.trim() || `Update ${openPath}`
    };
    savingState = 'saving';
    try {
      if (prDialog.mode === 'required') {
        const { prUrl, prId, newBranch, commitHash } = await commitViaPullRequest(
          ctx,
          prDialog.newBranch.trim(),
          prDialog.title.trim(),
          prDialog.description
        );
        originalContent = editorContent;
        userHasEdited = false;
        savingState = 'saved';
        if (commitHash) {
          lastCommitHash = commitHash;
          lastCommitUrl = bbCommitUrl(commitHash);
        }
        lastPrId = prId;
        lastPrUrl = prUrl;
        saveMessage = `Committed to ${newBranch}`;
        // Refresh branches list.
        branches = await listBranches(workspace, repoSlug);
      } else {
        // optional: create a PR FROM current branch (already committed direct).
        const { createPullRequest } = await import('$lib/bitbucket/client');
        const pr = await createPullRequest(workspace, repoSlug, {
          title: prDialog.title.trim(),
          description: prDialog.description,
          source: currentBranch,
          destination: repo?.mainbranch?.name ?? currentBranch
        });
        lastPrId = pr.id;
        lastPrUrl = pr.links.html.href;
        // Don't replace the existing commit message; just append.
        if (!saveMessage) saveMessage = 'PR created';
      }
      prDialog.open = false;
    } catch (e) {
      savingState = 'error';
      saveMessage = e instanceof Error ? e.message : String(e);
    }
  }

  function cancelPrDialog() {
    prDialog.open = false;
  }
</script>

<section class="flex flex-col flex-1 min-h-0">
  <div class="bg-white border-b px-4 py-2 flex items-center gap-3 text-sm">
    <a href="/workspaces" class="text-bbblue hover:underline">← All repos</a>
    {#if repo}
      <span class="font-medium">{repo.full_name}</span>
    {/if}
    <label class="ml-4 flex items-center gap-2">
      Branch:
      <select
        class="border rounded px-1 py-0.5"
        value={currentBranch}
        onchange={(e) => changeBranch((e.currentTarget as HTMLSelectElement).value)}
      >
        {#each branches as b}
          <option value={b.name}>{b.name}</option>
        {/each}
      </select>
    </label>
  </div>

  {#if error}
    <div class="bg-red-50 border-b border-red-200 text-red-800 text-sm px-4 py-2">{error}</div>
  {/if}

  <div class="flex-1 grid grid-cols-[300px_1fr] min-h-0">
    <aside class="border-r overflow-auto bg-slate-50 p-2">
      {#if currentBranch}
        {#key `${workspace}/${repoSlug}/${branchTip(currentBranch)}`}
          <FileTree
            workspace={workspace}
            repo={repoSlug}
            commit={branchTip(currentBranch)}
            onOpenFile={openFile}
            activePath={openPath ?? undefined}
          />
        {/key}
      {/if}
    </aside>

    <div class="flex flex-col min-h-0">
      {#if !openPath}
        <div class="flex-1 flex items-center justify-center text-slate-500 text-sm">
          Select a file from the tree to start editing.
        </div>
      {:else}
        <div class="border-b px-3 py-2 flex items-center gap-2 bg-white">
          <span class="font-mono text-sm">{openPath}</span>
          {#if fileLoading}
            <span
              class="inline-block w-3 h-3 border-2 border-bbblue border-t-transparent rounded-full animate-spin"
              aria-label="Loading file"
            ></span>
            <span class="text-xs text-slate-500">Loading…</span>
          {:else if isDirty()}
            <span class="text-xs text-amber-700">● unsaved</span>
          {/if}
          {#if isDirty() && !fileLoading}
            <div class="ml-auto flex items-center gap-2">
              <div class="flex flex-col items-end">
                <input
                  class="border rounded px-2 py-1 text-sm w-72"
                  placeholder="Commit message"
                  bind:value={commitMessage}
                />
                <span class="text-[10px] text-slate-500 mt-0.5">
                  Short summary of your change — becomes the commit subject.
                </span>
              </div>
              <button
                class="bg-bbblue text-white text-sm px-3 py-1 rounded disabled:opacity-60"
                disabled={savingState === 'saving' || !commitMessage.trim()}
                onclick={attemptSave}
                title={!commitMessage.trim() ? 'Add a commit message to save' : ''}
              >
                {savingState === 'saving' ? 'Saving…' : 'Save'}
              </button>
            </div>
          {/if}
        </div>
        {#if saveMessage || lastCommitHash || lastPrId}
          <div class="px-3 py-1 text-sm flex items-center gap-2 flex-wrap {savingState === 'error' ? 'text-red-700 bg-red-50' : 'text-green-800 bg-green-50'}">
            {#if saveMessage}<span>{saveMessage}</span>{/if}
            {#if lastCommitHash}
              <span class="text-slate-500">·</span>
              <a
                class="underline font-mono"
                href={lastCommitUrl}
                target="_blank"
                rel="noreferrer"
                title={`View commit ${lastCommitHash}`}
              >{lastCommitHash.slice(0, 7)}</a>
            {/if}
            {#if lastPrId && lastPrUrl}
              <span class="text-slate-500">·</span>
              <a
                class="underline"
                href={lastPrUrl}
                target="_blank"
                rel="noreferrer"
              >PR #{lastPrId}</a>
            {/if}
          </div>
        {/if}
        <!--
          Hide the editor outright while loading rather than greying it
          out. CodeMirror initializes from `value` on mount, so showing
          it with empty content and then swapping in real content causes
          a brief flash and an editor-history entry that records the
          empty→real transition. Mounting after load is cleaner.
        -->
        <div class="flex-1 min-h-0 p-2 bg-slate-50 relative">
          {#if fileLoading}
            <div
              class="absolute inset-0 flex items-center justify-center bg-slate-50 z-10"
              aria-busy="true"
            >
              <div class="flex flex-col items-center gap-2 text-slate-500">
                <span
                  class="inline-block w-6 h-6 border-2 border-bbblue border-t-transparent rounded-full animate-spin"
                  aria-hidden="true"
                ></span>
                <span class="text-sm">Loading {openPath}…</span>
              </div>
            </div>
          {:else}
            <!--
              Don't wrap CodeEditor in {#key openPath} — that would tear
              down and rebuild the entire view on every render that
              touches openPath, stealing focus mid-keystroke. CodeEditor
              already rebuilds itself when `filename` changes (see its
              $effect), so the language switch is handled internally.
            -->
            <CodeEditor
              bind:value={editorContent}
              filename={openPath}
              onChange={handleEditorChange}
            />
          {/if}
        </div>
      {/if}
    </div>
  </div>
</section>

{#if prDialog.open}
  <div class="fixed inset-0 bg-black/30 flex items-center justify-center z-50">
    <div class="bg-white rounded shadow-lg w-full max-w-md p-4 space-y-3">
      <h2 class="font-semibold">
        {prDialog.mode === 'required' ? 'Direct write blocked — create a PR' : 'Create a pull request?'}
      </h2>
      {#if prDialog.mode === 'required'}
        <p class="text-xs text-slate-500">
          Your change will be committed to a new branch and a pull request opened against
          <code>{currentBranch}</code>.
        </p>
        <label class="block text-sm">
          New branch name
          <input class="w-full border rounded px-2 py-1 mt-1" bind:value={prDialog.newBranch} />
        </label>
      {:else}
        <p class="text-xs text-slate-500">
          Source: <code>{currentBranch}</code> · Destination:
          <code>{repo?.mainbranch?.name ?? currentBranch}</code>
        </p>
      {/if}
      <label class="block text-sm">
        Title
        <input class="w-full border rounded px-2 py-1 mt-1" bind:value={prDialog.title} />
      </label>
      <label class="block text-sm">
        Description (optional)
        <textarea
          class="w-full border rounded px-2 py-1 mt-1 h-24"
          bind:value={prDialog.description}
        ></textarea>
      </label>
      <div class="flex justify-end gap-2 pt-2">
        <button class="px-3 py-1 text-sm" onclick={cancelPrDialog}>
          {prDialog.mode === 'optional' ? 'No thanks' : 'Cancel'}
        </button>
        <button
          class="bg-bbblue text-white px-3 py-1 text-sm rounded"
          onclick={submitPrDialog}
          disabled={savingState === 'saving'}
        >
          {savingState === 'saving' ? 'Working…' : prDialog.mode === 'required' ? 'Commit & open PR' : 'Create PR'}
        </button>
      </div>
    </div>
  </div>
{/if}

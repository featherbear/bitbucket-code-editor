<script lang="ts">
  import { goto } from '$app/navigation';
  import { credential, currentUser } from '$lib/auth/store';
  import { makeApiTokenCredential } from '$lib/auth/basicAuth';
  import { beginOAuth, defaultRedirectUri, recalledClientId } from '$lib/auth/oauthPkce';
  import { getCurrentUser } from '$lib/bitbucket/client';
  import {
    BITBUCKET_SCOPES,
    buildTokenCreateUrl,
    BITBUCKET_TOKENS_FALLBACK_URL
  } from '$lib/auth/tokenSetup';
  import { onMount } from 'svelte';

  let tab: 'token' | 'oauth' = $state('token');
  let email = $state('');
  let token = $state('');
  let clientId = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  const tokenSetupUrl = buildTokenCreateUrl({
    appId: 'bitbucket',
    scopes: BITBUCKET_SCOPES,
    expiryDays: 'max'
  });

  const emailLooksValid = $derived(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()));
  const showEmailHint = $derived(email.length > 0 && !emailLooksValid);

  onMount(() => {
    const cid = recalledClientId();
    if (cid) clientId = cid;
    if ($credential) goto('/workspaces');
  });

  async function connectApiToken() {
    error = null;
    busy = true;
    try {
      const cred = makeApiTokenCredential(email, token);
      credential.set(cred);
      const user = await getCurrentUser();
      currentUser.set(user);
      goto('/workspaces');
    } catch (e) {
      credential.set(null);
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function startOAuth() {
    error = null;
    if (!clientId.trim()) {
      error = 'Client ID is required';
      return;
    }
    try {
      await beginOAuth(clientId.trim(), defaultRedirectUri());
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
</script>

<section class="max-w-xl mx-auto w-full p-6">
  <h1 class="text-2xl font-semibold mb-2">Connect to Bitbucket Cloud</h1>
  <p class="text-sm text-slate-600 mb-6">
    Choose how you'd like to authenticate. Credentials are stored only in your browser's local
    storage.
  </p>

  <div class="flex border-b mb-4">
    <button
      class="px-4 py-2 text-sm border-b-2 -mb-px {tab === 'token' ? 'border-bbblue text-bbblue' : 'border-transparent text-slate-500'}"
      onclick={() => (tab = 'token')}
    >
      API Token
    </button>
    <button
      class="px-4 py-2 text-sm border-b-2 -mb-px {tab === 'oauth' ? 'border-bbblue text-bbblue' : 'border-transparent text-slate-500'}"
      onclick={() => (tab = 'oauth')}
    >
      OAuth 2.0 (PKCE)
    </button>
  </div>

  {#if error}
    <div class="bg-red-50 border border-red-200 text-red-800 text-sm px-3 py-2 rounded mb-4">
      {error}
    </div>
  {/if}

  {#if tab === 'token'}
    <div class="bg-amber-50 border border-amber-200 text-amber-900 text-xs px-3 py-2 rounded mb-3">
      <strong>Heads-up:</strong> Bitbucket Cloud has replaced app passwords with
      <em>API tokens with scopes</em>. New app passwords can no longer be created, and existing
      ones stop working on <strong>June 9, 2026</strong>. Use an API token here.
    </div>

    <div class="bg-slate-50 border border-slate-200 rounded p-3 mb-4 text-xs space-y-2">
      <p class="font-medium text-slate-900 text-sm">Need a token? Use the prefilled link:</p>
      <a
        class="inline-flex items-center gap-1 bg-bbblue text-white px-3 py-1.5 rounded hover:bg-blue-700"
        href={tokenSetupUrl}
        target="_blank"
        rel="noreferrer"
      >
        Create API token (prefilled scopes) ↗
      </a>
      <p class="text-slate-600">
        Opens Atlassian's <em>Create API token with scopes</em> dialog with the Bitbucket app and
        the scopes this app needs, a sensible name, and the maximum expiry already filled in.
            Just hit <strong>Create</strong>,
        then copy the token back here.
      </p>
      <details class="text-slate-600">
        <summary class="cursor-pointer">Which scopes get prefilled?</summary>
        <ul class="list-disc pl-5 mt-1 space-y-0.5 font-mono">
          {#each BITBUCKET_SCOPES as s}
            <li>{s}</li>
          {/each}
        </ul>
        <p class="mt-2 not-italic">
          If the link doesn't prefill (older Atlassian UI), open
          <a class="underline text-bbblue" href={BITBUCKET_TOKENS_FALLBACK_URL} target="_blank" rel="noreferrer">
            the manual page
          </a>
          and tick those scopes yourself.
        </p>
      </details>
    </div>

    <form class="space-y-3" onsubmit={(e) => { e.preventDefault(); connectApiToken(); }}>
      <label class="block">
        <span class="text-sm font-medium">Atlassian account email</span>
        <input
          type="email"
          class="w-full border rounded px-2 py-1.5 mt-1"
          bind:value={email}
          autocomplete="username"
          required
          placeholder="you@example.com"
        />
        {#if showEmailHint}
          <span class="text-xs text-amber-700 mt-1 block">
            ⚠️ API tokens authenticate with your <strong>Atlassian account email</strong>, not your
            Bitbucket username. Find it under <em>Email aliases</em> in your Bitbucket personal settings.
          </span>
        {:else}
          <span class="text-xs text-slate-500 mt-1 block">
            Use the email shown under <em>Email aliases</em> in your Bitbucket personal settings.
          </span>
        {/if}
      </label>
      <label class="block">
        <span class="text-sm font-medium">API token</span>
        <input
          type="password"
          class="w-full border rounded px-2 py-1.5 mt-1"
          bind:value={token}
          autocomplete="current-password"
          required
        />
      </label>
      <button
        type="submit"
        class="bg-bbblue text-white px-3 py-1.5 rounded hover:bg-blue-700 disabled:opacity-60"
        disabled={busy}
      >
        {busy ? 'Connecting…' : 'Connect'}
      </button>
    </form>
  {:else}
    <form class="space-y-3" onsubmit={(e) => { e.preventDefault(); startOAuth(); }}>
      <label class="block">
        <span class="text-sm font-medium">OAuth Consumer Client ID</span>
        <input class="w-full border rounded px-2 py-1.5 mt-1" bind:value={clientId} required />
        <span class="text-xs text-slate-500 mt-1 block">
          Register an OAuth consumer in your workspace settings with callback URL set to
          <code>{typeof window !== 'undefined' ? window.location.origin : ''}/oauth/callback</code>.
          Use a public consumer (no client secret). PKCE will be used automatically.
        </span>
      </label>
      <button
        type="submit"
        class="bg-bbblue text-white px-3 py-1.5 rounded hover:bg-blue-700"
      >
        Continue to Bitbucket
      </button>
    </form>
  {/if}
</section>

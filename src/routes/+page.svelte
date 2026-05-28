<script lang="ts">
  import { goto } from '$app/navigation';
  import { credential, currentUser } from '$lib/auth/store';
  import { makeApiTokenCredential } from '$lib/auth/basicAuth';
  import { beginOAuth, defaultRedirectUri, recalledClientId } from '$lib/auth/oauthPkce';
  import { getCurrentUser } from '$lib/bitbucket/client';
  import { onMount } from 'svelte';

  let tab: 'token' | 'oauth' = $state('token');
  let email = $state('');
  let token = $state('');
  let clientId = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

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
        <span class="text-xs text-slate-500 mt-1 block">
          Use the email shown under <em>Email aliases</em> in your Bitbucket personal settings.
        </span>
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
        <span class="text-xs text-slate-500 mt-1 block">
          Create one at
          <a class="text-bbblue underline" href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">
            Atlassian account → Security → API tokens
          </a>
          via <em>Create API token with scopes</em>, select <strong>Bitbucket</strong> as the app, and grant at minimum
          <code>read:account</code>, <code>read:repository:bitbucket</code>,
          <code>write:repository:bitbucket</code>, <code>read:pullrequest:bitbucket</code> and
          <code>write:pullrequest:bitbucket</code>.
        </span>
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

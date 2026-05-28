<script lang="ts">
  import { credential, currentUser, clearSession } from '$lib/auth/store';
  import { goto } from '$app/navigation';

  function signOut() {
    clearSession();
    goto('/');
  }
</script>

<section class="max-w-xl mx-auto p-6 space-y-4">
  <h1 class="text-xl font-semibold">Settings</h1>

  <div class="bg-white border rounded p-4">
    <h2 class="font-medium mb-2">Current session</h2>
    {#if $credential}
      <p class="text-sm">
        Auth method: <strong>{$credential.kind}</strong>
      </p>
      {#if $currentUser}
        <p class="text-sm">Signed in as: <strong>{$currentUser.display_name}</strong></p>
      {/if}
      <button
        class="mt-3 bg-red-600 hover:bg-red-700 text-white text-sm px-3 py-1.5 rounded"
        onclick={signOut}
      >
        Sign out and clear local storage
      </button>
    {:else}
      <p class="text-sm text-slate-500">Not connected.</p>
    {/if}
  </div>

  <div class="bg-white border rounded p-4 text-sm text-slate-600">
    <h2 class="font-medium text-slate-900 mb-1">About</h2>
    <p>
      This app talks directly to <code>api.bitbucket.org</code> from your browser. No tokens or
      file contents are sent to any other server.
    </p>
  </div>
</section>

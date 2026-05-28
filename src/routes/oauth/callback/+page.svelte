<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { completeOAuth } from '$lib/auth/oauthPkce';
  import { credential, currentUser } from '$lib/auth/store';
  import { getCurrentUser } from '$lib/bitbucket/client';

  let error = $state<string | null>(null);
  let status = $state('Completing sign-in…');

  onMount(async () => {
    try {
      const cred = await completeOAuth(new URL(window.location.href));
      credential.set(cred);
      status = 'Loading user profile…';
      const user = await getCurrentUser();
      currentUser.set(user);
      goto('/workspaces');
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  });
</script>

<section class="max-w-md mx-auto p-6">
  {#if error}
    <h1 class="text-lg font-semibold text-red-700 mb-2">Sign-in failed</h1>
    <p class="text-sm text-red-700">{error}</p>
    <a href="/" class="text-bbblue underline text-sm">Back to sign-in</a>
  {:else}
    <p>{status}</p>
  {/if}
</section>

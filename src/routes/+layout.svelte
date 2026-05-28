<script lang="ts">
  import '../app.css';
  import { credential, currentUser, clearSession } from '$lib/auth/store';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';

  let { children } = $props();

  function signOut() {
    clearSession();
    goto('/');
  }
</script>

<div class="min-h-screen flex flex-col">
  <header class="bg-bbblue text-white px-4 py-3 flex items-center gap-4 shadow">
    <a href="/" class="font-semibold">Bitbucket Editor</a>
    <nav class="flex items-center gap-3 text-sm">
      {#if $credential}
        <a href="/workspaces" class="hover:underline">Workspaces</a>
        <a href="/settings" class="hover:underline">Settings</a>
      {/if}
    </nav>
    <div class="ml-auto flex items-center gap-3 text-sm">
      {#if $currentUser}
        <span class="opacity-80">{$currentUser.display_name}</span>
        <button class="bg-white/10 hover:bg-white/20 px-2 py-1 rounded" onclick={signOut}>
          Sign out
        </button>
      {/if}
    </div>
  </header>

  <main class="flex-1 flex flex-col">
    {@render children()}
  </main>

  <footer class="text-xs text-slate-500 text-center py-2 border-t bg-white">
    Client-side only · No data leaves your browser except direct calls to api.bitbucket.org
  </footer>
</div>

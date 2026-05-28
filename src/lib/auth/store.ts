import { writable, get } from 'svelte/store';
import { browser } from '$app/environment';
import type { Credential, BitbucketUser } from './types';

const STORAGE_KEY = 'bbedit.credential.v1';
const USER_KEY = 'bbedit.user.v1';

function loadInitial(): Credential | null {
  if (!browser) return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Credential) : null;
  } catch {
    return null;
  }
}

function loadUser(): BitbucketUser | null {
  if (!browser) return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as BitbucketUser) : null;
  } catch {
    return null;
  }
}

export const credential = writable<Credential | null>(loadInitial());
export const currentUser = writable<BitbucketUser | null>(loadUser());

if (browser) {
  credential.subscribe((value) => {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
  });
  currentUser.subscribe((value) => {
    if (value) localStorage.setItem(USER_KEY, JSON.stringify(value));
    else localStorage.removeItem(USER_KEY);
  });
}

export function clearSession() {
  credential.set(null);
  currentUser.set(null);
}

export function getCredential(): Credential | null {
  return get(credential);
}

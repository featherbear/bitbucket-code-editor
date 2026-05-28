import type { OAuthCredential } from './types';

const AUTHORIZE_URL = 'https://bitbucket.org/site/oauth2/authorize';
const TOKEN_URL = 'https://bitbucket.org/site/oauth2/access_token';
const PKCE_STATE_KEY = 'bbedit.pkce.v1';
const CLIENT_ID_KEY = 'bbedit.oauth.clientId';

interface PkceState {
  codeVerifier: string;
  state: string;
  clientId: string;
  redirectUri: string;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(len = 64): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256(input: string): Promise<Uint8Array> {
  const enc = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', enc);
  return new Uint8Array(hash);
}

export function rememberClientId(clientId: string) {
  localStorage.setItem(CLIENT_ID_KEY, clientId);
}
export function recalledClientId(): string | null {
  return localStorage.getItem(CLIENT_ID_KEY);
}

export async function beginOAuth(clientId: string, redirectUri: string): Promise<void> {
  const codeVerifier = randomString(64);
  const codeChallenge = base64UrlEncode(await sha256(codeVerifier));
  const state = randomString(24);

  const pkce: PkceState = { codeVerifier, state, clientId, redirectUri };
  sessionStorage.setItem(PKCE_STATE_KEY, JSON.stringify(pkce));
  rememberClientId(clientId);

  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('state', state);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');

  window.location.assign(url.toString());
}

export async function completeOAuth(
  callbackUrl: URL
): Promise<OAuthCredential> {
  const code = callbackUrl.searchParams.get('code');
  const returnedState = callbackUrl.searchParams.get('state');
  const error = callbackUrl.searchParams.get('error');
  if (error) throw new Error(`OAuth error: ${error}`);
  if (!code) throw new Error('Missing OAuth code in callback');

  const raw = sessionStorage.getItem(PKCE_STATE_KEY);
  if (!raw) throw new Error('Missing PKCE session state');
  const pkce = JSON.parse(raw) as PkceState;
  if (pkce.state !== returnedState) throw new Error('State mismatch');

  const body = new URLSearchParams();
  body.set('grant_type', 'authorization_code');
  body.set('code', code);
  body.set('redirect_uri', pkce.redirectUri);
  body.set('client_id', pkce.clientId);
  body.set('code_verifier', pkce.codeVerifier);

  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Token exchange failed: ${resp.status} ${text}`);
  }
  const json = (await resp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scopes?: string;
    token_type: string;
  };
  sessionStorage.removeItem(PKCE_STATE_KEY);

  return {
    kind: 'oauth',
    clientId: pkce.clientId,
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: Date.now() + json.expires_in * 1000 - 30_000,
    scopes: json.scopes
  };
}

export async function refreshAccessToken(cred: OAuthCredential): Promise<OAuthCredential> {
  if (!cred.refreshToken) throw new Error('No refresh token available; please sign in again');
  const body = new URLSearchParams();
  body.set('grant_type', 'refresh_token');
  body.set('refresh_token', cred.refreshToken);
  body.set('client_id', cred.clientId);
  const resp = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Refresh failed: ${resp.status} ${text}`);
  }
  const json = (await resp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scopes?: string;
  };
  return {
    ...cred,
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? cred.refreshToken,
    expiresAt: Date.now() + json.expires_in * 1000 - 30_000,
    scopes: json.scopes ?? cred.scopes
  };
}

export function defaultRedirectUri(): string {
  return `${window.location.origin}/oauth/callback`;
}

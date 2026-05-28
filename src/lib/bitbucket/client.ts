import { get } from 'svelte/store';
import { credential } from '$lib/auth/store';
import type { Credential, OAuthCredential } from '$lib/auth/types';
import { basicAuthHeader } from '$lib/auth/basicAuth';
import { refreshAccessToken } from '$lib/auth/oauthPkce';
import type {
  Paginated,
  Workspace,
  Repository,
  Branch,
  SrcEntry,
  PermissionEntry,
  PullRequest
} from './types';

const API_BASE = 'https://api.bitbucket.org/2.0';

export class BitbucketError extends Error {
  status: number;
  body: unknown;
  /** Path that was requested (helpful when surfacing scope errors). */
  path?: string;
  constructor(message: string, status: number, body: unknown, path?: string) {
    super(message);
    this.status = status;
    this.body = body;
    this.path = path;
  }
}

/** Return true if the error looks like "missing required scope". */
export function isScopeError(e: unknown): boolean {
  if (!(e instanceof BitbucketError)) return false;
  if (e.status !== 401 && e.status !== 403) return false;
  const msg = (e.message ?? '').toLowerCase();
  return (
    msg.includes('scope') ||
    msg.includes('privilege') ||
    msg.includes('permission') ||
    msg.includes('not authorized')
  );
}

async function ensureFreshOAuth(cred: OAuthCredential): Promise<OAuthCredential> {
  if (Date.now() < cred.expiresAt) return cred;
  const refreshed = await refreshAccessToken(cred);
  credential.set(refreshed);
  return refreshed;
}

async function authHeader(): Promise<string> {
  const cred = get(credential) as Credential | null;
  if (!cred) throw new BitbucketError('Not authenticated', 401, null);
  if (cred.kind !== 'oauth') return basicAuthHeader(cred);
  const fresh = await ensureFreshOAuth(cred);
  return `Bearer ${fresh.accessToken}`;
}

interface RequestOpts {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  /** If true, fetches as text instead of parsing JSON. */
  raw?: boolean;
  /** Pass an absolute URL to bypass API_BASE prefixing (used for pagination "next" links). */
  absolute?: boolean;
}

export async function bbFetch<T = unknown>(path: string, opts: RequestOpts = {}): Promise<T> {
  const url = opts.absolute ? path : `${API_BASE}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: await authHeader(),
    ...(opts.headers ?? {})
  };
  const resp = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body ?? null
  });
  if (resp.status === 401) {
    // Try refresh once if OAuth, then retry.
    const cred = get(credential) as Credential | null;
    if (cred?.kind === 'oauth' && cred.refreshToken) {
      const refreshed = await refreshAccessToken(cred);
      credential.set(refreshed);
      headers.Authorization = `Bearer ${refreshed.accessToken}`;
      const retry = await fetch(url, {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body ?? null
      });
      return parseResponse<T>(retry, !!opts.raw, path);
    }
  }
  return parseResponse<T>(resp, !!opts.raw, path);
}

async function parseResponse<T>(resp: Response, raw: boolean, path?: string): Promise<T> {
  if (!resp.ok) {
    let body: unknown = null;
    try {
      body = await resp.json();
    } catch {
      try {
        body = await resp.text();
      } catch {
        /* ignore */
      }
    }
    const msg =
      (body as { error?: { message?: string } } | null)?.error?.message ||
      (typeof body === 'string' ? body : '') ||
      resp.statusText;
    const decorated = path ? `${msg} (while calling ${path})` : msg;
    throw new BitbucketError(decorated, resp.status, body, path);
  }
  if (raw) return (await resp.text()) as unknown as T;
  const ct = resp.headers.get('content-type') ?? '';
  if (ct.includes('application/json')) return (await resp.json()) as T;
  return (await resp.text()) as unknown as T;
}

export async function fetchAllPages<T>(firstPath: string): Promise<T[]> {
  const results: T[] = [];
  let page = await bbFetch<Paginated<T>>(firstPath);
  results.push(...page.values);
  while (page.next) {
    page = await bbFetch<Paginated<T>>(page.next, { absolute: true });
    results.push(...page.values);
  }
  return results;
}

// ---------------- High-level API ----------------

export function getCurrentUser() {
  return bbFetch<{
    uuid: string;
    account_id?: string;
    display_name: string;
    nickname?: string;
    links?: { avatar?: { href: string } };
  }>('/user');
}

export function listWorkspaces() {
  return fetchAllPages<Workspace>('/workspaces?pagelen=100');
}

export function listRepositories(workspaceSlug: string, q?: string) {
  const params = new URLSearchParams({ pagelen: '100', sort: '-updated_on' });
  if (q) params.set('q', `name~"${q.replace(/"/g, '')}"`);
  return fetchAllPages<Repository>(
    `/repositories/${encodeURIComponent(workspaceSlug)}?${params.toString()}`
  );
}

export function getRepository(workspace: string, repo: string) {
  return bbFetch<Repository>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}`
  );
}

export function listBranches(workspace: string, repo: string) {
  return fetchAllPages<Branch>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
      repo
    )}/refs/branches?pagelen=100&sort=-target.date`
  );
}

export function getBranch(workspace: string, repo: string, branch: string) {
  return bbFetch<Branch>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
      repo
    )}/refs/branches/${encodeURIComponent(branch)}`
  );
}

export function listSrc(workspace: string, repo: string, commitOrBranch: string, path = '') {
  const cleaned = path.replace(/^\/+|\/+$/g, '');
  const segment = cleaned ? `/${cleaned.split('/').map(encodeURIComponent).join('/')}` : '';
  return fetchAllPages<SrcEntry>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
      repo
    )}/src/${encodeURIComponent(commitOrBranch)}${segment}?pagelen=100`
  );
}

export function getFileContent(
  workspace: string,
  repo: string,
  commitOrBranch: string,
  path: string
): Promise<string> {
  const cleaned = path.replace(/^\/+/, '');
  const segment = cleaned.split('/').map(encodeURIComponent).join('/');
  return bbFetch<string>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
      repo
    )}/src/${encodeURIComponent(commitOrBranch)}/${segment}`,
    { raw: true }
  );
}

export async function getMyRepoPermission(
  workspace: string,
  repo: string
): Promise<'admin' | 'write' | 'read' | null> {
  const fullName = `${workspace}/${repo}`;
  const q = encodeURIComponent(`repository.full_name="${fullName}"`);
  try {
    const data = await bbFetch<Paginated<PermissionEntry>>(
      `/user/permissions/repositories?q=${q}`
    );
    return data.values[0]?.permission ?? null;
  } catch (e) {
    // The /user/permissions endpoint requires the `read:user:bitbucket`
    // scope. If the token lacks it we can still let the user try to commit;
    // a 403 on the commit itself will trigger the PR fallback.
    if (isScopeError(e)) return null;
    throw e;
  }
}

export interface CommitOptions {
  workspace: string;
  repo: string;
  branch: string;
  message: string;
  /** Path -> new content. Use `null` to delete. */
  files: Record<string, string | null>;
  /** Optional: when creating a new branch, the source branch/commit. */
  parents?: string;
  author?: string;
}

export async function commitFiles(opts: CommitOptions): Promise<Response> {
  const form = new FormData();
  form.set('message', opts.message);
  form.set('branch', opts.branch);
  if (opts.parents) form.set('parents', opts.parents);
  if (opts.author) form.set('author', opts.author);
  for (const [path, content] of Object.entries(opts.files)) {
    if (content === null) {
      form.append('files', path); // marks for delete
    } else {
      form.set(path, new Blob([content], { type: 'text/plain' }), path.split('/').pop());
    }
  }
  const url = `${API_BASE}/repositories/${encodeURIComponent(opts.workspace)}/${encodeURIComponent(
    opts.repo
  )}/src`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { Authorization: await authHeader() },
    body: form
  });
  if (!resp.ok) {
    let body: unknown = null;
    try {
      body = await resp.json();
    } catch {
      body = await resp.text().catch(() => null);
    }
    const msg =
      (body as { error?: { message?: string } } | null)?.error?.message ||
      (typeof body === 'string' ? body : resp.statusText);
    throw new BitbucketError(msg, resp.status, body);
  }
  return resp;
}

export async function createBranch(
  workspace: string,
  repo: string,
  newBranch: string,
  fromCommitOrBranch: string
): Promise<Branch> {
  return bbFetch<Branch>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/refs/branches`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newBranch, target: { hash: fromCommitOrBranch } })
    }
  );
}

export async function createPullRequest(
  workspace: string,
  repo: string,
  payload: {
    title: string;
    description?: string;
    source: string;
    destination: string;
    close_source_branch?: boolean;
  }
): Promise<PullRequest> {
  return bbFetch<PullRequest>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(repo)}/pullrequests`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: payload.title,
        description: payload.description ?? '',
        source: { branch: { name: payload.source } },
        destination: { branch: { name: payload.destination } },
        close_source_branch: payload.close_source_branch ?? false
      })
    }
  );
}

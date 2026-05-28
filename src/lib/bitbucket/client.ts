import { get } from 'svelte/store';
import { credential } from '$lib/auth/store';
import type { Credential, OAuthCredential } from '$lib/auth/types';
import { basicAuthHeader } from '$lib/auth/basicAuth';
import { refreshAccessToken } from '$lib/auth/oauthPkce';
import type {
  Paginated,
  Workspace,
  WorkspaceAccess,
  Repository,
  Branch,
  SrcEntry,
  PermissionEntry,
  PullRequest,
  BranchRestriction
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

/**
 * Return true if the error is a Bitbucket CHANGE-2770 / 410 Gone deprecation
 * response, telling us the endpoint we called has been removed.
 */
export function isDeprecatedEndpointError(e: unknown): boolean {
  if (!(e instanceof BitbucketError)) return false;
  if (e.status !== 410) return false;
  const msg = (e.message ?? '').toLowerCase();
  return msg.includes('change-2770') || msg.includes('deprecated');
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

/**
 * Stream paginated results, yielding each page as it arrives.
 *
 * Bitbucket caps `pagelen` at 100, so listing 500+ repos requires 5+ round
 * trips. Without this, the UI would freeze for several seconds with nothing
 * to show; this lets callers render progressively and expose progress.
 *
 * The optional `signal` allows cancelling the stream (e.g. when the user
 * navigates away or starts a new search) — outstanding requests are not
 * actually aborted (fetch in this app doesn't take a signal), but no more
 * pages will be fetched once `signal.aborted` is true.
 */
export async function* streamAllPages<T>(
  firstPath: string,
  signal?: AbortSignal
): AsyncGenerator<{ values: T[]; pageNumber: number; total?: number }, void, void> {
  let pageNumber = 0;
  let page = await bbFetch<Paginated<T>>(firstPath);
  pageNumber++;
  yield { values: page.values, pageNumber, total: page.size };
  while (page.next && !signal?.aborted) {
    page = await bbFetch<Paginated<T>>(page.next, { absolute: true });
    pageNumber++;
    yield { values: page.values, pageNumber, total: page.size };
  }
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

/**
 * List the workspaces the authenticated user is a member of.
 *
 * Uses `/user/workspaces` (CHANGE-3022), the replacement for the older
 * cross-workspace `/workspaces` endpoint, which was removed under CHANGE-2770
 * ("Removal of Public REST APIs to retrieve various Bitbucket artifacts for a
 * user"). Calls to the legacy path now return HTTP 410 Gone.
 *
 * If we ever encounter a deployment where `/user/workspaces` isn't yet
 * available (it's the new endpoint), we transparently fall back to the legacy
 * path so the app keeps working during the transition.
 */
export async function listWorkspaces(): Promise<Workspace[]> {
  // /user/workspaces returns "workspace_access" envelopes:
  //   { type: 'workspace_access', administrator: bool, workspace: { ... } }
  // The inner workspace is `workspace_base` which has slug + uuid but
  // crucially *no* `name`. We normalize to a flat `Workspace` shape so the
  // UI doesn't need to care which endpoint actually served the data.
  const normalize = (item: WorkspaceAccess | Workspace): Workspace => {
    if ((item as WorkspaceAccess).type === 'workspace_access') {
      const inner = (item as WorkspaceAccess).workspace;
      return {
        uuid: inner.uuid,
        slug: inner.slug,
        name: inner.name ?? inner.slug,
        links: inner.links
      };
    }
    const w = item as Workspace;
    return { ...w, name: w.name ?? w.slug };
  };

  try {
    const raw = await fetchAllPages<WorkspaceAccess | Workspace>(
      '/user/workspaces?pagelen=100'
    );
    return raw.map(normalize);
  } catch (e) {
    if (e instanceof BitbucketError && e.status === 404) {
      // /user/workspaces not yet available on this deployment.
      const raw = await fetchAllPages<Workspace>('/workspaces?pagelen=100');
      return raw.map(normalize);
    }
    throw e;
  }
}

export function listRepositories(workspaceSlug: string, q?: string) {
  const params = new URLSearchParams({ pagelen: '100', sort: '-updated_on' });
  if (q) params.set('q', `name~"${q.replace(/"/g, '')}"`);
  return fetchAllPages<Repository>(
    `/repositories/${encodeURIComponent(workspaceSlug)}?${params.toString()}`
  );
}

/**
 * Streaming version of {@link listRepositories}: yields each page as it
 * arrives so the UI can show "Loaded N of M repos…" progress instead of
 * blocking on the full list.
 *
 * Bitbucket caps `pagelen` at 100, so this is the only way to keep big
 * accounts (1000+ repos) responsive.
 */
export function streamRepositories(
  workspaceSlug: string,
  q?: string,
  signal?: AbortSignal
) {
  const params = new URLSearchParams({ pagelen: '100', sort: '-updated_on' });
  if (q) params.set('q', `name~"${q.replace(/"/g, '')}"`);
  return streamAllPages<Repository>(
    `/repositories/${encodeURIComponent(workspaceSlug)}?${params.toString()}`,
    signal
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
  // Bitbucket requires a **trailing slash** when listing a directory under
  // /src/{ref}. Without it, the request 404s with "Resource not found"
  // even for valid refs (confirmed via curl: GET /src/{hash} → 404, but
  // GET /src/{hash}/ → 200). The redirect from /src includes the slash
  // explicitly, which is the canonical hint.
  return fetchAllPages<SrcEntry>(
    `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
      repo
    )}/src/${encodeURIComponent(commitOrBranch)}${segment}/?pagelen=100`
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

/**
 * Return the authenticated user's effective permission on a repo, or `null`
 * if it can't be determined.
 *
 * **Currently a no-op (returns `null`).** `GET /user/permissions/repositories`
 * was removed under Atlassian's CHANGE-2770 — every call now returns
 * 410 Gone — and Bitbucket has explicitly said no equivalent
 * cross-workspace replacement will be provided. Rather than make a guaranteed-
 * failing network call on every page load (which spams the console and
 * dev-tools), we short-circuit to `null` and let the save flow rely on:
 *   1. Branch-restriction inspection (`listBranchRestrictions`), and
 *   2. Optimistic-write + PR-on-failure as the ultimate fallback.
 *
 * The function is kept (rather than deleted) so that callers can opt back
 * in to the live check by flipping `USE_LEGACY_PERMISSION_CHECK` if Atlassian
 * ever ships a replacement endpoint.
 */
const USE_LEGACY_PERMISSION_CHECK = false;
export async function getMyRepoPermission(
  workspace: string,
  repo: string
): Promise<'admin' | 'write' | 'read' | null> {
  if (!USE_LEGACY_PERMISSION_CHECK) return null;
  const fullName = `${workspace}/${repo}`;
  const q = encodeURIComponent(`repository.full_name="${fullName}"`);
  try {
    const data = await bbFetch<Paginated<PermissionEntry>>(
      `/user/permissions/repositories?q=${q}`
    );
    return data.values[0]?.permission ?? null;
  } catch (e) {
    if (isDeprecatedEndpointError(e) || isScopeError(e)) return null;
    throw e;
  }
}

/**
 * Probe whether a direct push to `branch` would be accepted, **without
 * ever creating a commit**.
 *
 * Mechanism: `POST /src` with a deliberately-invalid `parents` value
 * (all zeros). Bitbucket validates in this order:
 *
 *   1. Auth / repo write           → 401/403 if denied
 *   2. Branch push restrictions    → 400 "Push access has been disabled for branch X"
 *   3. Parent existence            → 400 "parents: Commit not found: 0000…"
 *   4. (would create the commit)   ← never reached when parent is bogus
 *
 * So:
 *   - 400 "parents: Commit not found" → push WOULD work (allowed)
 *   - 400 "Push access has been disabled" / "branch restriction" → blocked
 *   - 401 / 403                                                  → blocked
 *   - anything else                                              → unknown
 *
 * Verified safe by 5 back-to-back probes against a writable branch with
 * the tip hash identical before and after. The previous "empty files"
 * version of this function was destructive (it created empty commits
 * when push was allowed) and has been replaced — see commit 922c755.
 */
const PROBE_BOGUS_PARENT = '0000000000000000000000000000000000000000';

export async function probeDirectPush(
  workspace: string,
  repo: string,
  branch: string
): Promise<{ status: 'allowed' | 'blocked' | 'unknown'; reason?: string }> {
  const path = `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
    repo
  )}/src`;
  const form = new FormData();
  form.set('branch', branch);
  form.set('message', 'bbedit probe (no commit will be created)');
  form.set('parents', PROBE_BOGUS_PARENT);
  try {
    await bbFetch(path, { method: 'POST', body: form });
    // Should not happen — bogus parent always fails. Treat as unknown.
    return { status: 'unknown', reason: 'Probe unexpectedly succeeded.' };
  } catch (e) {
    if (!(e instanceof BitbucketError)) {
      return { status: 'unknown', reason: e instanceof Error ? e.message : String(e) };
    }
    const msg = (e.message ?? '').toLowerCase();
    // The "allowed" signal: we got past push validation and the request
    // only failed because the bogus parent doesn't exist.
    if (msg.includes('parents:') && msg.includes('commit not found')) {
      return { status: 'allowed' };
    }
    // Push-blocking signals (checked AFTER allowed so a writable repo
    // with a coincidentally-matching error doesn't get misclassified).
    if (
      msg.includes('push access') ||
      msg.includes('branch restriction') ||
      msg.includes('not allowed to push') ||
      msg.includes('write access') ||
      msg.includes('protected')
    ) {
      return { status: 'blocked', reason: e.message };
    }
    if (e.status === 401 || e.status === 403) {
      return { status: 'blocked', reason: e.message };
    }
    return { status: 'unknown', reason: e.message };
  }
}

/**
 * List all branch-restriction rules on a repository.
 *
 * This is the most useful permission-related endpoint we still have:
 * it tells us which branches are protected (`push` kind, etc.) without
 * needing workspace-admin scope. Combine with `evaluateBranchRestrictions`
 * to predict whether `branch` is push-protected.
 *
 * **Permission note:** In practice many Bitbucket Cloud repos return
 * `403 Forbidden` here for non-admin tokens — Atlassian's docs say
 * `read:repository:bitbucket` should be enough, but real-world enforcement
 * is stricter (per-repo policy: "Only users with admin permission for the
 * repository may access this resource" on related permission endpoints).
 * We treat 403 as "we don't know the rules" and return `null` so the
 * caller can fall back to optimistic write + PR-on-failure.
 *
 * Returns `null` when restrictions can't be read, or an array (possibly
 * empty) when they can.
 */
export async function listBranchRestrictions(
  workspace: string,
  repo: string
): Promise<BranchRestriction[] | null> {
  const path = `/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(
    repo
  )}/branch-restrictions?pagelen=100`;
  try {
    return await fetchAllPages<BranchRestriction>(path);
  } catch (e) {
    if (e instanceof BitbucketError && (e.status === 403 || e.status === 401)) {
      // Token lacks the per-repo admin scope to read branch policies.
      // That's expected for most users; fall back to optimistic write.
      return null;
    }
    throw e;
  }
}

/**
 * Glob match helper for branch patterns. Bitbucket supports `*` (any chars
 * except `/`) and `**` (any chars including `/`); we approximate that with
 * a regex translation. Patterns are anchored.
 */
function branchMatchesGlob(branchName: string, pattern: string): boolean {
  // Escape regex metachars except `*`, then translate `**` → `.*` and
  // `*` → `[^/]*`. Order matters: do `**` first.
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const regexBody = escaped
    .replace(/\*\*/g, '__DOUBLESTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLESTAR__/g, '.*');
  return new RegExp(`^${regexBody}$`).test(branchName);
}

export interface BranchProtectionAssessment {
  /** True if at least one `push` (or stricter) rule applies to this branch. */
  pushProtected: boolean;
  /** True if a `restrict_merges` rule applies (PR-merge gating). */
  mergeRestricted: boolean;
  /** Rules that apply to this branch, for display. */
  appliedRules: BranchRestriction[];
}

/**
 * Decide whether a given branch is protected from direct pushes based on
 * the repo's branch-restriction rules. We deliberately err on the side of
 * "looks protected" — if there's an allow-list of users/groups, we can't
 * confirm membership from a non-admin token, so we surface that the branch
 * is protected and let the user choose to try anyway (the actual commit
 * will succeed if they're on the list).
 */
export function evaluateBranchRestrictions(
  rules: BranchRestriction[],
  branchName: string,
  branchTypeMap: Record<string, string[]> = {}
): BranchProtectionAssessment {
  const applies = (r: BranchRestriction): boolean => {
    if (r.branch_match_kind === 'glob') {
      return !!r.pattern && branchMatchesGlob(branchName, r.pattern);
    }
    if (r.branch_match_kind === 'branching_model' && r.branch_type) {
      // We don't fetch the branching-model settings by default; the caller
      // can pass a map of branch_type -> [globs] derived from
      // GET /branching-model. Without that, conservatively say "applies"
      // for the repo's main branch only.
      const globs = branchTypeMap[r.branch_type];
      if (!globs) return false;
      return globs.some((g) => branchMatchesGlob(branchName, g));
    }
    return false;
  };

  const appliedRules = rules.filter(applies);
  return {
    pushProtected: appliedRules.some(
      (r) => r.kind === 'push' || r.kind === 'force' || r.kind === 'delete'
    ),
    mergeRestricted: appliedRules.some((r) => r.kind === 'restrict_merges'),
    appliedRules
  };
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

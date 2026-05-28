export interface Paginated<T> {
  values: T[];
  next?: string;
  previous?: string;
  page?: number;
  pagelen?: number;
  size?: number;
}

export interface Workspace {
  uuid: string;
  slug: string;
  name: string;
  links?: { avatar?: { href: string }; self?: { href: string } };
}

/**
 * Wrapper item returned by `GET /user/workspaces` (CHANGE-3022).
 *
 * Unlike the legacy `/workspaces` endpoint, this one returns an "access"
 * envelope per workspace, indicating whether the caller is a workspace
 * administrator. The inner `workspace` object is `workspace_base` — it
 * has `uuid`, `slug`, and `links`, but *not* `name`.
 */
export interface WorkspaceAccess {
  type: 'workspace_access';
  administrator: boolean;
  workspace: {
    type: 'workspace_base' | 'workspace';
    uuid: string;
    slug: string;
    name?: string;
    links?: { avatar?: { href: string }; self?: { href: string } };
  };
}

export interface Repository {
  uuid: string;
  slug: string;
  full_name: string;
  name: string;
  description?: string;
  is_private: boolean;
  mainbranch?: { name: string; type: string };
  workspace: { slug: string; name: string; uuid: string };
  links?: { avatar?: { href: string } };
}

export interface Branch {
  name: string;
  target: { hash: string; date?: string; message?: string };
  type: string;
}

export interface SrcEntry {
  type: 'commit_file' | 'commit_directory';
  path: string;
  size?: number;
  mimetype?: string | null;
  commit?: { hash: string };
}

export interface PermissionEntry {
  type: string;
  permission: 'admin' | 'write' | 'read';
  user?: { uuid: string; nickname?: string };
  repository: { full_name: string; uuid: string };
}

export interface PullRequest {
  id: number;
  title: string;
  state: string;
  links: { html: { href: string } };
}

export interface ApiError {
  type: 'error';
  error: { message: string; detail?: string };
}

/**
 * A single branch-restriction rule, as returned by
 * `GET /repositories/{ws}/{repo}/branch-restrictions`.
 *
 * `kind` controls *what* is restricted: `push`, `delete`, `force`,
 * `restrict_merges`, and a number of merge-check kinds
 * (`require_approvals_to_merge`, etc.). Only the destructive kinds matter for
 * predicting whether a direct commit will be rejected.
 *
 * `branch_match_kind` is either `glob` (in which case `pattern` is a glob like
 * `release/*` or `main`) or `branching_model` (in which case `branch_type`
 * names a branch class like `feature`, `release`, …).
 *
 * `users`/`groups` are the *allow-list*: if a `push` restriction has a
 * non-empty `users` list and the current user's uuid is in it, they can
 * still push. We don't have the workspace-admin scope to confirm group
 * membership, so we treat "any allow-list present" as "we can't be sure"
 * and let the actual commit attempt be the source of truth.
 */
export interface BranchRestriction {
  id: number;
  kind: string;
  branch_match_kind: 'glob' | 'branching_model';
  pattern?: string;
  branch_type?: string;
  value?: number | null;
  users?: Array<{ uuid?: string; nickname?: string }>;
  groups?: Array<{ slug?: string; name?: string }>;
}

import {
  commitFiles,
  createBranch,
  createPullRequest,
  getBranch,
  getMyRepoPermission,
  BitbucketError
} from '$lib/bitbucket/client';

export interface SaveContext {
  workspace: string;
  repo: string;
  branch: string;
  path: string;
  content: string;
  message: string;
}

export type SaveOutcome =
  | { kind: 'direct'; branch: string }
  | { kind: 'pr-required'; newBranch: string; prUrl: string }
  | { kind: 'pr-optional-created'; newBranch: string; prUrl: string };

export interface SavePlan {
  /** Whether we expect to be able to write directly to opts.branch. */
  canWriteDirect: boolean;
  /** True if we couldn't actually check (CHANGE-2770) — we'll just try. */
  optimistic?: boolean;
  /** User-visible reason if not. */
  reason?: string;
}

export async function planSave(workspace: string, repo: string, branch: string): Promise<SavePlan> {
  try {
    const perm = await getMyRepoPermission(workspace, repo);
    if (perm === null) {
      // Bitbucket removed the cross-workspace permission endpoint
      // (CHANGE-2770). We can no longer pre-check, so optimistically allow
      // direct write — the commit attempt will surface a real failure and
      // the caller can fall back to the PR flow via isBranchRestrictionError.
      return { canWriteDirect: true, optimistic: true };
    }
    if (perm === 'read') {
      return { canWriteDirect: false, reason: 'You only have read permission on this repo.' };
    }
    // Even with write, branch may be protected; we'll discover that on first attempt.
    return { canWriteDirect: true };
  } catch (e) {
    return {
      canWriteDirect: false,
      reason: e instanceof Error ? e.message : 'Permission check failed.'
    };
  }
}

export async function commitDirect(ctx: SaveContext): Promise<void> {
  await commitFiles({
    workspace: ctx.workspace,
    repo: ctx.repo,
    branch: ctx.branch,
    message: ctx.message,
    files: { [ctx.path]: ctx.content }
  });
}

export async function commitViaPullRequest(
  ctx: SaveContext,
  newBranchName: string,
  prTitle: string,
  prDescription = ''
): Promise<{ prUrl: string; newBranch: string }> {
  // Resolve the source branch tip hash.
  const src = await getBranch(ctx.workspace, ctx.repo, ctx.branch);
  await createBranch(ctx.workspace, ctx.repo, newBranchName, src.target.hash);
  await commitFiles({
    workspace: ctx.workspace,
    repo: ctx.repo,
    branch: newBranchName,
    message: ctx.message,
    files: { [ctx.path]: ctx.content }
  });
  const pr = await createPullRequest(ctx.workspace, ctx.repo, {
    title: prTitle,
    description: prDescription,
    source: newBranchName,
    destination: ctx.branch
  });
  return { prUrl: pr.links.html.href, newBranch: newBranchName };
}

export function isBranchRestrictionError(e: unknown): boolean {
  if (!(e instanceof BitbucketError)) return false;
  if (e.status === 403 || e.status === 401) return true;
  // Sometimes 400 with a branch restriction message.
  const msg = e.message?.toLowerCase() ?? '';
  return msg.includes('branch restriction') || msg.includes('protected');
}

export function suggestNewBranchName(filename: string): string {
  const slug = filename
    .replace(/^.*\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9-_.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  return `edit/${slug || 'change'}-${stamp}`;
}

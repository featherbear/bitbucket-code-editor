import {
  commitFiles,
  createBranch,
  createPullRequest,
  getBranch,
  getMyRepoPermission,
  listBranchRestrictions,
  evaluateBranchRestrictions,
  probeDirectPush,
  BitbucketError,
  type BranchProtectionAssessment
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
  /** Branch-restriction details when the branch looks protected. */
  protection?: BranchProtectionAssessment;
}

export async function planSave(workspace: string, repo: string, branch: string): Promise<SavePlan> {
  // 1. Check explicit read-only permission first (cheap and definitive on the
  //    rare deployments where /user/permissions/repositories still works).
  let perm: 'admin' | 'write' | 'read' | null = null;
  try {
    perm = await getMyRepoPermission(workspace, repo);
  } catch (e) {
    return {
      canWriteDirect: false,
      reason: e instanceof Error ? e.message : 'Permission check failed.'
    };
  }
  if (perm === 'read') {
    return { canWriteDirect: false, reason: 'You only have read permission on this repo.' };
  }

  // 2. Check branch-restriction rules. This is the *reliable* way to predict
  //    protected branches post-CHANGE-2770: it doesn't need workspace-admin
  //    scope and tells us what's blocked, why, and for whom.
  let protection: BranchProtectionAssessment | undefined;
  let rules: Awaited<ReturnType<typeof listBranchRestrictions>>;
  try {
    rules = await listBranchRestrictions(workspace, repo);
  } catch (e) {
    // Network/transport failure — not a 403 (those are already mapped to
    // null inside listBranchRestrictions). Fall through to optimistic-write.
    return {
      canWriteDirect: true,
      optimistic: true,
      reason: `Couldn't check branch protection (${
        e instanceof Error ? e.message : String(e)
      }). Will try direct commit and fall back to a PR if rejected.`
    };
  }
  if (rules === null) {
    // Token isn't allowed to read branch restrictions (the common 403
    // case for non-admin tokens). Use the bogus-parent probe to ask
    // Bitbucket whether a push would be accepted, *without* creating a
    // commit. See probeDirectPush's docstring for why this is safe.
    const probe = await probeDirectPush(workspace, repo, branch);
    if (probe.status === 'blocked') {
      return {
        canWriteDirect: false,
        reason: probe.reason ?? `Direct push to \`${branch}\` is blocked.`
      };
    }
    if (probe.status === 'allowed') {
      return { canWriteDirect: true };
    }
    return { canWriteDirect: true, optimistic: true, reason: probe.reason };
  }
  protection = evaluateBranchRestrictions(rules, branch);

  if (protection.pushProtected) {
    return {
      canWriteDirect: false,
      protection,
      reason: `Branch \`${branch}\` is push-protected by ${protection.appliedRules.length} rule(s); saving will open a PR instead.`
    };
  }

  // 3. No protection rules apply. If we never got an explicit permission
  //    (which is now the common case), we're optimistic.
  if (perm === null) {
    return { canWriteDirect: true, optimistic: true, protection };
  }
  return { canWriteDirect: true, protection };
}

/**
 * Commit one file directly to `branch`. Returns the new commit hash if
 * Bitbucket included it in the response headers (it does in practice —
 * the `Location` header points at `.../commit/{hash}`), otherwise null.
 */
export async function commitDirect(ctx: SaveContext): Promise<string | null> {
  const resp = await commitFiles({
    workspace: ctx.workspace,
    repo: ctx.repo,
    branch: ctx.branch,
    message: ctx.message,
    files: { [ctx.path]: ctx.content }
  });
  return extractCommitHash(resp);
}

export async function commitViaPullRequest(
  ctx: SaveContext,
  newBranchName: string,
  prTitle: string,
  prDescription = ''
): Promise<{ prUrl: string; prId: number; newBranch: string; commitHash: string | null }> {
  // Resolve the source branch tip hash.
  const src = await getBranch(ctx.workspace, ctx.repo, ctx.branch);
  await createBranch(ctx.workspace, ctx.repo, newBranchName, src.target.hash);
  const commitResp = await commitFiles({
    workspace: ctx.workspace,
    repo: ctx.repo,
    branch: newBranchName,
    message: ctx.message,
    files: { [ctx.path]: ctx.content }
  });
  const commitHash = extractCommitHash(commitResp);
  const pr = await createPullRequest(ctx.workspace, ctx.repo, {
    title: prTitle,
    description: prDescription,
    source: newBranchName,
    destination: ctx.branch
  });
  return { prUrl: pr.links.html.href, prId: pr.id, newBranch: newBranchName, commitHash };
}

/**
 * Bitbucket's `POST /src` returns 201 and points the `Location` header at
 * `https://api.bitbucket.org/2.0/repositories/{ws}/{repo}/commit/{hash}`.
 * Extract that hash for display ("Committed abc1234").
 */
function extractCommitHash(resp: Response): string | null {
  const loc = resp.headers.get('Location') ?? resp.headers.get('location');
  if (!loc) return null;
  const m = loc.match(/\/commit\/([0-9a-f]+)/i);
  return m?.[1] ?? null;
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

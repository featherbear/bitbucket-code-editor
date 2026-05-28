/**
 * Helpers for deep-linking into Atlassian's "Create API token with scopes" UI.
 *
 * The `id.atlassian.com` token-management page accepts the following query
 * parameters to prefill the create-token dialog:
 *
 *   ?autofillToken                — open the dialog immediately (flag, no value)
 *   &appId=<appId>                — preselect the target app (e.g. "bitbucket")
 *   &selectedScopes=<encoded>     — preselect scopes. The value must be a
 *                                   URI-encoded JSON-stringified array of scope
 *                                   strings, OR the literal string `all` to tick
 *                                   every scope for the chosen app.
 *   &expiryDays=<n|max>           — preselect the expiry (1..365 or "max")
 *
 * Example (confirmed working):
 *   https://id.atlassian.com/manage-profile/security/api-tokens
 *     ?autofillToken&expiryDays=max&appId=bitbucket&selectedScopes=all
 *
 * If Atlassian changes this surface, the link still degrades to the regular
 * API-tokens page — users can fall back to creating the token manually.
 */

export const BITBUCKET_TOKENS_FALLBACK_URL =
  'https://id.atlassian.com/manage-profile/security/api-tokens';

/**
 * Minimum scopes required by this app for full functionality
 * (browse + read + edit + open PRs). Keep alphabetised by category.
 *
 * Why each scope:
 *   read:account                  — GET /user (display name/avatar)
 *   read:user:bitbucket           — required by any `/user/*` endpoint,
 *                                   including `/user/workspaces`. Atlassian's
 *                                   own support article calls this out:
 *                                   "Basic Auth … an API token that has at
 *                                    least the scopes read:user:bitbucket and
 *                                    read:workspace:bitbucket."
 *                                   Without it, `/user/workspaces` returns an
 *                                   empty list (or 401 depending on token).
 *   read:workspace:bitbucket      — read workspace metadata
 *   read:project:bitbucket        — Workspace projects appear in repo listings
 *   read:repository:bitbucket     — GET /repositories/{ws}, /refs/branches,
 *                                   /src, /branch-restrictions
 *   write:repository:bitbucket    — POST /src (commits), POST /refs/branches
 *   read:pullrequest:bitbucket    — Read PR metadata (for the optional PR step)
 *   write:pullrequest:bitbucket   — POST /pullrequests
 */
export const BITBUCKET_SCOPES = [
  'read:account',
  'read:user:bitbucket',
  'read:workspace:bitbucket',
  'read:project:bitbucket',
  'read:repository:bitbucket',
  'write:repository:bitbucket',
  'read:pullrequest:bitbucket',
  'write:pullrequest:bitbucket'
] as const;

export type BitbucketScope = (typeof BITBUCKET_SCOPES)[number];

export interface TokenCreateUrlOptions {
  /** Target Atlassian app — `bitbucket` for our use case. */
  appId: string;
  /** Specific scope list, or `'all'` to tick every scope for that app. */
  scopes: readonly string[] | 'all';
  /** Number of days (1–365) or `'max'` for the longest allowed expiry. */
  expiryDays?: number | 'max';
}

/**
 * Build a deep link that opens Atlassian's token-create dialog with the
 * given app + scopes + expiry preselected.
 *
 * Important: `selectedScopes` is a URI-encoded JSON-stringified array
 * (e.g. `%5B%22read%3Aaccount%22%2C...%5D`), not a comma-separated list.
 * The literal string `all` is also accepted to select every scope.
 */
export function buildTokenCreateUrl(opts: TokenCreateUrlOptions): string {
  const url = new URL(BITBUCKET_TOKENS_FALLBACK_URL);

  // `autofillToken` is a value-less flag; URLSearchParams would emit `=`
  // even for empty strings, so we build the query manually.
  const parts: string[] = ['autofillToken'];
  if (opts.expiryDays !== undefined) {
    parts.push(`expiryDays=${encodeURIComponent(String(opts.expiryDays))}`);
  }
  parts.push(`appId=${encodeURIComponent(opts.appId)}`);

  const scopesValue =
    opts.scopes === 'all'
      ? 'all'
      : encodeURIComponent(JSON.stringify([...opts.scopes]));
  parts.push(`selectedScopes=${scopesValue}`);

  url.search = parts.join('&');
  return url.toString();
}

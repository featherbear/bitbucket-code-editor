/**
 * Helpers for deep-linking into Atlassian's "Create API token with scopes" UI.
 *
 * The `id.atlassian.com` token-management page accepts the following query
 * parameters to prefill the create-token dialog:
 *
 *   ?autofillToken                — open the dialog immediately
 *   &appId=<appId>                — preselect the target app (e.g. "bitbucket")
 *   &selectedScopes=<csv|all>     — preselect scopes (comma-separated) or "all"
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
 */
export const BITBUCKET_SCOPES = [
  'read:account',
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
 */
export function buildTokenCreateUrl(opts: TokenCreateUrlOptions): string {
  const url = new URL(BITBUCKET_TOKENS_FALLBACK_URL);
  // `autofillToken` is a value-less flag; URLSearchParams will emit `=` even
  // for empty strings, so we append it manually.
  url.search = 'autofillToken';
  const params = new URLSearchParams();
  if (opts.expiryDays !== undefined) {
    params.set('expiryDays', String(opts.expiryDays));
  }
  params.set('appId', opts.appId);
  params.set('selectedScopes', opts.scopes === 'all' ? 'all' : opts.scopes.join(','));
  url.search += '&' + params.toString();
  return url.toString();
}

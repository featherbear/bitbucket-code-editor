export type AuthMethod = 'api-token' | 'oauth';

/**
 * Basic-auth credential for Bitbucket Cloud.
 *
 * As of 2025-09-09 Bitbucket Cloud no longer issues new app passwords, and on
 * 2026-06-09 all remaining app passwords are disabled. The replacement is an
 * "API token with scopes" created from Atlassian account settings; it is used
 * with HTTP Basic auth, but the **username must be your Atlassian account
 * email**, not your Bitbucket username.
 *
 * The `kind: 'app-password'` value is retained for backwards-compatibility
 * with credentials saved by older builds of this app and is treated
 * identically at runtime.
 */
export interface BasicCredential {
  kind: 'api-token' | 'app-password';
  /** Atlassian email for API tokens; Bitbucket username for legacy app passwords. */
  username: string;
  /** API token (preferred) or legacy app password / access token. */
  token: string;
}

export interface OAuthCredential {
  kind: 'oauth';
  clientId: string;
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms when access token expires. */
  expiresAt: number;
  scopes?: string;
}

export type Credential = BasicCredential | OAuthCredential;

export interface BitbucketUser {
  uuid: string;
  account_id?: string;
  display_name: string;
  nickname?: string;
  links?: { avatar?: { href: string } };
}

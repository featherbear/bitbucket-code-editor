import type { BasicCredential } from './types';

/**
 * Build a credential for HTTP Basic auth against the Bitbucket Cloud REST API.
 *
 * For API tokens (the current method) `username` must be the Atlassian
 * account email. For legacy app passwords it was the Bitbucket username.
 */
export function makeApiTokenCredential(
  emailOrUsername: string,
  token: string
): BasicCredential {
  return {
    kind: 'api-token',
    username: emailOrUsername.trim(),
    token: token.trim()
  };
}

export function basicAuthHeader(cred: BasicCredential): string {
  // Browsers expose btoa for base64-encoding ASCII.
  const encoded = btoa(`${cred.username}:${cred.token}`);
  return `Basic ${encoded}`;
}

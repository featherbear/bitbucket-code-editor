# Bitbucket Editor

A **client-side-only** single-page web application (SvelteKit + TypeScript + Tailwind) that
connects directly to [Bitbucket Cloud](https://bitbucket.org) and lets you browse, view, and
edit files across branches. There is **no backend** — all calls go from your browser straight to
`https://api.bitbucket.org`. Your credentials never leave your machine.

## Features

- 🔐 Two auth methods:
  - **API Token with scopes** (Basic auth) — paste your Atlassian email + token. This is the modern replacement for the now-deprecated Bitbucket app passwords.
  - **OAuth 2.0 with PKCE** — register an OAuth consumer in Bitbucket; no client secret needed.
- 🗂️ Workspace + repo browser with name filtering.
- 🌿 Branch picker for any repo.
- 📁 Lazy-loaded file tree.
- ✍️ **CodeMirror 6** editor with:
  - Syntax highlighting for JS/TS/JSON/HTML/CSS/Markdown/Python/YAML/XML/Java/Rust and more.
  - Autocomplete, history, search, bracket matching, code folding, line wrapping.
  - Optional **JSON Schema** validation/completion/hover (via `codemirror-json-schema`).
- 💾 Smart save flow:
  1. Checks your effective repository permission.
  2. If write is allowed, commits directly to the selected branch.
  3. If write is blocked (read-only role *or* branch restriction returned a 4xx),
     prompts you to create a new branch + open a **Pull Request** against the original branch.
  4. After a successful direct commit, still offers to open a PR against the repo's main branch.

## Quick start

This project uses [pnpm](https://pnpm.io) for package management. If you don't have it yet:

```bash
npm install -g pnpm
# or:  corepack enable && corepack prepare pnpm@latest --activate
```

Then:

```bash
pnpm install
pnpm dev
```

Open <http://localhost:5173>.

To produce a static build (deploy anywhere — S3, GitHub Pages, Netlify, Bitbucket Pages, etc.):

```bash
pnpm build
# output in ./build
```

## Auth setup

### Option A: API Token with scopes (fastest)

> ⚠️ **App passwords are being removed.** As of **September 9, 2025** Bitbucket Cloud no
> longer issues new app passwords, and on **June 9, 2026** all remaining app passwords stop
> working. Use an API token instead.

**Fastest path (one click):** open the connect screen's **"Create API token (prefilled
scopes)"** button. It deep-links to Atlassian's
[Create API token with scopes](https://id.atlassian.com/manage-profile/security/api-tokens?autofillToken&expiryDays=max&appId=bitbucket&selectedScopes=%5B%22read%3Aaccount%22%2C%22read%3Auser%3Abitbucket%22%2C%22read%3Aworkspace%3Abitbucket%22%2C%22read%3Aproject%3Abitbucket%22%2C%22read%3Arepository%3Abitbucket%22%2C%22write%3Arepository%3Abitbucket%22%2C%22read%3Apullrequest%3Abitbucket%22%2C%22write%3Apullrequest%3Abitbucket%22%5D)
dialog with the **Bitbucket** app, all required scopes, a default name, and the maximum
expiry (1 year) already filled in. Just hit **Create**, copy the token, and paste it back
into the app. (You can change the name or expiry first if you prefer.)

**Manual path:**

1. Go to <https://id.atlassian.com/manage-profile/security/api-tokens>.
2. Click **Create API token with scopes**.
3. Name it (e.g. *Bitbucket Editor*), pick an expiry, and select **Bitbucket** as the app.
4. Grant at minimum:
   - `read:account` — current user (display name, avatar)
   - `read:user:bitbucket` — required by `/user/workspaces` (without it the
     workspaces list is empty)
   - `read:workspace:bitbucket` — read workspace metadata
   - `read:project:bitbucket` — read project info attached to repos
   - `read:repository:bitbucket` — read repos, branches, file contents,
     branch restrictions (used to predict protected branches)
   - `write:repository:bitbucket` — commit and create branches
   - `read:pullrequest:bitbucket` — read PRs
   - `write:pullrequest:bitbucket` — open PRs
5. Copy the token (it's shown only once).
6. On the connect screen, choose the **API Token** tab and enter:
   - **Email** → your **Atlassian account email** (found under *Email aliases* in your
     Bitbucket personal settings) — **not** your Bitbucket username.
   - **Token** → the API token you just created.

### Option B: OAuth 2.0 with PKCE

1. In your Bitbucket workspace, go to **Workspace settings → OAuth consumers → Add consumer**.
2. Settings:
   - **Callback URL**: `http://localhost:5173/oauth/callback` (or your deployed origin + `/oauth/callback`).
   - **This is a private consumer**: **unchecked** (PKCE requires a public client).
   - **Permissions**: same scopes as above (`Account: read`, `Repositories: read/write/admin`, `Pull requests: write`).
3. Copy the generated **Key** — that's your Client ID.
4. On the connect screen, choose the **OAuth 2.0 (PKCE)** tab, paste the Client ID, and click
   *Continue to Bitbucket*.

The access token (and refresh token) are stored in `localStorage` and refreshed automatically
when expired.

## Architecture

```
src/
├── app.css            # Tailwind entry
├── app.html           # SvelteKit HTML shell
├── lib/
│   ├── auth/          # Auth types, store, App Password helpers, OAuth PKCE
│   ├── bitbucket/     # Typed API client (workspaces, repos, branches, src, commits, PRs)
│   ├── editor/        # CodeMirror wrapper + language detection + JSON Schema helpers
│   ├── components/    # FileTree
│   └── save/          # planSave / commitDirect / commitViaPullRequest
└── routes/
    ├── +layout.{ts,svelte}        # SPA-only layout, header, sign-out
    ├── +page.svelte               # Connect screen (App Password / OAuth tabs)
    ├── oauth/callback/+page.svelte
    ├── workspaces/+page.svelte    # Workspace + repo picker
    ├── repo/[workspace]/[repo]/+page.svelte   # Main editor view
    └── settings/+page.svelte
```

- **SPA mode** is enforced via `export const ssr = false; export const prerender = false;` in
  `+layout.ts`, and `@sveltejs/adapter-static` with `fallback: 'index.html'`.
- All API calls go through `src/lib/bitbucket/client.ts`, which injects the correct
  `Authorization` header, retries once on 401 by refreshing the OAuth token, and surfaces typed
  errors via `BitbucketError`.

## CORS

`https://api.bitbucket.org` returns the appropriate CORS headers for authenticated requests, so
no proxy is needed. If you self-host the static build under a custom domain, make sure your
OAuth consumer's callback URL matches that origin.

## Editor: schema-aware validation

CodeMirror 6 doesn't ship a full IntelliSense engine like Monaco. Out of the box this app gives
you syntax highlighting + autocomplete + lint hooks. For **JSON Schema-driven completion and
validation**, the `codemirror-json-schema` package is already wired up — pass a schema to the
`<CodeEditor />` component via the `jsonSchema` prop:

```svelte
<CodeEditor bind:value={text} filename="package.json" jsonSchema={mySchema} />
```

(The UI currently does not expose a per-file schema picker — adding that is a small follow-up.)

If you later need full TypeScript IntelliSense in the browser, look at
[`@valtown/codemirror-ts`](https://www.npmjs.com/package/@valtown/codemirror-ts), which runs the
TS language service in a Web Worker (still no backend required).

## Security notes

- Credentials live only in `localStorage`. Sign out clears them.
- Anyone with access to your browser profile can read them. Don't use shared machines.
- Tokens are sent only to `https://api.bitbucket.org` and `https://bitbucket.org/site/oauth2/...`.

## License

MIT

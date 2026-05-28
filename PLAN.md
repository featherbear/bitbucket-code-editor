# PLAN.md — Bitbucket Editor

A living plan document. Update whenever scope, architecture, or major decisions
change. Pair with [AGENTS.md](./AGENTS.md) for the conventions an AI agent (or
human) should follow while editing this repo.

Last updated: 2026-05-28

## Goal

A **single-page, client-side-only** web application that lets a developer
browse, view, and edit files in any Bitbucket Cloud repository they have
access to, across branches, without a backend server.

## Non-goals

- Hosting a backend, proxy, or auth broker.
- Acting as a full IDE (no language server, no test runner, no debugger).
- Mirroring all Bitbucket UI features (issues, pipelines, etc.).
- Multi-provider support (GitHub/GitLab) — Bitbucket Cloud only.

## High-level decisions (locked)

| Area | Choice | Rationale |
|---|---|---|
| Framework | **SvelteKit** with `@sveltejs/adapter-static` | SPA-friendly routing + conventions, no server runtime needed. |
| Language | **TypeScript**, strict mode | Type safety across API/edit boundary. |
| Styling | **Tailwind CSS** | Fast UI iteration; small footprint with purge. |
| Package manager | **pnpm** (>= 10) | Faster, content-addressed, deterministic; `.npmrc` sets `auto-install-peers=true`. |
| Editor | **CodeMirror 6** + per-language packs + `codemirror-json-schema` | Lightweight, extensible; schema validation when desired. |
| Auth methods | (a) **API Token with scopes** (Basic, `email:token`); (b) **OAuth 2.0 with PKCE** (no client secret) | Both work fully client-side. App passwords are explicitly NOT supported for new connections (deprecated; disabled 2026-06-09). |
| Credential storage | `localStorage`, plaintext | Personal-tool scope; user can sign out to clear. Passphrase encryption was considered and declined. |
| Save flow | Permission-check → direct commit if allowed → fallback "new branch + PR" if blocked; after direct commit, **offer** a PR. | Matches the user's stated requirement. |

## Architecture

```
src/
├── app.css                # Tailwind entry + global editor styles
├── app.html               # SvelteKit HTML shell
├── app.d.ts
├── lib/
│   ├── auth/
│   │   ├── types.ts       # BasicCredential (api-token | legacy app-password) | OAuthCredential
│   │   ├── basicAuth.ts   # makeApiTokenCredential, basicAuthHeader (email:token)
│   │   ├── oauthPkce.ts   # PKCE begin/complete/refresh
│   │   └── store.ts       # Svelte stores + localStorage persistence
│   ├── bitbucket/
│   │   ├── types.ts       # Paginated, Workspace, Repository, Branch, SrcEntry, PR, ...
│   │   └── client.ts      # bbFetch (auth header + 401-refresh), fetchAllPages,
│   │                      # listWorkspaces/Repositories/Branches/Src, getFileContent,
│   │                      # commitFiles, createBranch, createPullRequest,
│   │                      # getMyRepoPermission
│   ├── editor/
│   │   ├── languages.ts   # languageForFilename, jsonSchemaExtensions
│   │   └── CodeEditor.svelte
│   ├── components/
│   │   └── FileTree.svelte
│   └── save/
│       └── saveFlow.ts    # planSave, commitDirect, commitViaPullRequest,
│                          # isBranchRestrictionError, suggestNewBranchName
└── routes/
    ├── +layout.ts             # ssr=false, prerender=false, csr=true (SPA)
    ├── +layout.svelte         # Header, nav, sign-out, footer
    ├── +page.svelte           # Connect screen (API Token / OAuth tabs)
    ├── oauth/callback/+page.svelte
    ├── workspaces/+page.svelte
    ├── repo/[workspace]/[repo]/+page.svelte   # Main editor view
    └── settings/+page.svelte
```

### Data flow

1. User connects (API token or OAuth PKCE) → `credential` store populated, persisted in
   `localStorage`.
2. `bbFetch` injects `Authorization` automatically; OAuth tokens auto-refresh on 401.
3. UI calls high-level client functions (no component should call `fetch` directly to
   Bitbucket).
4. Save flow: `planSave` → `commitDirect` or `commitViaPullRequest`; PR dialog handles
   both the *required-fallback* and the *optional-after-direct-commit* paths.

## Done

- [x] SvelteKit + TS + Tailwind scaffolding (`adapter-static`, SPA mode)
- [x] Auth: API Token (Basic, email:token) + OAuth 2.0 PKCE with refresh
- [x] Typed Bitbucket client with pagination + 401-refresh
- [x] CodeMirror 6 editor with multi-language detection + optional JSON Schema
- [x] Workspace/repo/branch pickers + lazy file tree
- [x] Smart save flow (direct commit, fallback PR, optional PR after direct commit)
- [x] Settings + sign-out
- [x] Switched from npm to pnpm
- [x] Migrated UI/docs off deprecated app passwords to API tokens with scopes
- [x] README with both auth setups
- [x] Deep-link to Atlassian's "Create API token with scopes" dialog with Bitbucket
      app + required scopes prefilled (`src/lib/auth/tokenSetup.ts`)
- [x] Email-vs-username inline hint on the connect form

## Backlog (no commitment, in rough priority)

1. **Legacy credential banner** — detect `kind: 'app-password'` in store and show a
   one-time prompt to re-connect with an API token before 2026-06-09.
2. **Code-split CodeMirror language packs** — initial editor chunk is ~1.25 MB; dynamic
   imports per filename extension can dramatically shrink first paint.
3. **JSON Schema settings UI** — let users associate file globs → schema URLs. The
   plumbing in `editor/languages.ts` already supports it.
4. **Diff preview before commit** — show before/after diff in a modal.
5. **Conflict detection on save** — if the branch tip moved since file open, warn user.
6. **Search across repo** — surface Bitbucket's source search endpoint.
7. **Image / binary handling** — currently we only render text files; detect binaries by
   `mimetype` and show a sensible "binary file" placeholder.
8. **Per-deployment OAuth callback helper** — detect runtime origin and link to the right
   "Add OAuth consumer" page with the correct callback prefilled.
9. **CI** — GitHub Actions / Bitbucket Pipelines workflow using pnpm cache that runs
   `pnpm check` + `pnpm build` and uploads `./build`.
10. **Token expiry telemetry** — proactively detect upcoming API token expiry and warn.
11. **TS IntelliSense in browser** — investigate `@valtown/codemirror-ts` for repos that
    are primarily TS/JS.

## Out of scope (declined)

- Encryption-at-rest of credentials behind a passphrase (declined by product).
- Auto-bundling common JSON Schemas (declined by product).
- Backend proxy for CORS or token brokering.
- Self-hosted Bitbucket Server / Data Center support.

## Risks / known issues

- **Bundle size**: ~1.25 MB editor chunk pre-gzip; ~440 kB gzipped. Mitigation: code-split
  language packs (Backlog #2).
- **Branch restrictions**: detected only on commit attempt (4xx) — UX recovers but the
  first save click looks like a failure to the user. Could be improved by querying
  `/branch-restrictions` up front.
- **App password deprecation**: stored legacy `app-password` credentials continue to work
  via Basic auth, but they will break on 2026-06-09. We rely on the user noticing; add
  the legacy banner (Backlog #1) before then.
- **OAuth callback per origin**: Bitbucket consumers allow one callback URL each. Users
  deploying must register a second consumer or change the URL.

## Changelog

- **2026-05-28** Reliable branch-protection detection via dry-run probe.
  - Without `/user/permissions/repositories` (CHANGE-2770 — gone) and with
    `/branch-restrictions` returning 403 to non-admin tokens, there was no
    reliable way to predict whether a direct commit to a protected branch
    would succeed. The UI showed "Direct write OK" optimistically, which
    was misleading.
  - New `probeDirectPush(workspace, repo, branch)` in
    `src/lib/bitbucket/client.ts`. Trick: `POST /src` with no `files=`
    field makes Bitbucket validate the *push* before it considers the
    payload, so we get one of:
      - 400 "Push access has been disabled for branch X" → `blocked`
      - 400 about missing files / commit message         → `allowed`
      - 401 / 403                                        → `blocked`
      - anything else                                    → `unknown`
    No commit is ever created.
  - `planSave()` now uses the probe whenever `listBranchRestrictions` is
    inaccessible (the common case for non-admin users), giving an
    authoritative answer instead of guessing.
  - The branch-protection badge in the repo editor now distinguishes
    three states: **green** "Direct write OK" (verified), **slate**
    "Direct write — unverified" (probe inconclusive — falls back to
    optimistic), **amber** "PR required" (verified blocked). All badges
    have a tooltip explaining what we know.
- **2026-05-28** Three real-world bugs hit on `asecurityteam/app-management-data`:
  - `/src/main` → **404** because Bitbucket sometimes reports
    `repo.mainbranch.name` for a branch that doesn't actually exist
    (e.g. a stale default branch). `loadRepo()` in the repo editor route
    now validates `mainbranch.name` against the live branches list and
    falls back to `branches[0]` with a non-blocking warning. Also handles
    the "no branches at all" case.
  - `/user/permissions/repositories` → **410 Gone** is now a guaranteed
    failure post-CHANGE-2770, so the noisy network call was removed.
    `getMyRepoPermission()` is kept but short-circuited to `null` via a
    `USE_LEGACY_PERMISSION_CHECK` const (flip it if Atlassian ever ships
    a replacement).
  - `/branch-restrictions` → **403 Forbidden** for non-admin tokens (per-repo
    policy that Atlassian's docs don't mention). `listBranchRestrictions()`
    now returns `null` instead of throwing on 403/401, and `planSave()`
    treats `null` as "unknown — go optimistic" rather than blocking.
- **2026-05-28** Repo list now streams progressively with a progress counter.
  - `streamAllPages<T>()` and `streamRepositories()` added — async generators
    that yield each page from `bbFetch` as it arrives. `AbortSignal` support
    so the UI can cancel an in-flight stream when the user starts a new one
    or switches workspace.
  - Workspaces page rewritten:
    - Streams repos via `streamRepositories(slug, q, signal)`; renders them
      as they arrive instead of blocking on the full list.
    - Live "Loaded N of M (page P)" counter + spinner + Cancel button.
    - Grid now uses `md:grid-cols-[260px_minmax(0,1fr)]` and `min-w-0` on
      both columns so long repo paths can't blow out the viewport width.
    - Long names truncate with tooltips instead of overflowing.
  - **Pagelen:** Bitbucket caps `pagelen` at 100 (documented hard limit), so
    streaming is the only way to keep big accounts (1000+ repos) responsive.
- **2026-05-28** Workspace list still rendered blank — fixed by normalizing
  the new endpoint's response envelope.
  - `/user/workspaces` actually returns
    `{ type: 'workspace_access', administrator: bool, workspace: { uuid, slug, links } }`,
    *not* a flat `Workspace`. The inner workspace is `workspace_base` and has
    no `name` field, so `w.name` and `w.slug` were both undefined and the
    list items appeared empty.
  - Added `WorkspaceAccess` type and an unwrap+normalize step in
    `listWorkspaces()` that falls back `name = slug` and accepts either
    envelope shape (for the legacy `/workspaces` fallback path).
- **2026-05-28** Empty `/workspaces` list + protected-branch detection.
  - **Re-added `read:user:bitbucket`** to `BITBUCKET_SCOPES`. Although CHANGE-2770
    removed `/user/permissions/repositories`, the *entire* `/user/*` family
    (including the new `/user/workspaces`) still requires this scope.
    Without it the call returns an empty list and the workspaces page
    appears blank. Atlassian's "This API is not accessible by this
    authentication mechanism" support article confirms the scope set
    explicitly: `read:user:bitbucket` + `read:workspace:bitbucket`.
  - The workspaces page now shows a helpful "missing scope?" hint
    when the list comes back empty, with a link back to the connect screen
    to re-create the token.
  - New `listBranchRestrictions(ws, repo)` API call and
    `evaluateBranchRestrictions(rules, branch)` helper. These give us a
    reliable, non-admin way to predict whether a direct commit will be
    rejected on the selected branch.
  - `planSave()` now: (1) checks read-only permission if available,
    (2) fetches branch restrictions and predicts protection up front,
    (3) returns a `protection` field so the UI can explain *why* a branch
    is protected (kind, pattern, rule count).
  - Updated `SavePlan` shape — added `protection?: BranchProtectionAssessment`.
- **2026-05-28** Migrated off Bitbucket Cloud APIs removed by **CHANGE-2770**:
  - `listWorkspaces()` now calls `/user/workspaces` (CHANGE-3022) instead of
    the deprecated `/workspaces` (which returns 410 Gone). A 404 fallback to
    the legacy path is kept for deployments that haven't shipped the new
    endpoint yet.
  - `getMyRepoPermission()` still tries `/user/permissions/repositories` but
    now silently returns `null` on 410 (the endpoint has been removed with no
    replacement, per Atlassian's developer-community thread).
  - `planSave()` treats a `null` permission as "optimistic write OK" rather
    than "no write" — the real failure is caught at commit time and the PR
    fallback kicks in via `isBranchRestrictionError()`.
  - New `isDeprecatedEndpointError(e)` helper for surfacing CHANGE-2770
    responses clearly elsewhere.
  - Removed the now-useless `read:user:bitbucket` scope from
    `BITBUCKET_SCOPES`; updated the README list and the prefilled deep-link.
- **2026-05-28** Added missing `read:user:bitbucket` scope to the prefilled token
  link — it's required by `/user/permissions/repositories` (used by `planSave`
  to detect direct-write rights). Without it, the call 403'd with
  "Your credentials lack one or more required privilege scopes." Also:
  - `BitbucketError` now decorates the message with the requested path so the
    failing endpoint is visible in the UI.
  - Added `isScopeError(e)` helper.
  - `getMyRepoPermission` swallows scope errors and returns `null` so the rest
    of the app keeps working when the user opts out of `read:user:bitbucket`;
    the actual commit attempt still surfaces a real permission error and
    triggers the PR fallback.
- **2026-05-28** Fixed `selectedScopes` encoding — Atlassian expects a URI-encoded
  JSON-stringified array of scope strings, not a comma-separated list. Updated
  `buildTokenCreateUrl` and the README's documentation link accordingly.
- **2026-05-28** Added one-click "Create API token (prefilled scopes)" deep-link
  (`tokenSetup.ts`) using Atlassian's `autofillToken` / `appId` / `selectedScopes` /
  `expiryDays` query params. Added inline email-vs-username warning on the connect form.
- **2026-05-28** Migrated auth UI/docs from app passwords → API tokens with scopes.
  Renamed `appPassword.ts` → `basicAuth.ts`; updated connect screen and README.
- **2026-05-28** Switched package manager from npm to pnpm; added `.npmrc`.
- **2026-05-28** Initial scaffold: SvelteKit + TS + Tailwind, CodeMirror editor, API
  client, both auth methods, save flow, routes, README.

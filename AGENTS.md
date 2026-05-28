# AGENTS.md — Conventions for AI agents and human contributors

This file tells an AI agent (Rovo Dev, Claude, Cursor, etc.) and humans how to
work in this repo without breaking the rest of the project. Keep it short and
keep it current. Pair with [PLAN.md](./PLAN.md) for product/scope.

Last updated: 2026-05-28

## TL;DR rules

1. **Client-side only.** Never introduce a server runtime, API route, or build
   step that requires one. `+layout.ts` already sets `ssr=false`,
   `prerender=false`, `csr=true`; keep it that way.
2. **Package manager is pnpm** (>= 10). Do not commit `package-lock.json` or
   `yarn.lock`. If you add a dependency, use `pnpm add` and commit the updated
   `pnpm-lock.yaml`.
3. **No new Bitbucket auth methods that require a secret.** Only API tokens
   (Basic, `email:token`) and OAuth 2.0 PKCE are allowed. App passwords are
   deprecated and must not be re-introduced for new flows (but legacy stored
   credentials must keep working).
4. **All Bitbucket calls go through `src/lib/bitbucket/client.ts`.** Do not
   `fetch('https://api.bitbucket.org/...')` from a component or route.
5. **Update `PLAN.md`** whenever you change scope, lock a decision, or finish a
   backlog item. Update **this file** when you change a convention.
6. **Update `README.md`** if user-facing setup, auth steps, or commands change.
7. After non-trivial changes, run `pnpm check && pnpm build` and make sure both
   are clean before declaring done.

## Project layout (authoritative)

See [PLAN.md → Architecture](./PLAN.md#architecture). When adding a new module:

- Domain code under `src/lib/<domain>/`.
- Shared Svelte UI under `src/lib/components/`.
- Page-specific Svelte UI inline in the route file or under a co-located
  `_components/` folder.
- Types live next to the code that owns them (e.g. `src/lib/bitbucket/types.ts`).

## Coding conventions

- **TypeScript strict mode.** Don't disable it. Use precise types over `any`.
- **Svelte 5 syntax** (`$state`, `$derived`, `$effect`, `$props`, `$bindable`).
  Do not introduce Svelte 4-style `export let` or `$:` reactive statements.
- **No `<svelte:self>`** — it is deprecated. Use a self-import instead
  (`import Self from './ThisComponent.svelte';`). FileTree.svelte is the example.
- **Tailwind utility classes** for styling. Reach for plain CSS only when a
  Tailwind utility is awkward.
- **Imports** use the `$lib/...` alias for anything under `src/lib/`.
- **Errors** thrown from the Bitbucket client should be instances of
  `BitbucketError` carrying `status` and `body`. UI code should `try/catch`
  and surface `e instanceof Error ? e.message : String(e)`.
- **Async**: prefer `await`; avoid mixing `.then()` chains.
- **No top-level side effects** in route files beyond Svelte stores/effects;
  network calls belong in `onMount` or event handlers.

## Auth conventions

- Credentials live in the `credential` store (`src/lib/auth/store.ts`) and are
  persisted to `localStorage` under keys prefixed `bbedit.`.
- `BasicCredential.kind` can be `'api-token'` (new) or `'app-password'` (legacy
  read-only-compatible). Always treat them identically when sending
  `Authorization: Basic`.
- For the API Token flow, the **username field is the Atlassian account
  email**, not the Bitbucket username. Surface this explicitly in any new UI.
- OAuth tokens auto-refresh in `bbFetch` on 401. If you add a new entry point
  that bypasses `bbFetch`, replicate the refresh logic via
  `refreshAccessToken`.

## Bitbucket API conventions

- **Do not call removed cross-workspace endpoints.** Atlassian's CHANGE-2770
  removed `GET /2.0/workspaces`, `GET /2.0/repositories`, and
  `GET /2.0/user/permissions/*`. Use the workspace-scoped equivalents:
    - `GET /2.0/user/workspaces` for workspace listing.
    - `GET /2.0/repositories/{workspace}` for repo listing within a workspace.
    - There is no replacement for `/user/permissions/repositories`; treat
      "can write?" as unknown and use the optimistic-write + PR-fallback flow.
- For "can I push to this branch?" detection (when `/branch-restrictions`
  returns 403, which is common for non-admin tokens), use
  `probeDirectPush()`. It does a dry-run `POST /src` with no files, so
  Bitbucket validates the push permission and returns
  `"Push access has been disabled for branch X"` if blocked, or a
  missing-files validation error if allowed. No commit is ever created.
- Pagination: use `fetchAllPages<T>(firstPath)` for endpoints that return
  `Paginated<T>` when you need the full list. **For any endpoint that may
  return more than ~100 items in the UI flow, prefer `streamAllPages<T>` (or
  a wrapper like `streamRepositories`) and render results progressively.**
  Bitbucket caps `pagelen` at 100 (hard limit, per
  [BCLOUD docs](https://support.atlassian.com/bitbucket-cloud/kb/bitbucket-cloud-rate-limit-troubleshooting/)),
  so multi-page lists *will* feel like the page froze if you `await` the
  whole thing. Always thread an `AbortSignal` so a new fetch can cancel the
  prior one.
- Path-segment encoding: `encodeURIComponent` each segment, never the whole
  path.
- For file content, request `raw: true` — Bitbucket returns the file body, not
  JSON.
- `/src/{ref}` requires a **trailing slash** when listing a directory
  (including the repo root). `GET /src/{ref}` returns 404; `GET /src/{ref}/`
  returns the listing. The `listSrc()` helper handles this — don't bypass it.
- `/src/{ref}` **cannot accept branch names that contain a `/`** (e.g.
  `feature/foo`). It parses the first segment as the entire ref and 404s
  with `"Commit not found"`. URL-encoding the slash (`feature%2Ffoo`)
  doesn't help — the API still 404s. Always resolve branch names to
  their commit hash via `branches[].target.hash` before calling `/src` or
  `getFileContent`. The repo editor route uses a `branchTip()` helper.
- For commits, use the `commitFiles` helper. It builds a `multipart/form-data`
  body where each file is set as a `Blob` field named after the file path.
- For PRs, use `createPullRequest`; do not assemble the JSON inline elsewhere.

## Editor conventions

- New language support goes in `src/lib/editor/languages.ts` via the `byExt`
  map. Pick the official `@codemirror/lang-*` package when one exists.
- Heavy language packs should be **dynamically imported** so they don't bloat
  the main bundle (see PLAN.md backlog #2). When implementing that, keep the
  synchronous API of `languageForFilename` working by returning a `Promise`
  or by lazy-loading inside the editor component.
- JSON-Schema validation/completion comes from `codemirror-json-schema`. Pass a
  parsed schema object via the `<CodeEditor jsonSchema={...} />` prop.

## Save flow conventions

- Always call `planSave(workspace, repo, branch)` before showing the Save
  button, so the UI can tell the user whether direct write is expected.
- If `commitDirect` throws, call `isBranchRestrictionError(e)` before
  deciding whether to fall back to the PR flow vs. surfacing the error.
- New-branch names should be generated with `suggestNewBranchName(path)` so
  the format stays consistent.

## Commands

| Command | Purpose |
|---|---|
| `pnpm install` | Install dependencies. |
| `pnpm dev` | Vite dev server on http://localhost:5173. |
| `pnpm build` | Production static build into `./build`. |
| `pnpm preview` | Preview the production build locally. |
| `pnpm check` | `svelte-kit sync && svelte-check` — run before declaring done. |

## When you change something

- **Scope / architecture** → update `PLAN.md` (Done, Backlog, Decisions, Changelog).
- **Convention / lint rule / file layout** → update `AGENTS.md` (this file).
- **User-facing setup, commands, or auth UI** → update `README.md`.
- **Dependency added** → keep `package.json` clean (no duplicates), pin a minor
  version range, and commit `pnpm-lock.yaml`.

## Things explicitly NOT to do

- Don't introduce a backend (Node server, Cloudflare Worker, lambda, etc.).
- Don't introduce alternate auth flows (client_credentials, device flow, etc.)
  without first updating PLAN.md.
- Don't add a CSS framework alongside Tailwind.
- Don't commit `.env*` files or credentials.
- Don't add telemetry that sends anything off-device.
- Don't bypass `bbFetch` to call the Bitbucket API directly.
- Don't store credentials anywhere other than the existing `credential` store.

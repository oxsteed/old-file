# Targeted iteration checks (build speed lane B)

One command that, given changed files, runs only the checks those files
can affect during iteration, instead of the full suite on every edit.

## Long-term frame

- System: targeted iteration checks (`scripts/check-targeted.cjs`).
- Deletes: full-suite-per-iteration as the inner loop.
- Gate: selection tests (`scripts/check-targeted.test.cjs`, sample diffs
  prove suite/gate selection) plus the unchanged final gate below.

## Contract

Iteration only. Before merge the final gate is unchanged: full server
suite + client `build:ci` + CI green on the exact head. A green targeted
run is never a merge signal by itself.

Unknown file classes fall back to a broader gate set and are named in
the plan. Nothing is silently skipped: every changed file is covered by
a check, listed under an explicit skip with a reason, or named in a
fallback note. A server file no jest suite references selects the full
server suite for iteration rather than passing quietly.

## Usage

```bash
# Diff vs origin/backup plus staged, unstaged and untracked files:
node scripts/check-targeted.cjs

# Explicit files:
node scripts/check-targeted.cjs server/utils/foodPricing.js client/src/locales/en.json

# See the plan without running it:
node scripts/check-targeted.cjs --dry-run
node scripts/check-targeted.cjs --dry-run --json client/src/growth/OfferCard.jsx

# Different base:
node scripts/check-targeted.cjs --base origin/old-files-claude
```

The plan prints each selected check, the exact command, and the changed
file that selected it (`because:`), then runs checks sequentially and
stops at the first failure.

## What gets selected

| Changed surface | Selected checks |
| --- | --- |
| Any `.js`/`.cjs`/`.mjs` | Scoped syntax check (`node --check` per file). This repo has no ESLint config, so syntax plus the gates below are the scoped lint leg. |
| Any `.json` | Scoped JSON parse check |
| `client/src/**` code | Client typecheck, frontend-references verify, no-new-inline-styles for JSX/TSX, related client `node:test` suites |
| `server/**` code | Related jest suites (see mapping below); full server suite as fallback when none reference the file |
| `client/src/locales/**`, `client/src/i18n/**` | Client `verify:i18n` plus i18n bootstrap/debt/shard suites; tenant gate for `en/es/fr/ht/ar` catalogs |
| `server/locales/**` | Server `verify:i18n` |
| `client/src/growth/**`, `server/growth/**`, growth scripts/registries | Growth instrumentation `--check` plus growth route references |
| Tenant operator surfaces (TenantIdentity, operator shell, runner, inventory, POS, KDS, kiosk, queue, order confirmation, foodShared, their controllers) | Tenant identity gate |
| Logo/brand assets, icons, manifest | Brand asset gate |
| CSS, Tailwind/PostCSS config, theme/design-system files | Contrast gate plus theme-contrast and design-system suites |
| `server/migrations/**` | Migration history tests and check vs base, plus referencing jest suites |
| `scripts/*.cjs` | Related root script tests |
| `status-worker/**` | Status worker tests |
| Docs / Markdown | No code check, stated in the plan |
| `android/**`, `iOS/**`, `native/**` | Explicit skip: no local targeted check is wired; native CI workflows in the final gate cover it |
| Package/config files and any unknown class | Broader fallback set (typecheck, i18n, growth, tenant, brand, contrast, and full server suite where relevant), named in the plan |

Related-test mapping: a suite is related when it is the changed file,
its stem contains or is contained by the changed file stem, or its
content references the changed module path or basename. The content leg
is what catches server `require(...)` and client source references in
`client/scripts/*.test.mjs`.

## Isolation

- Jest cache: `~/workspace/.jest-cache-check-targeted` (never the shared
  `/tmp` cache, never another lane's cache).
- DB suites (`.db.test.js` or suites reading a `*_TEST_DATABASE_URL`)
  run only when a `*_TEST_DATABASE_URL` is provided. Its host and
  credentials are honored, but the database name is rewritten to the
  dedicated `credit_statement_test_targeted`, and every
  `*_TEST_DATABASE_URL` plus `DATABASE_URL` is pointed there. The shared
  test database is never written. Create and migrate that database once
  before first DB use; the script does not create databases.
- Without a `*_TEST_DATABASE_URL`, DB suites are listed as skipped with
  the reason, and the non-DB suites still run.
- No ports are opened by the selected checks. Browser-check fixtures
  are not selected; they stay in CI and the final gate.
- Client/server dependency checks fail with the exact `npm ci` command
  when `node_modules` is missing instead of fetching anything.

## Limits, stated plainly

- Stem/content mapping can miss an indirect dependency (a suite that
  exercises the changed code only through another module without naming
  it). That is why the final gate is unchanged and why unreferenced
  server files fall back to the full suite.
- Typecheck is the client-wide `tsc --noEmit`, selected only when client
  code or config changed; there is no per-file typecheck in this repo.
- Growth selection covers growth paths and registries. An interactive
  element added on a growth route outside those paths still needs the
  growth registry update; CI's growth check in the final gate catches a
  stale registry.

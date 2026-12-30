# Practice account sandbox handoff

Branch: `codex/practice-account-sandbox`

Base: `old-files-claude` at `86c676d48f469968c8a7349e97fd4840d2024faa`
Pull request: [#1252](https://github.com/oxsteed/old-file/pull/1252), ready for review. Do not merge. Do not touch PR #809 or its branch.

## Objective

Build a web practice-account deployment where signed-in users can exercise
OxSteed features in private synthetic worlds without affecting production users,
data, or money. Follow `docs/practice-account-sandbox-decisions.md` and the
approved scope supplied for this task.

## Status

| Item | Status | Files / evidence | Exact next step |
| --- | --- | --- | --- |
| Branch from latest default | done | The branch includes `old-files-claude` head `86c676d48f469968c8a7349e97fd4840d2024faa` via a normal merge commit. | Keep this branch based on `old-files-claude`; merge updates normally if required. |
| Decisions | implementation recorded | `docs/practice-account-sandbox-decisions.md` (D-2480–D-2495) | Update decision statuses with gate and PR evidence. |
| Runtime isolation and startup guards | implemented; focused checks passed; isolated DB acceptance pending | `server/practice/{runtime,dbContext,worldContext,worldIsolation}.js`, `server/utils/validateEnv.js`, `server/migrate.js`, `server/scripts/prepare-runtime-schema.cjs` | Prove restrictive RLS and cross-world FK denial in an isolated practice Postgres deployment. |
| Handoff and linked practice identity | implemented; signature unit checks passed; isolated DB acceptance pending | `server/migrations/20261229125300_practice_account_sandbox.sql`, `server/services/practiceHandoffService.js`, `server/controllers/practiceController.js`, `server/routes/practice.js` | Verify redemption, reset, and privacy deletion against the isolated practice database. |
| Private world and seeding | implemented; DB acceptance pending | `server/services/practiceWorldService.js`, `server/practice/worldSeed.js`, `server/practice/cleanup.js` | Prove cross-world read/write denial in an isolated practice Postgres deployment. |
| Side-effect capture | implemented; provider acceptance pending | Practice-aware email/SMS/push, webhook, integration, verification, Stripe fake, storage, and worker changes under `server/` | Verify capture and provider suppression on a deployed isolated stack; no external provider acceptance has run. |
| Practice UI and translations | implemented; client gates passed | `client/src/pages/Practice*.jsx`, `client/src/components/PracticeBanner.jsx`, `client/src/styles/practice.css`, `client/src/locales/{en,fr,es,ht,ar}.json`, checkout simulation | Review the PR and verify in the isolated practice deployment. |
| Coolify instructions | implemented; deployment not run | `docker-compose.practice.yml`, `docs/deployment-practice-account-sandbox.md` | Emile reviews and deploys later; no production or practice deployment is included. |
| Verification | requested gates run; full server suite has environment and unrelated failures | `server/__tests__/practiceSandbox.test.js`, `server/__tests__/practiceDirectoryCache.test.js`, `server/security/dataClassificationRegistry.json` | Review the PR and rerun the isolated acceptance checklist after deployment. |
| PR | #1252 open, ready for review | [oxsteed/old-file#1252](https://github.com/oxsteed/old-file/pull/1252), base `old-files-claude` | Review Bugbot findings and remote CI; do not merge. |

## Fixed decisions

1. One private practice world per production account; use Postgres RLS in the
   practice database and transaction-local world context.
2. Manual reset plus cleanup after 60 days without use; never reset active
   worlds automatically.
3. Practice runs on the current Coolify host in separately resource-limited
   containers.
4. Only display name, language, and country cross from production.
5. Customer/helper first; business/restaurant owner and staff next; remaining
   non-admin web personas after that. Never admin, super-admin, employee, or
   support-agent personas.
6. No production deployment as part of this work.

## Verification record

Checks run on the branch:

- `cd client && NODE_OPTIONS=--max-old-space-size=4096 npm run build:ci` —
  passed after merging the latest default. The build emitted 1,440 assets;
  Vite reported the existing large chunk advisory.
- `cd client && npm run build` — passed after moving the one-use handoff code
  into the URL fragment; Vite reported the existing large chunk advisory.
- `node scripts/growthInstrumentation.mjs --write` — passed; confirmed the
  merged branch already had complete coverage, with no files to annotate.
- `node scripts/growthInstrumentation.mjs --check` — passed; coverage 1.0.
- `cd client && npm run verify:i18n` — passed; all 37,739 static references
  resolve and locale parity/interpolation checks pass.
- `node scripts/check-migration-history.cjs
  86c676d48f469968c8a7349e97fd4840d2024faa` — passed; migration history is
  immutable and the new timestamped migration appends in runner order.
- `cd server && node scripts/generateDataClassificationRegistry.js` followed
  by `node scripts/verifyDataClassificationRegistry.js` — passed; practice
  profile and captured-message fields use encryption classifications.
- `cd server && npm run verify:i18n` — passed; all server language allow-lists
  and localized notification/email rendering checks pass for en, es, fr, ht,
  and ar.
- `cd server && NODE_OPTIONS=--max-old-space-size=4096 npx jest
  --maxWorkers=2 --forceExit` — completed with 1,671 passed, 150 failed, and
  4,804 skipped (2,019 total). The run could not connect to the dedicated
  PostgreSQL test databases (`ECONNREFUSED 127.0.0.1:5432` and missing
  `STATEMENT_TEST_DATABASE_URL`), lacked `/usr/bin/ffmpeg`, and included
  unrelated clock-sensitive test failures. This full run was against the
  pre-merge implementation snapshot at `20df8521b941ee6874d93551b6e7b0d94d98e627`;
  the latest-default merge was covered by the focused suites and full client
  build below, not by another full server run. Do not claim the full suite passed.
- `cd server && NODE_OPTIONS=--max-old-space-size=4096 npx jest
  --runTestsByPath __tests__/practiceSandbox.test.js
  __tests__/practiceDirectoryCache.test.js
  __tests__/dataClassificationRegistry.test.js --runInBand --forceExit` —
  passed: 3 suites and 21 tests.
- `cd server && npm test -- --runInBand __tests__/practiceSandbox.test.js` —
  passed after the URL fragment change: 1 suite and 13 tests.
- `git diff --check`, `node server/scripts/verifyDataClassificationRegistry.js`,
  and `node scripts/check-migration-history.cjs
  86c676d48f469968c8a7349e97fd4840d2024faa` — passed.
- `docker compose -f docker-compose.practice.yml config --quiet` — passed with
  synthetic environment values; no services were started.
- `node --check` over changed and new JavaScript files — passed.

No practice deployment or live acceptance has run. A successful local build
and unit checks will not establish Coolify deployment, database RLS behavior,
bucket isolation, or live proxy behavior.

## 2026-12-29 reconciliation

The original PR branch is preserved. See [the separate source reconciliation and mandatory isolation gates](../practice-account-sandbox-reconciliation-20261229.md) for the updated default, security repairs and measured synthetic results. No deployment, provider egress test, or native full-chain acceptance is claimed.

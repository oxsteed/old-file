# Seeded multi-persona matrix

One seeded account per persona, one isolated session per persona, and
harmless read-only scenarios asserting permissions, money, and
notifications, including wrong-person checks. This is the seeded half
of the live-surface audit system: the route inventory and findings
registry consume its receipts; it replaces ad hoc "log in as someone
and tap around" passes whose results nobody could reproduce.

## Long-term system

`scripts/persona-matrix/` is the whole system, beside
`scripts/admin-route-matrix.cjs` (static admin access matrix) and
`scripts/scale/` (load harness):

| File | Owns |
|---|---|
| `personas.cjs` | Canonical registry: guest, customer, customer-b (wrong-person twin), helper, business, restaurant-owner, manager, employee, runner, station, admin. Deterministic ids, marked emails, login-clean names. |
| `guard.cjs` | Fail-closed target guards for seed/cleanup and the runner. |
| `seed.cjs` | Seed plan, schema-tolerant apply, marked-only cleanup, CLI. |
| `scenarios.cjs` | Scenario groups (identity, permissions, money, notifications, tenant) and the six-hour rotation. |
| `runner.cjs` | Isolated `PersonaSession` per persona, assertion engine, JSON receipt, CLI. |
| `evidence.cjs` | Redacted JSON + Markdown evidence report (D-2533). |
| `persona-matrix.test.cjs` | CI regression gate (22 tests, fake server, no database needed). |

Adding a persona is one registry entry; seed, session, identity,
inbox, and cleanup legs derive from it.

## What it deletes

- One-off manual persona logins with shared browser state, where a
  leaked cookie silently turns a wrong-person check into a same-person
  check.
- Receipts claiming a surface works for a persona from unit tests
  alone. A persona surface is verified when a dated matrix receipt
  says so.
- Hand-rolled test accounts with unmarked data nobody dares delete.

## Regression gate

`node --test scripts/persona-matrix/persona-matrix.test.cjs` runs in CI
beside the isolated Credit fixture tests. It pins: registry
completeness, deterministic marked identities, guard refusals
(production host, production NODE_ENV, missing opt-in, non-disposable
database name), harmless seed shape (internal-only, not-accepting restaurant;
zero-bond pending-training station), marked-only cleanup in FK-safe order,
read-only scenario inventory, session isolation, and that identity
swaps, wrong-person notification leaks, and money movement across
read-only requests are each caught.

## Safety contract

- Seed and cleanup refuse anything but a local/test database whose
  name marks it disposable, require `PERSONA_MATRIX_ALLOW_SEED=1`, and
  refuse `NODE_ENV=production` and any `oxsteed.com` host.
- Every seeded row is marked: emails under
  `persona-matrix.example.test` carrying the run id; business,
  restaurant, station, and notification names carry
  `[persona-matrix:<run-id>]`. Cleanup deletes only marked rows.
- Passwords are generated per seed run and written only to the
  manifest (default `/tmp/persona-matrix-<run-id>.json`, mode 0600).
  No production credentials, no committed secrets.
- Shipped scenarios are all GETs. A mutation scenario must be marked
  `mutation: true` and run with `--allow-mutations` against a
  local/test target; mutations against a public host are refused
  outright. A public host needs `PERSONA_MATRIX_ALLOW_LIVE_READONLY=1`
  and can only exercise guest/denial legs, since seeded personas do
  not exist in production.
- The admin persona seeds without TOTP on purpose: the TOTP hard-block
  is a permission assertion. Enrolling TOTP in the test tenant is an
  operator step that flips `admin-totp-gate` from gated-403 to 200.
- Manager/employee/runner tenant linkage seeds through
  `business_members` (D-2531), the table runner workspaces and
  `listMyRestaurants` authorize from: manager as `manager`, employee
  and runner as `representative`, all `active` against the seeded
  restaurant business. Tenant scenarios assert linked personas
  resolve to the seeded workspace and portal, outsiders never see
  its marker, and public discovery never lists it.

## Runbook

Against a disposable migrated database and a server pointed at it:

```bash
export DATABASE_URL=postgres://...@127.0.0.1:5432/persona_matrix_test
export PERSONA_MATRIX_ALLOW_SEED=1
node scripts/persona-matrix/seed.cjs seed --run-id 2026-12-22-a
node scripts/persona-matrix/runner.cjs \
  --manifest /tmp/persona-matrix-2026-12-22-a.json \
  --base-url http://127.0.0.1:3000 \
  --evidence-dir /tmp/persona-matrix-evidence # full matrix + evidence
node scripts/persona-matrix/runner.cjs \
  --manifest /tmp/persona-matrix-2026-12-22-a.json \
  --base-url http://127.0.0.1:3000 --group money   # one group
node scripts/persona-matrix/seed.cjs cleanup --run-id 2026-12-22-a
rm /tmp/persona-matrix-2026-12-22-a.json
```

Cadence: one scenario group per six-hour slot
(`node scripts/persona-matrix/runner.cjs --due-group` names the due
group deterministically), full matrix weekly, targeted group after a
deploy that touches that surface. Scheduling itself is an operator
decision; this system only makes each run reproducible and harmless.

## Decisions (2026-12-22 completion pass)

- D-2530: seeded restaurant is `active` + `discovery_status=
  internal_only` + `is_accepting_orders_now=false`, no menu. Tenant
  workspaces resolve for linked personas; public discovery and
  ordering never see it. Supersedes the earlier `draft` shape, which
  hid the restaurant from its own tenant and made tenant scenarios
  vacuous.
- D-2531: manager/employee/runner linkage seeds via
  `business_members`, not a guessed table.
- D-2532: local-host guard is exact-match plus reserved `.test` /
  `.localhost` only. A public host containing "test" and mDNS
  `.local` names are not local; base URLs must not embed credentials;
  seed/cleanup database URLs must be postgres.
- D-2533: every run can write a redacted evidence report (JSON for
  the findings registry, Markdown for the receipt) with per-group
  and per-persona summaries and a findings list. No passwords,
  tokens, cookies, or account emails.
- D-2534: personas rotate the five locales (en/es/fr/ht/ar); each
  session sends its locale and identity scenarios assert the seeded
  `preferred_language` when the server reports one.
- D-2535: re-seeding rotates `password_hash` so the manifest always
  matches; the manifest must live outside the repository, must not
  be a symlink, and is forced to mode 0600 on every write.
- D-2536: wrong-person assertions include direct-object access
  (notification by id, tenant portal by restaurant id) resolved from
  seed-manifest ids; a missing id fails the scenario with the seed
  leg named, never a silent skip.

- D-2537: migration `20261222203000_append_only_actor_fk_drop.sql`
  drops the `actor_user_id` FK on the two append-only tables whose
  no-update rule swallowed the ON DELETE SET NULL update and blocked
  deleting any user (found by the first real cleanup run; same class
  as 088b). Cleanup also reports per-table failures instead of
  aborting, and the CLI exits nonzero when a leg failed.

## Open legs

- Browser-level pass (viewport, theme, locale) consuming the same
  registry and manifest; the API matrix here is the identity,
  permission, money, and notification spine it builds on.
- Mutation scenarios (test order, test message) each need their own
  named approval before they ship, per the live-audit boundary.
- Scheduling the six-hour rotation is an operator decision; the
  runner only names the due group deterministically.

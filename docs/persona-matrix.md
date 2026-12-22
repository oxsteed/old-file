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
| `persona-matrix.test.cjs` | CI regression gate (17 tests, fake server, no database needed). |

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
database name), harmless seed shape (draft restaurant, zero-bond
pending-training station), marked-only cleanup in FK-safe order,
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
- Manager/employee/runner tenant linkage is not guessed by the seed;
  those legs report `skipped` with the reason, and their scenarios
  assert identity, inbox isolation, and denial of owner/admin money
  surfaces. Grant linkage through the domain invite flow in the test
  tenant to deepen those legs.

## Runbook

Against a disposable migrated database and a server pointed at it:

```bash
export DATABASE_URL=postgres://...@127.0.0.1:5432/persona_matrix_test
export PERSONA_MATRIX_ALLOW_SEED=1
node scripts/persona-matrix/seed.cjs seed --run-id 2026-12-22-a
node scripts/persona-matrix/runner.cjs \
  --manifest /tmp/persona-matrix-2026-12-22-a.json \
  --base-url http://127.0.0.1:3000            # full matrix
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

## Open legs

- Tenant linkage seeding for manager/employee/runner once a stable
  invite/linkage API exists to call instead of raw table inserts.
- Browser-level pass (viewport, theme, locale) consuming the same
  registry and manifest; the API matrix here is the identity,
  permission, money, and notification spine it builds on.
- Mutation scenarios (test order, test message) each need their own
  named approval before they ship, per the live-audit boundary.

# Practice Account Sandbox — reconciliation checkpoint, 2026-12-29 UTC

**Source-only candidate; not approved for live activation.** PR #1252's original branch/head remains protected at `7a54651eb85462063da8f126553422f354a94f45`. This separate reconciliation branch was based on the protected default `eeabaf487704bd6358d0d0314d26a82f6f3342ad` and merged the preserved draft locally. No provider, production database, storage bucket, secret, application deployment, or test user was accessed or modified.

## Reconciliation and bounded safety repairs

- Resolved five conflicts: cart checkout, payments, verification, storage (including every current authenticated-only encrypted shadow download fence and abort signal), and the generated classification registry. Current default contact/identity/address safeguards remain. The existing default migration list has no practice migration; the never-landed draft migration was byte-preservingly retimestamped from `20261222114128` to `20261229075000` to append after `20261229042100`. Recheck once integrated with newer releases; **never alter an applied migration**.
- Restored the global navbar to exact default, leaving the footer untouched. The practice account entry is in existing Account settings, shown when `/practice/status` reports available. Preserve the original 12 persona cards, private inbox, reset and simulated checkout.
- The prior fake Stripe namespace could return another world's metadata via a globally shared idempotency key or a known object ID; its unknown retrieve path fabricated a succeeded record. The reconciled simulator requires a trusted current practice world/persona, keys records and idempotency by both, returns detached copies, rejects unknown, cross-world and cross-persona direct operations, blocks unknown references, and forgets only retired-world records during trusted retirement. Same-world app-authorized reference checks do not disclose another persona's provider record. Practice never instantiates the real Stripe SDK, including when an accidentally injected test/live key is present; startup and Compose now disallow all Stripe keys. The original decision to permit optional external test keys is superseded for launch safety; reconsider only as a separately reviewed and isolated integration.
- Practice user seed writes call `userContactColumns` and bind ciphertext, blind index, and current legacy email to the same user ID and write. Inbox resolution uses the current contact-read abstraction; system lookups no longer match an arbitrary OR of user ID and email or choose a recipient from ambiguous rows. Existing outbound capture gates retain no provider fallback; less common new direct-provider call paths still need an isolated deny-egress rehearsal. Private message fields remain encrypted with row-bound AAD.
- Scoped upload keys cannot refer to another world; listing the exact world root for retired-world cleanup is allowed only in the requested world. World-prefix-aware encrypted shadow and statement guards remain closed. Practice public-within-world and signed object links return through an authenticated, no-store app proxy, not a cross-world bearer CDN/S3 URL. Unscoped reserved production encryption inventory jobs are not permitted in practice.
- Practice access now binds exact signed world/persona/user identity to authenticated request identity and a database persona membership. Revoked access tokens may not obtain world-private routes merely because their JWT signature remains valid; refresh selects the actual presented refresh credential and defers hash verification to the normal refresh handler. Existing standard token handling rejects practice claims. The simulator does not accept system/no-persona payment calls.
- Practice bootstrap/migration/cleanup require the `practice` deployment marker, dedicated practice-named database, literal private Compose `practice-db` service, and separate owner/app role **before** connecting. Actual database name and superuser migration role are verified before schema mutation. A production-looking target or role mismatch fails closed. Purge refuses undeleted/active, absent or malformed world IDs before trigger operations; actual purge uses a dedicated isolated owner, exclusive lease, transaction-local trigger state changes, and exact `WHERE practice_world_id = $1`. Reset requires the active caller's own world and uses link/world/row lock ordering. Seed transactions take an exclusive lease directly instead of upgrading concurrent shared locks.
- Added revocation of PUBLIC/app direct execution of owner-privileged routines and materialized views in practice only. Readiness checks effective view and routine privileges as the app role, in addition to existing restrictive RLS, foreign key and world columns. Existing SECURITY DEFINER trigger effects, partitioned tables, and complete-current-schema role behavior still need a native full migration fixture before activation.

## Executed checks (synthetic only)

Run from `server` source or root using the corresponding path:

```sh
# No package install required for the eight pure boundary tests.
node --test server/scripts/testPracticeSandboxBoundaries.cjs
# For the optional ninth actual SQL case, supply only a locally installed
# @electric-sql/pglite module path. Creates a fresh memory database, no DSN:
PRACTICE_PGLITE_MODULE=/path/to/local/node_modules/@electric-sql/pglite \
  node --test server/scripts/testPracticeSandboxBoundaries.cjs
```

All **9/9** passed with the optional in-memory SQL fixture (PGlite's bundled PostgreSQL reported 19.0, not native target Postgres 16). Cases cover accidentally injected Stripe keys, two-world and same-world different-persona isolation, idempotency mismatch, unknown direct/foreign reference denial, trusted single-world retirement, storage namespace/cleanup root rules, contact writer ciphertext binding and fail-closed missing keys, maintenance target rejection before any SQL/active cleanup refusal, exclusive seed lease, and actual RLS isolation (reads/writes, foreign-key fence, invoker view, materialized view/public grant revocation, SECURITY DEFINER routine revocation and readiness failure if re-granted). The optional SQL case is a small purpose-built fixture, not a full schema rehearsal.

Classification generation and verification pass: 1,780 tables, 21,354 columns, 553 JSONB columns; all 1,774 prior table classifications are unchanged and the 5,613 plaintext-debt entries are identical. New encrypted fields remain registered. Syntax checks and migration-history check are recorded by the integrating reviewer. Updated existing Jest suite includes storage and startup/cleanup assertions but has not run in this isolated checkout because Jest and runtime dependencies are not installed there. Do not claim full Jest, full build, browser, or deployment acceptance passed.

## Mandatory gates still open (do not merge/enable blindly)

1. Rebase/merge current protected default and rerun migration-history, classification, source writer and source reader coverage, i18n, growth registry, client build, complete protected CI. No history rewrite of #1252. The dedicated new branch can be proposed separately after independent review. New migration files must append to then-current default.
2. **Native Postgres 16 + full current schema:** one disposable practice-only instance with no production data or DSNs. Prove all migrations and RLS installer succeed (including PostGIS extension tables, new WMS restricted routines, partitions and trigger behavior). Use only a separately created app login and owner on an isolated private network. Rehearse two seeded independent accounts, all 12 personas, count/reads/inserts/updates/deletes/FK and auth refresh/switch races, reset vs live world transactions, cleanup of exactly retired-world rows/objects with trigger states restored, no orphaning. Confirm `SECURITY DEFINER` execution is denied to app/public unless explicitly reviewed, invoker views cannot cross worlds, materialized or cached data cannot leak, and role memberships/other callable helper routines cannot evade RLS. Verify practice JWT/DEK/keyring/bucket credentials entirely separate from production.
3. **Provider-deny egress:** in the disposable network, record all DNS/TLS requests with a deny-by-default firewall/proxy. Permit only isolated Postgres/Redis, synthetic mock object/scan services, and a synthetic signed handoff endpoint. Exercise missing/accidental provider credentials, user integration settings, all payment rails, refund/payout/order/worker retry, SMS/email/push, webhook/notification paths, verification/Checkr/Didit, statement/audit artifacts and cleanup; verify no outbound provider call, no real charge or message, no shared state, no fabricated success. New direct provider paths and system jobs not specifically converted must fail closed; explicitly audit each new provider and credential family against current runtime. The in-memory fake does not emulate every Stripe resource or survive a restart; unknown references fail closed, and authorized cross-persona direct financial lifecycle functions require a DB-backed, same-world rehearsal rather than implicit simulated success.
4. **Mounted browser integration:** authenticated two-persona/two-world sessions, 320px mobile and desktop, English/Haitian Creole/French/Arabic RTL. Verify the one-time code remains in the fragment (not request URL), proper country gate, only the signed handoff transfers link ID/display name/language/country, persona switch/same-world interactions, refresh/revoked session behavior, private inbox and storage URLs own-world only with no cache, simulated checkout and no false success, reset + return to OxSteed. Confirm practice remains hidden when not configured. No live practice user creation.
5. **Infrastructure review before activation:** original runbook assumed the Mac/Coolify local host. The Mac secondary now has a 4 GB VM; the proposed practice Postgres, Redis, scanner and application limits cannot coexist safely there as written. The cloud build/production machine also has limited disk and a live primary. Prepare a separate reviewed deployment target, dedicated DB/Redis/network/bucket/keys, protected migration/rollback, and sufficient measured RAM/disk and credit headroom; do not deploy this Compose stack onto either existing serving origin without owner approval and independent isolation proof. The only production-facing operation eventually intended is the explicit signed handoff/deletion linkage; no production practice enrollment/configuration is authorized at this checkpoint.


## Default f6e28b9a reconciliation
The subsequently landed clinic migrations extend the frozen default tail to
`20261229124800_clinic_demographics_encryption_guard.sql`. Only the never-landed
practice migration was retimestamped, from `20261229075000` to
`20261229124801_practice_account_sandbox.sql`, preserving the exact SQL bytes
(SHA-256 `9d13b39efbd452e398bc8ba14863beb81dd466a4708ac88bc70aae4fa505c403`).
The old practice migration is absent from protected default history; any
production schema-first rollout must separately confirm its absence from the
actual migration ledger. No clinic/default migration was renamed or changed.
The combined clinic and practice classification registry and route/slug
reservations preserve both scopes; ordinary contact writer accounting stays
21 known/20 staged, isolated practice adds 1/1, aggregate 22/21. All activation
and production release decisions remain separate.

## Combined locale shard reconciliation
Both hosted client build and mounted practice build on `dd799429` failed
at the unchanged `localeShardLoaders.test.mjs`: the combined clinic and
practice French catalog produces six legacy shards but the static loader
imported and counted only five. Add the sixth `fr-5.json` import before
namespace modules and set its exact legacy count to six. The existing real
splitter/loader test passes for all 20 source locales in a disposable local
fixture; all six French shards are under the unchanged 528 KiB cap. No
translation, namespace, test assertion, splitter threshold or runtime
activation gate changed. Fresh hosted build and mounted verification are
still required. The subsequent inert default `c5c632c4` adds no schema, so
practice migration `20261229124801` remains append-safe.

## Practice-only banner startup budget
Run 52602848464/job 162774710068 passed the client production build but
ordinary PWA startup measured 246,141 gzip bytes against the unchanged
246,000 ceiling (778,463 raw bytes under 800,000). The practice banner was
an eager shell import. Defer its real code and CSS behind the existing
public no-store `/practice/status` server check: only explicit true
practice mode downloads it, normal mode keeps it absent, and an unknown
status retries on navigation. Cache confirmed mode only in component
memory; no new credential, storage or practice-world request on ordinary
pages. The lazy banner still verifies the active world on navigation and
preserves private reset/inbox/persona UI. No budget increase or test
weakening. New focused source test passes and fresh hosted startup budget
and full mounted practice acceptance remain mandatory.

## Pricing migration ordering
Default `6670000de95c5adf764ba4c2c8908704c2b60063` includes the landed
`20261229124900_pricing_scope_publication_fence.sql`. Retimestamp only the
never-landed practice migration from `20261229124801` to
`20261229124901_practice_account_sandbox.sql` after that pricing migration
and before the proposed invoice migration; the practice SQL bytes and SHA256
are unchanged. Recheck latest default migration history before any release.
The default pricing migration, schema bridge, and hard-off practice behavior
are preserved. Fresh combined hosted native/browser and protected CI remain
mandatory; actual practice activation requires separate approval.

## Subsequent default reconciliation
Default `2b07738cbc13c3ab1e43a5ae6a5ac5e94c005cab` contains the landed
business quote currency snapshot through `20261229125100`. The unlanded
practice migration is now `20261229125300_practice_account_sandbox.sql`, after
the reserved invoice slot `20261229125200`; its SQL and checksum are identical.
The classification registry was regenerated and reviewed against both parent
trees; all previously classified columns and frozen debt are retained.
Native PG16 and mounted browser checks must rerun on this combined release.
Practice activation remains excluded.

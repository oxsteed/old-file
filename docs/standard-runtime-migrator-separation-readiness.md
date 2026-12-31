# Standard runtime / migrator separation: narrow preparation

Base f37bfd25a7459e75789bd488b335cb714fb10059. Source-only preparation,
not authorization to change a deployed database role, runtime environment,
migration history, encryption gate, or owner credential.

## Exact startup boundary

- Existing native image starts through `server/scripts/start-container.sh`;
  npm start has the same prepare/schema + sync + index order. A standard
  combined unmanaged runtime previously calls `migrate.js` on every start.
  `MIGRATION_DATABASE_URL` is already supported by that separate runner.
- Literal `OXSTEED_EXTERNAL_RUNTIME_SCHEMA=true` makes standard legacy
  runtime startup use existing `verifyWebSchema`: read-only transaction,
  exact applicable migration filenames/checksums/status, no writer fallback.
  It rejects even an empty explicitly present MIGRATION_DATABASE_URL, practice
  mode, nonlegacy strategy, malformed flag. The ordinary pool also checks the
  environment before opening (so a manual Node entrypoint cannot consume
  the migration credential). The flag does NOT establish physical ACL or
  verify the runtime role itself; ordinary deployment entrypoint is required.
  Absent/false remains legacy; managed-worker/practice behavior unchanged.
- Production migration job: use the exact candidate image, separate one-shot
  command `node migrate.js` in server workdir, existing migration advisory
  lock 88421931 and checksums, privileged URL only in private job environment.
  Same DB/host/verified TLS policy, no app key/provider credentials required
  by ordinary SQL migration. Never inject owner DSN, inherited PG service/
  password, owner role memberships, or owner config files into app container.
  Do not change existing production migration strategy or bootstrap baseline.
  Job exit/ledger/catalog proof must complete before the native app starts.
  This scheduling integration does not yet exist in the ordinary Coolify
  combined pipeline; the source opt-in alone would block future migrations.

## Actual privileged runtime dependencies (not certified by boot readiness)

1. `controllers/businessReviewManagementController.js` owner-only
   ALTER TABLE IF NOT EXISTS executed on list/reply/delete, despite
   078/239/821 already providing response and owner_reply_at. In external
   mode replace only that runtime schema repair with exact read-only canonical
   physical catalog check (regular public table, nullable TEXT and TIMESTAMPTZ);
   a missing/mismatched column is 503 before row access. Qualify canonical
   reads/updates. Legacy default retains old repair. Historical 239 condition
   can omit timestamp on divergent schemas, so actual catalog must pass;
   never assume migration count alone proves it.
2. `services/cancellationStatsRefresh.js`: PG16 materialized view owner
   privilege required, both `scheduledWorkerSchedule.js` hourly job and
   `cancellationStatsController.js` manual endpoint. Need scoped fixed
   refresh capability with safe fixed search_path, separate reviewed owner/
   maintenance authority (or narrowly fixed no-argument SECURITY DEFINER,
   explicit EXECUTE only, preserve freshness log ordering); not generic
   owner membership, not broad schema grant, not silent job removal.
3. `jobs/jobRevisionMaintenance.js`: daily worker invokes migration760
   SECURITY INVOKER ensure_job_revision_partitions(integer), creates monthly
   partitions, detaches/drops old leaf tables. Needs separately reviewed
   fixed partition-maintenance contract, same UTC/retention policy, owner/
   bounded DDL, durable failure/monitoring; no generic executable DDL.
   Test future partition creation, retention boundary, default-partition
   data/conflict, owner and lock failures, correct grants to new partitions.
4. Other ordinary locks (creditCashbackService/logistics configuration
   SHARE; customer360Lifecycle EXCLUSIVE; message sender SHARE NOWAIT)
   require actual relevant SQL privileges. Users SHARE requires SELECT and
   UPDATE at least one column; ordinary auth/profile writer already requires
   specific updates, but don't grant broad lifecycle permissions merely to
   enable a lock. Test same session and transaction. LISTEN/NOTIFY separate
   client `utils/notifyWakeup.js` uses same runtime URL.
5. `storeHubLan.js` creates local SQLite tables, not PostgreSQL owner DDL.
   ClickHouse DDL in growth jobs is separate. A source grep is not an
   exhaustive dynamic SQL, routine or actual runtime permission proof.

## Role/grant/recovery prerequisites

Keep existing owner/migrator and all object ownership in place initially,
including extension owners (PostGIS, uuid-ossp, pgcrypto, btree_gist, citext,
pg_trgm), protected/security-definer function owners, WMS owner NOLOGIN,
backup login, and database owner. No REASSIGN OWNED, role demotion, password
rotation or extension update as part of runtime switch. Bootstrap/admin
authority remains separate, private, never in the app. New exact dedicated
runtime LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION
NOBYPASSRLS NOINHERIT, no memberships or grant option, no ownership,
schema/database CREATE, TRUNCATE/REFERENCES/TRIGGER, sensitive owner/
maintenance functions, or migration ledger writes. Use explicit per-relation
verbs and per-sequence USAGE only where required; identify column-level grants
on sensitive domains. Parent permissions suffice for partition routed writes
only where native proof confirms it, not arbitrary direct leaf grants.
No grant ALL TABLES/FUNCTIONS, no broad PUBLIC grants or blanket changes to
owners/default privileges. Enumerate effective grants across direct, inherited,
PUBLIC, column, routine signatures incl overloads, view, actual RLS/owner/ACL
and settings; compare to a reviewed manifest. Future migration releases must
admit new objects through explicit grants before runtime startup and preserve
exact ACL invariants; do not grant broad default privileges to all new objects.

Use actual separate restricted WMS pools (warehouseRuntime.js) and Dock
restricted-pool verification; preserve their distinct principals, exact
security definer schemas, lock functions, owner role and direct-access
denials. Do not grant general runtime access to WMS/Dock-owned domains
unless concrete existing ordinary caller and safe scoped routine are proven.
Clinic uses ordinary db; its role checks are application-level and all
actual clinical reads/writes must be tested with separate restricted ordinary
LOGIN, gate-off and authorized synthetic fixture gate-on. Do not activate
clinic or change its owner/provisioning policy. Existing invoice policy in
084 is not evidence of actual enabled RLS; never assume absence or enable
RLS indiscriminately. Practice world isolation is separate and must not be
copied into standard DB. Catalog grep found 47 SECURITY DEFINER source
occurrences; inspect actual pg_proc owner, proconfig/search_path, routine
grants and dependencies, not all-function grant. Existing app transaction
must keep one ordinary checked-out client for orders/quotes/mirrors/messages;
a second messaging pool cannot protect cross-domain atomicity.

Recovery is a hard gate: repository encrypted backup code and legacy
backup shell use pg_dump --no-owner --no-privileges + pg_dumpall
--no-role-passwords. Verify actual deployed backup adapter options; a
restorable data dump alone does not prove ACL/owners. Capture independently
authenticated exact role/object/default ACL manifest and restricted LOGIN
credential restoration from private config; either preserve ACL/owners in
backup or replay reviewed manifest safely, never add generic grants to
restore. Rehearse fresh PG16 restore incl encrypted data, Redis, extensions,
role memberships/owners/privileges/sequence state/triggers, same runtime
identity, protected denials, no effect on WMS/Dock/clinic. Require actual
native read/write/transaction parity, not SET ROLE under a superuser only.

Required isolated acceptance before any role change: exact restored catalog/
migration checksums and keys/roles; run mounted actual normal app startup/
readiness and sole worker with real restricted LOGIN, both successful and
missing schema startup refusal, ordinary auth/session/contact, messaging all
writers/erasure, checkout/financial synthetic provider stubs, reviews,
scheduled jobs (including refresh/partition maintenance), audit/retention,
WMS/Dock/clinic roles and all admin scope/deny tests. Include same-session
SQLSTATE denial of DDL/owner role assumption, disable trigger/TRUNCATE,
sensitive sidecar updates, migration ledger tampering, PUBLIC escapes and
shared worker/background compatibility. No real payment/provider or
production data in testing. Compare results and rollback recovery under the
same role; exact catalog/migration count alone insufficient.

Only after owner approval, verified backup/recovery and all prerequisite proof:
stage role and explicit grants with old live config intact; controlled
maintenance drains all old owner web/worker/jobs/pools; exact isolated
migrator job followed by verify-only normal app with restricted runtime role;
prove no old sessions/roles can start, one worker, exact app health and
permission negative proof. Rollback prior exact owner config only under
controlled maintenance **before** claiming structural enforcement; after
structural fence or encryption activation, owner-runtime rollback would
reopen bypass and is not acceptable without separate compatible reviewed
rollback. Retain old data/keys and do not activate encryption features or
erase plaintext in this infrastructure preparation.

## Current evidence scope

Source dispatch and catalog branch tests synthetic only; this candidate
adds no roles, grants, active SQL migrations, worker changes, new owner
maintenance capability or production config. Native actual restricted role
and restore parity are still outstanding, as are the ordinary deployment
job wiring and owner-only maintenance dependencies.

## Supplemental minimum admission and native fixture

The literal external gate now runs a minimum role admission query on the
same checked-out connection inside the read-only migration transaction.
It refuses a session/current-role mismatch, non-LOGIN, privileged or
INHERIT role, any membership, observed database/schema/relation/routine/
type/extension ownership, effective permanent CREATE, and effective
migration-ledger DML, TRUNCATE, REFERENCES, TRIGGER or SELECT grant option
(including column grants). It requires exact SELECT on filename/status/
checksum and refuses any applicable legacy NULL checksum. Standard
gate-off web startup retains existing legacy behavior. This is a minimum
startup checkpoint, not a per-pool-session proof or comprehensive ACL/RLS/
routine/ownership audit. TEMP privilege, other DDL-capable object classes,
other databases, reviewed future compatibility exceptions, later role
changes, and the entire application privilege manifest still need review.
A passing role check is not authority to enable this opt-in.

Run the lightweight native PG16 fixture (private Unix socket, no TCP;
new synthetic cluster and roles; no production credentials or data):
`PG16_BIN_DIR=/path/to/pg16/bin bash scripts/verify-external-runtime-role-native.sh`.
It demonstrates actual restricted LOGIN, rejection of SET ROLE, role
membership/INHERIT, object ownership, effective schema/database CREATE,
column UPDATE/SELECT grant option and PUBLIC TRUNCATE; restores the clean
fixture after each negative case. Protected CI runs this native fixture
unconditionally using installed PG16 executables and an empty environment. The next test is mounted startup with
the real app image and exact reviewed native privilege manifest, and
fresh restored role/ACL evidence; no production role probe.

Concrete remaining privileged runtime boundaries:
- `services/cancellationStatsRefresh.js` refreshes exactly
  `public.customer_cancellation_stats` and `public.helper_cancellation_stats`;
  PG16 needs their owner authority. Its refresh and `mv_refresh_log` update
  are separate queries today. A fixed, scoped, owner-controlled capability
  should atomically refresh one of the reviewed views and write precisely
  its corresponding log; define no arbitrary SQL/name parameter, pin the
  owner/path, revoke PUBLIC EXECUTE explicitly and test manual admin and
  scheduled-worker authorization. Consider separate scheduler authority
  where compatible. Owner privilege does not belong in the app.
- `jobs/jobRevisionMaintenance.js` invokes
  `ensure_job_revision_partitions(3)` (079/760 legacy chain), then discovers
  inherited leaves by parent relname and regex and detaches/drops them in
  separate statements. The current invoker function uses unqualified names
  and session-timezone month calculation, and presence-by-name does not
  prove attachment/bounds. A future fixed owner-controlled bounded capability
  must verify exact parent/child catalog identity and stored bounds,
  explicitly preserve agreed UTC retention semantics, refuse default-partition
  conflicts, guard lock and legal retention failures, and prove no partially
  detached leaf can be left untracked. It must not expose arbitrary
  CREATE/ALTER/DROP. Test parent-routed insert/grants on the new leaf with
  actual LOGIN, not arbitrary direct partition grants.
- `scripts/backup-coolify-encrypted.cjs` and
  `scripts/backup-coolify-production.sh` use `--no-owner --no-privileges`
  with separate role dump lacking passwords; `scripts/offline-app-restore.cjs`
  and `scripts/verify-production-restore.sh` restore similarly.
  Clean restore and migration-checksum proof therefore do NOT establish
  role/owner/ACL parity. Authenticate exact catalog, default ACL, routine
  security-definer/search_path, table and column grants, and role
  memberships/attributes plus separately private credential recovery
  from actual deployed adapter; replay/compare only reviewed explicit
  privileges and reject any drift. Preserve each WMS operator/client and
  Dock reader/writer distinct LOGIN, their owner/routine/direct-access
  denials, and clinic's application-level role guards, with no new broad
  grants. Prove read/write and negative role checks after restore.

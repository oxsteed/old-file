# Country price publication fence (separate from planning UI)

The old two-admin pricing approval code is a legitimate activation path, including for country/currency scopes. The new planning-only application checks do not protect an old API process or application rollback: an old route can read a new scoped draft, supersede the original, and publish it. Existing public registry quote calculations can see the result even before the actual charge adapters honor a new country rule. The guard is therefore intentionally **database-side first**.

- Apply the additive migration before enabling any planning UI, as a standalone release. No price data, fee values, policy/rail, or country launch settings are changed. Global approvals, drafts, and historical workflow stay as they are.
- Non-global rows (either country or currency non-null, including legacy partial/blank scopes) may still be drafted, rejected or retained. No new scoped row may become active or superseded: both statuses can quote. Grandfathered scoped active/superseded rules can keep unchanged terms or narrow their effective window and retire; they cannot extend, reactivate, change terms or relabel their scope. The global two-admin path remains available. A scope must be prepared as a separate draft, not by relabeling an existing scoped row. User deletion FK attribution clearing remains allowed.
- If the old approval process attempts to supersede an existing scoped row then activate a draft, the second statement fails with constraint `pricing_scope_charge_parity_pending`, causing rollback of both writes and the audit. Old clients may receive a generic error; that is safer than publishing. New UI exposes a clear planning-only warning.
- A SQL migration cannot prevent an in-flight old approval that committed **before** its database lock took effect. Pause pricing admin write operations on both origins (including direct API) and drain those in-flight requests before installing; compare scoped published rule IDs, prices and windows before/after, and check the installed/enabled trigger. Resume writes only after this proof. Application rollback must leave this DB fence in place. Never drop/disable it merely because old application code is restored.
- Existing scoped active rows, if present, are not silently repriced, deleted or deactivated. Their current charge/quote parity and any previously approved future effective windows must be separately reviewed. No new scope publication until the authoritative charge path, policy owner, denomination, immutable snapshot, refund and reconciliation proof exists per channel.
- This is a normal invoker trigger, non-public execute, not a privileged SECURITY DEFINER function. Privileged schema owners can administratively disable/drop triggers; protect migration and database-owner credentials, and verify it remains enabled before offering country planning drafts.
- Run native fixture: `node --test server/scripts/pricingScopePublicationFence.test.cjs` with local PostgreSQL tools and existing Node dependency `pg`. It creates a new private, Unix-socket-only temp cluster, loads the real pricing schema and synthetic rows, tests two concurrent pre-fence approval SQL transactions under a restricted fixture role, direct scope activation and relabel denial, unchanged pre-existing rows and audit, retirement, normal global approval and FK attribution clearing, then destroys the temporary cluster. No production connection, credentials or data are used.
- A pre-existing WMS test harness intentionally creates a synthetic active HT/KWD logistics anchor on its isolated minimal schema; this is not a production writer or evidence for activating any new scope. That fixture is not run against the full migration chain. WMS contracts retain existing independent two-admin review and rate-card meters anchored to a registry rule; no WMS rate change is made here. Full protected CI/migration-chain tests remain release gates.

## Reconciled protected baseline and CI proof

The original candidate was staged after the 2026-12-29 WMS audit trigger fence on protected baseline `741e4a2b56bc1b846a3beb5f93fe81d8915502ef`. The still-unlanded pricing file is now byte-preservingly retimestamped to `20261229124900_pricing_scope_publication_fence.sql` after the merged clinic migration slot `20261229124800` on exact protected baseline `f6e28b9a8c5f9ad5dced4d019c3c498385abba5f`. No previously landed filename is changed. The separate unlanded practice slot `20261229124801` sorts before this one; if another migration lands first, recheck actual default append order and retimestamp only a still-unlanded candidate. The registry and correction migrations are unchanged. The WMS client-billing migration only reads/references pricing rules, not a new publication writer. Replacing the fence trigger in the same DDL transaction makes direct SQL replay safe while holding the table lock. No previously applied migration is edited.

The existing protected native PostgreSQL regression step now runs the socket-only mixed-version fixture (including the real pricing-truth correction, replay twice, restricted legacy approval SQL under concurrent connections, grandfathered retirement, and read-only catalog/checksum/seed proof in a second tiny synthetic database). The existing protected **PostgreSQL migration rehearsal** continues its actual entire catch-up and checksum replay against disposable PostGIS 16, then runs the read-only `verify-pricing-scope-publication-fence.cjs` script to prove the migration marker/hash, enabled row trigger, no PUBLIC EXECUTE or SECURITY DEFINER escalation, unchanged selected global seeded fee terms and no published scoped seed in that fresh rehearsal database. The verifier deliberately refuses other database targets. It is not a production readiness/activation probe.

Local evidence on this baseline: PostgreSQL 16.16 isolated fixture passed, 41 Jest migration/order/pricing regressions passed (3 suites), 11 existing migration rehearsal harness tests passed, and the migration diff is clean. Local PostgreSQL lacks PostGIS and the Mac has under 4 GiB free, so no complete native migration chain or provider operation was attempted locally. Actual full-chain CI and protected approval remain release gates. The scoped planning application remains a separate subsequent release.

## Published history hardening (before first integration)

Direct ordinary DML must not move an existing scoped active/superseded rule
to draft/rejected or delete it. That would erase effective-window evidence
without technically publishing a new rule. The same named parity constraint
now refuses either action, including legacy partially/blank-scoped rules;
retain its original row/terms and narrow its window or retire instead.
Global approval and draft/rejected behavior is unchanged; user FK attribution
nulling still works. The existing immutable `pricing_quotes` UPDATE rule
causes quote-FK `ON DELETE SET NULL` to refuse even an unreferenced pricing
rule deletion (observed XX000 before and after this migration). Do not
change that separate behavior or claim a new global/delete API. The new
guard explicitly rejects published scoped DELETE as 23514 before FK effects.
The native fixture proves this with restricted ordinary DML, checks
unchanged history, and retains old approval concurrency and global two-admin
success tests. The row trigger catalog mask is now 31 (BEFORE ROW INSERT,
UPDATE, DELETE), not 23. The exact revised SQL SHA-256 is
`0888ffdc9a78fdcdc447a09b4eea95535c23025a00d657d5a0c099548c8538dd`.
This is a pre-merge change to a never-applied migration. If any database has
a different applied checksum for this filename, stop; do not rewrite its
marker or edit an already-applied migration.

## Controlled two-host schema-first release (operator review only)

This is an explicit plan, **not** a deployed maintenance controller or
authorization to execute production DDL. At source review, the last verified
serving release `415abfea0f85e53a2869f3e40ce7b083d6891d22` (schema 1619)
precedes the current protected default by 17 clinic migration additions.
The pricing bridge must not apply that backlog or combine it with practice.
First separately rehearse and verify the exact clinic release and any
practice release that lands ahead of pricing; then bind this one-addition
pricing plan to the actual verified serving base, schema and owner approval. The existing ordinary observer
cannot apply this schema-bearing release: `scripts/two-host-release-plan.cjs`
returns `waiting_for_reviewed_schema_bridge`, and
`scripts/two-host-auto-release.cjs` / `two-host-release-coordinator.cjs`
execute only `zero_schema_change` / `already_live`. The stable
`two-host-origin-proxy.cjs` is TCP-only, retains existing connections and
cannot independently reject pricing mutation paths. Cloudflare removing
an origin, administrator step-up, and a table lock on a separate
transaction are not an old-writer drain.

1. **Exact source/checks and image** (read-only): compare actual last verified
   live release receipt SHA/digest/schema to the newly merged protected
   default SHA/tree and all exact-head required checks. Inspect:
   `git diff --name-status --no-renames "$LIVE_SHA" "$TARGET_SHA" -- server/migrations`
   must show exactly one addition of this SQL (unless a separately reviewed
   batch explicitly handles another migration); `git show "$TARGET_SHA:server/migrations/20261229124900_pricing_scope_publication_fence.sql" | shasum -a 256`
   must match the independently reviewed hash above. No historical checksum
   changes or uncontrolled pending migrations. Use the exact tested target
   image ID/digest; no Mac compilation, unpinned branch/tag, or host execution
   of arbitrary candidate code. Rehearsal only:
   `PATH=/opt/homebrew/opt/postgresql@16/bin:$PATH node --test server/scripts/pricingScopePublicationFence.test.cjs`
   runs its own private socket-only synthetic database. Full protected
   catch-up and checksum replay must also pass. The companion
   `server/scripts/verify-pricing-scope-publication-fence.cjs` refuses any
   database other than its explicit disposable CI target. Do not adapt its
   fixture seed expectations to real production prices.

2. **Recovery and maintenance prerequisite**: verify fresh authenticated
   encrypted backup and restore evidence for exact serving base and owner
   authorization. Persist ordinary release inhibition independent of
   process lifecycle and keep exact recovery/maintenance journal. Inventory
   all actual cloud and Mac web and sole combined worker containers, image
   IDs, restart policies, routing pointers, private/direct ingress and
   pooled DB identities; also other operator repair tasks and migration
   jobs. Only runtime direct pricing_rules writers found at reviewed tree
   are `server/pricing/pricingService.js` createDraft/approveDraft;
   `rollback` creates a draft. Mounted mutation paths in
   `server/routes/pricing.js`, `server/index.js`:
   `POST /api/pricing/admin/drafts`,
   `POST /api/pricing/admin/drafts/:id/approve`,
   `POST /api/pricing/admin/rollback`.
   Quarantine all non-GET/HEAD under normalized
   `/api/pricing/admin` including step-up/warehouse-rate mutation,
   all encoded/trailing equivalents and private/direct ingress. Business
   dynamic pricing rules elsewhere are not the same registry table.
   If actual independently persistent request gate cannot be proven, use
   controlled full maintenance with **all old cloud/Mac web/combined
   listeners stopped**, restart disabled, all in-flight handlers and DB
   pools drained, no queued writes and no competing worker/migrator.
   This is necessary unavailability, not a promise of seamless rolling
   deploy. No arbitrary session kills. A live isolated test request should
   prove safe route refusal without authorizing an actual price operation.

3. **Private metadata-only baseline** (controller-side read-only transaction
   after exclusion, never print row contents, keys or actual tariffs).
   Capture a before/after receipt in identical PostgreSQL session settings.
   Example SQL for a reviewed read-only probe, not a standalone mutation:
   ```sql
   BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
   SET LOCAL statement_timeout='10s';
   SET LOCAL lock_timeout='1s';
   SET LOCAL TimeZone='UTC';
   SET LOCAL DateStyle='ISO, YMD';
   SELECT count(*) AS rule_count,
          count(*) FILTER (WHERE (country IS NOT NULL OR currency IS NOT NULL)
                            AND status IN ('active','superseded')) AS scoped_published_count,
          count(*) FILTER (WHERE (country IS NOT NULL OR currency IS NOT NULL)
                            AND status IN ('active','superseded') AND effective_from > now()) AS scoped_future_count,
          encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY id)::text,'[]'),'UTF8')),'hex') AS all_rule_digest
     FROM public.pricing_rules r;
   SELECT count(*) AS audit_count,
          encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) ORDER BY id)::text,'[]'),'UTF8')),'hex') AS audit_digest
     FROM public.pricing_rule_audit a;
   SELECT count(*) AS quote_count, max(id) AS last_quote_id FROM public.pricing_quotes;
   SELECT count(*) AS migrations, count(*) FILTER (WHERE status='applied' AND checksum IS NOT NULL) AS checksummed_applied
     FROM public._migrations;
   SELECT count(*) AS fence_marker_count FROM public._migrations
    WHERE filename='20261229124900_pricing_scope_publication_fence.sql';
   ROLLBACK;
   ```
   Bound aggregate sizes before capture if actual tables are large; use a
   reviewed streaming ordered row-hash census instead of loading unbounded
   records. Hashes/counts stay private. The **entire** pricing row and audit
   history digests (not only today's published subset) must be identical;
   quote count/max should also remain identical under full writer stop.
   Future-effective count may change naturally if time crosses a scheduled
   boundary; compare exact window digests, not a clock-dependent count alone.
   Existing scoped active/history remains intact; do not "fix" it by
   automatic retirement, repricing or clearing user attribution. If
   cumulative migration count/markers/role scope contradict the exact
   base, refuse rather than silently baseline.

4. **Apply at one controlled schema boundary**. Prefer an independently
   rehearsed exact operator adapter using `scripts/apply-reviewed-web-schema.cjs`:
   its `applyReviewedSchema({pool,apply, migrationsDir,plan})` uses the
   common migration lock key 88421931, exact checksums, bounded timeouts,
   validates pending names, strips only reviewed outer BEGIN/COMMIT
   wrappers, and commits DDL + marker together. Its checked-in
   `deploy/web-schema-bridge.json` is an old unrelated plan; **do not
   invoke it as-is**. Supply reviewed per-release plan with this one exact
   hash and `transactionWrapped:[filename]`, and immutable exact
   candidate migration catalog and inspected base receipts. The root
   Docker image does not necessarily include top-level scripts, so use
   separately pinned trusted helper source, not an arbitrary live checkout.
   Existing `server/migrate.js` has advisory locking but marker
   `applying` and SQL execute on separate connections; an interrupted
   marker/DDL boundary needs reconciliation. Do not manually insert a
   marker, replay a different checksum, or invoke the ordinary startup
   migrator blindly.

   Stronger reviewed adapter should acquire the advisory transaction lock
   and `LOCK TABLE public.pricing_rules, public.pricing_rule_audit IN ACCESS EXCLUSIVE MODE NOWAIT`
   **inside the same application transaction**, capture the known-private
   baseline digest, compare it to the independent preflight, execute exact
   unwrapped migration, insert exact checksum marker, compare unchanged
   row digests and trigger catalog in that transaction before COMMIT.
   This pre/post hook is **not** provided by the current generic helper;
   develop/rehearse it separately or ensure complete stopped-old external
   exclusion throughout the generic atomic helper and independent probes.
   Never hold a table lock in one session and ask a second to acquire
   trigger DDL (self-block). On 55P03, timeout, untracked session, lost
   transaction/receipt, mismatched snapshot or DDL/checksum, keep maintenance
   closed and inspect exact state; no automatic retry. Do not release a
   write fence based on successful DDL alone.

5. **Independent post-commit check before any route reopening**. Repeat
   the exact preflight hashes and counts; require one new marker
   applied with exact checksum, zero changes in rule and audit digests,
   quote count under full stop, no unreviewed pending/changed markers.
   Catalog probe, no data mutation:
   ```sql
   BEGIN READ ONLY;
   SET LOCAL statement_timeout='10s';
   SELECT t.tgenabled::text, t.tgtype::int, p.prosecdef, n.nspname,
          p.proname, p.proconfig,
          NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
                      WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE') AS public_execute_revoked
     FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
     JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE t.tgrelid='public.pricing_rules'::regclass
      AND t.tgname='pricing_scope_publication_fence' AND NOT t.tgisinternal;
   SELECT status,checksum FROM public._migrations
    WHERE filename='20261229124900_pricing_scope_publication_fence.sql';
   ROLLBACK;
   ```
   Expect exactly one trigger, enabled O, tgtype 31, ordinary invoker,
   public.guard_pricing_scope_publication, pinned search_path, no PUBLIC
   execute, exact checksum. Compare trigger/function normalized definition
   fingerprint with same-version disposable rehearsal if possible. Verify
   runtime DB role cannot deliberately disable/drop this guard or set
   session_replication_role to bypass it; distinguish trusted owner
   administrative ACL from honest application route safety. This trigger
   does not protect privileged DDL/TRUNCATE or a direct owner bypass;
   isolate such commands and restrict roles. A source or migration marker
   alone is not proof an installed trigger remains enabled.

6. **Target start, rollback and reopen**. A normal old image readiness
   refuses the extra migration (see
   `server/services/webSchemaPreflight.js`, `readinessService.js`,
   `migrationCompatibility.js`). Before schema application, prepare and
   test a matching rollback old-code image with immutable exact reviewed
   compatibility manifest for this single added migration, all roles;
   test `scripts/verify-web-schema-bridge.cjs --image <immutable-reviewed-bridge-id>`
   using a disposable daemon or the approved existing synthetic probe.
   Do not use historical unrelated bridge configuration. Test both
   baseline and expanded schema and exact old/target image identities.
   A rollback **never removes the installed pricing fence or its marker**.
   Startup web and managed worker paths check schema; ordinary zero-schema
   coordinator cannot infer compatibility after a schema delta. In a
   controlled maintenance controller, stage exact target roles, keep
   sole worker admission, verify both origin and private/direct routes,
   deployed SHA/digest, exact new schema marker/checksum counts, public
   website/API readiness and expected Worker ownership. Reconfirm all old
   processes/pools stopped, no unsafe pending writes, no scoped publish.
   Preserve the DB fence if rolling back to reviewed compatible old-code
   roles; if rollback compatibility unproven, retain maintenance closure
   until corrected release. Do not drop/disable/revert trigger or delete
   pricing rows merely to make old readiness pass. Post-release encrypted
   backup and verified Coolify/default release receipt, then explicit
   ordinary observer resumption. Public planning UI/country price changes
   remain separately gated and are not authorized by this DDL release.

# Users-contact leg 2: owner-operated readiness evidence (not activation)

The current committed `userContactReadActivation` source gate remains permanently OFF until a separate reviewed activation release. This code does not alter the gate, add a production scheduler, run the sweep, touch secrets, delete columns, or grant permission to activate. The commands below are **owner-only**, after additive schema, writer coverage, current reader coverage, and key custody have been reviewed. No command has been run against production to prepare this change.

## Why an additional verifier matters

The existing rotation sweep's user-contact `remainingPlaintext` counter counts missing ciphertext/index, not a non-null index generated under an older key. Merely seeing a zero, a dry-run response, or an audit entry that failed to persist therefore does not prove lookup readiness. A change to the dedicated `OXSTEED_BLIND_INDEX_KEY` can leave every index non-null but make authentication/contact searches silently fail. The new proof requires an actual **persisted, recent, non-dry-run** sweep and a complete current-key database census.

## Owner sequence (configuration and execution remain yours)

1. Verify the intended database target, owner-controlled Coolify variables (`OXSTEED_KEK`, explicit wrapped `OXSTEED_DEK_KEYRING`, dedicated `OXSTEED_BLIND_INDEX_KEY`), current app contact writer coverage, internal-domain classification schema and backfill, and an appropriate recoverable backup. Do not put key values in chat, Git, a shell command, or this report. Use the intended configured app environment. The CLI does not accept an implicit database target or URL transport overrides; review the separate transport hardening first. Do not start an unreviewed production cutover.
2. Run the existing production rotation/backfill sweep under your approved procedure. An actual sweep—not dry-run—must persist its `encryption_rotation_runs.id` and complete contact backfill without errors. The existing sweep must be run again after any key/reindex repairs, so the recorded evidence is current.
3. If a dedicated blind-index key replaced the prior key, inspect the bounded repair plan (owner only):

   ```sh
   cd server
   node scripts/userContactReadiness.js --reindex-dry-run --batch-size 250 --max-batches 10000
   ```

   This is read-only in dry-run mode. It scans nondeleted accounts in ascending ID keyset batches with no broad decrypt-to-search API. It counts only candidates where v2 ciphertext authenticates to the actual owning row and matches the current normalized plaintext; a missing or corrupt present ciphertext, inconsistent optional phone, or wrong AAD owner is counted as unverified, **never repaired from a guessed plaintext value**. Any legitimate missing ciphertext must go through the existing verified writer/backfill, not this index-only repair. Review errors explicitly. Bounded scans report `censusComplete: false` when cut short; choose limits sufficient for the complete scan. No cursor identifiers are printed.
4. If and only if the current keys and repair plan are approved and you intend to rebuild the indexes, deliberately run the separate owner-controlled apply command:

   ```sh
   node scripts/userContactReadiness.js --reindex-apply --batch-size 250 --max-batches 10000
   ```

   It changes **only** the email/phone blind-index columns for a verified current row and uses compare-and-swap on the row ID, deletion state, exact plaintext, ciphertext and both prior indexes. A concurrent canonical writer wins; skipped rows or errors are counted, never silently overwritten. Unique index conflicts do not get bypassed. It emits count-only results, not row IDs, contact values, ciphertext or indexes. Re-run a complete plan as needed and the existing sweep afterwards. A completed reindex **is not a sweep proof** and does not make strict reads live.
5. Obtain the real persisted sweep ID from the owner-run sweep report, check the outcome and the intended database, and perform the new read-only verification:

   ```sh
   node scripts/userContactReadiness.js --verify-only --sweep-run-id <PERSISTED_RUN_ID> --batch-size 250
   ```

   This performs one `REPEATABLE READ READ ONLY` transaction and checks the selected recorded run ID, `mode=sweep` in both audit row and report, contact backfill counts exactly zero remaining/errors, global run errors zero, matching explicit contact DEK ID, and a valid sweep timestamp no older than 24 hours in the DB snapshot. It compares exact active/deleted census counts, scans **every** nondeleted account with the existing row-ID AAD ciphertext primitive and current blind index normalizers, verifies current active contact key generation, optional phone consistency, and plaintext/ciphertext equality. It also verifies the new internal-domain classification's coverage and congruence. No snapshot/census disagreement, unclassified active record, missing/corrupt/wrong-generation/mismatched contact can return `ready: true`. Empty databases cannot establish production readiness. Report output contains counts, timestamps, the persisted run ID, key ID/mode, and a purpose-separated HMAC of fixed public probe text to establish blind-index key continuity—not an actual contact HMAC, raw key or activation token. Share only the sanitized report and owner confirmation of the actual target and key/sweep custody. The script never changes activation.
6. Treat `ready: true` as a prerequisite, not sufficient authority. Before a separate activation review, verify the report was genuinely generated against the intended production DB under the current explicit keys, repeat as required for freshness and confirm key continuity. Verify complete runtime reader and writer coverage incl DB views/functions/scripts, current schema/restore exceptions, no unreviewed direct readers, and protected CI on the exact release. No automated condition or env variable turns on reads. Leg 3 remains separately gated on actual live and verified leg 2, including retained restoration flow, schema trigger replacement and rollback/recovery rehearsal. **Do not drop legacy columns or remove write copies based on this report alone.**

## Synthetic code verification

`cd server && NODE_ENV=test npx jest --runInBand __tests__/userContactReadiness.test.js` tests 13 scenarios: exact read-only snapshot, missing/dry/stale/incomplete/wrong-key sweep rejection, bootstrap refusal, stale non-null HMAC, wrong AAD, retired key generation, classification/empty snapshot, count mismatch rollback, bounded dry/apply CAS and no proof on partial scan, strict CLI parsing and no contact/key material in reports. No DB network connections.

For actual SQL verification use a disposable WASM module installed in a separate test-only directory (not a server runtime dependency):

```sh
PGLITE_TEST_MODULE=/ABSOLUTE/TEST/node_modules/@electric-sql/pglite node server/scripts/rehearseUserContactReadinessPglite.cjs
```

Eight synthetic PostgreSQL WASM assertions passed on the actual service SQL: a synthetic persisted sweep reporting zero but stale non-null HMAC refused; read-only dry-run left values unchanged; authenticated index-only update preserved both ciphertexts; complete current-key snapshot passed; real compare-and-swap gave a concurrent canonical writer priority; wrong AAD corruption remained untouched and blocked the proof; missing persisted run refused. The synthetic audit row is a fixture, not a real production sweep. The classifier and rotation-run tables were created in-memory from the relevant committed migrations. No production configuration, secrets, database, accounts or provider actions were accessed.

## Contact-only verification after a bounded repair (separate evidence type)

A bounded owner-approved missing-pair repair must not launch the global rotation sweep merely to acquire a contact readiness audit ID. The contact-specific private verifier recomputes the complete scoped census, including active/deletion state, classification, current authenticated ciphertext, exact blind indexes, null consistency, and an empty successor generation. The recorded audit mode is `contact_verify` (not `sweep`), with zero converted, skipped or error counts. Its scope, exact key proof and repair intent are bound by digests; the receipt contains aggregate counts only. The record operation locks the exact tables before taking its snapshot and inserts one audit record, never changing contact rows. Duplicate operation receipts, changed row counts, malformed, foreign, stale or mismatched evidence are refused. A second independent read-only transaction must verify the persisted receipt and fresh full census. This is not a global sweep, does not qualify under the existing global-sweep readiness CLI, and does not turn on strict reads even after successful verification.

The new operator functions have no CLI, HTTP or scheduler entry point. A private coordinator must authenticate the original repair journal, exact current release and owner key custody, and receive separate authority to insert the audit row; an ambiguous commit must be independently reconciled, never replayed. Proof of current login, exact contact lookup, recovery, and all canonical readers/writers, plus a fresh authenticated backup and separately reviewed source release, remains required before strict read activation. No plaintext retirement follows automatically.

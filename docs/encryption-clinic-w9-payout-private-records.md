# Clinic billing, W-9 filing and payout owner records

The initial source review used `eb4bdbd1fe1d4e696ada3366235026bc6643c3b0`.
The draft was then rebased and checked against `78739bfc9a068b1639a5704a94eb2ca20e4627c5`.
The review covered drafts #1671, #1670, #1668, #1667 and #1487 against their own bases.
The contact, address, verified-name, agreement and session changes remain separate.
No release branch, live records, production configuration, provider, keys or operational evidence are needed.

## Scope and authorization

The independent `dualWrite`, `strictRead` and `ownerMaintenance` flags in
`server/security/privateRecordActivation.js` are frozen false for every cohort.
Off paths need neither the candidate tables nor the new encryption sessions.
No HTTP input or environment variable enables a stage.

| Cohort | Existing authority and delivery | Envelope purpose and associated data |
| --- | --- | --- |
| Clinic invoice descriptions | Manual lines and invoiced dispenses and lab results use one insert in the existing transaction. The detail reader retains clinic staff, patient disclosure locks, audit and invoice gates. | `identity`, scoped to clinic, invoice, line, line type, dispense, medication and lab order. The invoice stays stable across authorized patient merges. |
| W-9 legal and business names, classification and retained suffix | The existing authenticated registration transaction verifies filing ownership, writes the companions and reads back the committed shape before updating completion. There is no new filing-content endpoint. The tax summary remains minimal. | `tax`, bound to the record, owner, tax year and exact signing instant. TIN and signature writers are unchanged. Existing address and IP stages remain independent. |
| Payout account holder, account suffix and PayPal address | Existing helper permission, onboarding and TOTP checks precede method changes. The list, create, update, billing and owner history paths authenticate the corresponding fields. The existing bank name and routing suffix stage must also be ready for strict reads. | `payout` for bank display fields and `contact` for PayPal, bound to the method, helper and method type. No new processor lookup or change to provider verification. |

Each envelope also binds its table and column. Reads use the existing versioned keyring and
authenticate an exact typed value, including null, casing, leading zeroes and whitespace.
The bridge checks equality with the retained source. Missing, stale, malformed, mismatched
or unauthenticated copies abort strict access. No fallback to plaintext occurs on such a read.
Enabled writes and their proofs share the parent transaction. Parent deletes cascade.

The covered values are retained display or filing data. Existing queries use primary and owner
keys. No equality lookup or verification-only comparison on the new values justifies an
additional blind index or hash. Payout CSV and PDF use the owning affiliate program and
project report fields only. The CSV keeps method type and creation date. No private bank
destination or PayPal address is selected for these exports. Dormant history handlers are
exercised only by the test harness. No route has been added to the application.

## One proposed migration requires separate review

`server/staging/clinic-w9-payout-private/20270101113100_clinic_w9_payout_private.sql`
creates three companion tables with non-null ciphertext, primary-key foreign keys and
no public privileges. It is outside the migration runner. There is no historical SQL edit,
active migration, production grant or change to the checked-in registry. The candidate
is pinned by digest. The contract test uses the repository's migration checks and rejects
a prefix collision or a candidate that would no longer append to the current history.

`classification.cjs` in that directory is a review proposal. It marks the encrypted fields
and operational foreign keys and corrects the existing clinic invoice description to S2
plaintext debt. Medication, strength and lab information linked to a patient's invoice can
disclose care. This correction recognizes existing exposure. The contract checks the exact
baseline, rejects an unregistered expansion, and compares every proposed entry in memory
without writing a registry. The previous debt set must remain intact.

Before any activation, the owner must review the classification correction and the candidate
against the then-current migration tail, approve an append-only migration and regenerated
registry with exact updated checks, and verify schema, least-privilege access and key continuity.
No stage includes a grant or an automatic backfill. Review any older or external writers.
The status-only processor webhook does not update the protected values.

The internal `maintain` function uses one bounded, ordered page per transaction. Apply fills
only absent companions. Rotation authenticates an existing retired-key record before a
conditional replacement. A conflict rolls back the page. Retry from the same cursor and run
a fresh verification from the beginning under a stable writer population. Page results are
private maintenance data. No page or synthetic result constitutes production coverage.
No strict payout cutover is possible without the separate bank display writer and coverage.
The legacy user tax suffix, identity verification records, other clinical free text and
provider identifiers are outside these cohorts. Plaintext retirement requires separate work.

## Synthetic verification

The local runner applied the default migrations to a fresh loopback PostgreSQL 17 database
with PostGIS. The native suite creates a randomly named database from `template0`,
runs the default migrations and applies the candidate there, mounts the existing Express
routers and deletes only that disposable database. No shared test records are copied.
It uses ephemeral synthetic keys, tokens, grants and TOTP. Notification delivery, token
revocation lookup, user-action logging and application logging are isolated. Clinic billing
and clinical source services and their PostgreSQL transactions run directly.

Run these checks at the repository root. The native command runs from `server` with the
isolated loopback `credit_statement_test` opt-in supplied by CI. The test role must
be able to create its own disposable database. Jest discovers the new DB suite
through the existing server test configuration.

```sh
node server/scripts/verifyDataClassificationRegistry.js
node --test server/staging/clinic-w9-payout-private/contract.test.cjs
node --test server/scripts/clinic-billing-pharmacy-authority.test.cjs server/scripts/lenderBankMethodPrivate.test.cjs scripts/migration-baseline-runtime-plan.test.cjs scripts/migration-baseline-fresh-readiness.test.cjs scripts/check-migration-history.test.cjs
node scripts/check-migration-history.cjs 78739bfc9a068b1639a5704a94eb2ca20e4627c5
cd server
node_modules/.bin/jest --runInBand --watchman=false --detectOpenHandles --runTestsByPath __tests__/privateRecordsStage.db.test.js
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=test PRIVATE_RECORD_TEST_DATABASE_URL="$STATEMENT_TEST_DATABASE_URL" node --test scripts/privateRecords.native.test.cjs
```

The native tests passed for unavailable tables with gates off, invalid gate combinations,
write-only operation, combined W-9 stages, authorized reads, wrong scope, cross-field swaps,
corruption, stale evidence, concurrent charges and filings, TOTP replay, rollback, retries,
deletion, bounded rotation and owner-scoped exports. The registry, migration history,
candidate contract and focused billing checks passed. Live access, activation and
deployment were excluded from the exercise.

The final local runs passed 12 native tests on PostgreSQL 17, two migration and registry
contract tests, 34 of 35 focused Node tests and 397 Jest tests across 36 suites. The Jest runs
used `node_modules/.bin/jest --watchman=false --runInBand --forceExit --runTestsByPath`
from `server`, with the optional PGlite fixtures enabled. They included clinic privacy,
helper registration, existing W-9 stages, account ownership and step-up, payout verification,
identity recovery, keyring, signatures, classification and webhook regressions. No live
service or live verification step was used.

The Jest entry point also passed both subprocess checks with database tests required.
Those two checks run the same candidate and native cases listed above.

### Independent baseline failure

The synthetic migration runner test in `scripts/migration-baseline-runtime-plan.test.cjs`
passed at the original review base. It fails at `78739bfc` with `TAIL_TRANSACTION_BOUNDARY`
on `20270101014550_qr_export_operational_price_attempts.sql` from #1677.
The same failure reproduced in a clean checkout of that default commit. The staged
candidate passes the same atomic-body check without any wrapper exception. This draft
leaves the QR migration and runner policy untouched.

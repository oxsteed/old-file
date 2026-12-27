# Phase 2, identity batch 1: property vendor license numbers

## Scope and priority review

The base registry at `833d58291` has 20,752 classified columns, including 5,613 plaintext-debt and 47 encrypted columns (1,679 tables). The Phase 2 identity-tax tag has 18 debt fields, seven with existing encrypted counterparts and intentionally retained plaintext bridges. The remaining eleven include three sanctions birth-date fields, property and platform-feature license numbers, discover/media signatures, franchise and restaurant SOP signature storage keys, and two legacy legal-acceptance signature-name fields. Storage keys, checksums, reference-data and legacy duplicates require classification/reader review before choosing a representation; do not blindly encrypt the whole tag. Background-check tag has seven fields: three Checkr candidate/invitation/report IDs in `background_checks`, two user-level background-check IDs, and career-opening package/reason. User fields overlap contact leg 2 and package/reason require policy-vs-sensitive-data review. Address and payroll tags contain 130 and 27 debt fields respectively; their search, joins, and integration contracts remain for separate batches.

This small coherent batch selects only `public.property_vendors.license_number`. The field is not an exact search, deduplication or eligibility predicate, so no blind index is added. The schema change is additive and idempotent: `20261227022000_property_vendor_license_encryption.sql` adds nullable text ciphertext. Registry: 20,753 classified columns, **48 encrypted, 5,613 plaintext-debt**, unchanged 550 JSONB columns. The original plaintext remains intentionally present and stays debt. This stage does not claim plaintext at-rest protection or complete Phase 2. Historical exact contact-encryption-count tests remain untouched in this isolated batch and should be reconciled against the integrated registry by the release owner, retaining the coverage ratchet.

## Writer and reader coverage

`server/security/propertyVendorIdentity.js` is the sole application writer for the license value. It uses existing keyring v2 authenticated encryption, purpose `identity`, AAD `{table:property_vendors,column:license_number_encrypted,rowId:vendor.id}`. Create allocates the row UUID before encryption; both representations are written together, and a null license clears both. Unrelated updates keep the ciphertext; errors never silently fall back to plaintext writes. Create/update serialize inside the transaction so corrupt existing ciphertext cannot cause a reported failure after a committed edit. Existing vendor lifecycle, insurance checks and caller business permissions remain unchanged.

`workService` vendor create/update/list and `portfolioService` JSON/CSV export and property transfer are the actual license readers/writers. Lists and exports return the prior authorized plaintext API field from the compatibility reader, never the storage ciphertext. Transfer validates source business on every selected vendor before copy/decryption, then decrypts and reencrypts against a new destination UUID, preserving existing dedupe/reuse and authorization. Existing destination vendor insurance-only merge cannot change the license. Work-order internal vendor eligibility selects only required fields. Automated writer coverage enumerates direct application writes (including the dedicated backfill and known insurance-only update), with only the named disposable SQL fixture excluded. The rotation inventory explicitly recognizes the new ciphertext column and same AAD.

Compatibility reader accepts legacy-only rows while `PROPERTY_VENDOR_LICENSE_STRICT_READ` is unset/default OFF. A present ciphertext must authenticate and agree with any retained plaintext; invalid ciphertext, wrong row or representation mismatch fails closed in either mode. Strict read rejects missing ciphertext for non-null legacy data, but remains **OFF** in this change. No migration, startup or worker runs the backfill or flips the flag. Strict mode is not a plaintext-removal implementation: dual writes and comparison are deliberately intact.

## Operator gate (not executed in production)

After owner-approved key configuration and additive migration deployment, drain older non-dual writers and review complete application writer coverage. With the authorized environment only, the owner may run these deliberately separate commands from `server/`:

```sh
node scripts/propertyVendorLicenseBackfill.js --dry-run
node scripts/propertyVendorLicenseBackfill.js --apply --ack-legacy-dual-write --batch-size 100 --max-batches 10
node scripts/propertyVendorLicenseBackfill.js --verify --batch-size 500 --max-batches 100
```

Dry-run is read-only. Apply selects only missing ciphertext, bounds work (1–500 rows/batch, 1–100 batches), uses an exact old-value/null-cipher CAS and never nulls or deletes legacy. It is safe to rerun on missing rows; concurrent application writes cannot be overwritten. The verifier orders via an internal UUID keyset cursor, validates decryption and equality, reports counts only, and exits nonzero for missing, invalid, or incomplete coverage. If the scan cannot prove full coverage within its 50,000-row bound, do not activate; commission a reviewed larger/resumable verifier. Quiesce old writers and coordinate concurrency during proof, because a bounded keyset scan is not a durable snapshot of uncontrolled concurrent writes. Do not treat a zero missing count alone as proof of successful authentication or equality. All three commands print aggregate counts only, never identifiers, values or keys.

Keep strict read OFF until owner-confirmed complete verification and controlled rollout. Rollback compatibility is leaving strict OFF and retaining the additive columns; do not remove ciphertext or disable dual writes. Any future removal instead requires separate verified read migration, writer transition, backup/restore and explicit operator authorization. No production sweep, environment setting, key use, activation, deletion or remote publication performed in this batch.

## Verification (synthetic only)

- Seven focused Jest suites, 109/109: `propertyVendorIdentity`, `g7Slice1Property`, `g7Slice2Property`, `groups56SliceE`, `dataClassificationRegistry`, `encryptionRotationSweeper`, `migrationOrder`.
- In-memory PostgreSQL-compatible PGlite fixture (`server/scripts/property-vendor-license-sql-check.cjs` with local synthetic `PROPERTY_VENDOR_PGLITE_MODULE` package): actual canonical table DDL and additive migration applied twice; genuine SQL insert/update, scope, explicit clear, row-bound copy, legacy/strict read, CAS concurrent change, complete/incomplete proof and corrupt-row rejection. No network or external database.
- `node server/scripts/verifyDataClassificationRegistry.js` and diff whitespace checks pass. Full server suite and production deployment remain separate integration/owner gates.

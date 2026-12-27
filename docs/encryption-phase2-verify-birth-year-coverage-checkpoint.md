# Phase 2 identity-tax: Verify birth-year storage checkpoint

Protected default: `a98ea147ffd556b1358ff1c4d4d32b6bc1f707a3`.
No production records, keys, actual identity enrollment, recovery,
age assessment, credentials or data modification. Registry unchanged.

## Existing contract and owner transfer limitation

Migration `20261217090000_oxsteed_verify.sql` creates UUID PK,
user_id UUID NOT NULL UNIQUE (FK CASCADE), nullable birth_year SMALLINT
with 1900–2100 check, and nullable age_attested_at. D-2507 adds
birth_year_encrypted TEXT. `oxsteedVerifyService.enroll` is the sole
observed birth-year writer: after existing age/procedure checks it
inserts NULL legacy plus `encryptBirthYear(userId,birthYear)`, with
age_attested_at recorded. The helper uses identity DEK, table
verify_identities, birth_year_encrypted column and user_id AAD;
plaintext is exact decimal String(integer). The public identity and
admin list DTOs do not return birth data. Internal full-row reads
exist but no observed birth-year consumer or exact search. No new
reader, age recomputation, entitlement, biometric or identity-policy
change here.

Important existing transfer limitation: live user_id uniqueness does
not make it an immutable row identifier. In the inspected source,
decideRecovery locks the pending request and identity, checks existing
authority/evidence/target uniqueness and updates user_id while leaving
birth_year_encrypted unchanged. An approved transfer from one account
to another can therefore break the old owner-AAD binding; this proof
quarantines failed authentication and never guesses a previous owner
or attempts recovery. Separate prospective transaction-safe rebind
repair is required. It cannot retroactively authenticate historical
transfers without separately verified evidence. The synthetic bad
state fixture uses the historical owner update only on disposable rows,
not the actual service or production. Ciphertext AAD does not attest
immutable identity id, year, current age/eligibility, or historical
ownership.

The generic existing plaintext sweeper compares id+birth_year only,
can overwrite an existing conflicting cipher or concurrent owner
transfer. Its count of nonnull plaintext is not authenticated proof.
This checkpoint does not change or run the sweeper.

## Code-only owner proof

All three source gates (owner proof/read migration/mutation) are false.
`node server/scripts/verifyBirthYearCoverage.js --verify` or `--plan`
refuses before opening a DB connection. Apply always refuses. No app
imports this module. Future owner activation separately reviewed.

Explicit wrapped dedicated KEK/nonbootstrap current identity DEK,
distinct generations, full canonical wrappers and v2 IV/tag are
required before SQL, even on an empty database. Keyring configuration
is pinned for the bounded repeatable-read read-only transaction.
RLS-filtered reads disallowed; actual UUID primary key, ordinary table,
NOT NULL UNIQUE owner checked in catalogs. Exact typed UUID order
starts from NULL (includes all-zero UUID), all entity types/statuses/
tiers, upper row/batch/time/statement/size bounds and lookahead
witness. No owner identifiers, birth year, values, cursor, SQL or
exceptions appear in report.

Count legacy null/present/invalid, missing ciphertext, absent with no
attestation (nullable by schema) vs missing both with recorded
attestation (quarantine), malformed/oversize, invalid owner/metadata,
legacy v1 unbound, unknown or wrong-purpose generation, auth failure,
invalid canonical encrypted decimal, exact mismatch, active/retired
count and manual/plan rows. Never treat V1 without owner AAD as
current proof or guess an old owner from another account. Numeric
ciphertext must be exact four decimal digits in existing 1900–2100
schema/writer range, no permissive coercion. That storage range does
not determine current age or legal eligibility.

An inert synthetic-only CAS plan can preserve unambiguous legacy-only,
exact retained mirror, and known retired-generation year. Keep current
ciphertext on exact retained legacy; only rewrap exact stored year
where needed. Guard id+user_id+both forms+age_attested_at+entity_type+
status+tier+created_at+updated_at. Exact timestamptz text preserves
microseconds across CAS. Plan updates only birth_year and
birth_year_encrypted, never identity/recovery/user flags, age
attestation, tier/status, timestamps or authority. No production apply
path. Historical failed-binding/conflicting/missing-attested rows need
manual evidence review; no plaintext fallback.

Narrow zeroCoverageDebt means all registered rows visited, legacy
NULL, no manual/plan rows, current-authenticated year or absent with
no recorded attestation. It is not proof of requiredness for every
entity, age suitability, historical transfer correctness, key
retirement, other personal data, backup coverage or future writes.

## Synthetic verification

```sh
VERIFY_BIRTH_YEAR_PGLITE_MODULE=/path/to/@electric-sql/pglite \
  node server/scripts/verify-birth-year-coverage-sql-check.cjs
cd server
NODE_ENV=test ./node_modules/.bin/jest --runInBand --no-coverage \
  __tests__/verifyBirthYearCoverage.test.js \
  __tests__/encryptionRemainder20261222.test.js
```

Fresh embedded PostgreSQL applies actual Verify initial, hardening and
D-2507 migrations, checks all-zero UUID and bounded scan, current/
retired/wrong owner/malformed/unknown/unbound/missing/invalid/year
conflicts, historical transfer quarantine, microsecond CAS conflict
and exact storage transformation only, clean narrow proof and actual
read-only write rejection. All fixture identities/years are synthetic.

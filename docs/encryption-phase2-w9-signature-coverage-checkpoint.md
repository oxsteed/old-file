# Phase 2 identity-tax: W9 signature storage evidence checkpoint

Protected default fetched at implementation:
`a98ea147ffd556b1358ff1c4d4d32b6bc1f707a3`.
No production records, keys, tax data, actual signatures, filings,
consents or production migration accessed or performed. Registry
classifications and debt counts are unchanged.

## Existing runtime/storage contract

- Migration 025 creates `public.w9_records.id SERIAL` PK,
  nullable user_id UUID FK CASCADE, required signed_at TIMESTAMPTZ,
  year_applicable INT, optional created_at and originally required
  signature_data TEXT. The D-2507 migration adds
  signature_data_encrypted TEXT and relaxes legacy NOT NULL.
- `helperRegistrationController.saveW9` is the sole observed W9
  signature writer. It inserts a new record with signature_data NULL
  and `encryptSignature('w9', userId, signatureData)`, then sets user's
  completion/last-four flags in the same transaction. The authenticated
  user and existing certification fields are unchanged. W9Form uses
  SignaturePad, which emits a drawn PNG data URL, but server checks
  signatureData/certify truthiness rather than validating the actual
  drawing or data format. This checkpoint treats exact nonblank text as
  opaque stored evidence only, never validates or creates a legal
  signature, normalizes it, or represents author consent.
- No observed app endpoint reads/selects the full W9 signature; the
  shared signature helper supports legacy dual-read, and the generic
  rotation/plaintext sweeper touches its encrypted/legacy forms.
  The W9 UI reads only a completion flag in onboarding status.
  No new read endpoint, permissions, legal workflow, submission or
  completion-flag change.
- TIN has an independent encrypted column under tax purpose with
  W9 table, tin_encrypted column and user_id AAD; ssn_last4 and users
  tax_id_last4 are separate fields. This writer does not store a TIN
  HMAC in W9 records. Generic TIN/signature registry entries share
  purpose/owner but distinct column AAD. No TIN data is selected,
  decrypted, indexed, hashed, joined or modified by this proof.
- Signature v2 AAD is existing purpose tax, table w9_records,
  column signature_data_encrypted, user_id (owner). It is not bound
  to unique W9 id, year, timestamp, legal terms, or the TIN. Same-owner
  record ciphertext transplantation cannot be detected from that AAD
  alone. Separate signature/TIN column context prevents cross-column
  substitution from authenticating. This is not evidence of legal
  validity, tax accuracy, identity, assent, or signature authenticity
  beyond the existing cryptographic storage binding.
- Existing generic plaintext sweeper compares only id+legacy
  signature string. It can overwrite a disagreeing encrypted
  representation or concurrent legal metadata; its nonempty legacy
  count is not authenticated coverage evidence. This checkpoint does
  not run or edit that sweeper.

## Read-only proof and inert planning

Literal source flags OWNER_W9_SIGNATURE_PROOF_ENABLED,
W9_SIGNATURE_READ_MIGRATION_ACTIVE and W9_SIGNATURE_MUTATION_ACTIVE
are false. `node server/scripts/w9SignatureCoverage.js --verify` or
`--plan` refuses before DB access in this release; apply always
refuses. No app imports the proof module.

Future owner-reviewed read-only execution requires explicit dedicated
wrapped KEK and a known nonbootstrap active tax DEK, distinct key
generations, canonical wrapped envelopes with full GCM tags. Keyring
configuration is pinned for the single verified repeatable-read
read-only transaction. RLS-filtered reads are disallowed; exact
registered integer PK/schema validated. SQL keyset covers all rows
including zero/negative IDs, ownerless and multiple records per owner.
Bounded bytes, rows, batch, elapsed time and statement timeout with
lookahead prevents incomplete proof from qualifying. Oversized data
is counted without retrieval. No row IDs, TIN values, signatures,
raw SQL/crypto errors, cursors or plan parameters appear in reports.

Counts distinguish missing both (not treated as legitimate absence),
empty/whitespace legacy, missing cipher, ownerless/malformed metadata,
oversize, legacy v1 unbound/unknown generation/wrong purpose,
authentication failure, invalid decrypted value, exact legacy mismatch
and authenticated current/retired key generations. Malformed/blank
records are quarantined, never silently nulled. V1 cannot attest owner
binding; no v1 decryption fallback or conversion plan. Exact signature
text including meaningful surrounding whitespace is preserved, not
trimmed or re-encoded. Where historical metadata is unassessed or a
mirror conflicts, no plan is offered.

Synthetic-only CAS models only a valid nonblank legacy-only value,
exact retained legacy beside an authenticated current/retired cipher,
or a known retired generation. It preserves current ciphertext if
already active, otherwise rewraps exact stored text and verifies the
roundtrip. Compare exact id/user_id, both signature forms, signed_at,
year_applicable, and created_at (timestamps fetched as text to
preserve PostgreSQL microseconds). Updates only signature_data and
signature_data_encrypted; no timestamps, TIN, legal evidence fields,
user completion flags, consent or owner are altered. No production
apply path. A source-on review and independent authorization are
still needed.

The narrow zeroCoverageDebt result requires a complete scan, all
legacy NULL, all rows authenticated under the active generation,
no manual or plan rows. It establishes only W9 signature storage
mirror coverage within the snapshot and named binding limitations;
it is not a legal evidence audit, key-retirement proof, authorization
to drop plaintext, or claim for other W9 fields/backups.

## Separate verified writer mismatch (not fixed here)

The same canonical migration 025 defines `ip_address VARCHAR(45) NOT NULL`.
No later widening migration was found in the inspected default.
saveW9's actual current INSERT supplies `hashIP(req.ip || 'unknown')`,
a 64-character SHA-256 string. The isolated PostgreSQL fixture extracts
the actual writer INSERT from source, uses only synthetic parameters,
verifies column length 45 and digest length 64, and reproduces
SQLSTATE 22001 before any row inserts. This is a code/schema
compatibility defect, not evidence of a particular production
deployment's actual schema or failed filing. Separately reviewed
schema repair is required; no IP truncation or tax workflow edit in
this signature proof.

## Synthetic verification

```sh
W9_SIGNATURE_PGLITE_MODULE=/path/to/@electric-sql/pglite \
  node server/scripts/w9-signature-coverage-sql-check.cjs
cd server
NODE_ENV=test ./node_modules/.bin/jest --runInBand --no-coverage \
  __tests__/w9SignatureCoverage.test.js \
  __tests__/helperRegistrationW9.test.js \
  __tests__/encryptionRemainder20261222.test.js
```

The fixture applies actual migration 025 and D-2507 to a disposable
prerequisite schema. It demonstrates the separate synthetic INSERT
mismatch, exact SERIAL ordering, current/retired/wrong-owner/wrong-
purpose/cross-column/unbound/oversize/blank/mismatched cases,
lookahead truncation, exact signed timestamp CAS race rejection,
preserved byte-for-byte opaque evidence, and actual read-only SQL
rejection. No live data or external service.

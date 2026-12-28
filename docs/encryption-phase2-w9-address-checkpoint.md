# Phase 2 W9 address encryption: additive source-off checkpoint

Base includes the independently verified W9 IP length repair
`cf21466ab0726e2e8db10648128f49d921f5da1d`. No actual W9 filing,
legal signature, consent, tax identity, production user/data, key
configuration or owner maintenance execution performed.

## Exact scope and existing contract

`public.w9_records.address` is S2 phase2-address plaintext debt,
TEXT NOT NULL on migration 025's retained legal/tax record (SERIAL PK,
nullable user_id UUID FK CASCADE). `helperRegistrationController.saveW9`
is the sole observed source writer; it inserts a new W9 with its
existing TIN encryption, signature encryption, tax/legal fields,
timestamp/IP/user-agent and year, then updates the user's completion
flags in the same transaction. No application W9 address reader,
search, index or public projection was found. The W9 form uses
onboarding's completion flag; no new endpoint, full record access,
legal data validation, tax policy, signature rule or consent is added.
The signature owner proof and IP width repair remain independent.

The exact persisted address text is protected with no trim, casefold,
address parsing, geocoding, dedupe or new requiredness. Empty historic
strings, spaces, Unicode and line breaks are preserved; staged input
is derived only from the actual persisted row. A NULL owner or invalid/
oversized historical text remains manual. No raw value is logged or
reported. Original records remain untouched and their legal
availability is not changed.

## Additive schema and source stages

Migration `20261227043000_w9_address_encryption.sql` adds private
`w9_address_private(w9_record_id INTEGER PK/FK CASCADE,
address_encrypted TEXT NOT NULL)`. It modifies no W9 content and adds
no extra plaintext copy; owner deletion follows original retention.
A source-change trigger removes only stale derived ciphertext when
address or owner changes, if an old/external writer edits source.
No W9 timestamp, legal signature, owner or data is rewritten by the
trigger or maintenance.

Canonical typed `w9-address:v1:<JSON string>` v2 AES-GCM uses purpose
address, the sidecar table+column and exact SERIAL id+owner UUID as
composite AAD. No blind index needed. Explicit wrapped dedicated KEK,
current nonbootstrap address DEK, distinct key material and canonical
full-tag envelopes required in future staged modes. Existing
bootstrap-compatible legacy writer remains unmodified when OFF.
Dedicated composite rotation, not the generic single-binding rotator.

`w9AddressActivation` literal frozen `dualWrite:false`,
`ownerMaintenance:false`. No environment/request activation. In a
later separately reviewed writer-on release, key preflight occurs
inside the existing transaction before the original insert; the
actual persisted ID/owner/address RETURNING projection is used only
in that mode. The sidecar must authenticate and agree before the
existing completion flag update. Any crypto/SQL error rolls back
the same parent, sidecar and flag transaction; no tax/consent behavior
changed. No runtime strict read is invented where none exists.
Retain legacy until owner proof, inventory of external consumers,
separate read/removal review and explicit owner authorization.

## Owner proof and bounded repair preparation

`node server/scripts/w9AddressMaintenance.js --verify|--apply|--rotate`
refuses before database access in this release. Future owner proof
requires separately enabled owner maintenance; apply/rotate also
require reviewed dual writer deployment and old writer drain.
No automatic maintenance job or production commands executed.

- Verify uses checked read-only repeatable-read transaction, RLS off
  to refuse role-filtered views, verifies actual SERIAL parent PK,
  integer sidecar PK/cascade FK, ordinary table contracts, exact typed
  keyset from lowest key, includes all retained records/null owners,
  bounded rows/batches/size/elapsed/statement timeout and lookahead.
  Counts missing, invalid, ownerless, oversized, mismatched,
  current/retired-authenticated and orphan; no source values, record
  IDs, cursors or raw failures. Complete current authenticated parity
  only is candidate ready; partial/retired/missing rows never qualify.
- Apply copies only missing derived rows. Rotate selects noncurrent
  prefix candidates then authenticates actual old generation and exact
  source first. Parent lock precedes each bounded batch; exact
  id+owner+address+signed timestamp/year/created timestamp comparison
  and existing ciphertext CAS. Corrupt/unknown/mismatching present
  ciphertext is not overwritten, missing rows only; invalid rows count
  for manual review. No canonical W9 field or timestamp updated.
  Parent locking and stale-sidecar trigger coordinate source edits.
  Prefix candidate selection is not generation proof; complete
  authenticated verifier remains mandatory.
- No claim of tax address validity, signature binding/legal evidence,
  TIN coverage, or all W9/private data encryption. Original address
  remains S2 debt until independently authorized removal after actual
  production evidence.

## Synthetic verification

```sh
cd server
W9_ADDRESS_PGLITE_MODULE=/path/to/@electric-sql/pglite \
NODE_OPTIONS=--experimental-vm-modules NODE_ENV=test \
  ./node_modules/.bin/jest --runInBand --no-coverage \
    __tests__/w9AddressEncryption.test.js \
    __tests__/helperRegistrationW9.test.js \
    __tests__/encryptionBookingChatContact20261222.test.js \
    __tests__/encryptionUsersContactLeg1.test.js
```

Actual disposable PGlite 025 and D-2507 migrations, separate IP length
repair and new migration twice; original and staged actual W9
controller with real transaction helper and synthetic mocked provider
environment; missing key/sidecar rollback, exact owner/address, typed
string and wrong owner/row/tag, bounded/full snapshot and actual
read-only rejection, missing-only apply, legacy source update invalidation,
retired rotate, corrupt present no overwrite, ownerless quarantine,
parent FK cascade. Existing W9 success response and flags unchanged.
Registry adds one encrypted and one operational FK column, one table;
20,774 total columns, 1,680 tables, 54 encrypted, 5,613 frozen debt,
550 JSONB. No existing debt reclassified.

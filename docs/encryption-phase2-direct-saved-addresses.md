# Phase 2 Direct saved address encryption (source-off)

## Exact scope

Three S2 tagged columns in `public.direct_customer_locations`:
address_line1 TEXT NOT NULL, address_line2 TEXT NULL and postal_code
VARCHAR(20) NULL. Migration 375 establishes BIGSERIAL owner-scoped UUID FK,
one-default partial unique index, and timestamps; migration 717 moves
timestamps to TIMESTAMPTZ. Owner list/save/delete and existing privileged
admin customer detail are the observed runtime consumers. Label/notes,
city/region/country, default flag and all other fields stay unchanged and
remain separate debt. No public route, new address access, raw lookup,
address search or BI. Direct royalty country's existing city/country/
default/updated_at SQL in directCalendarReminders is unchanged; no pricing,
booking, scheduling, or royalty decision is rewritten.

The existing `saveLocation` validation and text trimming/length semantics
are retained. Encryption copies the **actual persisted value** without new
normalization; distinct exact historical empty string and SQL NULL remain
distinct in typed ciphertext. Existing DTO optional null→empty fallback
is unchanged only at the application display boundary.

## Independent exact ID safety correction

The old location-specific use of normalizeInteger invoked Number.parseInt;
a valid decimal BIGSERIAL above JS safe integer rounded and could target an
adjacent row of the same customer. An explicit malformed/zero identifier
could also fall through to create. The separate commit
`56ee13ac5` confines the fix to Direct saved location update/delete:
accept exact signed decimal within int64 range, canonicalize whitespace,
leading sign/zeros and ordinary safe numeric inputs, reject unsafe JS
numbers/nondecimal/zero/overflow rather than redirecting the mutation.
An absent optional identifier on create remains create. All actual SQL
owner predicates and valid signed integer IDs are unchanged; not a global
normalizeInteger change. Synthetic red 11/12 vs green 12/12 controller
contract and actual adjacent BIGSERIAL SQL verify no accidental targeting.
No real location access.

## Additive sidecar and source stages

`20261227043600_direct_saved_address_encryption.sql` adds
direct_location_address_private with location_id BIGINT PK/FK cascade
and three separate NOT NULL encrypted envelopes. No extra plaintext copy.
Source change trigger removes only stale derived sidecar when owner or any
of the three values actually change. No changes to canonical source,
label, notes, geography, timestamp, default flag, or retention. Parent
delete retains existing FK lifecycle. The trigger does not run on a
default-only or geography edit.

Each canonical typed `direct-saved-address:v1:<JSON string or null>`
v2 uses address-purpose key, sidecar table, exact field and exact
BIGINT+owner UUID composite binding. Explicit wrapped dedicated KEK,
nonbootstrap active address DEK, distinct generation key material and
full canonical envelopes required for future enabled stages. No BI.
The bounded maximum accommodates actual request lengths and historical
input up to 64KiB without truncation; oversized/malformed values are
quarantined. Generic single-binding rotator is not used.

Frozen source gates `dualWrite:false, strictRead:false,
ownerMaintenance:false`. No env/request activation. With all OFF,
existing queries/DTO semantics stay unchanged outside the separately
tested exact location ID fix.

Future dual writer preflights keys before existing transaction writes.
Preserves existing default-reset ordering and SQL one-default index; no
new locking policy for selecting default rows. Existing target update
takes exact owner/row lock and checks present sidecar against source;
missing allowed only pre-strict, corrupt/mismatch fails closed and
rolls back default reset as well. After actual existing parent insert/
update, persisted row and owner are used; source invalidation removes a
prior shadow only if actual protected values changed. If an unchanged
present sidecar remains, authenticate it under lock before preserving or
rewrapping; never overwrite unknown/corrupt evidence. Staged writes
authenticate stored result within original transaction before commit.
Existing responses retain exact field names/null fallbacks and contain
no storage metadata.

Strict reads only for the same two existing location-list surfaces:
owner getAccount and admin getAdminCustomer. Explicit projection excludes
legacy protected fields and authenticates the three sidecar values with
the actual SQL-scoped owner; user IDs are validated/canonically compared
as UUID. Same order, metadata, labels and notes returned. Admin route
still requires authenticate + requireAdmin + manage_operations; no grant
change or extra location endpoint. Missing/corrupt strict reads refuse,
not fallback. Strict staged update still authenticates exact legacy
source parity inside the original lock while legacy bridge remains;
the read stage does not authorize dropping canonical columns.

## Bounded owner proof and maintenance

`node server/scripts/directSavedAddressMaintenance.js --verify|--apply|--rotate`
refuses before DB access while gates OFF. Apply/rotate additionally
require dual writer active after separate owner review and old writer
drain. No scheduled runtime job. Verify checks explicit keys before SQL,
read-only repeatable snapshot, RLS off to fail if scoped, actual BIGINT
PK and sidecar PK/cascade FK/ordinary table, exact typed keyset across all
rows including historical signed/zero and >JS-safe IDs, bounded bytes/
rows/batch/time/statement and one-row exhaustion witness. Counts missing,
invalid, oversized, mismatch, authenticated current/retired and orphan
sidecars only; no location values/owner IDs/raw errors/cursors. Incomplete
or retired/missing invalid means not ready.

Bounded apply copies only missing sidecars under parent locks; rotate
selects noncurrent candidates then fully authenticates old values before
rewrap. Exact parent ID, owner, all three retained sources, default flag,
created/updated timestamps and old cipher CAS; no original row change.
Present corrupt/mismatched data is never blindly overwritten. Prefix
candidate selection is not proof, complete current-generation
verification required. Parent FK cascade removes derived row. No
production proof, plaintext removal or reclassification implied.

## Synthetic verification

```sh
cd server
DIRECT_ADDRESS_PGLITE_MODULE=/path/to/@electric-sql/pglite \
NODE_OPTIONS=--experimental-vm-modules NODE_ENV=test \
  ./node_modules/.bin/jest --runInBand --no-coverage \
    __tests__/directSavedAddressEncryption.test.js \
    __tests__/directLocationIdPrecision.test.js \
    __tests__/encryptionBookingChatContact20261222.test.js \
    __tests__/encryptionUsersContactLeg1.test.js \
    __tests__/directStaffGrantGate.test.js \
    __tests__/directScheduleWindow.test.js \
    __tests__/progressiveAccessDirect.test.js
```

Disposable PostgreSQL-compatible fixture applies actual migration 375,
exact location timestamp ALTER from 717, and new migration twice;
actual owner/admin handlers, no live network or provider. Adjacent
BIGSERIAL update/delete, exact typed null/empty, wrong field/owner/ID
and malformed full-tag rejection, staged default/sidecar/owner-denial
rollback, strict owner/admin parity with existing route scope, missing
or corrupt refusal, old-source invalidation, bounded/current proof,
actual read-only failure, retired rotate, no source timestamp/geography
change, FK deletion. Registry reconciled with 0688e06 default: 20,788 columns/1,680 tables/61 encrypted
(+3), 5,613 frozen debt and 550 JSONB unchanged. No production data,
location, provider, payment, keys, source enablement or sweep.

## Native PG16 readiness strengthening (current source base 07ea800e)

All three literal source gates remain false. Strict list now requires the
authenticated current address-key generation, not merely a decryptable
retired key. Rotate/backfill and finish full current-generation proof before
strict reads are selected. The read path does not authorize key retirement.

Owner census/repair additionally fail closed when the exact PostgreSQL
BIGINT/UUID/text/varchar(20)/timestamp/boolean catalog contract or required
sidecar NOT NULL columns drift; when the source-change invalidation trigger
is missing, disabled, bound to another function, or watches different fields.
Trigger identity is not a body integrity proof: compare actual migration
checksum/function body and inspect ACLs before verification/activation.
The canonical schema migrations are already present; this change adds no DDL.

The native regression is required in protected CI, using a disposable
socket-only PG16 cluster, the real Direct location controller, the actual
admin JWT verifier/TOTP/permission middleware and its existing grant SQL,
and non-superuser synthetic app and maintenance roles. Provider integrations
and token-revocation service are fixture-isolated; owner authentication is
an injected synthetic actor, not mounted browser/JWT acceptance.
Admin read remains platform-global operations authority only, never regional
or revoked grants; no permission is expanded. No active real data or keys
are inspected. Local native PG16 and focused Jest: 9/9 passed, including the
full controller and maintenance fixture; the independent historical ID suite
was not rerun to completion locally because an unrelated dependency stalled,
but the full native fixture reproduces adjacent BIGSERIAL update/delete. Existing authorization request-start semantics and any
in-flight grant revocation race were not redesigned by this source change.

The full owner census must be unfiltered (row_security=off rejects
applicable RLS under a restricted login), exhaustive, exact-generation,
and isolated from ordinary runtime. A verify-only DB role can be read-only.
A bounded repair requires a parent-row lock (PostgreSQL requires an UPDATE
privilege on some parent column for FOR UPDATE), so do not describe it as
a pure ciphertext-only SQL login; prefer a purpose-specific audited owner
procedure with limited privileges, or separately review any narrow lock
privilege before granting it. The test fixture grants UPDATE(id) only in the
disposable cluster, which is not a proposed live grant and permits an ID
mutation in principle. Existing parent scope/sidecar lifecycle and writes
stay unchanged.

Activation prerequisites: inspect exact live schema/constraints/trigger body,
read/write grants and full writer inventory; verify recovery package with
all retained address generations; prove current app/worker release and
drain old writers; enable dual-write only in a reviewed release; use bounded
owner-only maintenance for missing shadows and authenticated retired values;
re-run a full current-generation census before strictly reading; preserve
plaintext until separately authorized final retirement and mounted
owner/admin acceptance. No external provider, live activation, key change,
or plaintext retirement is undertaken here.

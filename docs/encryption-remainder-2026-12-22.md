# Encryption remainder checkpoint 2026-12-22

Base: origin/backup 9186afe75. Quality/long-term prioritized, default ON,
decisions D-2501 to D-2506 (flippable). No merge, deploy, production
sweep, or custody execution in this checkpoint.

## Brief

- System it builds into: the Phase 1 v2 envelope keyring, blind-index
  primitive, JSONB key-path classifier, classification registry, and
  plaintext/rotation sweeper. No new crypto, no new key custody.
- What it deletes: plaintext plate/signature/birth-year writes; the plate
  embedded in the driver vehicle label; plate/signature storage forms in
  API serializers; 1-hour signed download URLs (15-minute ceiling in the
  single storage home); JWT-shaped strings and DSN passwords in log
  lines; 121 false-positive registry debt entries (timestamps, booleans,
  internal FKs, secret references, key prefixes counted as usable
  secrets/PII); the silent plaintext-backup path when encryption/mirror
  are required.
- Gate: `encryptionRemainder20261222.test.js` plus the registry verify
  script. Registry debt 5,748 -> 5,627 at first head (5,628 after merging the writing-assistant tables, +1 JSONB debt); encrypted columns 27 -> 33.
  Legacy plaintext columns stay tagged debt until the sweeper reports
  zero and a later checkpoint drops them. The debt is not zero and this
  checkpoint does not claim otherwise: contact, address, personal
  content, messages, and 540 JSONB columns remain named phase debt.

## Applied Phase 2 slice: identity-tax (spec 6.1/6.4 + 7, D-2501)

- `delivery_vehicles.plate` -> `plate_encrypted` (background DEK, AAD
  bound to owner) + `plate_blind_index` (vehicle-plate HMAC purpose,
  identifier normalizer) + `plate_last4`. Owner reads decrypt through
  the one `serializeVehicle` home; ops reads get last-4/on-file only.
- Drawn signatures: `w9_records`, `work_agreement_signatures`, and both
  change-order signature columns -> `*_encrypted`, AAD bound to signer /
  user / agreement. Party reads decrypt; storage forms never serialize.
- `verify_identities.birth_year` -> `birth_year_encrypted` (identity
  DEK, AAD bound to user). No surface displayed it; none does now.
- Sweeper gained guarded `vehiclePlate`, `signatures`, and `birthYear`
  surfaces with remaining-plaintext counts (zero-plaintext proof input).
  A plate row with no owner binding errors and stays untouched.

## JSONB (spec 8, D-2502)

`server/security/jsonbEncryption.js` is the write-time per-value gate:
S1 keys throw, S2/S3 values encrypt as `{ $enc }` / `{ $encJson }`
under the jsonb DEK with AAD bound to table+column+key path+row,
unknown keys throw unless the owning writer allowlists them as
operational. First wired writer: `verify_audit_log.detail` (tenant name
encrypts; operational keys inventoried in the service). Legacy rows
dual-read. The other 540 JSONB debt columns still need per-surface
inventory; blanket strict mode would break unclassified legacy writers.

## Registry debt reduction (D-2503)

The classifier ran name rules before type rules, counting
`otp_last_sent_at`, `is_background_checked`, `approver_staff_pin_id`,
`webhook_secret_ref` (an env-var name), and `api_key_prefix` as usable
secrets/PII. Type-proven operational columns (timestamp, boolean,
internal FK, secret reference, key prefix, period/routing enums,
numeric counters) now classify O1 with justification before name rules.
External provider identifiers (Checkr ids, background report id, Stripe
bank payment method id) keep explicit S2 debt overrides so the guard
cannot swallow real values. Net: -121 debt, +6 encrypted, zero added.

## Uploads and transport/log hardening (spec 11/12, D-2504)

- Signed download URLs cap at 900s in `utils/storage.js`; every 3600s
  call site deleted down to 900. App-layer upload encryption and bucket
  SSE assertion remain phase5-uploads debt (130 columns).
- Log redaction: JWT-shaped strings and DSN passwords scrubbed in every
  log string; private_key/pepper/webhook/dsn/signature_data/blind_index
  keys redacted outright. DB/Redis TLS posture already landed (D-2451);
  JWT kid overlap and dedicated peppers remain phase4-hashing debt.

## Backups (spec 10, D-2505)

`backup-coolify-production.sh` encrypts each artifact with age when
`BACKUP_AGE_RECIPIENT` is set (secrets bundle to
`BACKUP_AGE_SECRETS_RECIPIENT` when set), deletes plaintext before
publishing, and records `encryption=age` in the manifest.
`BACKUP_REQUIRE_ENCRYPTION=1` / `BACKUP_REQUIRE_MIRROR=1` fail loudly
before any dump when recipient/mirror are unset; the monitor fails on a
plaintext or single-copy snapshot under the same flags. Key generation,
recipient values, mirror target, and restore proof are Emile's custody
domain and were not executed here. PITR/WAL remains his open call.

## Message encryption design (spec 9.1/9.2, D-2506)

9.1 cutover sequence stands from the EIN checkpoint (dual-write behind
one insert helper, decrypt-on-read with audit, scoped word blind index,
delete `content_tsv`, sweep, drop plaintext). It is not wired here:
content is read across roughly 140 server files and a partial wiring
would break search/moderation/previews in unreviewed seams.

9.2 E2EE evaluation for direct threads with no job/order/payment:
per-device identity keys with per-thread keys is buildable, but
recovery is the hard part. Options priced honestly: (a) device-only
keys, lost device loses history (support cannot recover, by design);
(b) passphrase-wrapped key backup, recovery depends on passphrase
strength and phishing resistance; (c) dispute escrow where a thread
key share unlocks only on a filed dispute with both-party notice and
audit, which is not silent support access and must be labeled as
escrowed, not pure E2EE. Safety scanning ends for E2EE threads; abuse
reports rely on reporter-submitted copies; the helper assistant cannot
read them. Recommendation: ship 9.1 for all threads first, then decide
9.2 with Emile on recovery option (a) vs (b) and whether escrow (c) is
acceptable labeling. No E2EE claim is made in product copy.

## Remaining named debt after this checkpoint

5,628 columns: personal 3,833, messages 685, JSONB 541, contact 159,
address 130, uploads 130, usable secrets 53, hashing 46, payroll 26,
identity-tax 18, background 7 (incl. restored provider ids). Next
slices in spec order: usable-secret token hashing, contact blind
indexes, address, then message 9.1 wiring.

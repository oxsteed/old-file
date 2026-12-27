# Guest profile message body encryption — bounded, staged, NOT active

This is one storage-family slice of encryption item 5, not end-to-end
encryption (E2EE), not a claim about all messaging, and not a production
cutover. The additive migration adds nullable ciphertext and its version
to guest_profile_chat_messages; it does not transform or remove data.
Both source switches in guestProfileMessageEncryption.js are literal false.
No environment variable, API parameter, background worker, or migration
activates these paths.

## Writer coverage at base 8d0c1eeb0

The single allowlisted writer retains the existing SQL shape, parameters,
conflict handling, return fields and transaction ownership while OFF.
All 16 existing application message INSERTs are accounted for:

| Source | Count | Purpose |
|---|---:|---|
| chatAgreementsController | 1 | Agreement marker |
| chatBookingRequestsController | 1 | Booking marker |
| chatProofOfPaymentController | 1 | Proof marker |
| chatQuotesController | 1 | Quote marker |
| chatOxsteedCreditPaymentController | 1 | Payment marker |
| chatClientIntakeController | 3 | Helper request/update and guest intake markers |
| chatController | 2 | Verified guest message and summary mirror |
| guestChatController | 4 | Initial, guest follow-up, queued delivery, helper follow-up |
| messageController | 1 | Helper message/attachments |
| guestChatSessionTimeout | 1 | Fallback system note |

A staged writer allocates the real sequence ID inside the current
transaction (or a short independent message transaction for the existing
pool callers), seals and inserts both columns together, then verifies the
stored row before returning the original DAO shape. The AAD binds row ID,
session UUID, sender type, and nullable client message UUID. Display name
is mutable metadata and is not reconstructed or used as message identity.
This uses the existing keyring messaging purpose, explicit wrapped DEK
and configured KEK only; no derived encryption mode. Authenticated v2
envelopes use canonical base64url, exact GCM IV/tag sizes and a bounded
64 KiB UTF-8 body. Empty attachment-only message bodies are valid. Any
oversize historical body must be investigated, not silently truncated or
excluded. Existing sender role, event, artifact/booking/payment, replay
and task semantics remain in the callers; no new payment policy.

## Reader coverage and boundaries

Strict projections exclude the plaintext guest-message body and return
the same authorized DTO after checking row/session/type/key context and
decrypting. They include:

- Verified guest history in routes/chat.js, and legacy guest-token
  session detail in guestChatController.
- Authorized helper inquiry history, latest LATERAL preview and helper
  attachment replay in messageController.
- Existing-session artifact replay in the five agreement/booking/proof/
  quote/credit controllers; ID-only lookup remains ID-only.
- Existing break-glass admin case/history in conversationsAdminController;
  existing access grant and persisted audit precede history.
- chatController verified-account claim and first verified-guest broadcast;
  existing claim locks and verified email matching, guest/helper mirror
  semantics and exclusion of system notes remain unchanged.

A strict reader fails closed if an old zero-row history requires a nonempty
plaintext inbound seed. It does not reconstruct historical text. Legacy
mode retains the current fallback and event behavior. Nonempty inbound
body fields in helper inquiry previews and guest/admin session detail
also block strict output rather than returning raw text as encrypted.
Existing session retention cascades the entire child row, including
ciphertext and legacy plaintext.

## Explicit owner-only lifecycle (not runnable while hard OFF)

The separate script accepts one bounded mode at a time:
- node scripts/guestProfileMessageEncryption.js --backfill --owner-approved-bounded-run --after-id 0 --limit 50
- node scripts/guestProfileMessageEncryption.js --verify --owner-approved-bounded-run --after-id 0 --limit 50
- node scripts/guestProfileMessageEncryption.js --rotate --owner-approved-bounded-run --after-id 0 --limit 50

Maximum 100 candidate rows per call. Each row is independently locked;
backfill uses only the existing retained row, exact plaintext parity,
authenticated decryption and a conditional update. Verification scans all
candidate rows, checks plaintext parity and active key ID; rotation
authenticates old ciphertext, verifies parity and updates conditionally
with the active key. The cursor is the last candidate ID. Restart from
zero for final verification, and investigate every failed or skipped row
rather than equating cursor completion with proof. No raw bodies, keys
or ciphertext are printed; missing, failed or inactive-key mismatch
results are unsuccessful. The script always reports activationApproved
false. It refuses before loading the DB while the stage switch is OFF.
The generic rotation sweep does not bind this composite AAD and cannot
replace this family-specific verification.

## Activation blockers and remaining debt

Do NOT enable strict reads, remove plaintext, or claim guest end-to-end
storage coverage yet. In addition to staged-writer deployment, owner-run
key custody, complete verified sweep with new-write coverage, safe rollback
and monitored representative read proof, the following are separate
dependencies:

- guest_profile_chat_inbound retains original message text; its separate
  inbound-only inquiry DTO remains legacy, and old history fallback and
  session/preview bodies require a separately authenticated inbound path.
- Pre-verification queued message bodies have their own retention/storage
  family; decrypting archived message rows does not encrypt that queue.
- Claim copies guest/helper content to the main messages table in the
  existing authorized transaction. The destination message family must
  be migrated independently; there is no reconstruction or change to
  main-message writes here.
- Notification/task/summary copies, sender display names, attachment
  metadata and attachment blobs are separate fields/families.
- Existing artifact replay contracts are preserved, not represented as
  new cross-actor authorization or content-idempotency proofs.
- Main authenticated messages, other guest/support cases, real search/
  export consumers, and E2EE are outside this family. No searchable
  encryption scheme or query policy is introduced.
- Registry regeneration/classification belongs to the integrator:
  message_encrypted is S2 encrypted messaging, message_encryption_version
  is O1 operational metadata. Original message remains plaintext debt.

No production keys, data, actual chat delivery, provider calls,
money operations, sweeps, or activation were used in local testing.
Synthetic PGlite executes the original guest schema/deltas and additive
migration; focused tests verify all nine SQL contracts, conflicts, row
locking/rollback, tamper/AAD/key rejection, bounded backfill/verify/
rotation, empty messages and cascade deletion. Route/controller fixtures
exercise actual guest/helper/admin/claim authorization and fail-closed
body handling, not just the cryptographic helper. The first full focused
run passed 107/107 tests across 10 suites.

Broader final regression: 172/172 tests, 22/22 suites (including
route mounts, guest verification/retention, chat namespace/admin,
security/keyring, quote and payment/booking idempotency).

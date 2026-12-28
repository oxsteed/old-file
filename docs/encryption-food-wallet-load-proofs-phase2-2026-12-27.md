# Bounded restaurant wallet-load receipt encryption

This additive stage follows the independent proof-claim atomicity and
upload reservation repair. It retains the exact original, all current
proof/request rows and existing policy. No money amount, currency,
ledger, approval, payment, eligibility, risk or retention policy changes.
No live storage, receipts, customer data or financial operations used.

## Existing source and staged writer
One `food_wallet_load_proofs` UUID row per private original key
`food-wallet-load-proofs/<restaurant BIGINT>/<customer UUID>/<128-bit
random>[extension]`. Existing 10 MiB allowed JPEG/PNG/WebP/PDF,
middleware magic-byte and malware scan unchanged. Existing upload SHA256,
size, MIME and filename are bound to the exact original. Migration
20261227042800 adds the unique random 256-bit opaque ciphertext pointer,
known format and operational timestamp (three O1 fields). No original
fields reclassified; no reduction in frozen plaintext debt. Both source
flags are literal OFF; no environment/runtime flag or request can enable
them. Explicit owner script refuses before importing DB/storage.
Future writer reserves both keys independently before put, locks live
same-reason reservation, verifies original bytes against supplied bytes,
existing stored SHA256, actual sniffer MIME and size; authenticated v2
uploads-purpose explicit wrapped DEK uses exact proof UUID, restaurant,
customer, original and shadow key, MIME, size, digest and exact nullable
filename AAD. The mutable request_id is deliberately not bound: creation
precedes claim and existing FK can clear that binding; actual serving
authorization requires exact current request/owner/restaurant on both sides.
No guessed historical MIME, digest or owner. Full canonical envelope,
bounded <=10MiB original, process cap two concurrent operations, bounded
read and provider wait; ciphertext authenticated before bytes release.

## Existing authorizations and lifecycle
OFF returns prior exact 300-second signed URL and metadata, with the new
legacy wallet-operator parity and exact binding checks. Strict
`GET .../customer-wallet-load-requests/:requestId/proof` metadata advertises
an authenticated byte response; `?content=1` on the same route uses existing
authentication/restaurant access (including platform admin audited
gate), owner/manager-only wallet operator check, fresh current account
active/deleted/role and fresh restaurant resolver after consumption of
the route handoff, repeats live grant/role, immutable metadata and exact
current request binding after decryption. This prevents stale platform
admin request-context standing or withdrawn membership from serving
bytes. No signed ciphertext, source key, bearer URL, or new applicant
download grant. Existing merchant page requests authenticated Blob with
exact current restaurant, request, auth session epoch and cancellation;
validates response length and revokes object URL. Legacy external
receipt proof links are separate and untouched.

The same fenced cleanup worker protects all actual retained proof
references including unclaimed proofs and every request state, both
original and shadow. Existing FK cascades and nullable request binding
unchanged; no new retention or purge policy. Owner explicit aged shadow
inventory only for the exact opaque namespace, rechecks references and
queues after grace, same worker fence; no plaintext/source orphan
enumeration. Generic signer and local signature verifier deny shadow
namespace. Late remote puts after worker process death remain general
storage risk, mitigated by bounded owner shadow-only scan; no live
objects inspected and no claim of absence.

## Owner cutover requirements
Explicit owner-only backfill/verify/rotate batches <=10 rows with current
wrapped uploads key and exact source SHA/MIME/size/read-back. Every row
(including unclaimed) is counted; missing, corrupted, stale-generation
or changed metadata blockers cannot be silently skipped. UUID cursor final
verification starts from zero and repeats under quiesced writes with
proven writer deployment and consistent total census; actual key
generation, storage inventory, authorization and restored backup must be
independently confirmed. Existing signed links must expire before strict
reader cutover. No single page, synthetic fixture, zero missing result or
code merge activates it. Owner must approve separate source change;
original plaintext removal and physical cascade/retention review remain
separate future project, not in this release.

Tests use memory-backed synthetic providers, PostgreSQL WASM and optional
loopback CI isolated PostgreSQL schema. The owner batch fixture uses
one disposable connection for reservation SQL, while the legacy atomicity
fixture independently exercises durable compensation against actual SQL.
No production or provider calls, no real accounts or receipts.

Frozen verification: 10 targeted server suites 146/146 (including real
disposable PGlite migrations and SQL, registered strict HTTP controller,
legacy behavior, exact actor and binding revocation, reference-fenced
unclaimed original and shadow, existing credit tests, registry/contact
inventory). Actual merchant component browser plus 13 prior static tests
14/14. Registry and append-only migration history passed. This is code
verification only; no owner production proof or activation.

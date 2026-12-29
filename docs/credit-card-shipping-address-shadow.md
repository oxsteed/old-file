# Credit card shipping address: source-off JSONB shadow

This is an additive, **inactive** address-purpose keyring stage for
`public.oxsteed_credit_cards.shipping_address`, from migration
`530_oxsteed_credit_cards.sql`. It does not activate encryption, remove
plaintext, introduce a shipping read path, issue any real cards, or authorize
changes to money, fulfillment, account or step-up policy.

## Ownership and data-flow boundary

- The customer and admin request controllers both forward the same
  legacy address object to `requestPhysicalCard` in
  `services/oxsteedCreditCardService.js`. The admin handler retains its
  fresh `credit_card_issue` step-up. The customer route retains owner and
  funded-wallet checks, and the admin retains explicit currency/account
  behavior. The existing address validation accepts an arbitrary non-array
  object; current web forms use line1/city/state/postalCode/country but
  those are not a server-side exhaustive schema.
- The one shared physical-card INSERT writes the existing JSONB exactly as
  before. Its caller now invokes the shadow helper inside that same transaction
  after INSERT and before the existing audit event. When source-off, the
  helper returns before key loading and executes no extra query. A successful
  idempotent replay still returns before address writing; no new data is
  attached to an old card merely because the retry submitted a new address.
- The customer/admin card lists and mutation outputs use `formatCard`, which
  does **not** expose the address or sidecar. The existing wildcard card
  selections, security/recovery/redeem paths and `RETURNING *` therefore
  remain unchanged: they still load the old row internally. Replacement worker
  creates a virtual card, with no shipping address copy. Virtual/self/admin
  issue inserts leave SQL NULL; they do not need a private shadow row. The
  direct fixture/rehearsal inserts reviewed also omit the address. No canonical
  product UPDATE of this address, read filter, index, JSONB-path extraction,
  or address-specific fulfillment reader was found in the checked source.
  An external fulfillment integration/query not present here is unverified.
- Customer360's credit-card source explicitly projects non-address card
  metadata (admin/super only); OneTruth counts cards/status and credential
  last-four. Transfer identity, kiosk and spend query scoped identity/state,
  not address. The audit INSERT after physical request records status/type
  and admin provenance, not the submitted address. Request/receipt
  serialization, independent reporting/analytics, SQL operator/export,
  replication, logs, and backups outside this reviewed source are not proven
  clean. The retained plaintext remains accessible to database-level exports.
- `scheduledDeletionJob` treats card records as a retention/eligibility
  predicate; this stage does not change retention policy. The private row
  is inseparable from card life via a validated FK ON DELETE CASCADE.
  The trigger deletes stale shadow data on any address/owner/card-ID change
  (including JSONB text changes that SQL JSONB equality could treat alike).
  It does not modify the source, card state or update timestamps.

## Envelope and proof

The shadow is `public.credit_card_shipping_address_private` with card UUID
PK/FK and encrypted text. It uses separately wrapped address-purpose native
keyring AES-GCM v2 (explicit distinct KEK/DEKs, no legacy/bootstrap fallback),
associated data binding both card UUID and current owner UUID, and a typed
`credit-card-shipping-jsonb:v1:` payload. It preserves exact PostgreSQL
canonical `shipping_address::text` as an opaque JSON string, including
unknown keys, nested arrays/objects, numeric precision and historical scalar
JSONB. It never parses the original JSON text into JavaScript numbers.
SQL NULL means no shadow; JSON null is non-SQL-null text and encrypted
as such. Canonical text, not raw pre-JSONB request formatting, is the
existing stored value contract. Oversized historical values are counted
without materializing their text; a staged writer rejects oversize instead
of truncation. The inactive staging limit is 65,536 UTF-8 bytes; owner review
must establish actual historical distribution and an approved request-size
contract before enabling it, because the old route accepts arbitrary objects. No blind index because no address search exists in this
source. Do not insert this custom row/owner-bound envelope into the generic
rotation registry.

Both source gates (`dualWrite`, `ownerMaintenance`) are false and frozen.
The owner-only function refuses to connect while off. Future separately
authorized owner maintenance verifies PKs, source type, sidecar FK, ordinary
tables, trigger body and enabled state; reads bounded pages inside a
REPEATABLE READ READ ONLY snapshot with row_security off and reports only
aggregate counters/key ID. Backfill/rotation locks source rows with SKIP
LOCKED, checks original canonical text/owner, and confirms authenticated
readback before transaction commit. It does not repair a malformed or
mismatched existing shadow from unauthenticated data. A complete proof must
account for all cards, including SQL NULLs with no shadow, with zero missing,
mismatch, oversized, invalid, retired-key or orphan rows. A source-off owner
proof is not proof of production completeness.

The report explicitly keeps **activationReady:false** even when the shadow
matches every source row: no strict read cutover, plaintext removal,
per-path/query contract or external fulfillment/backup/export proof exists.
The original registry entry remains plaintext debt. This candidate stage
only inventories the encrypted shadow and its unique owner/cascade boundary;
root owns the central registry. Existing wildcard SQL and retained raw
copies require a later owner-approved migration review, including independent
recovery proof and legacy custody. Unknown JSONB keys are retained exactly,
not declared harmless. No whole-column encryption completion is claimed.

## Verification

Use the focused Jest suite; set CREDIT_CARD_ADDRESS_PGLITE_MODULE to an
authorized locally installed PGlite module to include the real SQL test,
with Node's experimental VM module flag when required. The synthetic fixture
loads the canonical card and audit table DDL with fake users/accounts and
the actual additive migration, invokes both actual controllers into the
actual card service/transaction wrapper, and provides mock rail admission,
admin step-up and account selection boundaries (no real issuance, funds or
providers). It exercises shared writer, replay, rejected admin step-up,
rollback on shadow failure, complete bounded proof, backfill of arbitrary
precise JSONB, JSON null invalidation, retired-key rotation, and cascade. The default feature
gates remain off outside test mocks. Do not run the owner function against
production to validate this branch.

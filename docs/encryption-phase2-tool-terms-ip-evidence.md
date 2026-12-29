# Tool rental terms IP evidence — staged, not activated

Canonical 079b creates BIGSERIAL acceptance id, booking BIGINT and user UUID
FK ON DELETE CASCADE, exact recorded role (customer/owner), terms_version,
nullable accepted_at timestamp, IP and agent; unique (booking_id,user_id).
Independent width repair 20261227054600 preserves the existing explicit
64-character hash contract without changing consent criteria. This separate
source-off stage 20261227054800 adds only exact evidence encryption.

## Actual source census

- termsController.acceptTerms, authenticated/rejectImpersonated route with
  limiter. Checks role, booking party scope, live status, exact matching
  booking role and duplicate before INSERT. Explicit path stores hashIP
  SHA-256 of current request and SHA-256 agent; terms version 1.1. No change
  to validation, raw input fallback, selected version, hash normalization,
  response, duplicate/role/status/auth rules or acceptance text. Old
  historical raw/opaque strings and NULL values retained; no rehash or
  attempt to infer original IP. Existing logger contains booking/user/
  role/version, not IP evidence.
- toolBookingsController.createBooking, authenticated booking with required
  renter checkbox, eligibility/owner rules, availability, money totals,
  frozen agreement_snapshot and renter_acknowledged_at. Same existing
  booking transaction records customer-role acceptance with version
  peer-rental-v1, specifically **NULL IP and NULL agent**. Existing
  ON CONFLICT (booking_id,user_id) DO NOTHING unchanged, does not stage
  a fresh acceptance on conflict. Does not add any capture of IP/agent
  at booking. Explicit endpoint version 1.1 and frozen booking snapshot
  version peer-rental-v1 remain separate scopes. Booking snapshot contains
  owner custom terms/text/hash, amount/currency, deposit/return/pickup info;
  never altered or replaced by current legal text/profile/price. Acceptance
  table does not independently hold signer name or full legal text/digest;
  no historical reconstruction, inferred signer name or mapping between
  those two version namespaces.
- termsController.getBookingTermsStatus and toolBookingsController.
  getBookingReceipt explicitly read user_role, accepted_at, only under
  requested booking exact party scope; their outputs do not return IP.
  invoiceController.createInvoice verifies booking ownership, pending
  status, idempotent replay, owner approval, then checks a recorded owner
  acceptance before issuing first invoice. No IP lookup/predicate, equality,
  export, shipping/payment/provider call, or separate IP audit copy found
  in reviewed references. No changes to invoice/payment/refund/eligibility,
  terms existence gate, receipt or status read. Notifications and current
  booking legal snapshot remain existing independent records.

## Staged exact evidence

One helper retains both original INSERT SQL forms/parameters exactly while
literal gates are false. Hypothetical gated explicit path uses its own
transaction for parent and shadow; booking path stages within existing
booking transaction before analytics/events/commit; either shadow failure
rolls back parent/booking and leaves existing response/notification behavior
on failure. Existing ON CONFLICT no-op never manufactures new evidence.
No independently generated terms acceptance, no auth/grant expansion, no
new decryption endpoint.

Private FK shadow uses explicit wrapped identity DEK, typed exact bigint
acceptance and booking IDs, original user UUID, role, recorded version,
accepted_at epoch and PostgreSQL timestamp type, exact nullable agent.
SQL-null IP is authenticated, distinct from empty, raw, hashed and opaque
text. Source and contextual text >64KiB, unknown keys/malformed evidence,
unrecognized role, absent/unknown user or inconsistent booking-party role
are proof blockers; no guessing or overwrite. Booking party check is
current linkage consistency, not a claim of historic party reconfirmation;
proof verifies source user/booking FK and role, and fails on a changed
booking-party relationship rather than broadening access or silently
reassigning the original signer. Existing booking party/owner changes do
not modify acceptance source. Old acceptance source/binding updates
invalidate only derived row; source acceptance/booking/user deletion
cascade retained. Unsupported schema does not attach incompatible trigger.
No legal retention, version, hold, audit or source deletion changes.

Bounded owner maintenance uses source gates dualWrite=false and
ownerMaintenance=false, read-only repeatable-read proof including exact
source/FK/trigger and current/retired DEK checks; source lock and exact CAS
only for missing/authenticated-retired sidecar, no corrupt overwrite.
Original registry debt remains named, no generic single-binding rotation
claim. No application IP reader observed; no strict read migration or
blind index proposed. Future activation requires approved deployed writer/
schema and complete production coverage/key evidence; width repair is a
separate candidate and not permission to turn on the stage.

Synthetic PGlite: canonical booking/terms DDL with actual relevant additive
booking snapshot/appointment/currency fields; actual createBooking and
acceptTerms controllers (unrelated eligibility checks use isolated fixture
returns, notifications/email/event mocked with no external action).
Actual parent/terms/analytics transaction SQL, source-off compatibility,
required checkbox rejection, both writer paths, booking null IP, exact
owner hash/version, preserved custom terms digest/snapshot/currency,
duplicate no-op, rollback including parent/terms/analytics on failure,
correct owner/party checks, terms status, historical raw/null and exact
current/retired proof, source invalidation, role mismatch blocker and
booking cascade. Separate width test exercises actual first-invoice gate
with zero invoice/provider action. No real signing, booking, user,
acceptance, payment, keys, production config, sweep, push or deployment.
Registry after this exact local tranche: 20,974 columns, 1,721 tables,
121 encrypted, 5,613 plaintext debt.

# Guest career application payload key-path checkpoint (inert)

Scope: `public.career_guest_apply_requests.payload`, exactly four key paths:
`first_name` (S3), `last_name` (S3), `phone` (S2), and `resume_url` (S3),
all classified by the existing JSONB key classifier. The column still carries
registry JSONB plaintext debt; this is not a protection claim for the whole
column. No change to eligibility, hiring/ranking, applicant notification,
contact lookup or other application behavior.

## Writer and readers

- `careers/applications.startGuestApplication` validates an accepting opening,
  guest eligibility, age attestation, application answers, and screener,
  then existing per-email/IP rate limits, before its sole write. It persists
  the one-time token hash, never the raw token; the existing transactional
  controller sends the confirmation email. Inert mode retains the exact
  original INSERT and payload. In a separately reviewed enabled release
  the common helper preallocates the actual BIGSERIAL ID (exact decimal
  string; no unsafe Number conversion) and writes only per-key envelopes
  in the same INSERT within the existing transaction. No intermediate
  plaintext insert or new shadow copy.
- `confirmGuestApplication` reads by token hash and opening ID with FOR
  UPDATE, validates expiry, preserves existing confirmed replay response,
  and verifies that the opening is still accepting guests before decoding
  the payload. Authentication failure stops before writing the domain
  application. The same previously stored values populate the existing
  `career_applications` domain record; that separate legacy table's
  plaintext debt is not addressed here. No employer sees a pending request.
- Existing retention deletes expired unconfirmed rows (expiry + 7 days)
  and removes confirmed guest requests when the linked application is
  anonymized. All lifecycle timestamps, confirmation association and
  delete behavior remain unchanged. No other runtime read of this payload
  was found. The registered email/IP rate limit indexes and token hash +
  opening lookup stay exactly as before.
- Operational preferred location IDs, languages and booleans stay
  plaintext as originally stored; data that remains sensitive and out of
  scope includes city, cover_letter, accommodation flags, work authorization,
  sponsorship and screener free text/answers. No claims of protection for
  them. The finite known key set and known screener structure are checked
  in enabled writes and backfill; unknown historical keys/types quarantine,
  compatibility readers preserve legacy shape. Absent, null and empty
  target values retain their exact representation. Existing non-target
  values and schema remain unchanged. No SQL predicate uses any of the
  four target paths.

## Safety and activation

All three source gates (write, strict read, backfill) are literal false.
No environment switch or endpoint enables them. Compatibility readers
authenticate a present target envelope under the existing JSONB DEK and
AAD `career_guest_apply_requests/payload:<key>/row primary key`; malformed
or corrupt envelopes fail closed with generic errors, never plaintext
fallback. New enabled writes, strict reads and backfill require an explicit
wrapped keyring with a dedicated distinct OXSTEED_KEK and non-bootstrap
active JSONB key ID. The writer verifies each new envelope's active ID.
Retired generations may authenticate existing data during staged rotations.

After independent gate review, owner authorization and compatible readers,
enable writers first, prove actual writer coverage and authorized output,
then activate the separately reviewed maintenance export
`backfillOpeningPayload(db, { openingId, afterId:null, limit:50, apply:false })`.
The production export currently rejects every call before any SQL. There is
no CLI or endpoint. Since guest requests have no account owner, the scope
is an explicit opening ID, not an email or token. Use the approved
maintenance DB adapter, exact opening ID, dry-run and keyset cursor; only
after reviewing counts use apply:true. Limits are 1–200. CAS on opening,
row ID and exact original JSONB prevents concurrent edits from being
overwritten; no lifecycle timestamps or other columns are changed.

Result counts include rows scanned, pending, encrypted, skipped, raced,
quarantined; target-key counts for authenticated current/retired
generations, plaintext, absent, empty, and null; row counts for null payloads,
unknown shapes and malformed/authentication failures. Key counts apply only
to valid inspected rows; quarantined rows never prove coverage. The
continuation ID and active key ID are non-content metadata; never log
payload, tokens, plaintext, ciphertext or SQL bind values. This bounded
operator scan is not global coverage. All openings/pages must be reconciled
with live writer coverage; unknown/malformed rows and races block proof.
Never implicitly rotate readable retired ciphertext here; separately
reviewed CAS rotation and refreshed generation proof are required before
retiring old keys. Changing active key ID invalidates earlier current
generation assertions. Strict read and registry debt reduction remain
blocked until independently verified production evidence. No production
operation or external email was performed.

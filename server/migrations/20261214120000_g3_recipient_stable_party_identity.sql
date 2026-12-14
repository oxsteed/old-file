-- G3-B1 (items 146/148): a token party's notification opt-out and visit
-- archive were keyed by token_hash, so rotating the recipient or status
-- token silently resurrected notifications and un-archived the visit.
-- Key both to the stable party identity instead: party_ref is the role
-- for recipient/site_contact (one of each per booking) and the
-- sponsorship id for a sponsor. Additive only; token_hash stays for
-- legacy rows and is still honored as a fallback until opt-in clears it.
ALTER TABLE booking_notification_opt_outs
  ADD COLUMN IF NOT EXISTS party_role VARCHAR(20),
  ADD COLUMN IF NOT EXISTS party_ref TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_notification_opt_outs_party
  ON booking_notification_opt_outs (booking_id, party_ref)
  WHERE party_ref IS NOT NULL;

-- Backfill archives from the role they already carry.
ALTER TABLE booking_visit_archives
  ADD COLUMN IF NOT EXISTS party_ref TEXT;

UPDATE booking_visit_archives
   SET party_ref = role
 WHERE party_ref IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_visit_archives_party
  ON booking_visit_archives (booking_id, party_ref)
  WHERE party_ref IS NOT NULL;

-- Backfill opt-outs whose token is still the booking's current token:
-- those rows can be attributed to a role exactly. Rows for already
-- rotated tokens cannot be attributed and stay token_hash-only (they
-- were already dead); the party can opt out again under the new key.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') THEN
    UPDATE booking_notification_opt_outs o
       SET party_role = 'recipient', party_ref = 'recipient'
      FROM booking_requests b
     WHERE o.booking_id = b.id
       AND o.party_ref IS NULL
       AND b.recipient_token IS NOT NULL
       AND o.token_hash = encode(digest(b.recipient_token, 'sha256'), 'hex');
    UPDATE booking_notification_opt_outs o
       SET party_role = 'site_contact', party_ref = 'site_contact'
      FROM booking_requests b
     WHERE o.booking_id = b.id
       AND o.party_ref IS NULL
       AND b.status_token IS NOT NULL
       AND o.token_hash = encode(digest(b.status_token, 'sha256'), 'hex');
  END IF;
END $$;

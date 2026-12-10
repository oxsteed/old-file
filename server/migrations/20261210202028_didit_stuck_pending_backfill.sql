-- G13-A3-R1 (D-1926): backfill Didit sessions stuck in `pending` whose
-- expiry webhook never arrived. D-758 terminalizes a session only when
-- the provider sends the expiry webhook; when that webhook is lost, the
-- row stays `pending` and reuse keeps handing back the dead verification
-- URL forever.
--
-- Two populations, both provably past the provider TTL:
-- 1. Rows whose latest mint is older than 7 days. 7 days is Didit's
--    documented default session lifetime; the workflow's own expiration
--    setting lives in the Didit console and cannot be read from the API.
--    A session minted more than 7 days ago is expired under the default,
--    and terminalizing it only ever forces a fresh mint (no data loss).
-- 2. Rows with no mint row at all. The didit_session_mints table landed
--    2026-11-04; a session minted before then is past the 4-week provider
--    maximum (2419200s) by construction, whatever the workflow setting.
--
-- The user row is terminalized exactly as the webhook does (status
-- `expired`, dead payload cleared so reuse can never return the URL),
-- and the matching identity_verifications row is failed like a decline
-- so the enrollment state is honest. No money table is touched.
UPDATE users
   SET didit_status = 'expired',
       didit_session_payload_ciphertext = NULL,
       identity_verified = FALSE,
       id_verified = FALSE,
       identity_verified_at = NULL,
       updated_at = NOW()
 WHERE didit_status = 'pending'
   AND didit_session_id IS NOT NULL
   AND (
     EXISTS (
       SELECT 1 FROM didit_session_mints m
        WHERE m.user_id = users.id
          AND m.session_id = users.didit_session_id
          AND m.minted_at < NOW() - INTERVAL '7 days'
     )
     OR NOT EXISTS (
       SELECT 1 FROM didit_session_mints m
        WHERE m.user_id = users.id
          AND m.session_id = users.didit_session_id
     )
   );

UPDATE identity_verifications
   SET status = 'failed',
       last_error = 'Verification session expired',
       updated_at = NOW()
 WHERE didit_session_id IN (
   SELECT didit_session_id FROM users
    WHERE didit_status = 'expired'
      AND didit_session_id IS NOT NULL
 )
   AND status <> 'failed';

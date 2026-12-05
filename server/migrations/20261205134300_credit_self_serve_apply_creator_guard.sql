-- Self-serve Credit apply carve-out for the Credit partner creator guard
-- (#888-2, D-1286; Emile's call, approved-calls batch Dec 5).
--
-- Migration 488 requires every oxsteed_credit_partners row to carry an
-- active administrator creator. That is correct for admin-registered
-- partners, but it rejects every self-serve application: 
-- applyForCreditParticipation (server/services/oxsteedCreditParticipantService.js)
-- inserts the partner row with created_by = the applicant and
-- status = 'pending', and the applicant is an active user of any role,
-- never an admin. The first self-serve apply has failed with
-- "OxSteed Credit control records require an active administrator
-- creator" (23514) since the guard landed.
--
-- The new carve-out is deliberately narrow, and it is the second
-- exemption alongside the dual-posting auto-provision carve-out
-- (20261031154045), which it preserves verbatim:
--   * partners table only (the other three tables guarded by migration 488
--     keep the unmodified admin rule),
--   * INSERT only (UPDATE OF created_by is never exempt, so an existing
--     row can never gain a non-admin creator through this path),
--   * status = 'pending' (a self-serve application is born pending),
--   * auto_provisioned IS NOT TRUE (that path keeps its own carve-out),
--   * created_by is an active user (attribution: a real account, not NULL),
--   * the creator owns the linked business when one is linked (a helper
--     application links no business, so business_id IS NULL passes).
-- The service layer already proves ownership before the insert; the
-- trigger's job here is attribution plus the ownership link, not
-- authorization. Activation still needs admin approval, so a pending row
-- confers nothing: no money moves until an admin activates the
-- participant.
--
-- This migration does not touch migration 488 or 20261031154045; it
-- replaces the shared trigger function only.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_admin_creator()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Narrow auto-provision carve-out. The table check is outer so the
  -- function never reads NEW.auto_provisioned on a table without that
  -- column (the other three guarded tables do not have it).
  IF TG_OP = 'INSERT' AND TG_TABLE_NAME = 'oxsteed_credit_partners' THEN
    IF NEW.auto_provisioned IS TRUE
       AND NEW.status = 'pending'
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    -- Narrow self-serve apply carve-out (D-1286): the applicant is the
    -- attributed creator of their own pending partner row.
    IF NEW.auto_provisioned IS NOT TRUE
       AND NEW.status = 'pending'
       AND NEW.created_by IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM users
          WHERE id = NEW.created_by AND is_active = TRUE
       )
       AND (
         NEW.business_id IS NULL
         OR EXISTS (
           SELECT 1 FROM businesses
            WHERE id = NEW.business_id AND user_id = NEW.created_by
         )
       ) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.created_by IS NULL
     OR NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.created_by
          AND is_active = TRUE
          AND role IN ('admin', 'super_admin')
     ) THEN
    RAISE EXCEPTION 'OxSteed Credit control records require an active administrator creator'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- Group 12 re-audit (G12R-B2/B3/B9, 2026-12-13). Additive only.
-- B2: incoming-operator consent is recorded on the handoff row; HQ
-- approval refuses until consent plus a fresh identity check exist.
ALTER TABLE franchise_handoffs
  ADD COLUMN IF NOT EXISTS incoming_accepted_at TIMESTAMPTZ;
ALTER TABLE franchise_handoffs
  ADD COLUMN IF NOT EXISTS incoming_accepted_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- B3: a manager-only member can be removed through access removal.
ALTER TABLE franchise_access_removals
  DROP CONSTRAINT IF EXISTS franchise_access_removals_membership_kind_check;
ALTER TABLE franchise_access_removals
  ADD CONSTRAINT franchise_access_removals_membership_kind_check
  CHECK (membership_kind IN ('invitee', 'helper', 'manager'));

-- B9: one live ops booking per operator per territory, enforced by the
-- database so concurrent bookings of different slots cannot both pass.
-- Guarded: skip with a notice when duplicates already exist.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM franchise_ops_appointment_slots
     WHERE status IN ('booked', 'confirmed') AND booked_by IS NOT NULL
     GROUP BY application_id, booked_by HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'g12: duplicate live ops bookings exist; skipping unique index franchise_ops_one_live_booking_idx until resolved';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS franchise_ops_one_live_booking_idx
      ON franchise_ops_appointment_slots (application_id, booked_by)
      WHERE status IN ('booked', 'confirmed') AND booked_by IS NOT NULL;
  END IF;
END $$;

-- B9: one live training escalation per assignment.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM franchise_training_escalations
     WHERE status IN ('open', 'in_progress') AND assignment_id IS NOT NULL
     GROUP BY assignment_id HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'g12: duplicate live training escalations exist; skipping unique index franchise_training_escalation_one_live_idx until resolved';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS franchise_training_escalation_one_live_idx
      ON franchise_training_escalations (assignment_id)
      WHERE status IN ('open', 'in_progress') AND assignment_id IS NOT NULL;
  END IF;
END $$;

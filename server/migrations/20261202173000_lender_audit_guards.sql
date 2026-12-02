-- Lender sector audit guards (additive).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'lender_invitations_consumed_requires_send_approval'
       AND conrelid = 'public.lender_invitations'::regclass
  ) THEN
    ALTER TABLE public.lender_invitations
      ADD CONSTRAINT lender_invitations_consumed_requires_send_approval
      CHECK (status <> 'consumed' OR send_approved_by IS NOT NULL);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'lender_payout_releases_released_dual_approval'
       AND conrelid = 'public.lender_payout_releases'::regclass
  ) THEN
    ALTER TABLE public.lender_payout_releases
      ADD CONSTRAINT lender_payout_releases_released_dual_approval
      CHECK (
        status <> 'released'
        OR (first_approved_by IS NOT NULL AND second_approved_by IS NOT NULL)
      );
  END IF;
END $$;
-- Dec 1 audit batch (C8, D-1160): the admin_account_requests CHECK
-- constraint was created by the Nov 30 email-audit batch with only the
-- original four action types. The Dec 1 batch (A1, D-1113) added three
-- more types to the service allowlist (promote_to_super_admin,
-- disable_super_admin, demote_super_admin) without extending the CHECK,
-- so every filing of those three 500d on a CHECK violation and the
-- two-person disable/demote flow could never be filed at all. Extend the
-- CHECK to all seven types.
ALTER TABLE admin_account_requests DROP CONSTRAINT IF EXISTS admin_account_requests_action_type_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'admin_account_requests'::regclass
       AND conname = 'admin_account_requests_action_type_check'
  ) THEN
    ALTER TABLE admin_account_requests ADD CONSTRAINT admin_account_requests_action_type_check
      CHECK (action_type IN (
        'create_admin_account',
        'enable_admin_account',
        'restore_admin_account',
        'promote_to_admin',
        'promote_to_super_admin',
        'disable_super_admin',
        'demote_super_admin'
      ));
  END IF;
END $$;

-- Email-audit batch A7 (D-1006): impersonation sessions carry a purpose
-- and an optional ticket reference, so the start audit names why the
-- session exists. Purpose is required at the API layer going forward;
-- rows minted before this change keep NULL.
ALTER TABLE user_impersonation_log
  ADD COLUMN IF NOT EXISTS purpose TEXT,
  ADD COLUMN IF NOT EXISTS ticket TEXT;

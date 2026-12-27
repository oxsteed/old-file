-- Additive sidecar for users.last_login_ip; preserve exact PostgreSQL INET.
CREATE TABLE IF NOT EXISTS public.user_last_login_ip_private (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  ip_encrypted TEXT NOT NULL,
  ip_bidx VARCHAR(64),
  ip_index_key_id VARCHAR(64) NOT NULL,
  CHECK (ip_bidx IS NULL OR ip_bidx ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS idx_user_last_login_ip_private_bidx
  ON public.user_last_login_ip_private(ip_index_key_id,ip_bidx) WHERE ip_bidx IS NOT NULL;
CREATE OR REPLACE FUNCTION public.invalidate_user_last_login_ip_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_login_ip IS DISTINCT FROM OLD.last_login_ip THEN
    DELETE FROM public.user_last_login_ip_private WHERE user_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_user_last_login_ip_private_invalidate ON public.users;
CREATE TRIGGER trg_user_last_login_ip_private_invalidate
AFTER UPDATE OF last_login_ip ON public.users FOR EACH ROW
EXECUTE FUNCTION public.invalidate_user_last_login_ip_private();

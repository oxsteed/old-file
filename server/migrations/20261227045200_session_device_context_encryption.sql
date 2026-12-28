-- Additive private context sidecar for canonical SERIAL session PK.
CREATE TABLE IF NOT EXISTS public.session_device_context_private (
  session_id INTEGER PRIMARY KEY REFERENCES public.sessions(id) ON DELETE CASCADE,
  context_encrypted TEXT NOT NULL,
  device_bidx VARCHAR(64),
  device_index_key_id VARCHAR(64) NOT NULL,
  CHECK (device_bidx IS NULL OR device_bidx ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS idx_session_device_context_bidx
  ON public.session_device_context_private(device_index_key_id,device_bidx) WHERE device_bidx IS NOT NULL;
CREATE OR REPLACE FUNCTION public.invalidate_session_device_context_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR convert_to(NEW.ip_address,'UTF8') IS DISTINCT FROM convert_to(OLD.ip_address,'UTF8')
     OR convert_to(NEW.user_agent,'UTF8') IS DISTINCT FROM convert_to(OLD.user_agent,'UTF8')
     OR convert_to(NEW.device_info,'UTF8') IS DISTINCT FROM convert_to(OLD.device_info,'UTF8') THEN
    DELETE FROM public.session_device_context_private WHERE session_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_session_device_context_private_invalidate ON public.sessions;
CREATE TRIGGER trg_session_device_context_private_invalidate
AFTER UPDATE OF user_id,ip_address,user_agent,device_info ON public.sessions
FOR EACH ROW EXECUTE FUNCTION public.invalidate_session_device_context_private();

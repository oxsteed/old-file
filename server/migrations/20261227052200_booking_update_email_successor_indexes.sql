-- Additive inactive successor of booking update-email HMAC only.
-- Existing contact ciphertext booking_id AAD, old indexes, registration,
-- unsubscribe and notification behavior are unchanged. No delivery
-- evidence is copied, reconstructed or re-keyed.
CREATE TABLE IF NOT EXISTS public.booking_update_email_successor_indexes (
  update_email_id UUID PRIMARY KEY REFERENCES public.booking_link_update_emails(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  booking_id UUID NOT NULL,
  link_kind TEXT NOT NULL CHECK (link_kind IN ('recipient','site_contact')),
  generation_id TEXT NOT NULL CHECK (
    generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
    AND generation_id NOT IN ('bi-legacy','bi-legacy-unversioned')
  ),
  email_blind_index TEXT NOT NULL CHECK (email_blind_index ~ '^[a-f0-9]{64}$')
);
REVOKE ALL ON TABLE public.booking_update_email_successor_indexes FROM PUBLIC;

-- Preserve exact old booking/link-kind scope; same address may be used
-- in different bookings and by each kind. Never merge source rows.
CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_update_email_successor_scope
  ON public.booking_update_email_successor_indexes(booking_id,link_kind,generation_id,email_blind_index);

-- Guard parent/scope/shape only, not cryptographic validity. Candidate
-- writer locks booking parent, then canonical row before sidecar insert.
CREATE OR REPLACE FUNCTION public.guard_booking_update_email_successor()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.booking_update_email_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid booking update email successor guard context';
  END IF;
  PERFORM 1 FROM public.booking_link_update_emails
    WHERE id=NEW.update_email_id AND booking_id=NEW.booking_id AND link_kind=NEW.link_kind
      AND email_encrypted IS NOT NULL AND email_blind_index IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking update email successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_booking_update_email_successor_guard ON public.booking_update_email_successor_indexes;
CREATE TRIGGER trg_booking_update_email_successor_guard
  BEFORE INSERT OR UPDATE ON public.booking_update_email_successor_indexes
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_update_email_successor();

-- Any old source writer/sweeper/scope mutation revokes derived state.
-- AFTER every UPDATE catches changes via other BEFORE triggers. Source
-- deletes/unsubscribe and booking cascades need no encryption key.
CREATE OR REPLACE FUNCTION public.invalidate_booking_update_email_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.booking_link_update_emails'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid booking update email successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.booking_id IS DISTINCT FROM OLD.booking_id
    OR NEW.link_kind IS DISTINCT FROM OLD.link_kind
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.email_encrypted IS DISTINCT FROM OLD.email_encrypted
    OR NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
    DELETE FROM public.booking_update_email_successor_indexes
      WHERE update_email_id=OLD.id OR update_email_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_booking_update_email_successor_invalidate ON public.booking_link_update_emails;
CREATE TRIGGER trg_booking_update_email_successor_invalidate
  AFTER UPDATE ON public.booking_link_update_emails FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_booking_update_email_successor();
REVOKE ALL ON FUNCTION public.invalidate_booking_update_email_successor() FROM PUBLIC;

COMMENT ON TABLE public.booking_update_email_successor_indexes IS
  'Source-disabled scoped update-email successor HMAC; not a bearer credential, notification address or delivery evidence.';

-- Additive, source-disabled blind-index generation sidecar. Existing users
-- indexes and contact readers/writers are unchanged. No data backfill.
-- Keep the sidecar outside users so existing SELECT * contracts cannot
-- unexpectedly expose successor hashes.
CREATE TABLE IF NOT EXISTS public.user_contact_successor_indexes (
  user_id UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  generation_id TEXT NOT NULL CHECK (
    generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
    AND generation_id NOT IN ('bi-legacy','bi-legacy-unversioned')
  ),
  email_blind_index TEXT NOT NULL CHECK (email_blind_index ~ '^[a-f0-9]{64}$'),
  phone_blind_index TEXT CHECK (phone_blind_index IS NULL OR phone_blind_index ~ '^[a-f0-9]{64}$')
);

-- Existing active-email uniqueness remains the cross-generation protection.
-- Sidecar rows are limited to nondeleted, nonpseudonymized users and are
-- invalidated on source changes; within a candidate generation email remains
-- unique and household/business phone numbers remain deliberately shared.
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_contact_successor_email
  ON public.user_contact_successor_indexes(generation_id, email_blind_index);
CREATE INDEX IF NOT EXISTS idx_users_contact_successor_phone
  ON public.user_contact_successor_indexes(generation_id, phone_blind_index)
  WHERE phone_blind_index IS NOT NULL;

-- Sidecar writers must lock the parent row first. This guard rejects
-- ownerless, erased or deleted rows even under direct SQL. It checks shape,
-- not cryptographic validity (the owner proof must prove actual congruence).
CREATE OR REPLACE FUNCTION public.guard_users_contact_successor()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.user_contact_successor_indexes'::regclass
     OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid contact successor guard context';
  END IF;
  PERFORM 1 FROM public.users
    WHERE id = NEW.user_id
      AND deleted_at IS NULL AND pseudonymized_at IS NULL
      AND deletion_finalized_at IS NULL
      AND email_encrypted IS NOT NULL AND email_blind_index IS NOT NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact successor source unavailable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_users_contact_successor_guard ON public.user_contact_successor_indexes;
CREATE TRIGGER trg_users_contact_successor_guard
  BEFORE INSERT OR UPDATE ON public.user_contact_successor_indexes
  FOR EACH ROW EXECUTE FUNCTION public.guard_users_contact_successor();

-- Old product writers, direct SQL, restoration, passthrough encryption
-- sweep and erasure may change the canonical contact representation. Any
-- exact change revokes the successor sidecar in the SAME transaction.
-- AFTER every UPDATE catches values rewritten by other BEFORE triggers.
-- The narrowly-scoped definer trigger permits invalidation without adding
-- sidecar SQL privileges to legacy users-only writer roles.
CREATE OR REPLACE FUNCTION public.invalidate_users_contact_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.users'::regclass
     OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid contact successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.phone IS DISTINCT FROM OLD.phone
     OR NEW.email_encrypted IS DISTINCT FROM OLD.email_encrypted
     OR NEW.phone_encrypted IS DISTINCT FROM OLD.phone_encrypted
     OR NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index
     OR NEW.phone_blind_index IS DISTINCT FROM OLD.phone_blind_index
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     OR NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at
     OR NEW.deletion_finalized_at IS DISTINCT FROM OLD.deletion_finalized_at
     OR NEW.original_email_hash IS DISTINCT FROM OLD.original_email_hash
     OR NEW.is_internal_contact_domain IS DISTINCT FROM OLD.is_internal_contact_domain THEN
    DELETE FROM public.user_contact_successor_indexes
      WHERE user_id = OLD.id OR user_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_users_contact_successor_invalidate ON public.users;
CREATE TRIGGER trg_users_contact_successor_invalidate
  AFTER UPDATE ON public.users FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_users_contact_successor();
REVOKE ALL ON FUNCTION public.invalidate_users_contact_successor() FROM PUBLIC;

COMMENT ON TABLE public.user_contact_successor_indexes IS
  'Source-disabled generation sidecar for exact users-contact BI proof; no active reader or product writer switched.';
COMMENT ON COLUMN public.user_contact_successor_indexes.generation_id IS
  'Public operational successor generation ID, cryptographically domain-separated by staged helper.';

-- Additive credential binding metadata. No active user/contact rows rewritten
-- or tokens swept. The current contact readers and encryption gates stay intact.
ALTER TABLE public.users ADD COLUMN contact_credential_generation BIGINT NOT NULL DEFAULT 0;
ALTER TABLE public.users ADD CONSTRAINT users_contact_credential_generation_nonnegative
  CHECK (contact_credential_generation >= 0);

CREATE FUNCTION public.users_invalidate_contact_credentials() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- All new accounts start at the database-owned baseline, including
    -- old full-column INSERTs; do not invalidate initial credentials.
    NEW.contact_credential_generation := 0;
    RETURN NEW;
  END IF;
  -- Compare the full stored identity and proof tuple, including legacy,
  -- encrypted and exact lookup mirrors. Re-encryption/repair therefore errs
  -- conservatively toward invalidation rather than assuming equivalent data.
  IF ROW(NEW.email::text COLLATE "C", NEW.phone::text COLLATE "C",
         NEW.email_encrypted, NEW.phone_encrypted, NEW.email_blind_index,
         NEW.phone_blind_index, NEW.phone_number::text COLLATE "C",
         NEW.phone_verified, NEW.phone_verified_at, NEW.is_active,
         NEW.deleted_at, NEW.pseudonymized_at, NEW.deletion_finalized_at)
     IS DISTINCT FROM
     ROW(OLD.email::text COLLATE "C", OLD.phone::text COLLATE "C",
         OLD.email_encrypted, OLD.phone_encrypted, OLD.email_blind_index,
         OLD.phone_blind_index, OLD.phone_number::text COLLATE "C",
         OLD.phone_verified, OLD.phone_verified_at, OLD.is_active,
         OLD.deleted_at, OLD.pseudonymized_at, OLD.deletion_finalized_at)
     OR (OLD.email_verified IS TRUE AND NEW.email_verified IS NOT TRUE) THEN
    NEW.contact_credential_generation := OLD.contact_credential_generation + 1;
    NEW.otp_code := NULL;
    NEW.otp_expires_at := NULL;
    NEW.reset_token := NULL;
    NEW.reset_token_expires := NULL;
    NEW.otp_attempts := OLD.otp_attempts;
    NEW.otp_locked_until := OLD.otp_locked_until;
    NEW.otp_last_sent_at := OLD.otp_last_sent_at;
  ELSE
    -- Generation is database-maintained even for direct old writers.
    NEW.contact_credential_generation := OLD.contact_credential_generation;
  END IF;
  -- Deliberately preserve the existing fraud-attempt budget, lockout and
  -- resend timestamp. Contact changes must not themselves reset them.
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.users_invalidate_contact_credentials() FROM PUBLIC;
CREATE TRIGGER users_invalidate_contact_credentials
BEFORE INSERT OR UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.users_invalidate_contact_credentials();

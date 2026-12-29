-- The explicit tool terms path already stores a 64-character SHA-256
-- IP digest; canonical 079b VARCHAR(45) rejects it. Widen only, retain
-- every historical raw/hash/null value; no consent or invoice change.
DO $$
DECLARE
  current_type text;
  current_limit integer;
BEGIN
  SELECT data_type, character_maximum_length INTO current_type, current_limit
    FROM information_schema.columns
   WHERE table_schema='public' AND table_name='tool_rental_terms_acceptance' AND column_name='ip_address';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tool terms IP evidence column missing';
  END IF;
  IF current_type='character varying' THEN
    IF current_limit IS NOT NULL AND current_limit<64 THEN
      ALTER TABLE public.tool_rental_terms_acceptance ALTER COLUMN ip_address TYPE VARCHAR(64);
    END IF;
  ELSIF current_type<>'text' THEN
    RAISE EXCEPTION 'Unexpected tool terms IP evidence column type';
  END IF;
END $$;

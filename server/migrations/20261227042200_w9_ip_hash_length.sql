-- The original W9 schema allowed raw IPv4/IPv6 text (VARCHAR(45)).
-- saveW9 now writes the existing 64-character SHA-256 IP digest; retain
-- that full value without truncation or changing historic audit data.
-- Widen only: preserve a deployment already using a larger/unbounded
-- varchar or text, and refuse an unexpected column type instead of casting.
DO $$
DECLARE
  current_type text;
  current_limit integer;
BEGIN
  SELECT data_type, character_maximum_length INTO current_type, current_limit
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'w9_records' AND column_name = 'ip_address';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'W9 IP audit column missing';
  END IF;

  IF current_type = 'character varying' THEN
    IF current_limit IS NOT NULL AND current_limit < 64 THEN
      ALTER TABLE public.w9_records ALTER COLUMN ip_address TYPE VARCHAR(64);
    END IF;
  ELSIF current_type <> 'text' THEN
    RAISE EXCEPTION 'Unexpected W9 IP audit column type';
  END IF;
END $$;

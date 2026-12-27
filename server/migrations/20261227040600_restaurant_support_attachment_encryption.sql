-- Additive encrypted object locator only. Original source and all retained
-- case evidence remain unchanged; no runtime switch, storage or data writes.
ALTER TABLE public.restaurant_support_case_attachments
  ADD COLUMN IF NOT EXISTS encrypted_storage_key TEXT,
  ADD COLUMN IF NOT EXISTS encrypted_payload_format TEXT,
  ADD COLUMN IF NOT EXISTS encrypted_at TIMESTAMPTZ;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conname='restaurant_support_attachment_shadow_shape'
      AND conrelid='public.restaurant_support_case_attachments'::regclass) THEN
    ALTER TABLE public.restaurant_support_case_attachments ADD CONSTRAINT restaurant_support_attachment_shadow_shape CHECK (
      (encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL)
      OR (encrypted_storage_key IS NOT NULL AND encrypted_payload_format IS NOT NULL AND encrypted_at IS NOT NULL
          AND encrypted_storage_key ~ '^private/encrypted-restaurant-support-attachments/[a-f0-9]{64}\.enc$'
          AND encrypted_payload_format='restaurant-support-attachment-v2')
    );
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_support_attachment_shadow
  ON public.restaurant_support_case_attachments(encrypted_storage_key)
  WHERE encrypted_storage_key IS NOT NULL;

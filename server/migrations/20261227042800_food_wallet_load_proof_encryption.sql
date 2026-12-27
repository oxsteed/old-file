-- Bounded additive object shadow metadata. Original receipt remains retained.
ALTER TABLE food_wallet_load_proofs
  ADD COLUMN IF NOT EXISTS encrypted_storage_key text,
  ADD COLUMN IF NOT EXISTS encrypted_payload_format text,
  ADD COLUMN IF NOT EXISTS encrypted_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='food_wallet_load_proofs'::regclass
      AND conname='food_wallet_load_proof_shadow_check') THEN
    ALTER TABLE food_wallet_load_proofs ADD CONSTRAINT food_wallet_load_proof_shadow_check CHECK (
      (encrypted_storage_key IS NULL AND encrypted_payload_format IS NULL AND encrypted_at IS NULL)
      OR (encrypted_storage_key IS NOT NULL AND encrypted_payload_format IS NOT NULL AND
          encrypted_storage_key ~ '^private/encrypted-food-wallet-load-proofs/[a-f0-9]{64}\.enc$'
          AND encrypted_payload_format='food-wallet-load-proof-v2' AND encrypted_at IS NOT NULL)
    );
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS food_wallet_load_proof_shadow_key_idx
 ON food_wallet_load_proofs(encrypted_storage_key) WHERE encrypted_storage_key IS NOT NULL;

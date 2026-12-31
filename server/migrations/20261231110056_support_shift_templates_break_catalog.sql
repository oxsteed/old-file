BEGIN;
-- Preserve the most recently updated recurring template when legacy data has
-- duplicate weekday rows; individual worked shifts are unaffected.
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY business_id, agent_id, day_of_week
    ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC) AS rn
  FROM shift_templates WHERE day_of_week IS NOT NULL
)
DELETE FROM shift_templates WHERE id IN (SELECT id FROM ranked WHERE rn > 1);
CREATE UNIQUE INDEX IF NOT EXISTS shift_templates_business_agent_day_unique
  ON shift_templates(business_id, agent_id, day_of_week);
CREATE TABLE IF NOT EXISTS break_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  break_name_ciphertext TEXT NOT NULL CHECK (break_name_ciphertext LIKE 'v2.%'),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 1 AND 1440),
  max_per_shift INTEGER NOT NULL DEFAULT 1 CHECK (max_per_shift BETWEEN 1 AND 100),
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE agent_shifts ADD COLUMN IF NOT EXISTS break_id UUID;
UPDATE agent_shifts SET break_id = gen_random_uuid() WHERE break_start IS NOT NULL AND break_id IS NULL;
CREATE TABLE IF NOT EXISTS support_shift_break_completions (
  break_id UUID PRIMARY KEY,
  shift_id UUID NOT NULL REFERENCES agent_shifts(id) ON DELETE CASCADE,
  result_ciphertext TEXT NOT NULL CHECK (result_ciphertext LIKE 'v2.%')
);
COMMIT;

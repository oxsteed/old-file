-- Store internal lead notes separately from the customer's service request.
CREATE TABLE IF NOT EXISTS business_lead_notes (
  id BIGSERIAL PRIMARY KEY,
  lead_id BIGINT NOT NULL REFERENCES business_leads(id) ON DELETE CASCADE,
  author_id UUID REFERENCES users(id) ON DELETE SET NULL,
  note_ciphertext TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_business_lead_notes_lead ON business_lead_notes(lead_id,id);
ALTER TABLE goals ADD COLUMN IF NOT EXISTS tier VARCHAR(10) CHECK (tier IN ('short','mid','long'));
-- Keep invitations bound to the confirmed appointment/customer. The legacy
-- plaintext client_email field remains readable for historical rows only.
ALTER TABLE business_review_requests ALTER COLUMN client_email DROP NOT NULL;
ALTER TABLE business_review_requests ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE business_review_requests ADD COLUMN IF NOT EXISTS channel VARCHAR(20) CHECK (channel IN ('email','sms','in_app'));
ALTER TABLE business_review_requests DROP CONSTRAINT IF EXISTS brrq_status_check;
ALTER TABLE business_review_requests ADD CONSTRAINT brrq_status_check CHECK (status IN ('pending','sent','clicked','reviewed'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_review_requests_customer_appointment
  ON business_review_requests(business_id,customer_id,appointment_id) WHERE customer_id IS NOT NULL AND appointment_id IS NOT NULL;
ALTER TABLE business_review_requests ALTER COLUMN sent_at DROP NOT NULL;
ALTER TABLE business_review_requests ALTER COLUMN sent_at DROP DEFAULT;

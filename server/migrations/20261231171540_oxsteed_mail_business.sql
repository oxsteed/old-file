-- Business boxes share the immutable canonical shipment address FK. An
-- orphaned address is retained for historical shipments, never resolvable.
ALTER TABLE oxsteed_mail_boxes
  ADD COLUMN box_kind text NOT NULL DEFAULT 'personal' CHECK (box_kind IN ('personal','business')),
  ADD COLUMN business_id integer UNIQUE REFERENCES businesses(id) ON DELETE SET NULL,
  ADD COLUMN designated_recipient_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN recipient_accepted_at timestamptz,
  ADD COLUMN recipient_accepted_membership_id bigint REFERENCES business_members(id) ON DELETE SET NULL,
  ADD COLUMN recipient_accepted_as_owner boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT mail_box_kind_scope CHECK (
    (box_kind='personal' AND business_id IS NULL AND designated_recipient_user_id IS NULL AND recipient_accepted_at IS NULL AND recipient_accepted_membership_id IS NULL AND NOT recipient_accepted_as_owner)
    OR (box_kind='business' AND user_id IS NULL)
  );

CREATE TABLE oxsteed_mail_business_batches (
  id uuid PRIMARY KEY,
  business_id integer NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('bulk','recurring')),
  intent jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX mail_business_batches_scope ON oxsteed_mail_business_batches(business_id,created_at DESC,id);
CREATE TABLE oxsteed_mail_business_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id uuid NOT NULL REFERENCES oxsteed_mail_business_batches(id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 1 AND 50),
  scheduled_on date,
  draft jsonb NOT NULL,
  quote jsonb,
  approval jsonb,
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  shipment_id uuid REFERENCES logistics_shipments(id) ON DELETE SET NULL,
  completed_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(batch_id,ordinal)
);

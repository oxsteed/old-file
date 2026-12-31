-- Portable domestic parcel addresses. The code is an address, never a pickup credential.
CREATE TABLE oxsteed_mail_boxes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE logistics_shipments ADD COLUMN mail_box_id UUID REFERENCES oxsteed_mail_boxes(id) ON DELETE RESTRICT;
CREATE INDEX idx_parcel_mail_box ON logistics_shipments(mail_box_id) WHERE mail_box_id IS NOT NULL;
INSERT INTO logistics_parcel_config(key,value) VALUES ('mail_boxes_enabled','true'::jsonb) ON CONFLICT DO NOTHING;

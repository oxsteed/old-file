-- A ready pickup parcel identifies the exact authorized seller location
-- shown to its buyer. Never infer collection from a current address.
ALTER TABLE marketplace_shipments ADD COLUMN IF NOT EXISTS pickup_location_encrypted text;
ALTER TABLE marketplace_shipments ADD CHECK(method='pickup' OR pickup_location_encrypted IS NULL);

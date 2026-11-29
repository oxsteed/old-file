-- Group 15 Slice 6h (789, D-869): the return-shipment tracking
-- number. The buyer ships the item back; the carrier tracking number
-- is stored on the return row, never invented — null until the buyer
-- provides one at ship-back. Kept as its own migration so the
-- 20261129163910 migration stays byte-immutable after application.
ALTER TABLE order_return_requests
  ADD COLUMN IF NOT EXISTS return_tracking_number VARCHAR(255);

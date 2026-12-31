ALTER TABLE restaurant_media ADD COLUMN IF NOT EXISTS upload_operation_digest CHAR(64);
ALTER TABLE restaurant_media ADD COLUMN IF NOT EXISTS upload_payload_digest CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_media_upload_operation_unique
 ON restaurant_media(restaurant_id,user_id,upload_operation_digest)
 WHERE upload_operation_digest IS NOT NULL;

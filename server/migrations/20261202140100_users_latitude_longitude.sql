-- Dec 1 audit batch (C8, D-1161): getUserSnapshot and the
-- getUsersInRegion geo_radius path select users.latitude and
-- users.longitude, but no migration ever added the columns, so edit-full
-- 500s on every call against the real schema (and the region geo-radius
-- list does too). Add both as NULLable DOUBLE PRECISION (the repo's
-- convention); the geo-radius reader already returns false on NULL
-- coordinates, so existing rows are unaffected.
ALTER TABLE users ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;

-- STAGED ONLY - NOT A MIGRATION.
-- server/migrate.js reads server/migrations/ only. Do not execute this file,
-- grant its tables, or mount a route until WMS custody, pricing and tenant
-- authority have completed independent review.
--
-- This is the proposed durable shape for pallet/workstation rental capacity.
-- Capacity is a quantity over a half-open time range, so a PostgreSQL EXCLUDE
-- constraint alone is insufficient. The reservation transaction must lock the
-- resource row, then sum overlapping active rows before inserting a hold.

CREATE TABLE wms_capacity_resources (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('pallet', 'workstation')),
  total_units integer NOT NULL CHECK (total_units > 0),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  pricing_version bigint NOT NULL CHECK (pricing_version > 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, facility_id, id)
);

CREATE TABLE wms_capacity_reservations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  facility_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  resource_kind text NOT NULL CHECK (resource_kind IN ('pallet', 'workstation')),
  idempotency_key text NOT NULL CHECK (length(btrim(idempotency_key)) BETWEEN 1 AND 200),
  units integer NOT NULL CHECK (units > 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  slot tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  pricing_version bigint NOT NULL CHECK (pricing_version > 0),
  status text NOT NULL CHECK (status IN ('held', 'confirmed', 'occupied', 'cancelled', 'expired', 'released')),
  expires_at timestamptz NOT NULL,
  cancellation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (expires_at >= created_at),
  UNIQUE (tenant_id, idempotency_key),
  UNIQUE (tenant_id, facility_id, id),
  FOREIGN KEY (tenant_id, facility_id, resource_id)
    REFERENCES wms_capacity_resources (tenant_id, facility_id, id)
);

CREATE INDEX wms_capacity_reservations_overlap_idx
  ON wms_capacity_reservations (tenant_id, facility_id, resource_id)
  WHERE status IN ('held', 'confirmed', 'occupied');

-- Required transaction recipe (illustrative, not executable activation code):
--   BEGIN;
--   SELECT * FROM wms_capacity_resources
--     WHERE tenant_id=$tenant AND facility_id=$facility AND id=$resource
--     FOR UPDATE;
--   -- Read and retire expired held rows for this same scope while the lock is held.
--   SELECT COALESCE(sum(units), 0) FROM wms_capacity_reservations
--     WHERE tenant_id=$tenant AND facility_id=$facility AND resource_id=$resource
--       AND status IN ('held','confirmed','occupied')
--       AND slot && tstzrange($starts_at, $ends_at, '[)');
--   -- Compare against total_units and the current currency, price_minor and
--   -- pricing_version. Insert the held row only if the request still fits.
--   -- ON CONFLICT (tenant_id, idempotency_key) must compare the immutable
--   -- request fingerprint and return the existing row only for an exact replay.
--   COMMIT;
--
-- Expiry, confirmation, occupation, cancellation and release each use the same
-- resource lock and a guarded status transition. A retry of an already-applied
-- transition returns its row; a different payload for an existing idempotency
-- key is a 409 conflict. No transition creates a charge or warehouse movement.

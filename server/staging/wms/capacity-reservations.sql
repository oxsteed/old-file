-- STAGED ONLY - NOT A MIGRATION.
-- server/migrate.js reads server/migrations/ only. Do not execute this file,
-- grant its tables, or mount a route until WMS custody, pricing and tenant
-- authority have completed independent review.
--
-- This is the proposed durable shape for pallet/workstation rental capacity.
-- Capacity is a quantity over a half-open time range, so a PostgreSQL EXCLUDE
-- constraint alone is insufficient. The reservation transaction must lock the
-- resource row, then calculate peak concurrent active units before inserting a hold.

CREATE TABLE wms_capacity_resources (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES wms_tenants(id),
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  kind text NOT NULL CHECK (kind IN ('pallet', 'workstation')),
  total_units integer NOT NULL CHECK (total_units > 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, warehouse_id, id)
);

-- Capacity belongs to the canonical WMS tenant and physical warehouse.
-- A distinct explicit entitlement binds each merchant custody to that
-- resource. A portal grant alone is not commercial rental permission.
CREATE TABLE wms_capacity_entitlements (
  resource_id uuid NOT NULL,
  tenant_id uuid NOT NULL, client_id uuid NOT NULL, custody_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  active boolean NOT NULL DEFAULT false,
  can_reserve boolean NOT NULL DEFAULT false,
  can_cancel boolean NOT NULL DEFAULT false,
  PRIMARY KEY (resource_id,custody_id),
  UNIQUE(resource_id,custody_id,tenant_id,client_id,warehouse_id),
  FOREIGN KEY (tenant_id,warehouse_id,resource_id) REFERENCES wms_capacity_resources(tenant_id,warehouse_id,id),
  FOREIGN KEY (custody_id,tenant_id,client_id,warehouse_id) REFERENCES wms_custodies(id,tenant_id,client_id,warehouse_id)
);
CREATE TABLE wms_capacity_operator_grants (
  custody_id uuid NOT NULL,user_id uuid NOT NULL,
  can_confirm boolean NOT NULL DEFAULT false,can_occupy boolean NOT NULL DEFAULT false,
  can_cancel boolean NOT NULL DEFAULT false,can_release boolean NOT NULL DEFAULT false,
  can_expire boolean NOT NULL DEFAULT false,
  PRIMARY KEY(custody_id,user_id),
  FOREIGN KEY(custody_id,user_id) REFERENCES wms_assignments(custody_id,user_id) ON DELETE CASCADE
);

CREATE TABLE wms_capacity_reservations (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  resource_id uuid NOT NULL,
  custody_id uuid NOT NULL,client_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),
  rate_draft_id uuid NOT NULL,
  resource_kind text NOT NULL CHECK (resource_kind IN ('pallet', 'workstation')),
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  units integer NOT NULL CHECK (units > 0),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  slot tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_minor bigint NOT NULL CHECK (price_minor >= 0),
  pricing_version bigint NOT NULL CHECK (pricing_version > 0),
  status text NOT NULL CHECK (status IN ('held', 'confirmed', 'occupied', 'cancelled', 'expired', 'released')),
  expires_at timestamptz NOT NULL,
  cancellation_reason text CHECK (cancellation_reason IN ('customer_request','operator_unavailable','duplicate','capacity_error')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (expires_at >= created_at),
  UNIQUE (custody_id, request_digest),
  UNIQUE (tenant_id, warehouse_id, id),
  FOREIGN KEY (tenant_id, warehouse_id, resource_id)
    REFERENCES wms_capacity_resources (tenant_id, warehouse_id, id),
  FOREIGN KEY(resource_id,custody_id,tenant_id,client_id,warehouse_id)
    REFERENCES wms_capacity_entitlements(resource_id,custody_id,tenant_id,client_id,warehouse_id)
);

CREATE INDEX wms_capacity_reservations_overlap_idx
  ON wms_capacity_reservations (tenant_id, warehouse_id, resource_id)
  WHERE status IN ('held', 'confirmed', 'occupied');

-- Required transaction recipe (illustrative, not executable activation code):
--   BEGIN;
--   SELECT * FROM wms_capacity_resources
--     WHERE tenant_id=$tenant AND warehouse_id=$warehouse AND id=$resource
--     FOR UPDATE;
--   -- Read and retire expired held rows for this same scope while the lock is held.
--   Clip active overlapping slots to the requested window, aggregate signed
--   start/end changes by instant, and take the peak running sum. Disjoint
--   existing holds do not consume capacity simultaneously.
--   -- Compare against total_units and the approved capacity-rate terms, total amount and
--   -- pricing_version. Insert the held row only if the request still fits.
--   -- ON CONFLICT (custody_id, request_digest) must compare the immutable
--   -- request fingerprint and return the existing row only for an exact replay.
--   COMMIT;
--
-- Expiry, confirmation, occupation, cancellation and release each use the same
-- resource lock, database clock, and a guarded status transition. A retry of an already-applied
-- transition returns its row; a different payload for an existing idempotency
-- key is a 409 conflict. No transition creates a charge or warehouse movement.

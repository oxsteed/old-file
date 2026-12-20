-- 20261220010000_logistics_marketplace_returns_routes.sql
-- Logistics checkpoint: returns with restock disposition + recurring route
-- templates. Supplier bulk marketplace listings reuse supplier_products
-- (approved + active only, enforced in the service). No money movement:
-- refund_pending is a flag for the existing refund-case flow, never a payout.

CREATE TABLE IF NOT EXISTS logistics_return_cases (
  id                 SERIAL PRIMARY KEY,
  reference          VARCHAR(60) UNIQUE NOT NULL,
  owner_user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purchase_order_id  INTEGER REFERENCES purchase_orders(id) ON DELETE SET NULL,
  supplier_product_id INTEGER REFERENCES supplier_products(id) ON DELETE SET NULL,
  reason             VARCHAR(60) NOT NULL,
  condition_notes    TEXT,
  quantity           INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  status             VARCHAR(30) NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','dropped_off','in_custody','inspected',
                      'restocked','rejected','refund_pending','closed','cancelled')),
  disposition        VARCHAR(30)
    CHECK (disposition IS NULL OR disposition IN ('restock','resale','dispose','return_to_seller')),
  custody_scanned_at TIMESTAMPTZ,
  inspected_at       TIMESTAMPTZ,
  restocked_at       TIMESTAMPTZ,
  handled_by         UUID REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_logistics_return_cases_owner
  ON logistics_return_cases(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logistics_return_cases_status
  ON logistics_return_cases(status, created_at DESC);

CREATE TABLE IF NOT EXISTS logistics_recurring_routes (
  id                SERIAL PRIMARY KEY,
  owner_user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title             VARCHAR(240) NOT NULL,
  origin_label      VARCHAR(240) NOT NULL,
  destination_label VARCHAR(240) NOT NULL,
  cadence           VARCHAR(20) NOT NULL DEFAULT 'weekly'
    CHECK (cadence IN ('daily','weekly','biweekly','monthly')),
  weekday           SMALLINT CHECK (weekday IS NULL OR weekday BETWEEN 0 AND 6),
  window_start      TIME,
  window_end        TIME,
  vehicle_type      VARCHAR(30) NOT NULL DEFAULT 'moto'
    CHECK (vehicle_type IN ('moto','van','truck')),
  status            VARCHAR(20) NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','paused','archived')),
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (window_start IS NULL OR window_end IS NULL OR window_end > window_start)
);
CREATE INDEX IF NOT EXISTS idx_logistics_recurring_routes_owner
  ON logistics_recurring_routes(owner_user_id, status);

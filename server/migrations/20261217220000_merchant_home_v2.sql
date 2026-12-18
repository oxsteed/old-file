-- Merchant home v2 (D-2313): per-channel order pauses and exception
-- snoozes. Additive only; the legacy restaurant-wide pause flags
-- (is_accepting_orders_now, temporarily_closed_until, accepts_*_orders)
-- keep working and are folded into merchant-home truth by the service.
--
-- A pause row with location_id NULL is restaurant-wide; a row with a
-- location pauses only that store. Pauses always carry a reason and an
-- expiry (the service caps the duration); clearing stamps cleared_at
-- instead of deleting so the pause history stays auditable. The partial
-- unique index keeps at most one uncleared pause per
-- (restaurant, channel, store); the write path first stamps expired
-- rows cleared at their expiry so a fresh pause can take the slot.
--
-- Exception snoozes key on the stable exception key the merchant-home
-- service emits (kind:locationId|all|unassigned[:channel]). location_id
-- mirrors the key's store segment (NULL for restaurant-wide keys) so
-- store-scoped members can never snooze another store's exception.

CREATE TABLE IF NOT EXISTS restaurant_channel_pauses (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT REFERENCES restaurant_locations(id) ON DELETE CASCADE,
  channel VARCHAR(16) NOT NULL
    CHECK (channel IN ('online', 'in_store', 'marketplace')),
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  paused_until TIMESTAMPTZ NOT NULL,
  open_order_count INTEGER NOT NULL DEFAULT 0 CHECK (open_order_count >= 0),
  open_orders_acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  cleared_at TIMESTAMPTZ,
  cleared_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_channel_pauses_active
  ON restaurant_channel_pauses (restaurant_id, channel, COALESCE(location_id, 0))
  WHERE cleared_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_restaurant_channel_pauses_lookup
  ON restaurant_channel_pauses (restaurant_id, channel, paused_until)
  WHERE cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS restaurant_exception_snoozes (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT REFERENCES restaurant_locations(id) ON DELETE CASCADE,
  exception_key VARCHAR(160) NOT NULL
    CHECK (exception_key ~ '^[a-z][a-z0-9_]*:(all|unassigned|[0-9]+)(:[a-z_]+)?$'),
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 500),
  snoozed_until TIMESTAMPTZ NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  cleared_at TIMESTAMPTZ,
  cleared_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_restaurant_exception_snoozes_active
  ON restaurant_exception_snoozes (restaurant_id, exception_key)
  WHERE cleared_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_restaurant_exception_snoozes_lookup
  ON restaurant_exception_snoozes (restaurant_id, snoozed_until)
  WHERE cleared_at IS NULL;

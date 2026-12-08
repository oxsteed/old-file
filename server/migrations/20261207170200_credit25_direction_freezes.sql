-- Credit 25 slice B (D-1566): partial kill switches for OxSteed Credit.
-- Additive and idempotent.
--
-- #76 (D-1566): one open freeze per direction (money_in, cash_out).
CREATE TABLE IF NOT EXISTS oxsteed_credit_direction_freezes (
  id           BIGSERIAL PRIMARY KEY,
  direction    TEXT NOT NULL CHECK (direction IN ('money_in', 'cash_out')),
  reason       TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
  frozen_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  frozen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cleared_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  cleared_at   TIMESTAMPTZ,
  clear_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_direction_freeze_open
  ON oxsteed_credit_direction_freezes (direction) WHERE cleared_at IS NULL;

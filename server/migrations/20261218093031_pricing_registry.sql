BEGIN;

-- Pricing registry: one versioned, effective-dated, country/currency aware
-- pricing truth. Seed rows mirror server/pricing/pricingRegistry.js
-- SEED_RULES (rates actually in force in code). Legacy fee_config is left
-- untouched; its drifted seed values are not adopted as live rates here.
CREATE TABLE IF NOT EXISTS pricing_rules (
  id              BIGSERIAL PRIMARY KEY,
  channel         VARCHAR(64)  NOT NULL,
  persona         VARCHAR(32)  NOT NULL,
  tax_category    VARCHAR(32)  NOT NULL,
  stripe_tax_code VARCHAR(32)  NOT NULL,
  fee_type        VARCHAR(16)  NOT NULL CHECK (fee_type IN ('commission','flat','band')),
  rate_bps        INTEGER      CHECK (rate_bps IS NULL OR (rate_bps >= 0 AND rate_bps <= 10000)),
  max_rate_bps    INTEGER      CHECK (max_rate_bps IS NULL OR (max_rate_bps >= 0 AND max_rate_bps <= 10000)),
  flat_minor_usd  BIGINT       CHECK (flat_minor_usd IS NULL OR flat_minor_usd >= 0),
  min_minor_usd   BIGINT       CHECK (min_minor_usd IS NULL OR min_minor_usd >= 0),
  max_minor_usd   BIGINT       CHECK (max_minor_usd IS NULL OR max_minor_usd >= 0),
  payer           VARCHAR(16)  NOT NULL CHECK (payer IN ('customer','seller')),
  country         VARCHAR(2),
  currency        VARCHAR(3),
  invite_only     BOOLEAN      NOT NULL DEFAULT false,
  version         INTEGER      NOT NULL DEFAULT 1,
  status          VARCHAR(16)  NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft','active','superseded','rejected')),
  effective_from  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  effective_to    TIMESTAMPTZ,
  created_by      UUID         REFERENCES users(id) ON DELETE SET NULL,
  approved_by     UUID         REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
  CHECK (effective_to IS NULL OR effective_to > effective_from),
  CHECK (approved_by IS NULL OR created_by IS NULL OR approved_by <> created_by)
);
CREATE INDEX IF NOT EXISTS idx_pricing_rules_channel_status
  ON pricing_rules(channel, status, effective_from DESC);

-- Immutable quote snapshots attached to a booking, order, verification or
-- station transaction. In-flight work keeps its quoted price; completed
-- transactions are never repriced.
CREATE TABLE IF NOT EXISTS pricing_quotes (
  id              BIGSERIAL PRIMARY KEY,
  channel         VARCHAR(64)  NOT NULL,
  subject_type    VARCHAR(64),
  subject_id      VARCHAR(128),
  currency        VARCHAR(3)   NOT NULL,
  country         VARCHAR(2),
  amount_minor    BIGINT       NOT NULL CHECK (amount_minor >= 0),
  fee_minor       BIGINT       NOT NULL CHECK (fee_minor >= 0),
  customer_pays_minor BIGINT   NOT NULL CHECK (customer_pays_minor >= 0),
  seller_receives_minor BIGINT NOT NULL CHECK (seller_receives_minor >= 0),
  cashback_minor  BIGINT       NOT NULL DEFAULT 0 CHECK (cashback_minor >= 0),
  stripe_tax_code VARCHAR(32)  NOT NULL,
  rule_id         BIGINT       REFERENCES pricing_rules(id) ON DELETE SET NULL,
  rule_version    INTEGER      NOT NULL,
  quote           JSONB        NOT NULL,
  -- Historical creator id with no FK: ON DELETE SET NULL would UPDATE this
  -- table, which the immutability rule below blocks, breaking user deletion.
  created_by      UUID,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pricing_quotes_subject
  ON pricing_quotes(subject_type, subject_id);

DO $$ BEGIN
  CREATE RULE pricing_quotes_no_update AS ON UPDATE TO pricing_quotes DO INSTEAD NOTHING;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE RULE pricing_quotes_no_delete AS ON DELETE TO pricing_quotes DO INSTEAD NOTHING;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS pricing_rule_audit (
  id          BIGSERIAL PRIMARY KEY,
  rule_id     BIGINT REFERENCES pricing_rules(id) ON DELETE SET NULL,
  action      VARCHAR(32) NOT NULL,
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pricing_rule_audit_created
  ON pricing_rule_audit(created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pricing_rules_channel_version_scope
  ON pricing_rules(channel, version, COALESCE(country,''), COALESCE(currency,''));

INSERT INTO pricing_rules
  (channel, persona, tax_category, stripe_tax_code, fee_type, rate_bps,
   max_rate_bps, flat_minor_usd, min_minor_usd, max_minor_usd, payer,
   invite_only, version, status, effective_from)
VALUES
  ('job','helpers','service','txcd_20030000','commission',710,NULL,NULL,500,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('consulting_starter','businesses','service','txcd_20030000','commission',1800,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('consulting_pro','businesses','service','txcd_20030000','commission',1400,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('consulting_elite','businesses','service','txcd_20030000','commission',1000,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('consulting_broker','businesses','service','txcd_20030000','commission',2200,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('food','restaurants','food','txcd_40060003','commission',0,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('retail','retail','retail','txcd_99999999','commission',0,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('qr','businesses','service','txcd_20030000','commission',0,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('logistics','businesses','service','txcd_20030000','commission',0,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('verify_optional','verify','verify','txcd_10000000','flat',NULL,NULL,100,NULL,NULL,'customer',false,1,'active','2026-12-18T00:00:00Z'),
  ('verify_optional_credit','verify','verify','txcd_10000000','flat',NULL,NULL,90,NULL,NULL,'customer',false,1,'active','2026-12-18T00:00:00Z'),
  ('verify_first_required','verify','verify','txcd_10000000','flat',NULL,NULL,0,NULL,NULL,'customer',false,1,'active','2026-12-18T00:00:00Z'),
  ('station_cashout','stations','station','txcd_00000000','band',NULL,100,NULL,NULL,NULL,'customer',false,1,'active','2026-12-18T00:00:00Z'),
  ('featured_placement','businesses','featured','txcd_10701000','flat',NULL,NULL,NULL,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z'),
  ('pro_subscription','helpers','subscription','txcd_10000000','flat',NULL,NULL,1499,NULL,NULL,'seller',true,1,'active','2026-12-18T00:00:00Z'),
  ('templates','businesses','service','txcd_20030000','flat',NULL,NULL,0,NULL,NULL,'seller',false,1,'active','2026-12-18T00:00:00Z')
ON CONFLICT DO NOTHING;

COMMIT;

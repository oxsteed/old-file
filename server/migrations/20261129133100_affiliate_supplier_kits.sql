-- Group 15 Slice 6g (D-860): supplier-built skill kits.
--
-- The platform already has helper-side curated job kits
-- (job_kit_definitions, migration 662) whose templates are platform
-- curated and read-only. There is no supplier-built kit anywhere, so
-- 781-785 build one: a program-scoped, owner-built bundle of live
-- marketplace products, resolved against the catalog at read time.
--
-- A kit optionally names a skill (skills_lookup.id) — the "skill kit" —
-- validated when provided; the skill is an organizer label, not a gate.
-- Kit items reference products by UUID (suppliers pick from the
-- catalog). Prices are NEVER stored on kit rows: every read re-resolves
-- against marketplace_products, so a kit can never show a stale or
-- invented price (the job-kit iron rule, D-835's stored-lines rule).
CREATE TABLE IF NOT EXISTS affiliate_supplier_kits (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id),
  name VARCHAR(120) NOT NULL,
  description TEXT,
  skill_id BIGINT REFERENCES skills_lookup(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  fallback_label VARCHAR(80),
  fallback_program_id BIGINT REFERENCES affiliate_programs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_kits_program
  ON affiliate_supplier_kits (affiliate_program_id, status);

CREATE TABLE IF NOT EXISTS affiliate_supplier_kit_items (
  id BIGSERIAL PRIMARY KEY,
  kit_id BIGINT NOT NULL REFERENCES affiliate_supplier_kits(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES marketplace_products(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 999),
  sort_order INTEGER NOT NULL DEFAULT 0,
  notes VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (kit_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_kit_items_kit
  ON affiliate_supplier_kit_items (kit_id, sort_order);

-- 782 (D-861): a recorded substitution for one kit item. The
-- substitute inherits the kit item's quantity — there is no quantity
-- column here on purpose, so a substitution can never silently change
-- how many units the buyer gets. One active substitution per kit item
-- (partial unique index); superseding writes a new row and marks the
-- old one superseded, so the history stays readable.
CREATE TABLE IF NOT EXISTS affiliate_supplier_kit_substitutions (
  id BIGSERIAL PRIMARY KEY,
  kit_item_id BIGINT NOT NULL REFERENCES affiliate_supplier_kit_items(id) ON DELETE CASCADE,
  substitute_product_id UUID NOT NULL REFERENCES marketplace_products(id),
  reason VARCHAR(500) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'superseded')),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  superseded_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliate_supplier_kit_subs_one_active
  ON affiliate_supplier_kit_substitutions (kit_item_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_affiliate_supplier_kit_subs_item
  ON affiliate_supplier_kit_substitutions (kit_item_id, created_at DESC);

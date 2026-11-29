-- Group 15 Slice 6b (D-817..D-822): partner-managed referral links.
--
-- affiliate_referral_links: one managed link per row, owned by a program.
-- The link code is the `aff` query parameter on the signup URL; the label
-- is the campaign label (757) shown to the owner. Status is active or
-- archived (759); archiving never deletes the row so past attributions
-- stay auditable.
--
-- affiliate_referral_attributions: one row per signup that arrived through
-- a link (758/762). Status stays pending until the referral-outcomes slice
-- (761-765) converts it; this slice only records the signup, it never
-- moves money and the commission batch does not read this table yet.
--
-- pending_registrations.referral_link_code: carries the `aff` code through
-- the OTP signup flow, next to referral_ref. An unknown or archived code
-- is ignored at signup (D-822), never a 400: the base `ref` referral
-- still applies and signup must not be blocked by a stale link.
CREATE TABLE IF NOT EXISTS affiliate_referral_links (
  id BIGSERIAL PRIMARY KEY,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code VARCHAR(32) NOT NULL UNIQUE,
  label VARCHAR(80) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (affiliate_program_id, label)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_referral_links_program
  ON affiliate_referral_links(affiliate_program_id, status);

CREATE TABLE IF NOT EXISTS affiliate_referral_attributions (
  id BIGSERIAL PRIMARY KEY,
  referral_link_id BIGINT NOT NULL REFERENCES affiliate_referral_links(id) ON DELETE CASCADE,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  referrer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'reversed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (referred_user_id, referral_link_id)
);

CREATE INDEX IF NOT EXISTS idx_affiliate_referral_attr_link
  ON affiliate_referral_attributions(referral_link_id, status);

ALTER TABLE pending_registrations
  ADD COLUMN IF NOT EXISTS referral_link_code VARCHAR(32);

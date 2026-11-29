-- Group 15 Slice 6c (D-823..D-827): track referral attribution.
--
-- affiliate_referral_attributions gains the conversion/reversal
-- columns. A pending attribution converts (761) when the referred user
-- earns their first affiliate commission; the sweep in
-- affiliateReferralLinks.convertReferralAttributions (run by the nightly
-- commission batch) sets status='confirmed' with the earliest
-- non-void commission as first_commission_id. A reversal (764) is a
-- status, never a delete: reversed_at / reversal_reason / reversed_by
-- are the audit record, and the converted columns stay as history.
-- Nothing here moves money: conversion records that the referred helper
-- became an earning affiliate; the referrer earns nothing from the
-- referred helper's sales under any existing rule, and no referrer
-- commission is invented here. "Earned" in outcomes/summary is always
-- commissions earned BY referred helpers, never money owed to the owner.
--
-- affiliate_referral_correction_requests (763): an owner asks for a
-- correction to an attribution (reverse it, or reassign it to another
-- link in the same program). previous_link_id is stored at creation so
-- a reassign never silently rewrites history; an admin decides, and the
-- decision (decided_by/decided_at/decision_note) is recorded on the
-- request row in the same transaction as the change it applies.
ALTER TABLE affiliate_referral_attributions
  ADD COLUMN IF NOT EXISTS converted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS first_commission_id BIGINT REFERENCES affiliate_commissions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversal_reason VARCHAR(500),
  ADD COLUMN IF NOT EXISTS reversed_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_affiliate_referral_attr_referred
  ON affiliate_referral_attributions(referred_user_id, status);

CREATE TABLE IF NOT EXISTS affiliate_referral_correction_requests (
  id BIGSERIAL PRIMARY KEY,
  attribution_id BIGINT NOT NULL REFERENCES affiliate_referral_attributions(id) ON DELETE CASCADE,
  affiliate_program_id BIGINT NOT NULL REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  requested_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requested_action VARCHAR(20) NOT NULL CHECK (requested_action IN ('reverse', 'reassign')),
  target_link_id BIGINT REFERENCES affiliate_referral_links(id) ON DELETE SET NULL,
  previous_link_id BIGINT NOT NULL REFERENCES affiliate_referral_links(id) ON DELETE SET NULL,
  reason VARCHAR(500) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note VARCHAR(500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT affiliate_referral_correction_reassign_target
    CHECK ((requested_action = 'reassign') = (target_link_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_affiliate_referral_corr_attr
  ON affiliate_referral_correction_requests(attribution_id, status);
CREATE INDEX IF NOT EXISTS idx_affiliate_referral_corr_program
  ON affiliate_referral_correction_requests(affiliate_program_id, status);

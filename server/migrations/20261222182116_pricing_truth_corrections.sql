BEGIN;

-- Pricing-truth corrections with Emile's agreed launch numbers
-- (2026-12-22): jobs 7.1% with a $1 minimum capped at 15% of the job
-- amount for small jobs; QR 0% at launch as promised; logistics
-- disclosed 10% default; delivery 12% disclosed; consulting is the
-- consultant's actual assigned cut, fake plan tiers deleted;
-- food/retail 0. History is superseded, never edited.

UPDATE pricing_rules
   SET status = 'superseded', effective_to = now(), updated_at = now()
 WHERE channel IN ('job', 'logistics')
   AND status = 'active' AND country IS NULL AND currency IS NULL;

INSERT INTO pricing_rules
  (channel, persona, tax_category, stripe_tax_code, fee_type, rate_bps,
   max_rate_bps, flat_minor_usd, min_minor_usd, max_minor_usd, payer,
   invite_only, version, status, effective_from)
VALUES
  ('job','helpers','service','txcd_20030000','commission',710,1500,NULL,100,NULL,'seller',false,2,'active',now()),
  ('consulting','businesses','service','txcd_20030000','commission',2000,NULL,NULL,NULL,NULL,'seller',false,1,'active',now()),
  ('delivery','businesses','service','txcd_20030000','commission',1200,NULL,NULL,299,NULL,'customer',false,1,'active',now()),
  ('logistics','businesses','service','txcd_20030000','commission',1000,NULL,NULL,NULL,NULL,'customer',false,2,'active',now()),
  ('invoice','businesses','service','txcd_20030000','commission',0,NULL,NULL,NULL,NULL,'seller',false,1,'active',now()),
  ('pro_subscription_yearly','helpers','subscription','txcd_10000000','flat',NULL,NULL,7999,NULL,NULL,'seller',true,1,'active',now())
ON CONFLICT DO NOTHING;

-- Retired fake consulting plan tiers.
UPDATE pricing_rules
   SET status = 'superseded', effective_to = now(), updated_at = now()
 WHERE channel IN ('consulting_starter','consulting_pro','consulting_elite',
                   'consulting_broker')
   AND status = 'active';

COMMIT;

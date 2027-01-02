-- Planning-only proposal; neither an active tariff nor a seller liability.
-- The existing immutable maker/checker history and integer JSONB terms
-- guard remain authoritative. This additive check also fences direct SQL.
BEGIN;
ALTER TABLE pricing_operational_policies DROP CONSTRAINT pricing_operational_policies_policy_key_check;
ALTER TABLE pricing_operational_policies ADD CONSTRAINT pricing_operational_policies_policy_key_check
 CHECK(policy_key IN ('local_delivery','local_delivery_haiti','retail_shipping','retail_return_allocation','job_cancellation','qr_export','restaurant_reserve','retail_settlement'));
ALTER TABLE pricing_operational_policies ADD CONSTRAINT pricing_retail_settlement_planning_only CHECK(
 policy_key<>'retail_settlement' OR (
 status IN ('draft','reviewed') AND requested_effective_from IS NULL AND effective_from IS NULL AND effective_to IS NULL
 AND jsonb_typeof(terms)='object'
 AND terms ?& ARRAY['configured','feeBps','reserveBps','returnWindowHours','reserveHoldHours']
 AND (terms - ARRAY['configured','feeBps','reserveBps','returnWindowHours','reserveHoldHours'])='{}'::jsonb
 AND terms->'configured' IN ('0'::jsonb,'1'::jsonb)
 AND (terms->>'feeBps') ~ '^(0|[1-9][0-9]{0,4})$'
 AND (terms->>'reserveBps') ~ '^(0|[1-9][0-9]{0,4})$'
 AND (terms->>'returnWindowHours') ~ '^(0|[1-9][0-9]{0,3})$'
 AND (terms->>'reserveHoldHours') ~ '^(0|[1-9][0-9]{0,3})$'
 AND (terms->>'feeBps')::numeric BETWEEN 0 AND 10000 AND (terms->>'reserveBps')::numeric BETWEEN 0 AND 10000
 AND (terms->>'returnWindowHours')::numeric BETWEEN 0 AND 8760 AND (terms->>'reserveHoldHours')::numeric BETWEEN 0 AND 8760
 AND (terms->'configured'='1'::jsonb OR terms='{"configured":0,"feeBps":0,"reserveBps":0,"returnWindowHours":0,"reserveHoldHours":0}'::jsonb)
 AND (status='draft' OR terms->'configured'='1'::jsonb)
 ));
COMMIT;

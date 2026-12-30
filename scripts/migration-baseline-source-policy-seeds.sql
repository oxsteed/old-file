-- Exact historical source-policy metadata in synthetic fixture only.
-- Never export raw provider IDs, contact aliases, configuration values,
-- operational policy copy, or actual funding instructions.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
WITH source_rows(table_name,body,valid) AS (
 SELECT 'feature_flags',to_jsonb(t)-ARRAY['created_at','updated_at'],
 (updated_by IS NULL AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz AND updated_at>=created_at) FROM public.feature_flags t
 UNION ALL SELECT 'payment_country_policies',to_jsonb(t)-'updated_at',
 (updated_by IS NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.payment_country_policies t
 UNION ALL SELECT 'plans',to_jsonb(t)-ARRAY['created_at','updated_at'],
 (created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz AND updated_at>=created_at) FROM public.plans t
 UNION ALL SELECT 'platform_config',to_jsonb(t)-ARRAY['created_at','updated_at'],
 (updated_by IS NULL AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz AND updated_at>=created_at) FROM public.platform_config t
 UNION ALL SELECT 'platform_settings',to_jsonb(t)-'updated_at',
 (updated_by IS NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.platform_settings t
 -- The initial 16 source rules explicitly pin effective_from to the
 -- archived 2026-12-18 timestamp; preserve it exactly. Only the six
 -- correction rows' now()-generated effective_from may be clock-normalized.
 UNION ALL SELECT 'pricing_rules',
 (CASE WHEN (version=1 AND channel IN ('job','consulting_starter','consulting_pro','consulting_elite','consulting_broker','food','retail','qr','logistics','verify_optional','verify_optional_credit','verify_first_required','station_cashout','featured_placement','pro_subscription','templates')) THEN to_jsonb(t)-ARRAY['created_at','updated_at','effective_to'] ELSE to_jsonb(t)-ARRAY['created_at','updated_at','effective_from','effective_to'] END)
 ||jsonb_build_object('effectiveToPresent',effective_to IS NOT NULL,'effectiveFromSource',CASE WHEN (version=1 AND channel IN ('job','consulting_starter','consulting_pro','consulting_elite','consulting_broker','food','retail','qr','logistics','verify_optional','verify_optional_credit','verify_first_required','station_cashout','featured_placement','pro_subscription','templates')) THEN 'fixed-source' ELSE 'generated-source' END),
 (created_by IS NULL AND approved_by IS NULL AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz
  AND (CASE WHEN (version=1 AND channel IN ('job','consulting_starter','consulting_pro','consulting_elite','consulting_broker','food','retail','qr','logistics','verify_optional','verify_optional_credit','verify_first_required','station_cashout','featured_placement','pro_subscription','templates')) THEN effective_from='2026-12-18T00:00:00Z'::timestamptz ELSE effective_from>=:'fixture_start'::timestamptz AND effective_from<=:'fixture_end'::timestamptz END)
  AND (effective_to IS NULL OR (effective_to>effective_from AND effective_to<=:'fixture_end'::timestamptz))) FROM public.pricing_rules t
 UNION ALL SELECT 'oxsteed_funding_instructions',to_jsonb(t)-ARRAY['created_at','updated_at'],
 (created_by_user_id IS NULL AND qr_url IS NULL AND is_active IS TRUE AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.oxsteed_funding_instructions t
 UNION ALL SELECT 'verify_config',to_jsonb(t)-'updated_at',
 (updated_by IS NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.verify_config t
), evidence AS (
 SELECT table_name,count(*)::text AS rows,encode(sha256(convert_to(string_agg(body::text,E'\n' ORDER BY body::text COLLATE "C"),'UTF8')),'hex') AS sha256,bool_and(valid IS TRUE) AS sourceAndClockVerified FROM source_rows GROUP BY table_name
)
SELECT jsonb_build_object('tables',coalesce((SELECT jsonb_agg(jsonb_build_object('table',table_name,'rows',rows,'sha256',sha256,'sourceAndClockVerified',sourceAndClockVerified) ORDER BY table_name) FROM evidence),'[]'::jsonb),
 'fundingRowCount',(SELECT count(*) FROM public.oxsteed_funding_instructions),
 'fundingHasActiveSourceDefault',(SELECT coalesce(bool_or(is_active),FALSE) FROM public.oxsteed_funding_instructions),
 'ownerReviewedStaticLegacyFundingDefault',TRUE,'fundingOperationalApproval',FALSE,'providerMappingOperationalApproval',FALSE);
COMMIT;

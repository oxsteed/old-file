-- Synthetic-only second seed batch. Retain all fields including numeric IDs,
-- UUID actor/null state, policy flags and business values. Exclude only
-- individually reviewed generated timestamps, all constrained to actual
-- local fixture DB-clock replay bounds. No raw seed row export.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog;
WITH source_rows(table_name,body,valid) AS (
 SELECT 'credit_limit_reference_rates',to_jsonb(t)-'updated_at',((updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.credit_limit_reference_rates t
 UNION ALL
 SELECT 'credit_sanctions_list_sources',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.credit_sanctions_list_sources t
 UNION ALL
 SELECT 'customer360_queues',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.customer360_queues t
 UNION ALL
 SELECT 'logistics_lanes',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.logistics_lanes t
 UNION ALL
 SELECT 'fee_rules',to_jsonb(t)-'created_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz)) FROM public.fee_rules t
 UNION ALL
 SELECT 'logistics_parcel_config',to_jsonb(t)-'updated_at',((updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.logistics_parcel_config t
 UNION ALL
 SELECT 'markets',to_jsonb(t)-'launched_at'-'created_at'-'updated_at',((launched_at IS NOT NULL AND launched_at>=:'fixture_start'::timestamptz AND launched_at<=:'fixture_end'::timestamptz) AND (created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.markets t
 UNION ALL
 SELECT 'planned_need_templates',to_jsonb(t)-'created_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz)) FROM public.planned_need_templates t
 UNION ALL
 SELECT 'pricing_overrides',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.pricing_overrides t
 UNION ALL
 SELECT 'site_links',to_jsonb(t)-'updated_at',((updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.site_links t
 UNION ALL
 SELECT 'team_roles',to_jsonb(t)-'created_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz)) FROM public.team_roles t
 UNION ALL
 SELECT 'team_job_roles',to_jsonb(t)-'created_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz)) FROM public.team_job_roles t
 UNION ALL
 SELECT 'corporate_permissions',to_jsonb(t)-'created_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz)) FROM public.corporate_permissions t
 UNION ALL
 SELECT 'writing_assistant_settings',to_jsonb(t)-'updated_at',((updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.writing_assistant_settings t
 UNION ALL
 SELECT 'wholesale_listings',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.wholesale_listings t
 UNION ALL
 SELECT 'growth_programs',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.growth_programs t
 UNION ALL
 SELECT 'growth_grants',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.growth_grants t
 UNION ALL
 SELECT 'franchise_programs',to_jsonb(t)-'created_at'-'updated_at',((created_at IS NOT NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz) AND (updated_at IS NOT NULL AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)) FROM public.franchise_programs t
), evidence AS (
 SELECT table_name,count(*)::text AS rows,
 encode(sha256(convert_to(string_agg(body::text,E'\n' ORDER BY body::text COLLATE "C"),'UTF8')),'hex') AS sha256,
 bool_and(valid) AS generatedTimestampInLocalReplay FROM source_rows GROUP BY table_name
)
SELECT coalesce(jsonb_agg(jsonb_build_object('table',table_name,'rows',rows,'sha256',sha256,'generatedTimestampInLocalReplay',generatedTimestampInLocalReplay) ORDER BY table_name),'[]'::jsonb) FROM evidence;
COMMIT;

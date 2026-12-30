-- Synthetic fixture only. Explicit generated timestamp exclusion, with each
-- excluded value constrained to the exact local DB-clock replay interval.
-- All other fields (including nullable actors, policy flags and review state)
-- are compared via full-row JSON minus just the named generated timestamp.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog;
WITH source_rows(table_name, body, generated_at) AS (
 SELECT 'activity_tracking_rollout', to_jsonb(t)-'updated_at', updated_at FROM public.activity_tracking_rollout t
 UNION ALL SELECT 'country_access',to_jsonb(t)-'updated_at',updated_at FROM public.country_access t
 UNION ALL SELECT 'credit_business_holidays',to_jsonb(t)-'created_at',created_at FROM public.credit_business_holidays t
 UNION ALL SELECT 'currency_minor_units',to_jsonb(t)-'updated_at',updated_at FROM public.currency_minor_units t
), evidence AS (
 SELECT table_name, count(*)::text AS rows,
 encode(sha256(convert_to(string_agg(body::text,E'\n' ORDER BY body::text COLLATE "C"),'UTF8')),'hex') AS sha256,
 bool_and(generated_at IS NOT NULL AND generated_at>=:'fixture_start'::timestamptz AND generated_at<=:'fixture_end'::timestamptz) AS generatedTimestampInLocalReplay
 FROM source_rows GROUP BY table_name
)
SELECT coalesce(jsonb_agg(jsonb_build_object('table',table_name,'rows',rows,'sha256',sha256,'generatedTimestampInLocalReplay',generatedTimestampInLocalReplay) ORDER BY table_name),'[]'::jsonb) FROM evidence;
COMMIT;

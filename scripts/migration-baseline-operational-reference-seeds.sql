-- Synthetic source-defined reference metadata only; no raw contact, prose,
-- runbook text, audit contents, or operational state exported.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
WITH source_rows(table_name,body,valid) AS (
 SELECT 'support_employers',to_jsonb(t)-ARRAY['id','created_at','updated_at'],
 (kind='platform' AND business_id IS NULL AND helper_user_id IS NULL AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz)
 FROM public.support_employers t
 UNION ALL SELECT 'direct_service_profiles',to_jsonb(t)-ARRAY['created_at','updated_at'],
 (support_email IS NULL AND support_phone IS NULL AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.direct_service_profiles t
 UNION ALL SELECT 'direct_service_areas',to_jsonb(t)-ARRAY['created_at','updated_at'],
 (created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.direct_service_areas t
 UNION ALL SELECT 'schema_audit',to_jsonb(t)-'fixed_at',
 (verified IS FALSE AND fixed_at>=:'fixture_start'::timestamptz AND fixed_at<=:'fixture_end'::timestamptz) FROM public.schema_audit t
 UNION ALL SELECT 'ops_runbooks',to_jsonb(t)-'updated_at',
 (updated_by IS NULL AND version=1 AND updated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) FROM public.ops_runbooks t
 UNION ALL SELECT 'ops_runbook_versions',(to_jsonb(t)-ARRAY['recorded_at','snapshot'])||jsonb_build_object('snapshot',t.snapshot-'updated_at'),
 (t.snapshot=to_jsonb(r) AND t.version=r.version AND recorded_at>=:'fixture_start'::timestamptz AND recorded_at<=:'fixture_end'::timestamptz)
 FROM public.ops_runbook_versions t JOIN public.ops_runbooks r ON r.id=t.runbook_id
 UNION ALL SELECT 'mv_refresh_log',to_jsonb(t)-ARRAY['last_refreshed_at','next_refresh_at'],
 (refresh_duration_ms IS NULL AND next_refresh_at=last_refreshed_at+INTERVAL '1 hour' AND last_refreshed_at>=:'fixture_start'::timestamptz AND last_refreshed_at<=:'fixture_end'::timestamptz) FROM public.mv_refresh_log t
), evidence AS (
 SELECT table_name,count(*)::text AS rows,encode(sha256(convert_to(string_agg(body::text,E'\n' ORDER BY body::text COLLATE "C"),'UTF8')),'hex') AS sha256,bool_and(valid IS TRUE) AS sourceAndClockVerified FROM source_rows GROUP BY table_name
)
SELECT coalesce(jsonb_agg(jsonb_build_object('table',table_name,'rows',rows,'sha256',sha256,'sourceAndClockVerified',sourceAndClockVerified) ORDER BY table_name),'[]'::jsonb) FROM evidence;
COMMIT;

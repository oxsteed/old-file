-- Fresh synthetic fixture only, no raw row output. Physical table row
-- fingerprints include semantic seed candidates; generated metadata may
-- differ legitimately and still requires separately reviewed policy.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog;
SELECT format(
   'SELECT jsonb_build_object(''schema'',%L,''table'',%L,''rows'',count(*)::text,''sha256'',encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,E''\n'' ORDER BY to_jsonb(t)::text COLLATE "C"),''''),''UTF8'')),''hex'')) FROM ONLY %I.%I t HAVING count(*)>0;',
   n.nspname,c.relname,n.nspname,c.relname)
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relkind='r' AND n.nspname NOT IN ('pg_catalog','information_schema')
 AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
 -- The new journal is separately checked byte-for-byte and ACL-verified.
 AND n.nspname<>'oxsteed_baseline_control'
 AND c.relname<>'_migrations'
 ORDER BY n.nspname,c.relname
\gexec
COMMIT;

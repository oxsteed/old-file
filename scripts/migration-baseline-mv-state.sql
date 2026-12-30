-- Only synthetic materialized view population flag, row count and digest.
-- Unpopulated views cannot be queried; explicitly distinguish them.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog;
SELECT CASE WHEN c.relispopulated THEN format(
 'SELECT jsonb_build_object(''schema'',%L,''view'',%L,''populated'',true,''rows'',count(*)::text,''sha256'',encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,E''\n'' ORDER BY to_jsonb(t)::text COLLATE "C"),''''),''UTF8'')),''hex'')) FROM %I.%I t;',n.nspname,c.relname,n.nspname,c.relname)
 ELSE format('SELECT jsonb_build_object(''schema'',%L,''view'',%L,''populated'',false,''rows'',NULL,''sha256'',NULL);',n.nspname,c.relname) END
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='m'
ORDER BY n.nspname,c.relname
\gexec
COMMIT;

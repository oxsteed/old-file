-- Operator-only, one-shot PostgreSQL 15/16 repair. No automatic migration.
-- Supply -v apply=repair-quote-reference-created-index -v expected_rows=N.
\set ON_ERROR_STOP on
\set VERBOSITY terse
\if :{?apply}
\else
DO $$ BEGIN RAISE EXCEPTION 'explicit_repair_apply_required'; END $$;
\endif
SELECT :'apply' = 'repair-quote-reference-created-index' AS repair_apply \gset
\if :repair_apply
\else
DO $$ BEGIN RAISE EXCEPTION 'explicit_repair_apply_required'; END $$;
\endif
\if :{?expected_rows}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_rows_required'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';
SET LOCAL idle_in_transaction_session_timeout='30s';
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL timezone='UTC';
SET LOCAL enable_seqscan=on;
SET LOCAL enable_indexscan=off;
SET LOCAL enable_indexonlyscan=off;
SET LOCAL enable_bitmapscan=off;
LOCK TABLE public.quote_requests IN ACCESS EXCLUSIVE MODE;

CREATE TEMP TABLE quote_index_repair_expected ON COMMIT DROP AS
SELECT :'expected_rows'::bigint AS rows;
DO $$
BEGIN
  IF current_setting('server_version_num')::integer NOT BETWEEN 150000 AND 169999
    OR NOT EXISTS (SELECT 1 FROM pg_class t JOIN pg_namespace n ON n.oid=t.relnamespace
      WHERE t.oid='public.quote_requests'::regclass AND n.nspname='public' AND t.relkind='r'
        AND t.relpersistence='p' AND NOT t.relrowsecurity AND NOT t.relforcerowsecurity
        AND NOT EXISTS(SELECT 1 FROM pg_inherits h WHERE h.inhrelid=t.oid OR h.inhparent=t.oid))
    OR NOT EXISTS(SELECT 1 FROM pg_constraint p JOIN pg_attribute a
      ON a.attrelid=p.conrelid AND a.attname='id' AND a.atttypid='bigint'::regtype
        AND a.attnotnull AND NOT a.attisdropped
      WHERE p.conrelid='public.quote_requests'::regclass AND p.contype='p'
        AND p.convalidated AND p.conkey=ARRAY[a.attnum]::smallint[])
    OR to_regclass('public.idx_quote_requests_public_reference_created_repair') IS NOT NULL
    OR EXISTS(SELECT 1 FROM pg_event_trigger WHERE evtenabled<>'D')
    THEN RAISE EXCEPTION 'unexpected_quote_repair_catalog'; END IF;
  IF NOT EXISTS(SELECT 1 FROM quote_index_repair_expected WHERE rows BETWEEN 0 AND 10000)
    OR (SELECT count(*) FROM public.quote_requests)<>(SELECT rows FROM quote_index_repair_expected)
    THEN RAISE EXCEPTION 'quote_repair_row_count_mismatch'; END IF;
END $$;

-- Enforce the complete observed standalone index shape and exact dependency
-- footprint: the observed damaged index has no recorded outgoing edges;
-- allow that only on the old opclass. The new index must have exactly its
-- two automatic column dependencies. Neither may have dependents,
-- ownership/constraint, storage options, labels, comments or custom tablespace.
CREATE FUNCTION pg_temp.assert_quote_reference_index(target oid, expected_second text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE idx_oid oid; tab_oid oid; ref_att smallint; created_att smallint;
BEGIN
  SELECT i.indexrelid,i.indrelid,a.attnum,b.attnum INTO idx_oid,tab_oid,ref_att,created_att
  FROM pg_index i
  JOIN pg_class x ON x.oid=i.indexrelid
  JOIN pg_class t ON t.oid=i.indrelid
  JOIN pg_namespace nx ON nx.oid=x.relnamespace AND nx.nspname='public'
  JOIN pg_am am ON am.oid=x.relam AND am.amname='btree'
  JOIN pg_attribute a ON a.attrelid=t.oid AND a.attname='public_reference'
    AND a.atttypid='varchar'::regtype AND a.atttypmod=44 AND a.attnotnull AND NOT a.attisdropped
  JOIN pg_attribute b ON b.attrelid=t.oid AND b.attname='created_at'
    AND b.atttypid='timestamptz'::regtype AND b.attnotnull AND NOT b.attisdropped
  JOIN pg_opclass op0 ON op0.oid=i.indclass[0] AND op0.opcmethod=am.oid
    AND op0.opcnamespace='pg_catalog'::regnamespace AND op0.opcname='text_ops'
    AND op0.opcintype='text'::regtype AND op0.opcdefault
  JOIN pg_opclass op1 ON op1.oid=i.indclass[1] AND op1.opcmethod=am.oid
    AND op1.opcnamespace='pg_catalog'::regnamespace AND op1.opcname=expected_second
    AND op1.opcintype=CASE expected_second WHEN 'timestamp_ops' THEN 'timestamp'::regtype
      WHEN 'timestamptz_ops' THEN 'timestamptz'::regtype END AND op1.opcdefault
  WHERE x.oid=target AND t.oid='public.quote_requests'::regclass
    AND x.relkind='i' AND x.relpersistence='p' AND x.relowner=t.relowner
    AND x.reloptions IS NULL AND x.reltablespace=0 AND x.relacl IS NULL
    AND i.indnatts=2 AND i.indnkeyatts=2 AND i.indkey[0]=a.attnum AND i.indkey[1]=b.attnum
    AND i.indoption[0]=0 AND i.indoption[1]=3
    AND i.indcollation[0]=a.attcollation AND i.indcollation[1]=b.attcollation
    AND a.attcollation='pg_catalog.default'::regcollation AND b.attcollation=0
    AND NOT i.indisunique AND NOT i.indnullsnotdistinct AND NOT i.indisprimary
    AND NOT i.indisexclusion AND i.indimmediate AND NOT i.indisclustered
    AND NOT i.indisreplident AND NOT i.indcheckxmin
    AND i.indisvalid AND i.indisready AND i.indislive
    AND i.indpred IS NULL AND i.indexprs IS NULL;
  IF idx_oid IS NULL
    OR EXISTS(SELECT 1 FROM pg_constraint WHERE conindid=idx_oid)
    OR EXISTS(SELECT 1 FROM pg_depend WHERE refclassid='pg_class'::regclass AND refobjid=idx_oid)
    OR NOT (
      (expected_second='timestamp_ops' AND NOT EXISTS(SELECT 1 FROM pg_depend
        WHERE classid='pg_class'::regclass AND objid=idx_oid))
      OR ((SELECT count(*) FROM pg_depend WHERE classid='pg_class'::regclass AND objid=idx_oid)=2
        AND EXISTS(SELECT 1 FROM pg_depend WHERE classid='pg_class'::regclass AND objid=idx_oid
          AND objsubid=0 AND refclassid='pg_class'::regclass AND refobjid=tab_oid
          AND refobjsubid=ref_att AND deptype='a')
        AND EXISTS(SELECT 1 FROM pg_depend WHERE classid='pg_class'::regclass AND objid=idx_oid
          AND objsubid=0 AND refclassid='pg_class'::regclass AND refobjid=tab_oid
          AND refobjsubid=created_att AND deptype='a')))
    OR EXISTS(SELECT 1 FROM pg_shdepend WHERE classid='pg_class'::regclass AND objid=idx_oid
      AND dbid=(SELECT oid FROM pg_database WHERE datname=current_database()))
    OR EXISTS(SELECT 1 FROM pg_seclabel WHERE classoid='pg_class'::regclass AND objoid=idx_oid)
    OR obj_description(idx_oid,'pg_class') IS NOT NULL
    THEN RAISE EXCEPTION 'unexpected_quote_reference_index'; END IF;
END $$;

SELECT pg_temp.assert_quote_reference_index(to_regclass('public.idx_quote_requests_public_reference_created'),'timestamp_ops');

-- No row payload is duplicated or reported. Compare SHA-256 of each entire
-- row representation (all columns), physical tuple pointer and xmin under
-- an exclusive lock; no heap write/rewrite is authorized.
CREATE TEMP TABLE quote_index_repair_baseline ON COMMIT DROP AS
SELECT q.id,q.ctid::text AS tuple_id,q.xmin::text AS tuple_xmin,
  sha256(convert_to(row_to_json(q)::text,'UTF8')) AS digest
FROM public.quote_requests q;
DO $$
BEGIN
  IF (SELECT count(*) FROM quote_index_repair_baseline)<>(SELECT rows FROM quote_index_repair_expected)
    OR (SELECT count(DISTINCT id) FROM quote_index_repair_baseline)<>(SELECT rows FROM quote_index_repair_expected)
    THEN RAISE EXCEPTION 'quote_repair_invalid_baseline'; END IF;
END $$;

-- Build and verify first; replace only the known standalone index. REINDEX
-- cannot fix an incorrect catalog opclass, and is intentionally not used.
CREATE INDEX idx_quote_requests_public_reference_created_repair
  ON public.quote_requests USING btree(public_reference,created_at DESC);
SELECT pg_temp.assert_quote_reference_index('public.idx_quote_requests_public_reference_created_repair'::regclass,'timestamptz_ops');
DROP INDEX public.idx_quote_requests_public_reference_created RESTRICT;
ALTER INDEX public.idx_quote_requests_public_reference_created_repair RENAME TO idx_quote_requests_public_reference_created;
SELECT pg_temp.assert_quote_reference_index('public.idx_quote_requests_public_reference_created'::regclass,'timestamptz_ops');

DO $$
BEGIN
  IF (SELECT count(*) FROM public.quote_requests)<>(SELECT rows FROM quote_index_repair_expected)
    OR EXISTS(
      SELECT 1 FROM quote_index_repair_baseline o
      FULL JOIN (SELECT q.id,q.ctid::text AS tuple_id,q.xmin::text AS tuple_xmin,
        sha256(convert_to(row_to_json(q)::text,'UTF8')) AS digest FROM public.quote_requests q) n USING(id)
      WHERE o.id IS NULL OR n.id IS NULL OR o.tuple_id IS DISTINCT FROM n.tuple_id
        OR o.tuple_xmin IS DISTINCT FROM n.tuple_xmin OR o.digest IS DISTINCT FROM n.digest)
    OR to_regclass('public.idx_quote_requests_public_reference_created_repair') IS NOT NULL
    THEN RAISE EXCEPTION 'quote_repair_rows_changed'; END IF;
END $$;
DROP FUNCTION pg_temp.assert_quote_reference_index(oid,text);
SELECT json_build_object('rows_preserved',(SELECT rows FROM quote_index_repair_expected),
  'all_rows_unchanged',true,'index_valid_ready',true,'created_at_opclass','timestamptz_ops') AS repair_result \gset
COMMIT;
\echo :repair_result

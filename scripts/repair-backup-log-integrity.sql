-- Operator-only, one-shot repair of a specifically reviewed backup_log snapshot.
-- Supply -v apply=repair-backup-log -v expected_rows=N
-- -v expected_duplicate_groups=N -v expected_archived_rows=N.
-- See docs/backup-log-integrity-repair.md. Never invoked by app/migration runner.
\set ON_ERROR_STOP on
\set VERBOSITY terse
\if :{?apply}
\else
DO $$ BEGIN RAISE EXCEPTION 'explicit_repair_apply_required'; END $$;
\endif
SELECT :'apply' = 'repair-backup-log' AS repair_apply \gset
\if :repair_apply
\else
DO $$ BEGIN RAISE EXCEPTION 'explicit_repair_apply_required'; END $$;
\endif
\if :{?expected_rows}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif
\if :{?expected_duplicate_groups}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif
\if :{?expected_archived_rows}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL idle_in_transaction_session_timeout = '120s';
SET LOCAL search_path = pg_catalog, pg_temp;
-- Do not use the suspect index for evidence, duplicate discovery, or validation.
SET LOCAL enable_seqscan = on;
SET LOCAL enable_indexscan = off;
SET LOCAL enable_indexonlyscan = off;
SET LOCAL enable_bitmapscan = off;
LOCK TABLE public.backup_log IN ACCESS EXCLUSIVE MODE;

CREATE TEMP TABLE repair_expected ON COMMIT DROP AS
SELECT :'expected_rows'::bigint AS rows,
       :'expected_duplicate_groups'::bigint AS groups,
       :'expected_archived_rows'::bigint AS archived;
-- Verify this is the exact ordinary table, primary key and unique constraint
-- inspected by the operator. Never create a missing constraint or rewrite an
-- arbitrary index; a pre-index offline restore is a distinct procedure.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class t
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    WHERE t.oid = 'public.backup_log'::regclass AND ns.nspname = 'public'
      AND t.relkind = 'r' AND NOT t.relrowsecurity AND NOT t.relforcerowsecurity
      AND NOT EXISTS (SELECT 1 FROM pg_inherits h WHERE h.inhrelid=t.oid OR h.inhparent=t.oid)
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint c JOIN pg_attribute a
      ON a.attrelid=c.conrelid AND a.attname='id' AND NOT a.attisdropped
    WHERE c.conrelid='public.backup_log'::regclass AND c.contype='p'
      AND c.convalidated AND c.conkey=ARRAY[a.attnum]::smallint[]
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attname='backup_id'
       AND a.attnotnull AND NOT a.attisdropped
       AND a.atttypid='varchar'::regtype AND a.atttypmod=259
    JOIN pg_index i ON i.indexrelid=c.conindid AND i.indrelid=c.conrelid
    JOIN pg_class x ON x.oid=i.indexrelid
    JOIN pg_am am ON am.oid=x.relam AND am.amname='btree'
    WHERE c.conrelid='public.backup_log'::regclass
      AND c.conname='backup_log_backup_id_key' AND c.contype='u' AND c.convalidated
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.conindid=to_regclass('public.backup_log_backup_id_key')
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
      AND i.indnatts=1 AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum
      AND i.indpred IS NULL AND i.indexprs IS NULL
  ) OR EXISTS (
    SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid='public.backup_log'::regclass
  ) THEN RAISE EXCEPTION 'unexpected_backup_log_catalog'; END IF;
  -- The expected count bounds and lock are a safety fence, not recovery proof.
  IF EXISTS(SELECT 1 FROM repair_expected WHERE rows<=0 OR groups<0 OR archived<0
            OR groups>archived OR archived>rows OR groups+archived>rows) THEN
    RAISE EXCEPTION 'invalid_expected_counts';
  END IF;
END $$;

-- Snapshot ALL existing fields, including any future/additional columns.
-- Original evidence never leaves PostgreSQL or appears in the report.
CREATE TEMP TABLE repair_baseline ON COMMIT DROP AS
SELECT b.id, to_jsonb(b) AS original_row FROM public.backup_log b;
CREATE TEMP TABLE repair_plan ON COMMIT DROP AS
WITH ranked AS (
  SELECT b.id,b.backup_id,b.details,
         row_number() OVER(PARTITION BY b.backup_id ORDER BY b.created_at DESC NULLS LAST,b.id DESC) AS rank
  FROM public.backup_log b
)
SELECT id, backup_id, details, backup_id || ':legacy:' || id::text AS proposed_key
FROM ranked WHERE rank>1;

DO $$
DECLARE actual_rows bigint; actual_groups bigint; actual_archived bigint; changed bigint;
BEGIN
  SELECT count(*) INTO actual_rows FROM repair_baseline;
  SELECT count(*),count(DISTINCT backup_id) INTO actual_archived,actual_groups FROM repair_plan;
  IF NOT EXISTS (
    SELECT 1 FROM repair_expected e
     WHERE e.rows=actual_rows AND e.groups=actual_groups AND e.archived=actual_archived
  ) OR (SELECT count(DISTINCT id) FROM repair_baseline)<>actual_rows THEN
    RAISE EXCEPTION 'repair_plan_counts_differ';
  END IF;
  IF EXISTS(
    SELECT 1 FROM public.backup_log GROUP BY backup_id
      HAVING count(*)>1 AND (count(DISTINCT success)>1 OR count(DISTINCT test_result)>1)
  ) THEN RAISE EXCEPTION 'repair_conflicting_outcome'; END IF;
  IF EXISTS(
    SELECT 1 FROM repair_plan WHERE char_length(proposed_key)>255 OR details IS NULL
       OR jsonb_typeof(details)<>'object' OR details ? 'legacyBackupId' OR backup_id LIKE '%:legacy:%'
  ) THEN RAISE EXCEPTION 'repair_plan_invalid'; END IF;
  IF EXISTS(SELECT 1 FROM repair_plan p JOIN public.backup_log b ON b.backup_id=p.proposed_key)
     OR (SELECT count(DISTINCT proposed_key) FROM repair_plan)<>actual_archived THEN
    RAISE EXCEPTION 'repair_plan_collision';
  END IF;

  -- Same archival key and marker as backupMonitor._upsert. This is not a
  -- destructive deduplication: every row and untouched field must survive.
  UPDATE public.backup_log b
     SET backup_id=p.proposed_key, details=p.details || jsonb_build_object('legacyBackupId',p.backup_id)
    FROM repair_plan p,repair_baseline o
   WHERE b.id=p.id AND o.id=p.id AND to_jsonb(b)=o.original_row;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>actual_archived OR (SELECT count(*) FROM public.backup_log)<>actual_rows THEN
    RAISE EXCEPTION 'repair_count_changed';
  END IF;
END $$;

-- The observed catalog can claim uniqueness while heap rows disagree.
-- Rebuild only the precisely validated index, within the same transaction.
REINDEX INDEX public.backup_log_backup_id_key;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.backup_log)<>(SELECT rows FROM repair_expected)
    OR EXISTS(SELECT 1 FROM public.backup_log GROUP BY backup_id HAVING count(*)>1)
    OR EXISTS(
      SELECT 1 FROM repair_baseline o
      LEFT JOIN repair_plan p ON p.id=o.id
      LEFT JOIN public.backup_log b ON b.id=o.id
      WHERE b.id IS NULL OR to_jsonb(b) IS DISTINCT FROM
        CASE WHEN p.id IS NULL THEN o.original_row
          ELSE o.original_row || jsonb_build_object(
           'backup_id', p.proposed_key, 'details', p.details || jsonb_build_object('legacyBackupId',p.backup_id))
        END
    ) OR EXISTS(
      SELECT 1 FROM (SELECT DISTINCT backup_id FROM repair_plan) p
      LEFT JOIN public.backup_log b ON b.backup_id=p.backup_id
      GROUP BY p.backup_id HAVING count(b.id)<>1
    ) THEN RAISE EXCEPTION 'repair_evidence_changed'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_index i ON i.indexrelid=c.conindid AND i.indrelid=c.conrelid
    WHERE c.conrelid='public.backup_log'::regclass
      AND c.conname='backup_log_backup_id_key' AND c.contype='u' AND c.convalidated
      AND c.conindid=to_regclass('public.backup_log_backup_id_key')
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
  ) THEN RAISE EXCEPTION 'repair_index_invalid'; END IF;
END $$;

-- Report only counts; emit only AFTER a successful commit.
SELECT json_build_object('rows_preserved',(SELECT rows FROM repair_expected),
  'archived_rows',(SELECT archived FROM repair_expected),
  'duplicate_groups',(SELECT groups FROM repair_expected),
  'remaining_duplicate_groups',0,
  'preserved_all_evidence',true,'unique_index_valid_ready',true) AS repair_result \gset
COMMIT;
\echo :repair_result

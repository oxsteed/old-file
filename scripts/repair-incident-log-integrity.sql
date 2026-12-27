-- Operator-only one-shot alias repair, never called by deployment or startup.
-- Runtime alias compatibility must be deployed before repair. See runbook.
\set ON_ERROR_STOP on
\set VERBOSITY terse
\if :{?apply}
\else
DO $$ BEGIN RAISE EXCEPTION 'explicit_incident_integrity_apply_required'; END $$;
\endif
SELECT :'apply' = 'repair-incident-integrity' AS repair_apply \gset
\if :repair_apply
\else
DO $$ BEGIN RAISE EXCEPTION 'explicit_incident_integrity_apply_required'; END $$;
\endif
\if :{?expected_rows}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif
\if :{?expected_duplicate_groups}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif
\if :{?expected_alias_rows}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif
\if :{?expected_conflict_groups}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif
\if :{?expected_notes}
\else
DO $$ BEGIN RAISE EXCEPTION 'expected_counts_required'; END $$;
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
SET LOCAL idle_in_transaction_session_timeout = '120s';
SET LOCAL search_path = pg_catalog, pg_temp;
SET LOCAL enable_seqscan = on;
SET LOCAL enable_indexscan = off;
SET LOCAL enable_indexonlyscan = off;
SET LOCAL enable_bitmapscan = off;
LOCK TABLE public.incident_log, public.incident_notes IN ACCESS EXCLUSIVE MODE;

CREATE TEMP TABLE repair_expected ON COMMIT DROP AS
SELECT :'expected_rows'::bigint AS rows,
       :'expected_duplicate_groups'::bigint AS groups,
       :'expected_alias_rows'::bigint AS aliases,
       :'expected_conflict_groups'::bigint AS conflicts,
       :'expected_notes'::bigint AS notes;
-- Only the exact already-existing migration 412 partial unique index and
-- migration 713 note FK are authorized. No index/constraint creation or drop.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_class t
      WHERE t.oid IN('public.incident_log'::regclass,'public.incident_notes'::regclass)
        AND t.relkind='r' AND NOT t.relrowsecurity AND NOT t.relforcerowsecurity
        AND NOT EXISTS(SELECT 1 FROM pg_inherits h WHERE h.inhrelid=t.oid OR h.inhparent=t.oid))<>2
     OR (SELECT count(*) FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attname='id' AND NOT a.attisdropped
       WHERE c.conrelid IN('public.incident_log'::regclass,'public.incident_notes'::regclass)
         AND c.contype='p' AND c.convalidated AND c.conkey=ARRAY[a.attnum]::smallint[])<>2
     OR NOT EXISTS (
       SELECT 1 FROM pg_index i
       JOIN pg_class x ON x.oid=i.indexrelid
       JOIN pg_am am ON am.oid=x.relam AND am.amname='btree'
       JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attname='dedupe_key'
          AND a.atttypid='varchar'::regtype AND a.atttypmod=132 AND NOT a.attisdropped
       WHERE i.indrelid='public.incident_log'::regclass
         AND i.indexrelid=to_regclass('public.idx_incident_log_open_dedupe')
         AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
         AND i.indnatts=1 AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum
         AND i.indexprs IS NULL
         AND pg_get_expr(i.indpred,i.indrelid)='((resolved_at IS NULL) AND (dedupe_key IS NOT NULL))'
     ) OR NOT EXISTS(
       SELECT 1 FROM pg_attribute WHERE attrelid='public.incident_log'::regclass
         AND attname='last_seen_at' AND attnotnull AND NOT attisdropped
     ) OR (SELECT count(*) FROM pg_constraint
       WHERE contype='f' AND confrelid='public.incident_log'::regclass)<>1
     OR NOT EXISTS(
       SELECT 1 FROM pg_constraint c
       JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attname='incident_id' AND NOT a.attisdropped
       JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attname='id' AND NOT b.attisdropped
       WHERE c.contype='f' AND c.convalidated AND c.confdeltype='c'
         AND c.conrelid='public.incident_notes'::regclass
         AND c.confrelid='public.incident_log'::regclass
         AND c.conkey=ARRAY[a.attnum]::smallint[] AND c.confkey=ARRAY[b.attnum]::smallint[]
     ) THEN RAISE EXCEPTION 'unexpected_incident_catalog'; END IF;
  IF EXISTS(SELECT 1 FROM repair_expected WHERE rows<=0 OR groups<=0 OR aliases<groups
            OR groups+aliases>rows OR conflicts<0 OR conflicts>groups OR notes<0) THEN
    RAISE EXCEPTION 'invalid_expected_counts';
  END IF;
END $$;

-- Compare every column on every incident and note, not a selected projection.
CREATE TEMP TABLE repair_baseline ON COMMIT DROP AS
SELECT i.id,to_jsonb(i) AS original_row FROM public.incident_log i;
CREATE TEMP TABLE repair_notes ON COMMIT DROP AS
SELECT n.id,to_jsonb(n) AS original_row FROM public.incident_notes n;
CREATE TEMP TABLE repair_plan ON COMMIT DROP AS
WITH ranked AS (
 SELECT i.id,i.dedupe_key,i.details,
        first_value(i.id) OVER originally_open AS canonical_id,
        row_number() OVER originally_open AS rank
   FROM public.incident_log i
  WHERE i.resolved_at IS NULL AND i.dedupe_key IS NOT NULL
 WINDOW originally_open AS(PARTITION BY i.dedupe_key ORDER BY i.last_seen_at DESC,i.id DESC)
)
SELECT id,dedupe_key,details,canonical_id,
       'integrity-duplicate:' || id::text AS proposed_key,
       jsonb_build_object('version',1,'originalDedupeKey',dedupe_key,
         'canonicalIncidentId',canonical_id::text,'aliasIncidentId',id::text) AS marker
  FROM ranked WHERE rank>1;

DO $$
DECLARE actual_rows bigint; actual_groups bigint; actual_aliases bigint; actual_conflicts bigint;
        actual_notes bigint; changed bigint;
BEGIN
  SELECT count(*) INTO actual_rows FROM repair_baseline;
  SELECT count(*) INTO actual_notes FROM repair_notes;
  SELECT count(*),count(DISTINCT dedupe_key) INTO actual_aliases,actual_groups FROM repair_plan;
  SELECT count(*) INTO actual_conflicts FROM (
    SELECT dedupe_key FROM public.incident_log
     WHERE resolved_at IS NULL AND dedupe_key IS NOT NULL
     GROUP BY dedupe_key HAVING count(*)>1 AND count(DISTINCT (message,details))>1
  ) groups_with_conflicting_content;
  IF NOT EXISTS(SELECT 1 FROM repair_expected e WHERE e.rows=actual_rows AND e.notes=actual_notes
    AND e.groups=actual_groups AND e.aliases=actual_aliases AND e.conflicts=actual_conflicts)
     OR (SELECT count(DISTINCT id) FROM repair_baseline)<>actual_rows
     OR (SELECT count(DISTINCT id) FROM repair_notes)<>actual_notes THEN
    RAISE EXCEPTION 'repair_plan_counts_differ';
  END IF;
  IF EXISTS(SELECT 1 FROM public.incident_log WHERE resolved_at IS NULL AND dedupe_key IS NOT NULL
     GROUP BY dedupe_key HAVING count(*)>1 AND (count(DISTINCT type)>1 OR count(DISTINCT severity)>1))
  THEN RAISE EXCEPTION 'repair_conflicting_type_or_severity'; END IF;
  -- Never overwrite metadata or an existing alias, including a historical
  -- closed row. This is a single inspected repair, not an alias-chain writer.
  IF EXISTS(SELECT 1 FROM repair_plan p JOIN public.incident_log i ON i.dedupe_key=p.proposed_key)
     OR (SELECT count(DISTINCT proposed_key) FROM repair_plan)<>actual_aliases
  THEN RAISE EXCEPTION 'repair_alias_collision'; END IF;
  IF EXISTS(SELECT 1 FROM repair_plan WHERE details IS NULL OR jsonb_typeof(details)<>'object'
         OR dedupe_key='' OR dedupe_key<>btrim(dedupe_key)
         OR char_length(proposed_key)>128 OR id<=0 OR canonical_id<=0 OR canonical_id=id)
     OR EXISTS(SELECT 1 FROM public.incident_log
           WHERE dedupe_key LIKE 'integrity-duplicate:%' OR details ? 'integrityDuplicate')
  THEN RAISE EXCEPTION 'repair_reserved_or_invalid_metadata'; END IF;

  -- Alias row identity + original key + canonical ID are durable, but no
  -- closure, acknowledgement, note, occurrence, lease or count is fabricated.
  UPDATE public.incident_log i
     SET dedupe_key=p.proposed_key,details=p.details||jsonb_build_object('integrityDuplicate',p.marker)
    FROM repair_plan p,repair_baseline b
   WHERE i.id=p.id AND b.id=p.id AND to_jsonb(i)=b.original_row;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>actual_aliases OR (SELECT count(*) FROM public.incident_log)<>actual_rows
     OR (SELECT count(*) FROM public.incident_notes)<>actual_notes THEN
    RAISE EXCEPTION 'repair_count_changed';
  END IF;
END $$;

REINDEX INDEX public.idx_incident_log_open_dedupe;

DO $$
BEGIN
  IF (SELECT count(*) FROM public.incident_log)<>(SELECT rows FROM repair_expected)
     OR (SELECT count(*) FROM public.incident_notes)<>(SELECT notes FROM repair_expected)
     OR EXISTS(SELECT 1 FROM public.incident_log WHERE resolved_at IS NULL AND dedupe_key IS NOT NULL
          GROUP BY dedupe_key HAVING count(*)>1)
     OR EXISTS(
       SELECT 1 FROM repair_baseline b LEFT JOIN repair_plan p ON p.id=b.id
         LEFT JOIN public.incident_log i ON i.id=b.id
        WHERE i.id IS NULL OR to_jsonb(i) IS DISTINCT FROM
          CASE WHEN p.id IS NULL THEN b.original_row
          ELSE b.original_row||jsonb_build_object('dedupe_key',p.proposed_key,
            'details',p.details||jsonb_build_object('integrityDuplicate',p.marker)) END
     )
     OR EXISTS(
       SELECT 1 FROM repair_notes b LEFT JOIN public.incident_notes n ON n.id=b.id
       WHERE n.id IS NULL OR to_jsonb(n) IS DISTINCT FROM b.original_row
     )
     OR EXISTS(
       SELECT 1 FROM repair_plan p LEFT JOIN public.incident_log c
         ON c.id=p.canonical_id AND c.dedupe_key=p.dedupe_key AND c.resolved_at IS NULL
       WHERE c.id IS NULL
     )
  THEN RAISE EXCEPTION 'repair_evidence_changed'; END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.incident_log'::regclass
     AND i.indexrelid=to_regclass('public.idx_incident_log_open_dedupe')
     AND i.indisunique AND i.indisvalid AND i.indisready AND i.indislive
     AND pg_get_expr(i.indpred,i.indrelid)='((resolved_at IS NULL) AND (dedupe_key IS NOT NULL))')
  THEN RAISE EXCEPTION 'repair_index_invalid'; END IF;
END $$;

SELECT json_build_object('rows_preserved',(SELECT rows FROM repair_expected),
  'notes_preserved',(SELECT notes FROM repair_expected),'aliased_rows',(SELECT aliases FROM repair_expected),
  'duplicate_groups',(SELECT groups FROM repair_expected),'content_conflict_groups',(SELECT conflicts FROM repair_expected),
  'remaining_duplicate_open_groups',0,
  'preserved_all_evidence',true,'unique_index_valid_ready',true) AS repair_result \gset
COMMIT;
\echo :repair_result

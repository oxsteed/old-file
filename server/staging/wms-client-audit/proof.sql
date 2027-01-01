-- Detached W15 proof, NOT an application migration, role or grant.
CREATE SCHEMA wms_client_audit_stage;
REVOKE ALL ON SCHEMA wms_client_audit_stage FROM PUBLIC;
-- Existing client portal ownership is necessary but not sufficient. A
-- separate explicit export grant defaults to denied and follows revocation
-- of the canonical custody/user portal grant.
CREATE TABLE wms_client_audit_stage.grants(
 custody_id uuid NOT NULL,user_id uuid NOT NULL,can_export boolean NOT NULL DEFAULT false,
 PRIMARY KEY(custody_id,user_id),
 FOREIGN KEY(custody_id,user_id) REFERENCES public.wms_portal_grants(custody_id,user_id) ON DELETE CASCADE);
CREATE FUNCTION wms_client_audit_stage.guard() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF current_database()<>'wms_audit_fixture' OR inet_server_addr() IS NOT NULL
   OR session_user<>'wms_audit_fixture_reader'
   OR current_setting('transaction_isolation')<>'repeatable read'
   OR current_setting('transaction_read_only')<>'on'
 THEN RAISE EXCEPTION 'audit proof scope refused' USING ERRCODE='42501'; END IF;
END $$;
-- Internal helper: actor and country come from trusted authenticated route
-- context, not request body or arbitrary tenant/facility parameters.
CREATE FUNCTION wms_client_audit_stage.scope(actor uuid,region text,site uuid)
RETURNS public.wms_custodies LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.wms_custodies%ROWTYPE;
BEGIN
 PERFORM wms_client_audit_stage.guard();
 IF actor IS NULL OR site IS NULL OR region IS NULL OR region !~ '^[A-Z]{2}$' THEN
  RAISE EXCEPTION 'audit proof scope refused' USING ERRCODE='42501'; END IF;
 SELECT custody.* INTO c FROM public.wms_custodies custody
 JOIN public.wms_merchant_scopes m ON m.id=custody.id AND m.tenant_id=custody.tenant_id
   AND m.client_id=custody.client_id AND m.warehouse_id=custody.warehouse_id
 JOIN public.wms_portal_grants portal ON portal.custody_id=m.id AND portal.user_id=m.owner_id
 JOIN public.users u ON u.id=portal.user_id AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))=m.country
 JOIN wms_client_audit_stage.grants g ON g.custody_id=portal.custody_id AND g.user_id=portal.user_id
 WHERE custody.id=site AND custody.active AND m.owner_id=actor AND m.country=region AND g.can_export;
 IF NOT FOUND THEN RAISE EXCEPTION 'audit proof scope refused' USING ERRCODE='42501'; END IF;
 RETURN c;
END $$;
CREATE FUNCTION wms_client_audit_stage.check_access(actor uuid,region text,site uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM wms_client_audit_stage.scope(actor,region,site);
 RETURN true;
END $$;
-- Only retained physical movement rows. Non-movement operational commands,
-- billing, settlement, staffing, free-form event reasons are not exported.
CREATE FUNCTION wms_client_audit_stage.export(actor uuid,region text,site uuid,from_day date,until_day date)
RETURNS TABLE(event_id uuid,line_id uuid,sku_id uuid,kind text,occurred_utc text,book_delta text,reserve_delta text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE c public.wms_custodies%ROWTYPE; start_at timestamptz; end_at timestamptz; n bigint; heads bigint;
BEGIN
 c:=wms_client_audit_stage.scope(actor,region,site);
 IF from_day IS NULL OR until_day IS NULL OR NOT isfinite(from_day) OR NOT isfinite(until_day)
  OR from_day>=until_day OR until_day-from_day>31 OR until_day>(clock_timestamp() AT TIME ZONE 'UTC')::date
 THEN RAISE EXCEPTION 'audit proof period refused' USING ERRCODE='22023'; END IF;
 start_at:=from_day::timestamp AT TIME ZONE 'UTC';end_at:=until_day::timestamp AT TIME ZONE 'UTC';
 -- Bound by row cardinality; no silent truncation or arbitrary cursor.
 SELECT count(*) INTO heads FROM (SELECT m.id FROM public.wms_movements m JOIN public.wms_operations o ON o.id=m.id
  WHERE m.custody_id=site AND o.created_at>=start_at AND o.created_at<end_at LIMIT 2001) h;
 SELECT count(*) INTO n FROM (SELECT l.id FROM public.wms_inventory_ledger l
  WHERE l.custody_id=site AND l.created_at>=start_at AND l.created_at<end_at LIMIT 2001) r;
 IF n>2000 OR heads>2000 THEN RAISE EXCEPTION 'audit proof cohort too large' USING ERRCODE='22023'; END IF;
 -- Refuse missing projection, duplicate event-line rows and mismatched
 -- canonical retained immutable custody/facility lineage (never filter a
 -- malformed row out silently and claim the export complete).
 IF EXISTS(SELECT 1 FROM public.wms_movements m JOIN public.wms_operations o ON o.id=m.id
   WHERE m.custody_id=site AND o.created_at>=start_at AND o.created_at<end_at
    AND (o.custody_id<>site OR o.kind<>m.kind OR NOT EXISTS(
      SELECT 1 FROM public.wms_inventory_ledger l WHERE l.id=m.id AND l.custody_id=site AND l.created_at=o.created_at)))
 OR EXISTS(SELECT 1 FROM public.wms_inventory_ledger l
   LEFT JOIN public.wms_movements m ON m.id=l.id AND m.custody_id=site AND m.lpn_id=l.lpn_id AND m.kind=l.kind
   LEFT JOIN public.wms_operations o ON o.id=l.id AND o.custody_id=site AND o.kind=l.kind AND o.created_at=l.created_at
   LEFT JOIN public.wms_receipt_lines r ON r.id=l.line_id AND r.custody_id=site AND r.lpn_id=l.lpn_id AND r.sku_id=l.sku_id
     AND r.tenant_id=c.tenant_id AND r.client_id=c.client_id AND r.warehouse_id=c.warehouse_id
   LEFT JOIN public.hub_quality_disposition_lines disposition ON disposition.operation_id=m.id AND disposition.line_id=r.id
    AND disposition.custody_id=site AND disposition.lpn_id=r.lpn_id
   WHERE l.custody_id=site AND l.created_at>=start_at AND l.created_at<end_at
    AND (m.id IS NULL OR o.id IS NULL OR r.id IS NULL OR l.book_delta IS NULL OR l.reserve_delta IS NULL
      OR l.reserve_delta IS DISTINCT FROM m.reserve_delta
      OR l.book_delta IS DISTINCT FROM CASE WHEN m.kind IN ('receive','assembly_output') THEN r.book_delta
        WHEN m.kind='ship' THEN -m.ship_units WHEN m.kind='assembly_issue' THEN -m.assembly_units
        WHEN m.kind='assembly_qa_dispose' THEN -coalesce(disposition.units,0) ELSE coalesce(m.adjustment_delta,0) END
      OR l.kind NOT IN('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage',
       'assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework')))
 OR EXISTS(SELECT 1 FROM public.wms_inventory_ledger l
   WHERE l.custody_id=site AND l.created_at>=start_at AND l.created_at<end_at GROUP BY l.id,l.line_id HAVING count(*)<>1)
 OR EXISTS(SELECT 1 FROM public.wms_movements m JOIN public.wms_operations o ON o.id=m.id
  JOIN public.wms_receipt_lines r ON r.lpn_id=m.lpn_id AND r.custody_id=m.custody_id
   AND (coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id) IS NULL
     OR coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id)=r.id)
  WHERE m.custody_id=site AND o.created_at>=start_at AND o.created_at<end_at
   AND NOT EXISTS(SELECT 1 FROM public.wms_inventory_ledger l WHERE l.id=m.id AND l.line_id=r.id
      AND l.custody_id=site AND l.created_at=o.created_at))
 OR EXISTS(SELECT 1 FROM public.wms_inventory_ledger l JOIN public.wms_movements m ON m.id=l.id
  WHERE l.custody_id=site AND l.created_at>=start_at AND l.created_at<end_at
   AND coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id) IS NOT NULL
   AND coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id)<>l.line_id)
 THEN RAISE EXCEPTION 'audit retained evidence refused' USING ERRCODE='23514'; END IF;
 RETURN QUERY SELECT l.id,l.line_id,l.sku_id,l.kind,to_char(l.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  l.book_delta::text,l.reserve_delta::text FROM public.wms_inventory_ledger l
 WHERE l.custody_id=site AND l.created_at>=start_at AND l.created_at<end_at ORDER BY l.created_at,l.id,l.line_id;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA wms_client_audit_stage FROM PUBLIC;
-- One synthetic restricted application LOGIN, not a tenant's SQL credential.
GRANT USAGE ON SCHEMA wms_client_audit_stage TO wms_audit_fixture_reader;
GRANT EXECUTE ON FUNCTION wms_client_audit_stage.check_access(uuid,text,uuid),
 wms_client_audit_stage.export(uuid,text,uuid,date,date) TO wms_audit_fixture_reader;

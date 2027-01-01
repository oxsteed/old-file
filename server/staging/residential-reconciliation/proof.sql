CREATE FUNCTION r02.reconcile(p_lease uuid,p_period uuid,p_as_of date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,r02 AS $$
DECLARE s r02.scope; p r02.period; c r02.charge_evidence; m r02.meter_evidence;
 n numeric; rent numeric:=0; util numeric:=0; matched numeric:=0; outstanding numeric:=0;
 unknown integer:=0; disputed integer:=0; lines integer:=0;
BEGIN
 IF current_database()<>'residential_reconciliation_fixture' OR inet_server_addr() IS NOT NULL
 OR current_setting('transaction_read_only')<>'on'
 THEN RAISE EXCEPTION 'read-only fixture only' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM r02.scope WHERE lease_id=p_lease AND reader=session_user AND retained;
 IF NOT FOUND THEN RAISE EXCEPTION 'scope refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM r02.period WHERE id=p_period AND lease_id=s.lease_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'scope refused' USING ERRCODE='42501'; END IF;
 IF NOT p.sealed OR p.starts<s.lease_start OR p.ends>s.lease_end OR p_as_of IS NULL
 OR p_as_of<p.ends OR EXISTS(SELECT FROM r02.period q WHERE q.lease_id=s.lease_id AND q.id<>p.id AND q.starts<p.ends AND q.ends>p.starts)
 THEN RAISE EXCEPTION 'period uncertain' USING ERRCODE='23514'; END IF;
 FOR c IN SELECT * FROM r02.charge_evidence WHERE period_id=p.id ORDER BY id LOOP
  lines:=lines+1;
  IF c.lease_id<>s.lease_id OR c.resident<>s.resident OR c.facility<>s.facility OR c.currency<>s.currency OR c.contract<>s.accepted_contract
  THEN RAISE EXCEPTION 'charge binding uncertain' USING ERRCODE='23514'; END IF;
  IF c.kind='rent' AND (SELECT count(*) FROM r02.charge_evidence x WHERE x.period_id=p.id AND x.kind='rent')<>1 THEN
   unknown:=unknown+1; CONTINUE;
  END IF;
  IF c.kind='utility' THEN
   SELECT * INTO m FROM r02.meter_evidence WHERE charge_id=c.id;
   IF NOT FOUND OR m.lease_id<>s.lease_id OR m.facility<>s.facility OR m.unit_id<>s.unit_id
    OR m.starts<>p.starts OR m.ends<>p.ends OR m.end_reading<m.start_reading OR
    (m.end_reading::numeric-m.start_reading)*m.rate_minor<>c.amount
    OR EXISTS(SELECT FROM r02.meter_evidence other WHERE other.charge_id<>c.id AND other.meter_id=m.meter_id
              AND other.starts<m.ends AND other.ends>m.starts)
   THEN unknown:=unknown+1; CONTINUE; END IF;
   IF m.disputed OR NOT m.reviewed THEN disputed:=disputed+1; CONTINUE; END IF;
  ELSIF EXISTS(SELECT FROM r02.meter_evidence WHERE charge_id=c.id) THEN
   unknown:=unknown+1; CONTINUE;
  END IF;
  IF EXISTS(SELECT FROM r02.observed_receipt r WHERE r.charge_id=c.id AND
       (r.lease_id<>s.lease_id OR r.resident<>s.resident OR r.currency<>s.currency OR
        NOT r.independently_matched OR r.observed_on<p.starts) AND r.observed_on<=p_as_of)
  THEN unknown:=unknown+1; CONTINUE; END IF;
  SELECT coalesce(sum(amount),0) INTO n FROM r02.observed_receipt WHERE charge_id=c.id AND observed_on<=p_as_of;
  IF n>c.amount THEN unknown:=unknown+1; CONTINUE; END IF;
  IF c.kind='rent' THEN rent:=rent+c.amount; ELSE util:=util+c.amount; END IF;
  matched:=matched+n;
  outstanding:=outstanding+c.amount-n;
 END LOOP;
 -- Never a paid/collectible/eviction decision, even if the evidence reconciles.
 RETURN jsonb_build_object('scope','synthetic_evidence_only','currency',s.currency,
  'rentEvidenceMinor',rent::text,'utilityEvidenceMinor',util::text,
  'matchedReceiptEvidenceMinor',matched::text,'unmatchedEvidenceMinor',outstanding::text,
  'pastDueEvidenceMinor',CASE WHEN p.due_on<p_as_of THEN outstanding::text ELSE '0' END,
  'unknownLines',unknown,'disputedLines',disputed,'lineCount',lines,
  'observedLinesConsistent',lines>0 AND unknown=0 AND disputed=0,
  'periodCompletenessEstablished',false,
  'settlementAuthority',false,'collectionAuthority',false,'occupancyAuthority',false);
END $$;
REVOKE ALL ON FUNCTION r02.reconcile(uuid,uuid,date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION r02.reconcile(uuid,uuid,date) TO residential_a,residential_b;

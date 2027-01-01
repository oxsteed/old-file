-- Fixture-only L01/L02. Never apply against an application DB.
BEGIN;
DO $$ BEGIN
 IF session_user<>'synthetic' OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
 OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'disposable PG16 socket fixture required'; END IF;
END $$;
CREATE ROLE oxsteed_international_evidence_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA international_evidence AUTHORIZATION oxsteed_international_evidence_owner;
REVOKE ALL ON SCHEMA international_evidence FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO oxsteed_international_evidence_owner;
GRANT SELECT(id,role,is_active,deleted_at,is_banned,is_restricted,is_suspended),UPDATE(id) ON public.users TO oxsteed_international_evidence_owner;
GRANT SELECT(id,owner_user_id),UPDATE(id) ON public.credit_stations TO oxsteed_international_evidence_owner;
GRANT SELECT(id,sender_user_id,recipient_user_id,origin_station_id,dest_station_id,driver_user_id,service_type,payment_mode,partner_reference,status,escrow_state,pending_handoff,currency,total_minor,sender_paid_minor,recipient_fee_minor,recipient_fee_keys,prepaid_funded_minor,prepaid_funded_at,prepaid_funded_by,prohibited_attested),UPDATE(id) ON public.logistics_shipments TO oxsteed_international_evidence_owner;
GRANT SELECT(id,shipment_id,event_type,actor_user_id,actor_role,station_id,created_at),UPDATE(id) ON public.logistics_custody_events TO oxsteed_international_evidence_owner;
GRANT SELECT(id,shipment_id,kind,amount_minor,currency,payee_user_id,created_at),UPDATE(id) ON public.logistics_escrow_entries TO oxsteed_international_evidence_owner;
GRANT SELECT(id,carrier_user_id,status,approved_at),UPDATE(id) ON public.oxsteed_mail_carriers TO oxsteed_international_evidence_owner;
GRANT SELECT(id,carrier_id,origin_country,entry_station_id,status,approved_at),UPDATE(id) ON public.oxsteed_mail_forward_routes TO oxsteed_international_evidence_owner;
GRANT SELECT(id,user_id,station_id,revision),UPDATE(id) ON public.oxsteed_mail_boxes TO oxsteed_international_evidence_owner;
GRANT SELECT(box_id,route_id,box_revision,revision),UPDATE(box_id) ON public.oxsteed_mail_forward_assignments TO oxsteed_international_evidence_owner;
GRANT SELECT(id,box_id,customer_id,route_id,assignment_revision,box_revision,entry_station_id,dest_station_id,weight_grams,declared_minor,base_minor,weight_fee_minor,insurance_minor,total_minor,status,customs_status,customs_by,customs_at,customs_reference,shipment_id,settlement_policy_id,created_at),UPDATE(id) ON public.oxsteed_mail_forward_manifests TO oxsteed_international_evidence_owner;
GRANT SELECT(id,manifest_id,carrier_id,event_key,kind,occurred_at,received_at),UPDATE(id) ON public.oxsteed_mail_carrier_events TO oxsteed_international_evidence_owner;
GRANT SELECT(id,manifest_id,actor_id,decision,reference,created_at),UPDATE(id) ON public.oxsteed_mail_customs_events TO oxsteed_international_evidence_owner;
GRANT SELECT(id,carrier_id,revision,mode,enabled) ON public.oxsteed_mail_settlement_policies TO oxsteed_international_evidence_owner;
GRANT SELECT(id,manifest_id,policy_id,carrier_id,payer_user_id,amount_minor,currency_code,state,provider_reference_hash,collected_at,cancelled_requested_at,refunded_at),UPDATE(id) ON public.oxsteed_mail_forward_payments TO oxsteed_international_evidence_owner;
GRANT SELECT(id,carrier_id,payment_id,kind,amount_minor,currency_code,occurred_at,event_digest) ON public.oxsteed_mail_payment_events TO oxsteed_international_evidence_owner;
SET LOCAL ROLE oxsteed_international_evidence_owner;
CREATE TABLE international_evidence.principals(login name PRIMARY KEY,actor uuid NOT NULL,mode text NOT NULL CHECK(mode IN ('barrel_review','carrier','ops')));
CREATE TABLE international_evidence.barrel_scope(login name NOT NULL REFERENCES international_evidence.principals,shipment uuid NOT NULL,PRIMARY KEY(login,shipment));
CREATE TABLE international_evidence.route_scope(login name NOT NULL REFERENCES international_evidence.principals,route uuid NOT NULL,PRIMARY KEY(login,route));
CREATE TABLE international_evidence.enrollment(route uuid PRIMARY KEY,enabled boolean NOT NULL DEFAULT false);
CREATE TABLE international_evidence.containers(id uuid PRIMARY KEY,seal uuid UNIQUE NOT NULL,route uuid NOT NULL,carrier_actor uuid NOT NULL,
 request_id uuid UNIQUE NOT NULL,manifests uuid[] NOT NULL,source jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE international_evidence.members(manifest uuid PRIMARY KEY,container uuid NOT NULL REFERENCES international_evidence.containers);
CREATE TABLE international_evidence.events(request_id uuid PRIMARY KEY,container uuid NOT NULL REFERENCES international_evidence.containers,
 kind text NOT NULL CHECK(kind IN ('seal_review','arrival','arrival_review','customs_review')),actor uuid NOT NULL,source jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE UNIQUE INDEX international_one_physical_stage ON international_evidence.events(container,kind) WHERE kind IN ('seal_review','arrival','arrival_review');
CREATE FUNCTION international_evidence.deny() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'international evidence refused' USING ERRCODE='23514'; END $$;
CREATE FUNCTION international_evidence.immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM international_evidence.deny(); RETURN NULL; END $$;
CREATE TRIGGER immutable_containers BEFORE UPDATE OR DELETE OR TRUNCATE ON international_evidence.containers FOR EACH STATEMENT EXECUTE FUNCTION international_evidence.immutable();
CREATE TRIGGER immutable_members BEFORE UPDATE OR DELETE OR TRUNCATE ON international_evidence.members FOR EACH STATEMENT EXECUTE FUNCTION international_evidence.immutable();
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE OR TRUNCATE ON international_evidence.events FOR EACH STATEMENT EXECUTE FUNCTION international_evidence.immutable();
CREATE FUNCTION international_evidence.actor(p_mode text,p_route uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN PERFORM international_evidence.deny(); END IF;
 SELECT actor INTO a FROM international_evidence.principals WHERE login=session_user AND mode=p_mode FOR SHARE;
 IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
 PERFORM 1 FROM public.users WHERE id=a AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)
 AND NOT coalesce(is_restricted,false) AND NOT coalesce(is_suspended,false)
 AND (p_mode='carrier' OR role='super_admin') FOR SHARE;
 IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
 IF p_route IS NOT NULL THEN
  PERFORM 1 FROM international_evidence.route_scope WHERE login=session_user AND route=p_route FOR SHARE;
  IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
  PERFORM 1 FROM international_evidence.enrollment WHERE route=p_route AND enabled FOR SHARE;
  IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mail-container-proof:'||p_route::text,0));
 END IF;
 RETURN a;
END $$;
-- Manual prepaid records, never proof of a foreign partner entitlement.
-- A typed reference alone is not funding; compare only in SQL, do not
-- emit or store it. No recipient fee, sender payment, refund or release.
CREATE FUNCTION international_evidence.barrel_manual_funding(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid; due bigint; funding_actor uuid; src uuid; latest uuid; n int; total numeric; valid boolean;
BEGIN
 a:=international_evidence.actor('barrel_review');
 PERFORM 1 FROM international_evidence.barrel_scope WHERE login=session_user AND shipment=p_shipment FOR SHARE;
 IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
 SELECT s.total_minor,s.prepaid_funded_by,s.origin_station_id INTO due,funding_actor,src
 FROM public.logistics_shipments s JOIN public.credit_stations o ON o.id=s.origin_station_id JOIN public.credit_stations d ON d.id=s.dest_station_id
 WHERE s.id=p_shipment AND s.service_type='diaspora_barrel' AND s.payment_mode='prepaid_partner' AND s.currency='USD'
 AND s.status IN ('created','dropped_off') AND s.pending_handoff IS NULL AND s.driver_user_id IS NULL
 AND s.escrow_state='prepaid' AND s.prohibited_attested AND s.partner_reference IS NOT NULL AND btrim(s.partner_reference)<>''
 AND s.total_minor>0 AND s.prepaid_funded_minor=s.total_minor AND s.prepaid_funded_at IS NOT NULL AND s.prepaid_funded_by IS NOT NULL
 AND s.recipient_fee_minor=0 AND s.sender_paid_minor=0 AND s.recipient_fee_keys='[]'::jsonb
 AND s.prepaid_funded_by NOT IN(s.sender_user_id,s.recipient_user_id,o.owner_user_id,d.owner_user_id)
 AND a NOT IN(s.sender_user_id,s.recipient_user_id,o.owner_user_id,d.owner_user_id,s.prepaid_funded_by)
 AND NOT EXISTS(SELECT 1 FROM public.logistics_shipments x WHERE x.id<>s.id AND x.partner_reference=s.partner_reference)
 FOR SHARE OF s,o,d;
 IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
 PERFORM 1 FROM public.logistics_escrow_entries WHERE shipment_id=p_shipment FOR SHARE;
 PERFORM 1 FROM public.logistics_custody_events WHERE shipment_id=p_shipment AND event_type='prepaid_funded' FOR SHARE;
 SELECT count(*)::int,sum(CASE WHEN kind='prepaid_funding' THEN amount_minor ELSE -amount_minor END),
 bool_and(currency='USD' AND payee_user_id IS NULL AND amount_minor>0)
 INTO n,total,valid FROM public.logistics_escrow_entries WHERE shipment_id=p_shipment AND kind IN ('prepaid_funding','partner_refund');
 IF n<1 OR total IS DISTINCT FROM due OR valid IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.logistics_escrow_entries
  WHERE shipment_id=p_shipment AND kind NOT IN ('prepaid_funding','partner_refund','insurance_pool')) THEN PERFORM international_evidence.deny(); END IF;
 -- Canonical service inserts a funding ledger row and admin custody event
 -- in one transaction (both created_at defaults NOW()). Each must have
 -- exactly one matching counterpart, no merely mutable total accepted.
 IF EXISTS(SELECT 1 FROM public.logistics_escrow_entries e WHERE e.shipment_id=p_shipment AND e.kind='prepaid_funding'
   AND (SELECT count(*) FROM public.logistics_custody_events c JOIN public.users u ON u.id=c.actor_user_id
       JOIN public.logistics_shipments s ON s.id=e.shipment_id
       JOIN public.credit_stations o ON o.id=s.origin_station_id JOIN public.credit_stations d ON d.id=s.dest_station_id
       WHERE c.shipment_id=e.shipment_id AND c.event_type='prepaid_funded' AND c.actor_role='admin' AND c.station_id=src
       AND c.created_at=e.created_at AND u.role IN ('admin','super_admin') AND c.actor_user_id NOT IN(s.sender_user_id,s.recipient_user_id,o.owner_user_id,d.owner_user_id))<>1)
 OR (SELECT count(*) FROM public.logistics_escrow_entries WHERE shipment_id=p_shipment AND kind='prepaid_funding')
   <> (SELECT count(*) FROM public.logistics_custody_events WHERE shipment_id=p_shipment AND event_type='prepaid_funded')
 THEN PERFORM international_evidence.deny(); END IF;
 SELECT actor_user_id INTO latest FROM public.logistics_custody_events WHERE shipment_id=p_shipment AND event_type='prepaid_funded' ORDER BY created_at DESC,id DESC LIMIT 1;
 IF latest IS DISTINCT FROM funding_actor THEN PERFORM international_evidence.deny(); END IF;
 RETURN jsonb_build_object('manualFundingRecorded',true,'recipientFeesZero',true,'entitlementVerified',false,'releaseAuthorized',false);
END $$;
-- Ordinary international forwarding ONLY. No barrel type or link exists.
-- Narrow exact external-paid source projection: payment event evidence is
-- not a physical barcode or customs receipt. No provider key or reference
-- value is retrieved. No route/fee/payment is created or modified.
CREATE FUNCTION international_evidence.source(p_route uuid,p_manifest uuid,p_actor uuid,p_mode text,p_arrived boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m record; kinds text[]; events uuid[]; v jsonb; latest record;
BEGIN
 SELECT x.id,x.customer_id,x.route_id,x.entry_station_id,x.dest_station_id,x.status,x.customs_status,x.customs_by,x.customs_at,x.customs_reference,x.created_at,
 c.carrier_user_id,c.id carrier_id,p.id payment_id,p.collected_at,e.id collected_event,
 x.weight_grams,x.declared_minor,x.total_minor,x.box_revision,x.assignment_revision,x.settlement_policy_id
 INTO STRICT m FROM public.oxsteed_mail_forward_manifests x
 JOIN public.oxsteed_mail_forward_routes r ON r.id=x.route_id AND r.status='active' AND r.approved_at IS NOT NULL AND r.origin_country<>'HT' AND r.entry_station_id=x.entry_station_id
 JOIN public.oxsteed_mail_carriers c ON c.id=r.carrier_id AND c.status='active' AND c.approved_at IS NOT NULL
 JOIN public.users carrier_user ON carrier_user.id=c.carrier_user_id AND carrier_user.is_active AND carrier_user.deleted_at IS NULL AND NOT coalesce(carrier_user.is_banned,false) AND NOT coalesce(carrier_user.is_restricted,false) AND NOT coalesce(carrier_user.is_suspended,false)
 JOIN public.users customer ON customer.id=x.customer_id AND customer.is_active AND customer.deleted_at IS NULL AND NOT coalesce(customer.is_banned,false) AND NOT coalesce(customer.is_restricted,false) AND NOT coalesce(customer.is_suspended,false)
 JOIN public.oxsteed_mail_boxes b ON b.id=x.box_id AND b.user_id=x.customer_id AND b.revision=x.box_revision AND b.station_id=x.dest_station_id
 JOIN public.oxsteed_mail_forward_assignments a ON a.box_id=b.id AND a.box_revision=b.revision AND a.route_id=x.route_id AND a.revision=x.assignment_revision
 JOIN public.oxsteed_mail_settlement_policies k ON k.id=x.settlement_policy_id AND k.carrier_id=c.id AND k.mode='external_signed' AND k.enabled
 JOIN public.oxsteed_mail_forward_payments p ON p.manifest_id=x.id AND p.policy_id=k.id AND p.carrier_id=c.id AND p.payer_user_id=x.customer_id
  AND p.amount_minor=x.total_minor AND p.amount_minor>0 AND p.currency_code='USD' AND p.state='external_paid' AND octet_length(p.provider_reference_hash)=32
  AND p.collected_at IS NOT NULL AND p.cancelled_requested_at IS NULL AND p.refunded_at IS NULL
 JOIN public.oxsteed_mail_payment_events e ON e.payment_id=p.id AND e.carrier_id=c.id AND e.kind='collected' AND e.currency_code='USD'
  AND e.amount_minor=p.amount_minor AND e.occurred_at=p.collected_at AND octet_length(e.event_digest)=32
 WHERE x.id=p_manifest AND x.route_id=p_route AND x.shipment_id IS NULL
 AND x.total_minor=x.base_minor+x.weight_fee_minor+x.insurance_minor AND x.weight_grams>0
 AND x.status=CASE WHEN p_arrived THEN 'arrived_entry' ELSE 'carrier_received' END
 AND (SELECT count(*) FROM public.oxsteed_mail_payment_events z WHERE z.payment_id=p.id)=1
 AND (p_mode='carrier' AND p_actor=c.carrier_user_id OR p_mode='ops' AND p_actor<>c.carrier_user_id AND p_actor<>x.customer_id)
 AND c.carrier_user_id<>x.customer_id
 FOR SHARE OF x,r,c,b,a,p,carrier_user,customer;
 PERFORM 1 FROM public.oxsteed_mail_carrier_events WHERE manifest_id=p_manifest FOR SHARE;
 SELECT array_agg(kind ORDER BY occurred_at,id),array_agg(id ORDER BY occurred_at,id) INTO kinds,events
 FROM public.oxsteed_mail_carrier_events WHERE manifest_id=p_manifest AND carrier_id=m.carrier_id AND occurred_at>=m.created_at;
 IF kinds IS DISTINCT FROM (CASE WHEN p_arrived THEN ARRAY['carrier_received','in_transit','arrived_entry'] ELSE ARRAY['carrier_received'] END)
 OR cardinality(events)<>(SELECT count(*) FROM public.oxsteed_mail_carrier_events WHERE manifest_id=p_manifest) THEN PERFORM international_evidence.deny(); END IF;
 v:=jsonb_build_object('manifest',m.id,'route',m.route_id,'carrier',m.carrier_id,'payment',m.payment_id,
   'paymentEvent',m.collected_event,'entry',m.entry_station_id,'dest',m.dest_station_id,'receipt',events[1],
   'weight',m.weight_grams,'declared',m.declared_minor,'total',m.total_minor,'boxRevision',m.box_revision,'assignmentRevision',m.assignment_revision,'policy',m.settlement_policy_id);
 IF p_arrived THEN v:=v||jsonb_build_object('carrierEvents',events); END IF;
 RETURN v;
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN PERFORM international_evidence.deny(); RETURN NULL;
END $$;
CREATE FUNCTION international_evidence.container_source(p_route uuid,p_ids uuid[],p_actor uuid,p_mode text,p_arrived boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE m uuid; outv jsonb:='[]';
BEGIN
 IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 2 AND 50 OR array_position(p_ids,NULL) IS NOT NULL
 OR cardinality(p_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_ids) x) THEN PERFORM international_evidence.deny(); END IF;
 -- Lock exact canonical manifests in stable identifier order.
 FOR m IN SELECT x FROM unnest(p_ids) x ORDER BY x LOOP
  outv:=outv||jsonb_build_array(international_evidence.source(p_route,m,p_actor,p_mode,p_arrived));
 END LOOP;
 RETURN outv;
END $$;
CREATE FUNCTION international_evidence.seal_container(p_route uuid,p_container uuid,p_seal uuid,p_request uuid,p_ids uuid[],p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid; source jsonb; ids uuid[]; old international_evidence.containers;
BEGIN
 a:=international_evidence.actor('carrier',p_route);
 IF p_container IS NULL OR p_seal IS NULL OR p_request IS NULL OR p_attested IS DISTINCT FROM true THEN PERFORM international_evidence.deny(); END IF;
 source:=international_evidence.container_source(p_route,p_ids,a,'carrier',false);
 SELECT array_agg(x ORDER BY x) INTO ids FROM unnest(p_ids) x;
 SELECT * INTO old FROM international_evidence.containers WHERE id=p_container OR request_id=p_request;
 IF FOUND THEN
  IF old.route<>p_route OR old.id<>p_container OR old.seal<>p_seal OR old.request_id<>p_request OR old.carrier_actor<>a OR old.manifests<>ids OR old.source<>source THEN PERFORM international_evidence.deny(); END IF;
  RETURN jsonb_build_object('recorded',true,'replayed',true,'releaseAuthorized',false);
 END IF;
 INSERT INTO international_evidence.containers(id,seal,route,carrier_actor,request_id,manifests,source) VALUES(p_container,p_seal,p_route,a,p_request,ids,source);
 INSERT INTO international_evidence.members SELECT x,p_container FROM unnest(ids) x;
 RETURN jsonb_build_object('recorded',true,'replayed',false,'releaseAuthorized',false);
END $$;
CREATE FUNCTION international_evidence.record(p_route uuid,p_container uuid,p_seal uuid,p_request uuid,p_kind text,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid; c international_evidence.containers; v_source jsonb; origin jsonb; initial jsonb; old international_evidence.events; prior international_evidence.events; m uuid; mrow record; e record; customs jsonb:='[]'; allclear boolean:=true;
BEGIN
 IF p_kind IS NULL OR p_kind NOT IN ('seal_review','arrival','arrival_review','customs_review') OR p_attested IS DISTINCT FROM true OR p_request IS NULL THEN PERFORM international_evidence.deny(); END IF;
 a:=international_evidence.actor(CASE WHEN p_kind='arrival' THEN 'carrier' ELSE 'ops' END,p_route);
 SELECT * INTO c FROM international_evidence.containers WHERE id=p_container AND route=p_route AND seal=p_seal;
 IF NOT FOUND OR (p_kind='arrival' AND a<>c.carrier_actor) OR (p_kind<>'arrival' AND a=c.carrier_actor) THEN PERFORM international_evidence.deny(); END IF;
 v_source:=international_evidence.container_source(p_route,c.manifests,a,CASE WHEN p_kind='arrival' THEN 'carrier' ELSE 'ops' END,p_kind<>'seal_review');
 SELECT jsonb_agg(j.value-'carrierEvents' ORDER BY j.value->>'manifest') INTO origin FROM jsonb_array_elements(v_source) j;
 IF origin<>c.source THEN PERFORM international_evidence.deny(); END IF;
 IF p_kind<>'seal_review' AND NOT EXISTS(SELECT 1 FROM international_evidence.events ev WHERE ev.container=p_container AND ev.kind='seal_review' AND ev.actor<>c.carrier_actor AND ev.source=c.source) THEN PERFORM international_evidence.deny(); END IF;
 IF p_kind IN ('arrival_review','customs_review') THEN
  SELECT * INTO prior FROM international_evidence.events WHERE container=p_container AND kind='arrival';
  IF NOT FOUND OR prior.source<>v_source OR prior.actor<>c.carrier_actor THEN PERFORM international_evidence.deny(); END IF;
 END IF;
 IF p_kind='customs_review' THEN
  IF NOT EXISTS(SELECT 1 FROM international_evidence.events v WHERE v.container=p_container AND v.kind='arrival_review' AND v.actor<>c.carrier_actor AND v.source=v_source) THEN PERFORM international_evidence.deny(); END IF;
  FOR m IN SELECT x FROM unnest(c.manifests) x ORDER BY x LOOP
   SELECT mf.customs_status,mf.customs_by,mf.customs_at,mf.customs_reference,mf.customer_id INTO STRICT mrow FROM public.oxsteed_mail_forward_manifests mf WHERE mf.id=m;
   PERFORM 1 FROM public.oxsteed_mail_customs_events WHERE manifest_id=m FOR SHARE;
   SELECT z.id,z.actor_id,z.decision,z.reference,z.created_at INTO e FROM public.oxsteed_mail_customs_events z WHERE z.manifest_id=m ORDER BY created_at DESC,id DESC LIMIT 1;
   IF NOT FOUND OR e.actor_id IN(a,c.carrier_actor,mrow.customer_id) OR e.actor_id IS DISTINCT FROM mrow.customs_by OR e.decision IS DISTINCT FROM mrow.customs_status
    OR e.reference IS DISTINCT FROM mrow.customs_reference OR e.created_at IS DISTINCT FROM mrow.customs_at THEN PERFORM international_evidence.deny(); END IF;
   PERFORM 1 FROM public.users WHERE id=e.actor_id AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) AND NOT coalesce(is_restricted,false) AND NOT coalesce(is_suspended,false) FOR SHARE;
   IF NOT FOUND THEN PERFORM international_evidence.deny(); END IF;
   allclear:=allclear AND e.decision='cleared';
   customs:=customs||jsonb_build_array(jsonb_build_object('manifest',m,'event',e.id,'decision',e.decision));
  END LOOP;
  v_source:=jsonb_build_object('arrival',v_source,'customs',customs,'allClearRecorded',allclear);
 END IF;
 SELECT * INTO old FROM international_evidence.events WHERE request_id=p_request;
 IF FOUND THEN
  IF old.container<>p_container OR old.actor<>a OR old.kind<>p_kind OR old.source<>v_source THEN PERFORM international_evidence.deny(); END IF;
  RETURN jsonb_build_object('recorded',true,'replayed',true,'allClearRecorded',CASE WHEN p_kind='customs_review' THEN allclear ELSE false END,'releaseAuthorized',false);
 END IF;
 IF p_kind<>'customs_review' AND EXISTS(SELECT 1 FROM international_evidence.events WHERE container=p_container AND kind=p_kind) THEN PERFORM international_evidence.deny(); END IF;
 INSERT INTO international_evidence.events(request_id,container,kind,actor,source) VALUES(p_request,p_container,p_kind,a,v_source);
 RETURN jsonb_build_object('recorded',true,'replayed',false,'allClearRecorded',CASE WHEN p_kind='customs_review' THEN allclear ELSE false END,'releaseAuthorized',false);
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN PERFORM international_evidence.deny(); RETURN NULL;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA international_evidence FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA international_evidence FROM PUBLIC;
RESET ROLE;
COMMIT;

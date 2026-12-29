-- Private socket-only synthetic contract. No migration or runtime grant.
CREATE SCHEMA local_pickup_proof;
REVOKE ALL ON SCHEMA local_pickup_proof FROM PUBLIC;
-- Trusted fixture authority supplies the explicit missing local-only agreement,
-- current risk state and exact recipient/sender handoff attestations. No PIN,
-- tracking string, address or payment screenshot is accepted as proof.
-- A fixture-only dedicated shelf pool; live cross-mode capacity must be unified
-- before activation, not allocated independently by this proof.
CREATE TABLE local_pickup_proof.shelves(slot uuid PRIMARY KEY REFERENCES public.fixture_positions);
CREATE TABLE local_pickup_proof.agreements(
 shipment_id uuid PRIMARY KEY REFERENCES public.logistics_shipments,
 site uuid NOT NULL REFERENCES public.credit_stations,
 piece uuid NOT NULL REFERENCES public.fixture_pieces(piece_id),
 anchor uuid NOT NULL REFERENCES public.logistics_custody_events,
 sender uuid NOT NULL, recipient uuid NOT NULL,
 sender_consented boolean NOT NULL, recipient_consented boolean NOT NULL,
 length_mm int NOT NULL CHECK(length_mm>0), width_mm int NOT NULL CHECK(width_mm>0), height_mm int NOT NULL CHECK(height_mm>0),
 revoked boolean NOT NULL DEFAULT false,
 hold boolean NOT NULL DEFAULT false, refund boolean NOT NULL DEFAULT false,
 claim boolean NOT NULL DEFAULT false,
 expires_at timestamptz NOT NULL
);
CREATE TABLE local_pickup_proof.attestations(
 id uuid PRIMARY KEY, shipment_id uuid NOT NULL REFERENCES local_pickup_proof.agreements,
 site uuid NOT NULL, piece uuid NOT NULL, party uuid NOT NULL,
 prior uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('recipient_review','sender_return_review')),
 valid_until timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE local_pickup_proof.events(
 request_id uuid PRIMARY KEY, shipment_id uuid NOT NULL REFERENCES local_pickup_proof.agreements,
 site uuid NOT NULL, piece uuid NOT NULL, slot uuid NOT NULL REFERENCES public.fixture_positions,
 previous_id uuid REFERENCES local_pickup_proof.events,
 kind text NOT NULL CHECK(kind IN ('deposit','ready','collection_review','expiry','return_review')),
 actor uuid NOT NULL, device uuid NOT NULL, attestation uuid UNIQUE REFERENCES local_pickup_proof.attestations,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(previous_id)
);
CREATE UNIQUE INDEX one_deposit ON local_pickup_proof.events(shipment_id) WHERE kind='deposit';
-- Append-only proof, no live shipment, inventory, money, dispatch or notification writes.
CREATE FUNCTION local_pickup_proof.review(ship uuid, req uuid, prior uuid, action text, place uuid, proof uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE identity public.fixture_identity%ROWTYPE; a local_pickup_proof.agreements%ROWTYPE;
 s public.logistics_shipments%ROWTYPE; p public.fixture_positions%ROWTYPE;
 latest local_pickup_proof.events%ROWTYPE; old local_pickup_proof.events%ROWTYPE;
 att local_pickup_proof.attestations%ROWTYPE; actor_site uuid;
BEGIN
 IF current_setting('depot_proof.socket_path',true) IS NULL OR
    current_setting('depot_proof.socket_path',true) !~ '^/tmp/oxsteed-depot\.[A-Za-z0-9]{8}$' OR
    inet_server_addr() IS NOT NULL OR current_database()<>'parcel_depot_test' OR
    current_setting('transaction_isolation')<>'read committed' OR
    session_user NOT IN ('fx_origin','fx_sender','fx_recipient') THEN
  RAISE EXCEPTION 'synthetic scoped login required' USING ERRCODE='42501';
 END IF;
 -- Serialize changes to source evidence, event chains and cross-shipment occupancy.
 -- This intentionally coarse fixture lock is not the future production design.
 LOCK TABLE public.credit_stations,public.logistics_shipments,public.logistics_custody_events,
   public.fixture_identity,public.fixture_scope,public.fixture_positions,public.fixture_manifests,
   public.fixture_pieces,local_pickup_proof.shelves,local_pickup_proof.agreements,local_pickup_proof.attestations IN SHARE MODE;
 LOCK TABLE local_pickup_proof.events IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO identity FROM public.fixture_identity WHERE principal=session_user;
 SELECT * INTO a FROM local_pickup_proof.agreements WHERE shipment_id=ship;
 SELECT * INTO s FROM public.logistics_shipments WHERE id=ship;
 IF identity.person IS NULL OR identity.until_at<=clock_timestamp() OR a.shipment_id IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.fixture_scope WHERE principal=session_user AND shipment_id=ship)
    OR s.id IS NULL OR s.origin_station_id IS DISTINCT FROM a.site OR s.dest_station_id IS DISTINCT FROM a.site
    OR s.sender_user_id IS DISTINCT FROM a.sender OR s.recipient_user_id IS DISTINCT FROM a.recipient
    OR a.sender=a.recipient OR s.driver_user_id IS NOT NULL OR s.status IS DISTINCT FROM 'dropped_off'
    OR s.pending_handoff IS NOT NULL OR s.pending_handoff_by IS NOT NULL OR s.pending_handoff_at IS NOT NULL
    OR s.total_minor IS DISTINCT FROM 0::bigint OR s.sender_paid_minor IS DISTINCT FROM 0::bigint
    OR s.recipient_fee_minor IS DISTINCT FROM 0::bigint OR s.escrow_state IS DISTINCT FROM 'none'
    OR NOT a.sender_consented OR NOT a.recipient_consented OR a.revoked OR a.hold OR a.refund OR a.claim
    OR NOT EXISTS(SELECT 1 FROM public.credit_stations WHERE id=a.site AND status='active')
    OR NOT EXISTS(SELECT 1 FROM public.logistics_custody_events WHERE id=a.anchor AND shipment_id=ship
      AND station_id=a.site AND event_type='intake')
    OR NOT EXISTS(SELECT 1 FROM public.fixture_pieces WHERE shipment_id=ship AND piece_id=a.piece)
    OR NOT EXISTS(SELECT 1 FROM public.fixture_manifests WHERE shipment_id=ship AND anchor_id=a.anchor
       AND pieces=1 AND driver_id IS NULL AND valid_until>clock_timestamp())
    OR (SELECT count(*) FROM public.fixture_pieces WHERE shipment_id=ship)<>1
    OR session_user<>'fx_origin' OR identity.site IS DISTINCT FROM a.site
    OR NOT EXISTS(SELECT 1 FROM public.logistics_custody_events WHERE id=a.anchor AND actor_user_id=identity.person)
 THEN RAISE EXCEPTION 'local pickup evidence/scope refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM local_pickup_proof.events WHERE request_id=req;
 IF FOUND THEN
   IF old.shipment_id=ship AND old.previous_id IS NOT DISTINCT FROM prior AND old.kind=action
      AND old.slot=place AND old.attestation IS NOT DISTINCT FROM proof AND old.actor=identity.person
      AND old.device=identity.device THEN RETURN old.request_id; END IF;
   RAISE EXCEPTION 'replay conflict' USING ERRCODE='23505';
 END IF;
 SELECT * INTO latest FROM local_pickup_proof.events e WHERE e.shipment_id=ship
   AND NOT EXISTS(SELECT 1 FROM local_pickup_proof.events successor WHERE successor.previous_id=e.request_id);
 IF latest.request_id IS DISTINCT FROM prior OR (latest.request_id IS NOT NULL AND latest.slot IS DISTINCT FROM place)
 THEN RAISE EXCEPTION 'stale predecessor or slot' USING ERRCODE='23514'; END IF;
 SELECT * INTO p FROM public.fixture_positions WHERE id=place;
 IF NOT EXISTS(SELECT 1 FROM local_pickup_proof.shelves WHERE slot=place) OR p.station_id IS DISTINCT FROM a.site OR p.kind IS DISTINCT FROM 'shelf' OR p.enabled IS DISTINCT FROM true
    OR s.prohibited_attested IS DISTINCT FROM true OR s.cold_chain IS DISTINCT FROM false
    OR p.climate IS DISTINCT FROM 'ambient' OR p.length_mm IS NULL OR p.width_mm IS NULL OR p.height_mm IS NULL
    OR a.length_mm>p.length_mm OR a.width_mm>p.width_mm OR a.height_mm>p.height_mm
    OR p.max_g IS NULL OR s.actual_weight_grams IS NULL OR s.actual_weight_grams<=0 OR s.actual_weight_grams>p.max_g
 THEN RAISE EXCEPTION 'invalid shelf' USING ERRCODE='23514'; END IF;
 IF action='deposit' AND latest.request_id IS NULL AND a.expires_at>clock_timestamp() AND proof IS NULL THEN
   IF EXISTS(SELECT 1 FROM local_pickup_proof.events e WHERE e.slot=place
     AND e.kind NOT IN ('collection_review','return_review')
     AND NOT EXISTS(SELECT 1 FROM local_pickup_proof.events n WHERE n.previous_id=e.request_id))
   THEN RAISE EXCEPTION 'shelf occupied' USING ERRCODE='23514'; END IF;
 ELSIF action='ready' AND latest.kind='deposit' AND a.expires_at>clock_timestamp() AND proof IS NULL THEN NULL;
 ELSIF action='expiry' AND latest.kind IN ('deposit','ready') AND a.expires_at<=clock_timestamp() AND proof IS NULL THEN NULL;
 ELSIF (action='collection_review' AND latest.kind='ready' AND a.expires_at>clock_timestamp())
    OR (action='return_review' AND latest.kind='expiry') THEN
   SELECT * INTO att FROM local_pickup_proof.attestations WHERE id=proof;
   IF att.id IS NULL OR att.shipment_id IS DISTINCT FROM ship OR att.site IS DISTINCT FROM a.site
     OR att.piece IS DISTINCT FROM a.piece OR att.prior IS DISTINCT FROM prior OR att.revoked
     OR att.valid_until<=clock_timestamp()
     OR (action='collection_review' AND (att.kind<>'recipient_review' OR att.party<>a.recipient))
     OR (action='return_review' AND (att.kind<>'sender_return_review' OR att.party<>a.sender))
   THEN RAISE EXCEPTION 'missing or invalid scoped party attestation' USING ERRCODE='42501'; END IF;
 ELSE RAISE EXCEPTION 'invalid transition' USING ERRCODE='23514'; END IF;
 INSERT INTO local_pickup_proof.events(request_id,shipment_id,site,piece,slot,previous_id,kind,actor,device,attestation)
 VALUES(req,ship,a.site,a.piece,place,prior,action,identity.person,identity.device,proof);
 RETURN req;
END $$;
REVOKE ALL ON FUNCTION local_pickup_proof.review(uuid,uuid,uuid,text,uuid,uuid) FROM PUBLIC;
GRANT USAGE ON SCHEMA local_pickup_proof TO fx_origin;
GRANT EXECUTE ON FUNCTION local_pickup_proof.review(uuid,uuid,uuid,text,uuid,uuid) TO fx_origin;

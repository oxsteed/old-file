-- Disposable native proof only; not an active migration or runtime grant.
CREATE SCHEMA station_printed_pickup_proof;
REVOKE ALL ON SCHEMA station_printed_pickup_proof FROM PUBLIC;
CREATE TABLE station_printed_pickup_proof.principals(
  login name PRIMARY KEY, actor uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('recipient','station')),
  site uuid, CHECK((kind='station')=(site IS NOT NULL)));
CREATE TABLE station_printed_pickup_proof.challenges(
  shipment_id uuid PRIMARY KEY REFERENCES public.logistics_shipments(id) ON DELETE CASCADE,
  challenge_id uuid NOT NULL UNIQUE, recipient uuid NOT NULL, site uuid NOT NULL,
  credential_id uuid NOT NULL, pin_digest bytea, expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','consumed','revoked')),
  CHECK((state='pending')=(pin_digest IS NOT NULL)), CHECK(pin_digest IS NULL OR octet_length(pin_digest)=32)
);
-- No output of user/credential IDs, document, photo, PIN/hash or financial data.
CREATE FUNCTION station_printed_pickup_proof.guard(kind text)
RETURNS station_printed_pickup_proof.principals LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_printed_pickup_proof.principals%ROWTYPE;
BEGIN
 IF current_database()<>'station_printed_pickup_fixture' OR inet_server_addr() IS NOT NULL
   OR session_user NOT IN ('pickup_recipient','pickup_foreign','pickup_station','pickup_wrong_station','pickup_sender')
   OR current_setting('transaction_isolation')<>'read committed' THEN RAISE EXCEPTION 'synthetic pickup proof refused' USING ERRCODE='42501'; END IF;
 SELECT * INTO p FROM station_printed_pickup_proof.principals WHERE login=session_user;
 IF p.actor IS NULL OR p.kind<>kind THEN RAISE EXCEPTION 'synthetic pickup proof refused' USING ERRCODE='42501'; END IF;
 RETURN p;
END $$;
-- Exact current canonical recipient and destination scope; no release,
-- fees, funding, delivery, inventory, provider or actual account recovery.
CREATE FUNCTION station_printed_pickup_proof.current_scope(ship uuid, cred uuid)
RETURNS TABLE(recipient uuid, site uuid, operator_id uuid, oxsteed_id varchar, tier smallint, expiry timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 RETURN QUERY SELECT s.recipient_user_id,s.dest_station_id,st.owner_user_id,i.oxsteed_id,i.tier,c.expires_at
 FROM public.logistics_shipments s
 JOIN public.credit_stations st ON st.id=s.dest_station_id
 JOIN public.users staff ON staff.id=st.owner_user_id
 JOIN public.users u ON u.id=s.recipient_user_id
 JOIN public.verify_identities i ON i.user_id=u.id
 JOIN public.verify_credentials c ON c.identity_id=i.id AND c.id=cred
 JOIN public.verify_print_jobs j ON j.credential_id=c.id AND j.identity_id=i.id
 WHERE s.id=ship AND s.status='at_dest_station' AND s.pending_handoff IS NULL
  AND s.recipient_user_id IS NOT NULL AND s.sender_user_id<>s.recipient_user_id
  AND st.owner_user_id NOT IN (s.sender_user_id,s.recipient_user_id)
  AND st.status='active' AND st.training_completed_at IS NOT NULL AND st.identity_verified_at IS NOT NULL
  AND staff.is_active IS TRUE AND staff.deleted_at IS NULL AND NOT coalesce(staff.is_banned,false)
  AND NOT coalesce(staff.is_restricted,false) AND NOT (coalesce(staff.is_suspended,false) AND (staff.suspended_until IS NULL OR staff.suspended_until>clock_timestamp()))
  AND u.is_active IS TRUE AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
  AND NOT coalesce(u.is_restricted,false) AND NOT (coalesce(u.is_suspended,false) AND (u.suspended_until IS NULL OR u.suspended_until>clock_timestamp()))
  AND i.status='active' AND i.entity_type='person' AND i.tier>=1
  AND c.kind='printed_card' AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()
  AND j.status='printed' AND j.payment_status IN ('free','paid_at_station','waived') AND j.printed_at IS NOT NULL AND j.cancelled_at IS NULL
 FOR UPDATE OF s FOR SHARE OF st,staff,u,i,c,j;
END $$;
CREATE FUNCTION station_printed_pickup_proof.issue(ship uuid,cred uuid,challenge uuid,digest bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_printed_pickup_proof.principals%ROWTYPE; scope record;
BEGIN
 p:=station_printed_pickup_proof.guard('recipient');
 IF challenge IS NULL OR digest IS NULL OR octet_length(digest)<>32 THEN RETURN false; END IF;
 SELECT * INTO scope FROM station_printed_pickup_proof.current_scope(ship,cred);
 IF NOT FOUND OR scope.recipient<>p.actor THEN RETURN false; END IF;
 -- Ten-minute SYNTHETIC bound only. Real printed expiration/recovery policy
 -- still needs approval. Reissue replaces previous attempt/hash atomically.
 INSERT INTO station_printed_pickup_proof.challenges(shipment_id,challenge_id,recipient,site,credential_id,pin_digest,expires_at)
 VALUES(ship,challenge,scope.recipient,scope.site,cred,digest,least(scope.expiry,clock_timestamp()+interval '10 minutes'))
 ON CONFLICT(shipment_id) DO UPDATE SET challenge_id=excluded.challenge_id,recipient=excluded.recipient,
  site=excluded.site,credential_id=excluded.credential_id,pin_digest=excluded.pin_digest,
  expires_at=excluded.expires_at,attempts=0,state='pending'
 WHERE station_printed_pickup_proof.challenges.state<>'consumed';
 RETURN FOUND;
END $$;
CREATE FUNCTION station_printed_pickup_proof.revoke(ship uuid,challenge uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_printed_pickup_proof.principals%ROWTYPE;
BEGIN
 p:=station_printed_pickup_proof.guard('recipient');
 PERFORM 1 FROM public.logistics_shipments s WHERE s.id=ship AND s.recipient_user_id=p.actor FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE station_printed_pickup_proof.challenges SET state='revoked',pin_digest=NULL
 WHERE shipment_id=ship AND challenge_id=challenge AND recipient=p.actor AND state='pending';
 RETURN FOUND;
END $$;
CREATE FUNCTION station_printed_pickup_proof.consume(ship uuid,credential uuid,challenge uuid,digest bytea,
 subject varchar,claimed_tier int,claimed_expiry timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_printed_pickup_proof.principals%ROWTYPE; scope record; c station_printed_pickup_proof.challenges%ROWTYPE;
BEGIN
 p:=station_printed_pickup_proof.guard('station');
 SELECT * INTO scope FROM station_printed_pickup_proof.current_scope(ship,credential);
 IF NOT FOUND OR scope.site<>p.site OR scope.operator_id<>p.actor OR scope.oxsteed_id IS DISTINCT FROM subject
 OR claimed_tier IS NULL OR claimed_tier<1 OR claimed_tier>scope.tier OR scope.expiry IS DISTINCT FROM claimed_expiry THEN RETURN false; END IF;
 SELECT * INTO c FROM station_printed_pickup_proof.challenges WHERE shipment_id=ship FOR UPDATE;
 IF c.challenge_id IS DISTINCT FROM challenge OR c.credential_id<>credential OR c.recipient<>scope.recipient OR c.site<>scope.site
 OR c.state<>'pending' OR c.pin_digest IS NULL THEN RETURN false; END IF;
 IF c.expires_at<=clock_timestamp() THEN
   UPDATE station_printed_pickup_proof.challenges SET state='revoked',pin_digest=NULL WHERE shipment_id=ship;
   RETURN false;
 END IF;
 IF digest IS NULL OR octet_length(digest)<>32 OR c.pin_digest<>digest THEN
   UPDATE station_printed_pickup_proof.challenges SET attempts=attempts+1,
    state=CASE WHEN attempts>=4 THEN 'revoked' ELSE state END,
    pin_digest=CASE WHEN attempts>=4 THEN NULL ELSE pin_digest END WHERE shipment_id=ship;
   RETURN false;
 END IF;
 UPDATE station_printed_pickup_proof.challenges SET state='consumed',pin_digest=NULL WHERE shipment_id=ship;
 RETURN true;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA station_printed_pickup_proof FROM PUBLIC;
-- Synthetic application LOGINs, not browser or terminal users. Trusted JS
-- must verify the Ed25519 signature before calling consume.
GRANT USAGE ON SCHEMA station_printed_pickup_proof TO pickup_recipient,pickup_sender,pickup_foreign,pickup_station,pickup_wrong_station;
GRANT EXECUTE ON FUNCTION station_printed_pickup_proof.issue(uuid,uuid,uuid,bytea),station_printed_pickup_proof.revoke(uuid,uuid)
 TO pickup_recipient,pickup_sender,pickup_foreign;
GRANT EXECUTE ON FUNCTION station_printed_pickup_proof.consume(uuid,uuid,uuid,bytea,varchar,int,timestamptz)
 TO pickup_station,pickup_wrong_station;

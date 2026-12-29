-- Review candidate only. The disposable harness supplies btree_gist and
-- synthetic upstream tables. No runtime roles, migrations, seeds or routes.
-- Facility identity remains le_facilities.id. No address-based matching.
CREATE SCHEMA staffed_station;
REVOKE ALL ON SCHEMA staffed_station FROM PUBLIC;

CREATE TABLE staffed_station.links (
  id uuid PRIMARY KEY,
  facility_id uuid NOT NULL REFERENCES le_facilities,
  business_id integer NOT NULL REFERENCES businesses,
  owner_id uuid NOT NULL REFERENCES users,
  station_id uuid NOT NULL REFERENCES credit_stations,
  location_id bigint REFERENCES restaurant_locations,
  training_module_id bigint REFERENCES restaurant_training_modules,
  effective tstzrange NOT NULL,
  CHECK ((location_id IS NULL) = (training_module_id IS NULL)),
  CHECK (NOT isempty(effective) AND lower_inc(effective) AND NOT upper_inc(effective)
    AND isfinite(lower(effective)) AND NOT upper_inf(effective) AND isfinite(upper(effective))),
  EXCLUDE USING gist (facility_id WITH =, effective WITH &&),
  EXCLUDE USING gist (station_id WITH =, effective WITH &&),
  EXCLUDE USING gist (location_id WITH =, effective WITH &&)
);

-- Retain the exact custody and warehouse. This is a physical association
-- only. It cannot authorize the desk to view or move any client's stock.
CREATE TABLE staffed_station.warehouse_links (
  id uuid PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES staffed_station.links,
  custody_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  assigned_user_id uuid NOT NULL REFERENCES users,
  effective tstzrange NOT NULL,
  FOREIGN KEY (custody_id,warehouse_id) REFERENCES wms_custodies(id,warehouse_id),
  CHECK (NOT isempty(effective) AND lower_inc(effective) AND NOT upper_inc(effective)),
  EXCLUDE USING gist (warehouse_id WITH =, effective WITH &&)
);

CREATE FUNCTION staffed_station.check_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME='links' THEN
    PERFORM 1 FROM le_facilities f
      JOIN le_towns t ON t.id=f.town_id
      JOIN le_operators o ON o.id=f.operator_id AND o.town_id=t.id
      JOIN businesses b ON b.id=NEW.business_id AND b.user_id=o.user_id
      JOIN credit_stations s ON s.id=NEW.station_id AND s.owner_user_id=b.user_id
      WHERE f.id=NEW.facility_id AND f.kind='service_center'
        AND s.country_code=t.country_code AND b.user_id=NEW.owner_id
      FOR SHARE OF f,t,o,b,s;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid facility link'; END IF;
    IF NEW.location_id IS NOT NULL THEN
      PERFORM 1 FROM restaurant_locations l
        JOIN food_restaurants r ON r.id=l.restaurant_id
        JOIN restaurant_training_modules m ON m.restaurant_id=r.id
        JOIN credit_stations s ON s.id=NEW.station_id
        WHERE l.id=NEW.location_id AND m.id=NEW.training_module_id
          AND r.business_id=NEW.business_id AND l.address_country=s.country_code
        FOR SHARE OF l,r,m,s;
      IF NOT FOUND THEN RAISE EXCEPTION 'invalid location link'; END IF;
    END IF;
  ELSE
    -- Take the upstream custody lock first, before any shared row locks.
    -- An assignment is necessary evidence only. This never grants warehouse.manage.
    IF public.wms_lock_scope(NEW.assigned_user_id,
       (SELECT s.country_code::text FROM staffed_station.links site
         JOIN credit_stations s ON s.id=site.station_id WHERE site.id=NEW.link_id),
       NEW.custody_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'invalid warehouse assignment';
    END IF;
    PERFORM 1 FROM staffed_station.links l
      JOIN wms_tenants t ON t.operator_business_id=l.business_id AND t.active
      JOIN wms_custodies c ON c.tenant_id=t.id AND c.active
      JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=t.id AND cl.active
      JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
      JOIN credit_stations s ON s.id=l.station_id AND s.country_code=w.country
      JOIN businesses b ON b.id=l.business_id AND b.user_id=l.owner_id
      WHERE l.id=NEW.link_id AND l.effective @> NEW.effective
        AND c.id=NEW.custody_id AND w.id=NEW.warehouse_id
      FOR SHARE OF l,t,c,cl,w,s,b;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid warehouse link'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER verify_link BEFORE INSERT ON staffed_station.links
  FOR EACH ROW EXECUTE FUNCTION staffed_station.check_link();
CREATE TRIGGER verify_warehouse BEFORE INSERT ON staffed_station.warehouse_links
  FOR EACH ROW EXECUTE FUNCTION staffed_station.check_link();

-- Fixture-only, externally reviewed prerequisites. No enrollment or
-- authorization endpoint, local passwords, device keys or bearer sessions.
CREATE TABLE staffed_station.bindings (
  id uuid PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES staffed_station.links,
  device_id bigint NOT NULL REFERENCES restaurant_devices,
  source_device_id bigint NOT NULL REFERENCES restaurant_app_devices,
  source_valid_until timestamptz NOT NULL,
  effective tstzrange NOT NULL,
  CHECK (NOT isempty(effective) AND lower_inc(effective) AND NOT upper_inc(effective)
    AND NOT upper_inf(effective) AND isfinite(lower(effective)) AND isfinite(upper(effective))),
  UNIQUE (link_id,id),
  EXCLUDE USING gist (device_id WITH =, effective WITH &&),
  EXCLUDE USING gist (source_device_id WITH =, effective WITH &&)
);

-- Keep pairing identity with the existing device registry. A reviewed
-- binding can narrow the canonical app lease, never extend or refresh it.
CREATE FUNCTION staffed_station.check_binding() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM staffed_station.links l
    JOIN restaurant_locations loc ON loc.id=l.location_id AND loc.status='active'
    JOIN food_restaurants r ON r.id=loc.restaurant_id AND r.business_id=l.business_id
    JOIN restaurant_devices dev ON dev.restaurant_id=r.id AND dev.location_id=loc.id
    JOIN restaurant_app_devices app ON app.id=dev.source_app_device_id
      AND app.restaurant_id=r.id AND app.location_id=loc.id
    WHERE l.id=NEW.link_id AND l.effective @> NEW.effective AND r.status='active'
      AND dev.id=NEW.device_id AND dev.pairing_source='app_device'
      AND dev.device_role='pos' AND dev.status='active'
      AND app.id=NEW.source_device_id AND app.app_key='pos' AND app.status='paired'
      AND isfinite(app.device_token_expires_at)
      AND app.device_token_expires_at=NEW.source_valid_until
      AND NEW.source_valid_until>clock_timestamp()
      AND upper(NEW.effective)<=NEW.source_valid_until
    FOR SHARE OF l,loc,r,dev,app;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid device binding'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER verify_binding BEFORE INSERT ON staffed_station.bindings
  FOR EACH ROW EXECUTE FUNCTION staffed_station.check_binding();

CREATE TABLE staffed_station.duties (
  id uuid PRIMARY KEY,
  link_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  FOREIGN KEY (link_id,binding_id) REFERENCES staffed_station.bindings(link_id,id),
  membership_id bigint NOT NULL REFERENCES business_members,
  membership_version integer NOT NULL,
  assignment_id bigint NOT NULL REFERENCES restaurant_location_memberships,
  user_id uuid NOT NULL REFERENCES users,
  punch_id bigint NOT NULL REFERENCES business_time_entries,
  lead_punch_id bigint NOT NULL REFERENCES business_time_entries,
  completion_id bigint NOT NULL REFERENCES restaurant_training_completions,
  can_lead boolean NOT NULL,
  can_request_copy boolean NOT NULL,
  effective tstzrange NOT NULL,
  CHECK (NOT isempty(effective) AND lower_inc(effective) AND NOT upper_inc(effective)
    AND NOT upper_inf(effective) AND isfinite(lower(effective)) AND isfinite(upper(effective))),
  CHECK (can_lead = (punch_id=lead_punch_id)),
  UNIQUE (link_id,id),
  EXCLUDE USING gist (user_id WITH =, effective WITH &&)
);

-- Terminal disqualification of a binding or delegation by a provisioning
-- authority, never an instruction to re-enable the upstream device.
CREATE TABLE staffed_station.revocations (
  binding_id uuid UNIQUE REFERENCES staffed_station.bindings,
  duty_id uuid UNIQUE REFERENCES staffed_station.duties,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (num_nonnulls(binding_id,duty_id)=1)
);
CREATE FUNCTION staffed_station.fence_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM staffed_station.links WHERE id=coalesce(
    (SELECT link_id FROM staffed_station.bindings WHERE id=NEW.binding_id),
    (SELECT link_id FROM staffed_station.duties WHERE id=NEW.duty_id)
  ) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid revocation'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER revoke_fence BEFORE INSERT ON staffed_station.revocations
  FOR EACH ROW EXECUTE FUNCTION staffed_station.fence_revocation();

-- Immutable observations. Each operation consumes the last event. A handover
-- offer freezes this desk until a different, named lead accepts or it is
-- withdrawn. References are internal evidence only. No guest payload.
CREATE TABLE staffed_station.events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE,
  link_id uuid NOT NULL,
  previous_id uuid,
  duty_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('open','offer','withdraw','accept','close',
    'guest_start','guest_reset','reprint_request')),
  next_duty_id uuid,
  lead_id uuid NOT NULL,
  phase text NOT NULL CHECK (phase IN ('ready','pending','private','closed')),
  receipt_id bigint REFERENCES restaurant_pos_receipt_events,
  failed_job_id bigint UNIQUE REFERENCES restaurant_printer_jobs,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (link_id,request_id),
  FOREIGN KEY (link_id,previous_id) REFERENCES staffed_station.events(link_id,request_id),
  FOREIGN KEY (link_id,duty_id) REFERENCES staffed_station.duties(link_id,id),
  FOREIGN KEY (link_id,next_duty_id) REFERENCES staffed_station.duties(link_id,id),
  FOREIGN KEY (link_id,lead_id) REFERENCES staffed_station.duties(link_id,id),
  CHECK ((action='offer')=(next_duty_id IS NOT NULL)),
  CHECK ((action='reprint_request')=(receipt_id IS NOT NULL)
    AND (receipt_id IS NULL)=(failed_job_id IS NULL)),
  CHECK (previous_id IS DISTINCT FROM request_id),
  UNIQUE NULLS NOT DISTINCT (link_id,previous_id)
);
CREATE INDEX station_latest ON staffed_station.events(link_id,seq DESC);
CREATE TABLE staffed_station.observations (
  request_id uuid NOT NULL REFERENCES staffed_station.events(request_id),
  kind text NOT NULL CHECK (kind IN ('parcel','flagged_cash_out')),
  source_id uuid NOT NULL,
  source_status text NOT NULL,
  -- Independent settlement proof has no accepted source in this batch.
  -- Neither a completed status nor shift closure can mark an exception paid.
  settlement_verified boolean NOT NULL DEFAULT false CHECK (NOT settlement_verified),
  pending_handoff text,
  PRIMARY KEY(request_id,kind,source_id)
);

CREATE FUNCTION staffed_station.immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable Station evidence';
END $$;
DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['links','warehouse_links','bindings','duties','revocations','events','observations']
  LOOP
    EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON staffed_station.%I
      FOR EACH STATEMENT EXECUTE FUNCTION staffed_station.immutable()',rel);
  END LOOP;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA staffed_station FROM PUBLIC;

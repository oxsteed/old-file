-- Unmounted proof storage. No status, inventory, balance or custody owner.
CREATE SCHEMA depot_proof;
REVOKE ALL ON SCHEMA depot_proof FROM PUBLIC;
CREATE TABLE depot_proof.observations(
 shipment_id uuid NOT NULL REFERENCES logistics_shipments,
 request_id uuid NOT NULL,
 previous_id uuid,
 lane text NOT NULL CHECK (lane IN ('inbound','transfer','return')),
 piece_id uuid,
 kind text NOT NULL,
 actor_id uuid NOT NULL,
 device_id uuid NOT NULL,
 station_id uuid NOT NULL REFERENCES credit_stations,
 anchor_id uuid NOT NULL REFERENCES logistics_custody_events,
 position_id uuid,
 expires_at timestamptz,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- Validated command fields and exact upstream references only.
 evidence jsonb NOT NULL CHECK(jsonb_typeof(evidence)='object'),
 PRIMARY KEY(shipment_id,request_id),
 FOREIGN KEY(shipment_id,previous_id) REFERENCES depot_proof.observations(shipment_id,request_id),
 UNIQUE NULLS NOT DISTINCT(shipment_id,lane,piece_id,previous_id),
 CHECK(previous_id IS DISTINCT FROM request_id),
 CHECK((lane='inbound')=(piece_id IS NULL)),
 CHECK((kind='reserve')=(position_id IS NOT NULL) AND (position_id IS NULL)=(expires_at IS NULL)),
 CHECK(expires_at IS NULL OR (isfinite(expires_at) AND expires_at>recorded_at)),
 CHECK((lane='inbound' AND kind IN ('inspect','consent','reserve','propose','decline','choose',
         'reroute_consent','cancel','refuse'))
    OR (lane='transfer' AND kind IN ('present','missing','scan','correct'))
    OR (lane='return' AND kind IN ('authorize','depart','carry','receive','inspect_return',
         'sender_ack','disposition_ack')))
);
CREATE INDEX depot_position ON depot_proof.observations(position_id,expires_at) WHERE position_id IS NOT NULL;
CREATE UNIQUE INDEX depot_signature ON depot_proof.observations((evidence->'command'->>'signatureId'))
 WHERE kind IN ('sender_ack','disposition_ack');
REVOKE ALL ON depot_proof.observations FROM PUBLIC;

-- History is immutable even for the synthetic trusted writer.
CREATE FUNCTION depot_proof.immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'immutable depot evidence'; END $$;
CREATE TRIGGER immutable_observation BEFORE UPDATE OR DELETE OR TRUNCATE ON depot_proof.observations
 FOR EACH STATEMENT EXECUTE FUNCTION depot_proof.immutable();
REVOKE ALL ON FUNCTION depot_proof.immutable() FROM PUBLIC;

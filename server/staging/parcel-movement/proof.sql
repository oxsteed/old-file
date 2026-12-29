-- Test-only observations. Never a shipment, assignment, dispatch or payment writer.
CREATE SCHEMA movement_proof;
REVOKE ALL ON SCHEMA movement_proof FROM PUBLIC;
CREATE TABLE movement_proof.steps(
 shipment_id uuid NOT NULL REFERENCES logistics_shipments,
 request_id uuid NOT NULL,previous_id uuid,actor_id uuid NOT NULL,device_id uuid NOT NULL,
 anchor_id uuid NOT NULL REFERENCES logistics_custody_events,
 action text NOT NULL CHECK(action IN ('accept','withdraw','departure','arrival','recipient_review',
   'safe_stop','abort','station_review')),
 offer_id uuid NOT NULL,driver_id uuid NOT NULL,vehicle_id bigint NOT NULL,
 manifest_id uuid NOT NULL,time_window tstzrange NOT NULL,
 command jsonb NOT NULL,refs jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(shipment_id,request_id),
 FOREIGN KEY(shipment_id,previous_id) REFERENCES movement_proof.steps(shipment_id,request_id),
 UNIQUE NULLS NOT DISTINCT(shipment_id,previous_id),
 CHECK(previous_id IS DISTINCT FROM request_id AND (action='accept' OR previous_id IS NOT NULL)),
 CHECK(NOT isempty(time_window) AND isfinite(lower(time_window)) AND isfinite(upper(time_window)))
);
CREATE UNIQUE INDEX one_offer_review ON movement_proof.steps(offer_id) WHERE action='accept';
CREATE UNIQUE INDEX one_recipient_proof ON movement_proof.steps((command->>'receiptId')) WHERE action='recipient_review';
CREATE TABLE movement_proof.notices(
 shipment_id uuid NOT NULL REFERENCES logistics_shipments,
 event_id uuid NOT NULL REFERENCES logistics_custody_events,
 party text NOT NULL CHECK(party IN ('sender','recipient')), template text NOT NULL
   CHECK(template IN ('created','weight','transit','station','delivery','review','delivered')),
 locale text CHECK(locale IN ('en','es','fr','ht','ar')),channel text CHECK(channel IN ('sms','email','in_app')),
 revision uuid,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(shipment_id,event_id,party),
 CHECK(channel IS NULL OR (locale IS NOT NULL AND revision IS NOT NULL))
);
CREATE TABLE movement_proof.assistance(
 shipment_id uuid NOT NULL,event_id uuid NOT NULL,party text NOT NULL,
 reason text NOT NULL CHECK(reason IN ('no_channel','failed','withdrawn')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(shipment_id,event_id,party),
 FOREIGN KEY(shipment_id,event_id,party) REFERENCES movement_proof.notices
);

DO $$DECLARE rel text;BEGIN
 FOREACH rel IN ARRAY ARRAY['steps','notices','assistance'] LOOP
   EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON movement_proof.%I FOR EACH STATEMENT EXECUTE FUNCTION depot_proof.immutable()',rel);
 END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA movement_proof FROM PUBLIC;

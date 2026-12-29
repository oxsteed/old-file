-- Fixture-only successor to evidence.sql. No grant, provisioning or migration.
-- The first routing event owns the stable source reference. Reassignment never
-- needs the former worker to remain eligible or to sign in again.
CREATE TABLE staffed_station.reviews (
  link_id uuid NOT NULL,
  task_id uuid NOT NULL,
  desk_id uuid NOT NULL,
  parcel_id uuid,
  arrival_id uuid,
  case_id bigint,
  order_id bigint,
  PRIMARY KEY(link_id,task_id),
  FOREIGN KEY(link_id,desk_id) REFERENCES staffed_station.events(link_id,request_id),
  CHECK ((parcel_id IS NOT NULL AND arrival_id IS NOT NULL AND case_id IS NULL AND order_id IS NULL)
      OR (parcel_id IS NULL AND arrival_id IS NULL AND case_id IS NOT NULL AND order_id IS NOT NULL)),
  UNIQUE(link_id,arrival_id),
  UNIQUE(link_id,case_id)
);

CREATE TABLE staffed_station.routing (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id uuid NOT NULL,
  task_id uuid NOT NULL,
  request_id uuid NOT NULL,
  previous_id uuid,
  desk_id uuid NOT NULL,
  supervisor_id uuid NOT NULL,
  assigned_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(link_id,request_id),
  UNIQUE(link_id,task_id,request_id),
  UNIQUE NULLS NOT DISTINCT(link_id,task_id,previous_id),
  CHECK ((task_id=request_id)=(previous_id IS NULL) AND previous_id IS DISTINCT FROM request_id),
  FOREIGN KEY(link_id,task_id) REFERENCES staffed_station.reviews,
  FOREIGN KEY(link_id,task_id,previous_id) REFERENCES staffed_station.routing(link_id,task_id,request_id),
  FOREIGN KEY(link_id,desk_id) REFERENCES staffed_station.events(link_id,request_id),
  FOREIGN KEY(link_id,supervisor_id) REFERENCES staffed_station.duties(link_id,id),
  FOREIGN KEY(link_id,assigned_id) REFERENCES staffed_station.duties(link_id,id)
);
CREATE INDEX routing_latest ON staffed_station.routing(link_id,task_id,seq DESC);

-- Only an opaque parcel reference seen at this desk, or a fixed draft code.
-- No raw barcode payloads, contact data, amounts or replayable operations.
CREATE TABLE staffed_station.submissions (
  link_id uuid NOT NULL,
  request_id uuid NOT NULL,
  duty_id uuid NOT NULL,
  desk_id uuid NOT NULL,
  received_desk_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('scan','draft')),
  parcel_id uuid,
  arrival_id uuid,
  reason text,
  outcome text NOT NULL CHECK (outcome IN ('needs_review','stale_desk','missing_evidence','source_changed')),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(link_id,request_id),
  UNIQUE(link_id,duty_id,desk_id,parcel_id),
  CHECK ((kind='scan' AND outcome='needs_review')=(arrival_id IS NOT NULL)),
  FOREIGN KEY(link_id,duty_id) REFERENCES staffed_station.duties(link_id,id),
  FOREIGN KEY(link_id,desk_id) REFERENCES staffed_station.events(link_id,request_id),
  FOREIGN KEY(link_id,received_desk_id) REFERENCES staffed_station.events(link_id,request_id),
  CHECK ((kind='scan' AND parcel_id IS NOT NULL AND reason IS NULL)
      OR (kind='draft' AND parcel_id IS NULL AND reason IS NOT NULL AND reason IN ('service_issue','missing_proof'))),
  CHECK ((outcome='stale_desk')=(desk_id<>received_desk_id))
);

DO $$
DECLARE rel text;
BEGIN
  FOREACH rel IN ARRAY ARRAY['reviews','routing','submissions']
  LOOP
    EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON staffed_station.%I
      FOR EACH STATEMENT EXECUTE FUNCTION staffed_station.immutable()',rel);
  END LOOP;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA staffed_station FROM PUBLIC;

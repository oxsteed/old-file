-- Additional synthetic rows for the same isolated depot, never a migration.
ALTER TABLE logistics_shipments ADD COLUMN tracking_code text UNIQUE,
 ADD COLUMN service_type text, ADD COLUMN created_at timestamptz DEFAULT now(),
 ADD COLUMN delivered_at timestamptz, ADD COLUMN exception_from_status text,
 ADD COLUMN landmark_note text,
 ADD COLUMN has_landmark boolean GENERATED ALWAYS AS (length(trim(landmark_note))>0) STORED;
CREATE TABLE logistics_driver_profiles(user_id uuid PRIMARY KEY,vehicle_type text,status text,
 bond_minor bigint,bond_currency char(3));
CREATE TABLE fixture_routes(shipment_id uuid PRIMARY KEY REFERENCES logistics_shipments,
 leg text CHECK(leg IN ('linehaul','last_mile')),anchor_id uuid REFERENCES logistics_custody_events,
 origin_city text,destination_city text,length_in int,width_in int,height_in int,
 starts_at timestamptz,ends_at timestamptz,manifest_id uuid UNIQUE,
 origin_staffed boolean,destination_staffed boolean);
CREATE TABLE fixture_offers(id uuid PRIMARY KEY,shipment_id uuid REFERENCES fixture_routes,
 driver_id uuid REFERENCES logistics_driver_profiles,vehicle_id bigint,
 driver_capacity jsonb,vehicle_capacity jsonb,expires_at timestamptz,
 active boolean,available_bond bigint,eligible boolean);
CREATE TABLE delivery_jobs(id bigint PRIMARY KEY,internal_driver_user_id uuid,vehicle_id bigint,status text);
CREATE TABLE delivery_job_stops(id bigint PRIMARY KEY,delivery_job_id bigint REFERENCES delivery_jobs,stop_type text);
CREATE TABLE delivery_phone_relays(id uuid PRIMARY KEY,delivery_job_id bigint REFERENCES delivery_jobs,
 stop_id bigint REFERENCES delivery_job_stops,driver_user_id uuid,status text,stop_key text);
CREATE TABLE fixture_last_mile(shipment_id uuid PRIMARY KEY REFERENCES fixture_routes,
 job_id bigint UNIQUE REFERENCES delivery_jobs,stop_id bigint UNIQUE REFERENCES delivery_job_stops,
 relay_id uuid UNIQUE REFERENCES delivery_phone_relays,pin_ref uuid,valid_until timestamptz);
CREATE TABLE fixture_receipts(id uuid PRIMARY KEY,shipment_id uuid REFERENCES fixture_routes,
 manifest_id uuid,recipient uuid,driver_id uuid,release_event uuid,previous_id uuid,
 stop_id bigint,expires_at timestamptz);
CREATE TABLE fixture_opt_in(shipment_id uuid REFERENCES logistics_shipments,party text,person uuid,
 locale text,channel text,allowed boolean,verified boolean,policy_allows boolean,revision uuid,
 PRIMARY KEY(shipment_id,party));
CREATE TABLE fixture_support(shipment_id uuid REFERENCES logistics_shipments,
 event_id uuid REFERENCES logistics_custody_events,case_id uuid UNIQUE,PRIMARY KEY(shipment_id,event_id));

-- Independent, synthetic per-piece observations at the two physical boundaries.
CREATE TABLE fixture_checks(
 id uuid PRIMARY KEY,shipment_id uuid,previous_id uuid,manifest_id uuid,
 piece_id uuid,label uuid,seal uuid,site uuid,person uuid,device uuid,driver_id uuid,
 kind text NOT NULL CHECK(kind IN ('load','return')),observed_at timestamptz DEFAULT clock_timestamp(),
 FOREIGN KEY(shipment_id,piece_id) REFERENCES fixture_pieces, UNIQUE(shipment_id,previous_id,piece_id));

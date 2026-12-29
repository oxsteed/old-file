-- Synthetic upstream subset and missing proof inputs, private cluster only.
CREATE TABLE credit_stations(id uuid PRIMARY KEY, owner_user_id uuid NOT NULL,
 country_code char(2) NOT NULL,status text NOT NULL);
CREATE TABLE logistics_shipments(
 id uuid PRIMARY KEY,origin_station_id uuid REFERENCES credit_stations,
 dest_station_id uuid REFERENCES credit_stations,sender_user_id uuid NOT NULL,
 recipient_user_id uuid,driver_user_id uuid,status text NOT NULL,
 pending_handoff text,pending_handoff_by uuid,pending_handoff_at timestamptz,
 payment_mode text,currency char(3),total_minor bigint,sender_paid_minor bigint,
 recipient_fee_minor bigint,escrow_state text,contents_category text,
 declared_value_minor bigint,insurance_minor bigint,weight_grams int,
 actual_weight_grams int,prohibited_attested boolean,cold_chain boolean,
 recipient_phone text DEFAULT 'synthetic_private_phone',pickup_code_hash text DEFAULT 'synthetic_private_hash');
CREATE TABLE logistics_custody_events(
 id uuid PRIMARY KEY, shipment_id uuid REFERENCES logistics_shipments,
 event_type text,station_id uuid,actor_user_id uuid,created_at timestamptz DEFAULT clock_timestamp());

-- These fixtures stand in for attestations that the live parcel service lacks.
CREATE TABLE fixture_identity(
 principal name PRIMARY KEY, person uuid NOT NULL UNIQUE, device uuid NOT NULL UNIQUE,
 site uuid REFERENCES credit_stations, until_at timestamptz NOT NULL);
CREATE TABLE fixture_scope(principal name REFERENCES fixture_identity,
 shipment_id uuid REFERENCES logistics_shipments,PRIMARY KEY(principal,shipment_id));
CREATE TABLE fixture_quotes(
 id uuid PRIMARY KEY,shipment_id uuid REFERENCES logistics_shipments,target uuid REFERENCES credit_stations,
 before_minor bigint,total_minor bigint,currency char(3),sender_id uuid,original_g int,measured_g int,
 category text,declared_minor bigint,insurance_minor bigint,scale_id uuid,seal uuid,
 length_mm int,width_mm int,height_mm int,configured_bans text[],expires_at timestamptz);
CREATE TABLE fixture_positions(
 id uuid PRIMARY KEY,station_id uuid REFERENCES credit_stations,
 kind text CHECK(kind IN ('shelf','locker','cage')),length_mm int,width_mm int,height_mm int,
 max_g int,climate text,enabled boolean);
CREATE TABLE fixture_manifests(
 shipment_id uuid PRIMARY KEY REFERENCES logistics_shipments,anchor_id uuid REFERENCES logistics_custody_events,
 prior_event_id uuid REFERENCES logistics_custody_events,driver_id uuid,pieces int CHECK(pieces>0),
 authorization_id uuid UNIQUE,disposer_id uuid,valid_until timestamptz);
CREATE TABLE fixture_pieces(
 shipment_id uuid REFERENCES fixture_manifests,piece_id uuid UNIQUE,label uuid UNIQUE,seal uuid UNIQUE,
 PRIMARY KEY(shipment_id,piece_id));
CREATE TABLE fixture_signatures(
 id uuid PRIMARY KEY,shipment_id uuid,piece_id uuid,authorization_id uuid,
 person uuid,site uuid,kind text,previous_id uuid,valid_until timestamptz,
 FOREIGN KEY(shipment_id,piece_id) REFERENCES fixture_pieces);

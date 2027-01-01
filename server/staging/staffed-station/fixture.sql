-- Narrow synthetic upstream contracts only. The harness owns this database.
CREATE EXTENSION btree_gist;
CREATE TABLE users(id uuid PRIMARY KEY, country text DEFAULT 'HT', role text DEFAULT 'customer', is_active boolean DEFAULT true, deleted_at timestamptz, is_restricted boolean DEFAULT false, is_suspended boolean DEFAULT false, suspended_until timestamptz, pseudonymized_at timestamptz, deletion_finalized_at timestamptz);
CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active boolean DEFAULT true,deleted_at timestamptz);
CREATE TABLE le_towns(id uuid PRIMARY KEY,country_code char(2),status text);
CREATE TABLE le_operators(id uuid PRIMARY KEY,town_id uuid,user_id uuid,status text,credential_status text,credential_expires_at timestamptz);
CREATE TABLE le_facilities(id uuid PRIMARY KEY,town_id uuid,operator_id uuid,kind text,status text,emergency_mode boolean DEFAULT false);
CREATE TABLE credit_stations(id uuid PRIMARY KEY,country_code char(2),owner_user_id uuid,status text);
CREATE TABLE warehouses(id int PRIMARY KEY,country char(2),is_active boolean DEFAULT true);
CREATE TABLE wms_tenants(id uuid PRIMARY KEY,operator_business_id int,active boolean DEFAULT true);
CREATE TABLE wms_clients(id uuid PRIMARY KEY,tenant_id uuid,active boolean DEFAULT true,business_id integer);
CREATE TABLE wms_assignments(custody_id uuid,user_id uuid,PRIMARY KEY(custody_id,user_id));
CREATE TABLE wms_custodies(id uuid PRIMARY KEY,tenant_id uuid,client_id uuid,warehouse_id int,
 active boolean DEFAULT true, UNIQUE(id,warehouse_id));
CREATE TABLE food_restaurants(id bigint PRIMARY KEY,business_id bigint,status text);
CREATE TABLE restaurant_locations(id bigint PRIMARY KEY,restaurant_id bigint,address_country text,status text,name text DEFAULT 'Fixture');
CREATE TABLE restaurant_devices(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,
 source_app_device_id bigint,device_role text,pairing_source text,status text);
CREATE TABLE restaurant_app_devices(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,
 app_key text,status text,device_token_expires_at timestamptz, device_token_hash varchar(64));
CREATE TABLE business_members(id bigint PRIMARY KEY,business_id int,member_id uuid,owner_id uuid,role text,
 status text,permission_version integer DEFAULT 1,access_valid_until timestamptz,expires_at timestamptz);
CREATE TABLE restaurant_location_memberships(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,
 membership_id bigint,status text,role_override text);
CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);
CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow boolean);
CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
CREATE TABLE business_time_entries(id bigint PRIMARY KEY,business_id int,user_id uuid,location_id bigint,
 clock_in_at timestamptz,clock_out_at timestamptz,voided_at timestamptz,system_closed_at timestamptz,
 breaks jsonb DEFAULT '[]');
CREATE TABLE restaurant_shift_ledger_events(id bigserial PRIMARY KEY,business_id int,restaurant_id bigint,location_id bigint,
 employee_user_id uuid,time_entry_id bigint,event_type text,after_clock_in_at timestamptz);
CREATE TABLE restaurant_training_modules(id bigint PRIMARY KEY,restaurant_id bigint,is_active boolean DEFAULT true,current_version int DEFAULT 1);
CREATE TABLE restaurant_training_assignments(id bigint PRIMARY KEY,module_id bigint,user_id uuid,restaurant_id bigint,status text);
CREATE TABLE restaurant_training_completions(id bigint PRIMARY KEY,assignment_id bigint,passed boolean,
 module_version int,completed_at timestamptz,expires_at timestamptz);
CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,origin_station_id uuid,dest_station_id uuid,status text,pending_handoff text);
CREATE TABLE credit_station_transactions(id uuid PRIMARY KEY,station_id uuid,kind text,status text);
CREATE TABLE restaurant_pos_receipt_events(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,food_order_id bigint);
CREATE TABLE restaurant_printer_jobs(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,food_order_id bigint,
 job_type text,status text);
CREATE TABLE food_orders(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint);

-- Synthetic permission rows exercise the existing effective permission resolver.
INSERT INTO team_permissions VALUES (1,'pos.manage'),(2,'pos.use');
INSERT INTO team_roles VALUES (1,'manager'),(2,'representative'),(3,'employee');
INSERT INTO team_role_permissions VALUES (1,1,true),(1,2,true),(2,2,true),(3,2,false);
-- An unrelated principal has no privileges on the new schema.
CREATE ROLE fixture_bystander NOLOGIN;

-- Synthetic subset of parcels (20261217110000) and restaurant support (320).
CREATE TABLE logistics_custody_events(id uuid PRIMARY KEY,shipment_id uuid REFERENCES logistics_shipments,
 station_id uuid REFERENCES credit_stations,event_type text);
CREATE TABLE restaurant_support_cases(id bigint PRIMARY KEY,restaurant_id bigint,order_id bigint REFERENCES food_orders,
 status text,due_at timestamptz,archived_at timestamptz);
INSERT INTO team_permissions VALUES (3,'support.view'),(4,'support.manage');
-- No production role changes. Only this synthetic manager has support access by default.
INSERT INTO team_role_permissions VALUES (1,3,true),(1,4,true);
ALTER TABLE credit_stations ADD COLUMN cash_out_available boolean DEFAULT false;

-- A missing external observation is a hard stop. This is deliberately test
-- input, not a new source of device health, parcel capacity or cash proof.
CREATE TABLE fixture_service_observations (
 link_id uuid,desk_id uuid,service text,duty_id uuid,
 observed_at timestamptz,valid_until timestamptz,
 scheduled boolean,holiday_closed boolean,paused boolean,staffed boolean,device_ready boolean,
 accepting boolean,space_confirmed boolean,currency char(3),cash_confirmed boolean,
 PRIMARY KEY(link_id,desk_id,service)
);

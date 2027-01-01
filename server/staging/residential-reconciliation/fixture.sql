-- Disposable projections only: never install via migration runner.
DO $$ BEGIN
 IF current_database()<>'residential_reconciliation_fixture' OR inet_server_addr() IS NOT NULL
 THEN RAISE EXCEPTION 'fixture only'; END IF;
END $$;
CREATE ROLE residential_a LOGIN NOINHERIT;
CREATE ROLE residential_b LOGIN NOINHERIT;
CREATE SCHEMA r02;
REVOKE ALL ON SCHEMA r02 FROM PUBLIC;
-- These are hypothetical authority/evidence inputs, NOT a lease registry,
-- payment ledger, issued invoices, or product policy.
CREATE TABLE r02.scope(
 lease_id uuid PRIMARY KEY, resident uuid NOT NULL, reader name NOT NULL,
 facility uuid NOT NULL, unit_id uuid NOT NULL, accepted_contract uuid NOT NULL UNIQUE,
 currency char(3) NOT NULL, lease_start date NOT NULL, lease_end date NOT NULL,
 retained boolean NOT NULL, CHECK(lease_end>lease_start));
CREATE TABLE r02.period(
 id uuid PRIMARY KEY, lease_id uuid NOT NULL REFERENCES r02.scope,
 starts date NOT NULL, ends date NOT NULL, due_on date NOT NULL,
 sealed boolean NOT NULL, UNIQUE(lease_id,starts,ends), CHECK(ends>starts));
CREATE TABLE r02.charge_evidence(
 id uuid PRIMARY KEY, period_id uuid NOT NULL REFERENCES r02.period,
 lease_id uuid NOT NULL, resident uuid NOT NULL, facility uuid NOT NULL,
 currency char(3) NOT NULL, contract uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('rent','utility')), amount numeric(20,0) NOT NULL CHECK(amount>=0),
 evidence_ref uuid NOT NULL UNIQUE);
CREATE TABLE r02.meter_evidence(
 charge_id uuid PRIMARY KEY REFERENCES r02.charge_evidence,
 lease_id uuid NOT NULL, facility uuid NOT NULL, unit_id uuid NOT NULL,
 meter_id uuid NOT NULL, starts date NOT NULL, ends date NOT NULL,
 start_reading bigint NOT NULL CHECK(start_reading>=0),
 end_reading bigint NOT NULL CHECK(end_reading>=0),
 tariff_ref uuid NOT NULL, rate_minor bigint NOT NULL CHECK(rate_minor>=0),
 disputed boolean NOT NULL, reviewed boolean NOT NULL);
-- Evidence projections are read-only inputs, not a settlement event or wallet.
CREATE TABLE r02.observed_receipt(
 evidence_ref uuid PRIMARY KEY, charge_id uuid NOT NULL REFERENCES r02.charge_evidence,
 lease_id uuid NOT NULL, resident uuid NOT NULL, currency char(3) NOT NULL,
 amount numeric(20,0) NOT NULL CHECK(amount>0), independently_matched boolean NOT NULL,
 observed_on date NOT NULL);
GRANT USAGE ON SCHEMA r02 TO residential_a,residential_b;

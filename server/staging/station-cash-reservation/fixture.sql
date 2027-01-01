-- Disposable projections of existing staffed Station source rows; no actual
-- cash, wallet, card, transaction, device, reservation or provider connection.
CREATE TABLE public.users(id uuid PRIMARY KEY,is_active boolean NOT NULL,deleted_at timestamptz);
CREATE TABLE public.credit_stations(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL REFERENCES users,country_code char(2) NOT NULL,status text NOT NULL,cash_out_available boolean NOT NULL);
CREATE TABLE public.credit_station_reservations(id uuid PRIMARY KEY,station_id uuid NOT NULL REFERENCES credit_stations,customer_user_id uuid NOT NULL REFERENCES users,kind text NOT NULL,amount_minor bigint NOT NULL,currency_code char(3) NOT NULL,status text NOT NULL,expires_at timestamptz NOT NULL);
CREATE TABLE public.credit_station_sessions(id uuid PRIMARY KEY,station_id uuid NOT NULL REFERENCES credit_stations,kind text NOT NULL,amount_minor bigint NOT NULL,currency_code char(3) NOT NULL,status text NOT NULL,customer_user_id uuid REFERENCES users,transaction_id uuid,expires_at timestamptz NOT NULL);
CREATE ROLE cash_claim_a LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE cash_claim_b LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE cash_claim_foreign LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE cash_expiry LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE cash_reviewer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

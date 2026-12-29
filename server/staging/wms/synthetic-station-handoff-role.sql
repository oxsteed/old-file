-- Separate fixture-only observer. No sensitive source select, no schema
-- ownership, no write/checkout/dispatch or live runtime role change.
CREATE ROLE proof_station_handoff_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA public TO proof_station_handoff_reader;
GRANT EXECUTE ON FUNCTION wms_inspect_station_handoff(uuid,uuid,uuid,uuid) TO proof_station_handoff_reader;

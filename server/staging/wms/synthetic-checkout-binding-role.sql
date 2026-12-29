-- Synthetic restricted login only. No live provisioning or direct row grants.
CREATE ROLE proof_checkout_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;
GRANT USAGE ON SCHEMA public TO proof_checkout_writer;
GRANT EXECUTE ON FUNCTION wms_rehearse_checkout_bind(uuid,uuid,uuid,bigint,uuid) TO proof_checkout_writer;

-- Same restricted synthetic writer, only exact scoped station function.
GRANT EXECUTE ON FUNCTION wms_rehearse_station_promise(uuid,uuid,uuid,integer,bigint,uuid,uuid,uuid,uuid,text,text) TO proof_checkout_writer;

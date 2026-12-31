-- Review-only provisioning; no activation, LOGIN or password.
BEGIN;
CREATE ROLE oxsteed_hub_dock_schedule NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_hub_dock_schedule;
GRANT EXECUTE ON FUNCTION dock_list(uuid,text,text),dock_board(uuid,text,text,uuid,date),dock_availability(uuid,text,text,uuid,date,text,uuid,uuid),dock_execute(uuid,text,text,uuid,jsonb),dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid) TO oxsteed_hub_dock_schedule;
CREATE ROLE oxsteed_hub_dock_ops_read NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_hub_dock_ops_read;
GRANT EXECUTE ON FUNCTION dock_operation_summary(uuid,text,text,uuid,uuid) TO oxsteed_hub_dock_ops_read;
CREATE ROLE oxsteed_hub_dock_ops_write NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_hub_dock_ops_write;
GRANT EXECUTE ON FUNCTION dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text) TO oxsteed_hub_dock_ops_write;
CREATE ROLE oxsteed_hub_dock_yard_read NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_hub_dock_yard_read;
GRANT EXECUTE ON FUNCTION dock_yard_summary(uuid,text,text,uuid,uuid) TO oxsteed_hub_dock_yard_read;
CREATE ROLE oxsteed_hub_dock_yard_write NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO oxsteed_hub_dock_yard_write;
GRANT EXECUTE ON FUNCTION dock_record_yard(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text) TO oxsteed_hub_dock_yard_write;
COMMIT;

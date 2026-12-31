-- SELECT FOR UPDATE/SHARE requires UPDATE privilege, but operational roles
-- must never change provisioning resources, entitlements or grants.
CREATE FUNCTION hub_ops_lock_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_user IN ('oxsteed_hub_merchant','oxsteed_hub_operator') THEN
   RAISE EXCEPTION 'Hub provisioning is immutable to operational roles' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_ops_resource_lock_only BEFORE UPDATE ON wms_capacity_resources FOR EACH ROW EXECUTE FUNCTION hub_ops_lock_only();
CREATE TRIGGER hub_ops_entitlement_lock_only BEFORE UPDATE ON wms_capacity_entitlements FOR EACH ROW EXECUTE FUNCTION hub_ops_lock_only();
CREATE TRIGGER hub_ops_operator_grant_lock_only BEFORE UPDATE ON wms_capacity_operator_grants FOR EACH ROW EXECUTE FUNCTION hub_ops_lock_only();

CREATE FUNCTION hub_ops_reservation_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_ops_sites WHERE custody_id=OLD.custody_id) THEN RETURN NEW; END IF;
 IF NOT ((OLD.status='held' AND NEW.status IN ('confirmed','cancelled','expired'))
      OR (OLD.status='confirmed' AND NEW.status IN ('occupied','cancelled'))
      OR (OLD.status='occupied' AND NEW.status='released')) THEN
   RAISE EXCEPTION 'Invalid Hub rental transition' USING ERRCODE='23514';
 END IF;
 IF (to_jsonb(OLD)-ARRAY['status','updated_at','cancellation_reason','slot'])<>
    (to_jsonb(NEW)-ARRAY['status','updated_at','cancellation_reason','slot']) THEN
   RAISE EXCEPTION 'Immutable Hub rental contract' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_ops_reservation_transition_guard BEFORE UPDATE ON wms_capacity_reservations FOR EACH ROW EXECUTE FUNCTION hub_ops_reservation_transition();

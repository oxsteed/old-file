-- STAGED only. Extend an existing WMS rate draft before its two-person approval.
-- No live pricing or charges; do not grant or migrate until reviewed.
CREATE TABLE wms_capacity_rate_terms (
  draft_id uuid NOT NULL,custody_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  unit_minor bigint NOT NULL CHECK(unit_minor>=0),
  period_seconds integer NOT NULL CHECK(period_seconds BETWEEN 60 AND 2678400),
  PRIMARY KEY(draft_id,custody_id,resource_id),
  FOREIGN KEY(draft_id,custody_id) REFERENCES wms_rate_drafts(id,custody_id),
  FOREIGN KEY(resource_id,custody_id) REFERENCES wms_capacity_entitlements(resource_id,custody_id)
);

CREATE FUNCTION wms_guard_capacity_terms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE region text; terms wms_rate_drafts%ROWTYPE;
BEGIN
  -- Same custody lock used by existing rate approval; concurrent approval
  -- cannot commit between the draft check and the terms insertion.
  region:=wms_lock_rate_review(NEW.custody_id,NEW.created_by,'draft');
  SELECT * INTO STRICT terms FROM wms_rate_drafts WHERE id=NEW.draft_id AND custody_id=NEW.custody_id;
  IF terms.created_by<>NEW.created_by OR terms.country<>region
    OR terms.valid_from<=(clock_timestamp() AT TIME ZONE 'UTC')::date
    OR EXISTS(SELECT 1 FROM wms_rate_cards WHERE draft_id=NEW.draft_id)
    OR NOT EXISTS(SELECT 1 FROM wms_capacity_entitlements e
      JOIN wms_capacity_resources r ON r.id=e.resource_id AND r.tenant_id=e.tenant_id AND r.warehouse_id=e.warehouse_id
      WHERE e.resource_id=NEW.resource_id AND e.custody_id=NEW.custody_id AND e.active AND e.can_reserve AND r.active)
  THEN RAISE EXCEPTION 'invalid capacity terms' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wms_guard_capacity_terms() FROM PUBLIC;
CREATE TRIGGER wms_capacity_terms_guard BEFORE INSERT ON wms_capacity_rate_terms
  FOR EACH ROW EXECUTE FUNCTION wms_guard_capacity_terms();
CREATE TRIGGER wms_capacity_terms_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wms_capacity_rate_terms
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
-- Only approved drafts are eligible. Raw rate values are never inferred from
-- the logistics registry's percentage or its USD-denominated fields.
CREATE VIEW wms_approved_capacity_rates AS
  SELECT x.draft_id,x.custody_id,x.resource_id,x.unit_minor,x.period_seconds,
    a.country,a.currency,a.decimals,a.valid_from,a.valid_until,a.version,
    a.pricing_rule_id,a.pricing_rule_version,a.approved_at
  FROM wms_capacity_rate_terms x JOIN wms_approved_rates a
    ON a.id=x.draft_id AND a.custody_id=x.custody_id;

-- A persisted accepted rate must be the exact approved card and resource
-- referenced by the immutable contract. No mutable resource-price fallback.
ALTER TABLE wms_capacity_reservations
  ADD FOREIGN KEY(rate_draft_id,custody_id,resource_id)
    REFERENCES wms_capacity_rate_terms(draft_id,custody_id,resource_id),
  ADD FOREIGN KEY(rate_draft_id,custody_id)
    REFERENCES wms_rate_cards(draft_id,custody_id);
CREATE FUNCTION wms_check_capacity_rate_snapshot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE t wms_approved_capacity_rates%ROWTYPE; secs numeric; total numeric;
BEGIN
  SELECT * INTO STRICT t FROM wms_approved_capacity_rates
   WHERE draft_id=NEW.rate_draft_id AND custody_id=NEW.custody_id AND resource_id=NEW.resource_id;
  secs:=extract(epoch FROM NEW.ends_at-NEW.starts_at);
  total:=secs/t.period_seconds*NEW.units*t.unit_minor;
  IF NEW.currency<>t.currency OR NEW.pricing_version<>t.version
    OR NEW.starts_at < t.valid_from::timestamp AT TIME ZONE 'UTC'
    OR NEW.ends_at > t.valid_until::timestamp AT TIME ZONE 'UTC'
    OR secs<=0 OR mod(secs,t.period_seconds)<>0 OR total<>NEW.price_minor
    OR NOT EXISTS(SELECT 1 FROM wms_capacity_resources WHERE id=NEW.resource_id AND kind=NEW.resource_kind)
    THEN RAISE EXCEPTION 'invalid capacity rate snapshot' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wms_check_capacity_rate_snapshot() FROM PUBLIC;
CREATE TRIGGER wms_capacity_snapshot_on_insert BEFORE INSERT ON wms_capacity_reservations
  FOR EACH ROW EXECUTE FUNCTION wms_check_capacity_rate_snapshot();
CREATE TRIGGER wms_capacity_snapshot_immutable BEFORE UPDATE OF id,tenant_id,warehouse_id,resource_id,
  custody_id,client_id,actor_id,rate_draft_id,resource_kind,request_digest,units,starts_at,ends_at,currency,price_minor,pricing_version
  ON wms_capacity_reservations FOR EACH ROW EXECUTE FUNCTION wms_immutable();

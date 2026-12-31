-- Real operational composition, disabled until an authorized readiness review.
-- No synthetic balance, payment, seed, grant or physical-resource assertion.
CREATE TABLE hub_ops_sites (
  custody_id uuid PRIMARY KEY REFERENCES wms_custodies(id) ON DELETE RESTRICT,
  enabled boolean NOT NULL DEFAULT false,
  revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
  approved_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  approved_at timestamptz,
  CHECK(NOT enabled OR (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
CREATE TABLE hub_ops_onboarding (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_business_id integer NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  warehouse_id integer NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL UNIQUE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','rejected','provisioned')),
  approved_by uuid REFERENCES users(id) ON DELETE RESTRICT,
  decided_at timestamptz,
  custody_id uuid UNIQUE REFERENCES wms_custodies(id) ON DELETE RESTRICT,
  CHECK((status='pending' AND approved_by IS NULL AND decided_at IS NULL) OR (status<>'pending' AND approved_by IS NOT NULL AND decided_at IS NOT NULL)),
  CHECK((status='provisioned')=(custody_id IS NOT NULL))
);
CREATE UNIQUE INDEX hub_ops_one_onboarding_pending ON hub_ops_onboarding(merchant_business_id,warehouse_id) WHERE status='pending';
CREATE TABLE hub_ops_intakes (
  custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id),
  lpn_id uuid PRIMARY KEY,
  pallet_id uuid NOT NULL,
  appointment_id uuid NOT NULL REFERENCES dock_arrivals(appointment_id),
  FOREIGN KEY(lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id),
  FOREIGN KEY(pallet_id,custody_id) REFERENCES wms_capacity_reservations(id,custody_id)
);
CREATE TABLE hub_ops_batch_jobs (
  custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id),
  plan_id uuid PRIMARY KEY,
  job_id uuid UNIQUE REFERENCES jobs(id) ON DELETE RESTRICT,
  helper_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  CHECK((job_id IS NULL)=(helper_id IS NULL)),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id)
);
CREATE TABLE hub_ops_quality_dispositions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id),
  plan_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  disposition text NOT NULL CHECK(disposition IN ('hold','rework_requested','disposal_requested')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id)
);
CREATE TABLE hub_ops_commands (
  request_id uuid PRIMARY KEY,
  custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id),
  actor_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK(kind IN ('rent','cancelRental','operatorCancel','window','recipe','plan','confirm','occupy','release','expire','invite','asn','receive','putaway','reconcile','approve','issue','output','review','qualityRelease','qualityDisposition')),
  fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  reference_id uuid NOT NULL,
  outcome text NOT NULL CHECK(outcome IN ('held','confirmed','occupied','cancelled','expired','released','invited','requested','received','asn','putaway','reconcile','approved','draft','planned','issued','quarantine','passed','failed','hold','rework_requested','disposal_requested')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX hub_ops_command_history ON hub_ops_commands(custody_id,reference_id,created_at);
CREATE FUNCTION hub_ops_lock_site(site uuid,actor uuid,mode text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF mode='merchant' THEN
   IF NOT wms_lock_portal(site,actor,'HT') THEN RETURN false; END IF;
 ELSIF mode='operator' THEN
   IF NOT wms_lock_scope(actor,'HT',site) THEN RETURN false; END IF;
 ELSE RETURN false;
 END IF;
 PERFORM 1 FROM hub_ops_sites s JOIN users u ON u.id=actor
 WHERE s.custody_id=site AND s.enabled AND s.approved_at IS NOT NULL AND u.deleted_at IS NULL AND u.is_active
   AND upper(trim(u.country))='HT' AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false)
   AND NOT coalesce(u.is_suspended,false) FOR SHARE OF s,u;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION hub_ops_lock_site(uuid,uuid,text) FROM PUBLIC;
CREATE FUNCTION hub_ops_job_assignment(site uuid,job uuid,merchant uuid,actor uuid,mode text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE helper uuid;
BEGIN
 IF NOT hub_ops_lock_site(site,actor,mode) OR NOT EXISTS(SELECT 1 FROM wms_merchant_scopes m WHERE m.id=site AND m.owner_id=merchant) THEN RETURN NULL; END IF;
 SELECT j.assigned_helper_id INTO helper FROM jobs j JOIN users u ON u.id=j.assigned_helper_id
 WHERE j.id=job AND j.client_id=merchant AND j.status='in_progress' AND u.is_active AND u.deleted_at IS NULL
   AND upper(trim(u.country))='HT' AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false)
   AND NOT coalesce(u.is_suspended,false) AND u.id<>j.client_id FOR SHARE OF j,u;
 RETURN helper;
END $$;
REVOKE ALL ON FUNCTION hub_ops_job_assignment(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
CREATE FUNCTION hub_ops_jobs(site uuid,merchant uuid) RETURNS TABLE(id uuid,title text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(site,merchant,'merchant') THEN RETURN; END IF;
 RETURN QUERY SELECT j.id,j.title::text FROM jobs j JOIN users u ON u.id=j.assigned_helper_id
 WHERE j.client_id=merchant AND j.status='in_progress' AND u.is_active AND u.deleted_at IS NULL
  AND upper(trim(u.country))='HT' AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false)
  AND NOT coalesce(u.is_suspended,false) ORDER BY j.id LIMIT 100;
END $$;
REVOKE ALL ON FUNCTION hub_ops_jobs(uuid,uuid) FROM PUBLIC;
CREATE TRIGGER hub_ops_intake_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_ops_intakes FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_ops_job_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_ops_batch_jobs FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_ops_disposition_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_ops_quality_dispositions FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_ops_command_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_ops_commands FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- New operational QA codes are a fixed vocabulary, never free-text notes.
ALTER TABLE wms_assembly_bom_checks ADD CONSTRAINT hub_ops_quality_code CHECK(check_code IN ('weight','seal','appearance','label','quantity','dimensions','packaging','lot_traceability'));

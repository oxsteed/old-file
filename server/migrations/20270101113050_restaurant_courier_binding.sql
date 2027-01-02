-- Source identity remains in the shared binding. Never copy meal-payment
-- or customer contact data into a second ledger.
ALTER TABLE delivery_source_bindings DROP CONSTRAINT IF EXISTS delivery_source_bindings_check;
ALTER TABLE delivery_source_bindings ADD CONSTRAINT delivery_source_bindings_check
 CHECK ((source_type='marketplace_suborder' AND leg='dispatch') OR
        (source_type='tool_booking' AND leg IN ('outbound','return')) OR
        (source_type='restaurant_order' AND leg='dispatch'));

CREATE OR REPLACE FUNCTION restaurant_courier_binding_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE o food_orders%ROWTYPE; j delivery_jobs%ROWTYPE;
BEGIN
 IF NEW.source_type <> 'restaurant_order' THEN RETURN NEW; END IF;
 SELECT * INTO o FROM food_orders WHERE id=NEW.source_id FOR UPDATE;
 SELECT * INTO j FROM delivery_jobs WHERE id=NEW.delivery_job_id;
 IF o.id IS NULL OR o.status<>'ready' OR o.fulfillment_type<>'delivery' OR o.payment_status<>'paid'
  OR o.handed_off_at IS NOT NULL OR o.currency_code<>'USD'
  OR j.id IS NULL OR j.contents_category<>'food' OR j.perishable IS NOT TRUE
  OR j.handling_requirements->>'temperatureControl' IS DISTINCT FROM 'true' OR j.proof_preference<>'pin'
  OR NOT EXISTS (SELECT 1 FROM businesses b WHERE b.id=o.business_id AND b.user_id=j.customer_user_id AND b.deleted_at IS NULL)
  OR EXISTS(SELECT 1 FROM restaurant_runner_tasks t WHERE t.food_order_id=o.id AND t.restaurant_id=o.restaurant_id AND t.task_type='Delivery'
       AND (t.assigned_to IS NOT NULL OR t.picked_up_at IS NOT NULL OR t.status NOT IN ('Queued','Ready','Cancelled')))
 THEN RAISE EXCEPTION 'restaurant courier source unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER restaurant_courier_binding_admission BEFORE INSERT ON delivery_source_bindings
 FOR EACH ROW EXECUTE FUNCTION restaurant_courier_binding_guard();

-- All assignment/claim/offline writes lock the same food order, so neither
-- concurrent writer can own custody twice. Cancelled before pickup releases
-- the runner path; a returned/uncertain custody is held for reconciliation.
CREATE OR REPLACE FUNCTION restaurant_courier_runner_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.task_type<>'Delivery' OR NEW.food_order_id IS NULL THEN RETURN NEW; END IF;
 PERFORM 1 FROM food_orders WHERE id=NEW.food_order_id AND restaurant_id=NEW.restaurant_id FOR UPDATE;
 IF (NEW.assigned_to IS NOT NULL OR NEW.picked_up_at IS NOT NULL OR NEW.status NOT IN ('Queued','Ready','Cancelled'))
 AND EXISTS(SELECT 1 FROM delivery_source_bindings x JOIN delivery_jobs j ON j.id=x.delivery_job_id
    WHERE x.source_type='restaurant_order' AND x.source_id=NEW.food_order_id
      AND NOT (j.status='cancelled' AND j.picked_up_at IS NULL AND j.proof_verified_at IS NULL))
 THEN RAISE EXCEPTION 'restaurant courier already linked' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER restaurant_courier_runner_exclusion BEFORE INSERT OR UPDATE ON restaurant_runner_tasks
 FOR EACH ROW EXECUTE FUNCTION restaurant_courier_runner_guard();

-- Ordinary staff completion cannot certify successful delivery while a
-- courier is linked. Refund/cancel remain possible; dispatch eligibility
-- refuses the changed source and physical custody needs reconciliation.
CREATE OR REPLACE FUNCTION restaurant_courier_food_order_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='completed' AND OLD.status IS DISTINCT FROM NEW.status AND
 EXISTS(SELECT 1 FROM delivery_source_bindings x JOIN delivery_jobs j ON j.id=x.delivery_job_id
   WHERE x.source_type='restaurant_order' AND x.source_id=OLD.id
     AND NOT (j.status='cancelled' AND j.picked_up_at IS NULL AND j.proof_verified_at IS NULL)
     AND NOT (j.status='delivered' AND j.delivered_at IS NOT NULL AND j.proof_verified_at IS NOT NULL
       AND EXISTS(SELECT 1 FROM delivery_proofs p WHERE p.delivery_job_id=j.id AND p.proof_type='pin'
         AND p.verification_status='verified' AND p.verified_at IS NOT NULL AND p.verified_by_user_id=j.proof_verified_by_user_id)))
 THEN RAISE EXCEPTION 'verified courier delivery required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER restaurant_courier_food_order_completion BEFORE UPDATE OF status ON food_orders
 FOR EACH ROW EXECUTE FUNCTION restaurant_courier_food_order_guard();

CREATE OR REPLACE FUNCTION restaurant_courier_binding_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.source_type='restaurant_order' OR (TG_OP='UPDATE' AND NEW.source_type='restaurant_order') THEN
  RAISE EXCEPTION 'restaurant courier binding is immutable' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END $$;
CREATE TRIGGER restaurant_courier_binding_immutable_guard BEFORE UPDATE OR DELETE ON delivery_source_bindings
 FOR EACH ROW EXECUTE FUNCTION restaurant_courier_binding_immutable();

-- One policy for all case entry points, including direct routing, signed
-- channel ingress, guest verification and reopened conversations.
-- Existing rows are NOT backfilled or repriced; deadlines are snapshots
-- for a single active cycle. Elapsed time is measured 24x7.
CREATE OR REPLACE FUNCTION support_sla_area(p_area text, p_category text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE lower(replace(trim(COALESCE(NULLIF(p_area,''),p_category,'')), '-', '_'))
    WHEN 'money_credit' THEN 'money_credit' WHEN 'billing' THEN 'money_credit'
    WHEN 'jobs_bookings' THEN 'jobs_bookings' WHEN 'jobs' THEN 'jobs_bookings' WHEN 'dispute' THEN 'jobs_bookings'
    WHEN 'food_restaurant' THEN 'food_restaurant'
    WHEN 'business' THEN 'business' WHEN 'sales' THEN 'business'
    WHEN 'account_verification' THEN 'account_verification' WHEN 'account_verify' THEN 'account_verification'
    WHEN 'account' THEN 'account_verification' WHEN 'verification' THEN 'account_verification'
    WHEN 'accessibility' THEN 'account_verification'
    WHEN 'logistics_stations' THEN 'logistics_stations' WHEN 'logistics_station' THEN 'logistics_stations'
    WHEN 'technical' THEN 'technical' WHEN 'safety' THEN 'safety'
    ELSE 'other' END
$$;

CREATE OR REPLACE FUNCTION support_sla_policy(p_business_id integer, p_area text, p_category text, p_priority text,
  p_ignore_platform boolean DEFAULT false)
RETURNS TABLE(claim_minutes integer, first_response_minutes integer, resolution_hours integer)
LANGUAGE sql STABLE AS $$
  WITH normalized AS (
    SELECT support_sla_area(p_area,p_category) AS area,
           CASE WHEN p_priority IN ('urgent','high','normal','low') THEN p_priority ELSE 'normal' END AS priority
  ), promises(area,urgent,high,normal,low) AS (
    -- Exactly the existing public Support Hub area/priority promises.
    VALUES ('money_credit',1,4,24,72),('jobs_bookings',2,8,24,72),
           ('food_restaurant',1,4,24,72),('business',4,8,48,96),
           ('account_verification',2,8,24,72),('logistics_stations',2,8,24,72),
           ('technical',1,4,24,72),('safety',1,2,12,48),('other',1,4,24,72)
  ), fallback AS (
    SELECT n.area,n.priority,
      CASE n.priority WHEN 'urgent' THEN 60 WHEN 'high' THEN 240 WHEN 'low' THEN 4320 ELSE 1440 END AS claim_minutes,
      60 * CASE n.priority WHEN 'urgent' THEN p.urgent WHEN 'high' THEN p.high WHEN 'low' THEN p.low ELSE p.normal END AS reply_minutes,
      -- Existing legacy analytics resolution intervals, not new guessed targets.
      CASE n.priority WHEN 'urgent' THEN 12 WHEN 'high' THEN 24 WHEN 'low' THEN 96 ELSE 48 END AS resolution_hours
    FROM normalized n JOIN promises p ON p.area=n.area
  ), effective AS (
    SELECT f.area, f.priority,
      COALESCE(o.claim_minutes,f.claim_minutes) AS claim_minutes,
      COALESCE(CASE WHEN t.first_response_target_minutes BETWEEN 1 AND 10080 THEN t.first_response_target_minutes END,o.first_response_minutes,f.reply_minutes) AS reply_minutes,
      COALESCE(CASE WHEN t.resolution_target_hours BETWEEN 1 AND 8760 THEN t.resolution_target_hours END,o.resolution_hours,f.resolution_hours) AS resolution_hours,
      f.reply_minutes AS public_reply_minutes
    FROM fallback f
    LEFT JOIN support_platform_sla_overrides o ON o.area=f.area AND o.priority=f.priority AND NOT p_ignore_platform
    LEFT JOIN support_sla_targets t ON t.business_id=p_business_id AND t.priority=f.priority
      AND COALESCE(t.active,TRUE)
  ), capped AS (
    SELECT *, CASE WHEN area='safety' AND priority IN ('urgent','high')
      THEN LEAST(reply_minutes,public_reply_minutes) ELSE reply_minutes END AS effective_reply
    FROM effective
  )
  SELECT LEAST(claim_minutes,effective_reply,CASE WHEN area='safety' THEN 120 ELSE claim_minutes END),
         effective_reply, GREATEST(resolution_hours, (effective_reply+59)/60)
  FROM capped
$$;

CREATE OR REPLACE FUNCTION materialize_support_sla_cycle()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  policy record;
  cycle_at timestamptz;
  reopening boolean := false;
BEGIN
  -- Marketplace internal obligations have their own independent SLA lifecycle.
  IF NEW.linked_type IS NOT DISTINCT FROM 'marketplace_sla_obligation' THEN
    RETURN NEW;
  END IF;
  IF NEW.status IN ('resolved','closed','merged','pending_verification') THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' THEN
    reopening := OLD.status IN ('resolved','closed');
    IF NOT reopening AND OLD.status<>'pending_verification' THEN
      RETURN NEW;
    END IF;
    IF OLD.status='pending_verification' AND (NEW.guest_verified_at IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status) THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT * INTO STRICT policy FROM support_sla_policy(NEW.business_id,NEW.area,NEW.category,NEW.priority);
  IF TG_OP='INSERT' THEN
    -- Rolling deploys may still supply old policy deadlines. Preserve
    -- stricter explicit promises, but never allow those writers to widen
    -- the authoritative cycle or put claim after first response/resolution.
    cycle_at := COALESCE(NEW.created_at AT TIME ZONE 'UTC', now());
    NEW.sla_resolution_target := LEAST(NEW.sla_resolution_target,
      (cycle_at + policy.resolution_hours*INTERVAL '1 hour') AT TIME ZONE 'UTC');
    NEW.sla_first_response_target := LEAST(NEW.sla_first_response_target,
      (cycle_at + policy.first_response_minutes*INTERVAL '1 minute') AT TIME ZONE 'UTC',
      NEW.sla_resolution_target);
    NEW.sla_due_at := LEAST(NEW.sla_due_at,
      cycle_at + policy.claim_minutes*INTERVAL '1 minute',
      NEW.sla_first_response_target AT TIME ZONE 'UTC');
  ELSE
    cycle_at := now();
    NEW.sla_due_at := cycle_at + policy.claim_minutes*INTERVAL '1 minute';
    NEW.sla_first_response_target := (cycle_at + policy.first_response_minutes*INTERVAL '1 minute') AT TIME ZONE 'UTC';
    NEW.sla_resolution_target := (cycle_at + policy.resolution_hours*INTERVAL '1 hour') AT TIME ZONE 'UTC';
    NEW.first_response_at := NULL;
    NEW.sla_first_response_breached := FALSE;
    NEW.sla_resolution_breached := FALSE;
    NEW.sla_escalated_at := NULL;
    NEW.metadata := COALESCE(NEW.metadata,'{}'::jsonb) - 'sla_breached_priority'
      - 'sla_escalation_count' - 'sla_last_reescalated_at' - 'sla_first_notified_at' - 'sla_first_notification_pending';
    IF reopening THEN
      NEW.reopened_at := cycle_at;
      NEW.agent_id := NULL;
      NEW.assigned_at := NULL;
      NEW.resolved_at := NULL;
      NEW.closed_at := NULL;
      NEW.resolution_status := NULL;
      NEW.resolution_summary := NULL;
      NEW.resolution_reason_code := NULL;
      UPDATE conversation_assignments SET status='released', released_at=COALESCE(released_at,now()),
        duration_seconds=COALESCE(duration_seconds,EXTRACT(EPOCH FROM now()-claimed_at)::integer)
        WHERE conversation_id=NEW.id AND status='active';
      UPDATE support_queue SET status='removed',removed_at=now()
        WHERE conversation_id=NEW.id AND status<>'removed';
      UPDATE support_queue SET status='waiting',removed_at=NULL,reason_removed=NULL,
        routed_to_agent_id=NULL,claimed_at=NULL,queued_at=now(),time_in_queue_seconds=NULL,priority=NEW.priority
        WHERE id=(SELECT id FROM support_queue WHERE conversation_id=NEW.id AND business_id IS NOT DISTINCT FROM NEW.business_id
          ORDER BY created_at DESC,id DESC LIMIT 1);
      IF NOT FOUND AND NEW.business_id IS NOT NULL THEN
        INSERT INTO support_queue(business_id,conversation_id,priority,status)
          VALUES(NEW.business_id,NEW.id,NEW.priority,'waiting');
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER materialize_support_sla_cycle
BEFORE INSERT OR UPDATE OF status ON support_conversations
FOR EACH ROW EXECUTE FUNCTION materialize_support_sla_cycle();

-- Extend the existing append-only lifecycle record, not mutable case metadata:
-- preserve a completed cycle's evidence before resetting its live deadlines.
CREATE OR REPLACE FUNCTION record_support_conversation_lifecycle_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cycle_metadata jsonb := '{}'::jsonb;
BEGIN
  IF TG_OP='UPDATE' AND OLD.status IN ('resolved','closed') AND NEW.status NOT IN ('resolved','closed','merged') THEN
    cycle_metadata := jsonb_build_object('previous_sla_cycle',jsonb_build_object(
      'created_at',OLD.created_at,'reopened_at',OLD.reopened_at,'guest_verified_at',OLD.guest_verified_at,
      'priority',OLD.priority,'assigned_at',OLD.assigned_at,'first_response_at',OLD.first_response_at,
      'resolved_at',OLD.resolved_at,'closed_at',OLD.closed_at,
      'sla_due_at',OLD.sla_due_at,'sla_escalated_at',OLD.sla_escalated_at,
      'sla_first_response_target',OLD.sla_first_response_target,'sla_resolution_target',OLD.sla_resolution_target,
      'sla_first_response_breached',OLD.sla_first_response_breached,'sla_resolution_breached',OLD.sla_resolution_breached));
  END IF;
  IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO support_conversation_lifecycle_events(conversation_id,status_from,status_to,changed_at,metadata)
    VALUES(NEW.id,CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.status END,NEW.status,CURRENT_TIMESTAMP,cycle_metadata);
  END IF;
  RETURN NEW;
END
$$;

REVOKE ALL ON FUNCTION public.record_support_conversation_lifecycle_event() FROM PUBLIC;

-- Only actual public staff communication counts. A failed/queued provider
-- attempt cannot satisfy first response. On success, use acknowledgement
-- time, not the original request time. A late old-cycle acknowledgement
-- cannot satisfy a new reopened case. System/AI context notes are excluded.
CREATE OR REPLACE FUNCTION record_support_public_first_response()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE acknowledged_at timestamp;
BEGIN
  IF NEW.is_agent IS NOT TRUE OR NEW.sender_id IS NULL
     OR NEW.message_type IN ('internal_note','system')
     OR (NEW.message_type IN ('outbound_email','outbound_channel') AND NEW.status IS NULL)
     OR COALESCE(NEW.status,'sent') NOT IN ('sent','delivered','read') THEN
    RETURN NEW;
  END IF;
  IF TG_OP='UPDATE' THEN
    IF OLD.status IN ('sent','delivered','read') OR
      (OLD.status IS NULL AND NEW.message_type NOT IN ('outbound_email','outbound_channel')) THEN RETURN NEW; END IF;
  END IF;
  acknowledged_at := CASE WHEN TG_OP='INSERT' THEN COALESCE(NEW.created_at,now() AT TIME ZONE 'UTC')
                         ELSE clock_timestamp() AT TIME ZONE 'UTC' END;
  UPDATE support_conversations sc SET first_response_at=acknowledged_at
   WHERE sc.id=NEW.conversation_id AND sc.first_response_at IS NULL
     AND sc.status NOT IN ('resolved','closed','merged','pending_verification')
     AND sc.linked_type IS DISTINCT FROM 'marketplace_sla_obligation'
     AND (sc.reopened_at IS NULL OR NEW.created_at >= sc.reopened_at AT TIME ZONE 'UTC')
     AND (sc.guest_verified_at IS NULL OR NEW.created_at >= sc.guest_verified_at AT TIME ZONE 'UTC');
  RETURN NEW;
END
$$;
CREATE TRIGGER record_support_public_first_response
AFTER INSERT OR UPDATE OF status ON support_conversation_messages
FOR EACH ROW EXECUTE FUNCTION record_support_public_first_response();

-- During a rolling deployment an old HTTP worker may still update the
-- conversation directly after inserting an internal note or confirming an
-- old-cycle message. Ignore that false stamp when the thread has staff
-- activity but no qualifying acknowledged public message in the current
-- cycle. A nested canonical message event remains authoritative. Existing
-- historical timestamps, terminal records, and explicit no-message legacy
-- imports/fixtures are not rewritten. This is a compatibility fence, not
-- an authorization boundary.
CREATE OR REPLACE FUNCTION prevent_legacy_support_response_stamp()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.first_response_at IS NULL AND NEW.first_response_at IS NOT NULL
      AND pg_trigger_depth() = 1
      AND NEW.status NOT IN ('resolved','closed','merged','pending_verification')
      AND EXISTS (
        SELECT 1 FROM support_conversation_messages m
        WHERE m.conversation_id=NEW.id AND m.is_agent IS TRUE
      )
      AND NOT EXISTS (
        SELECT 1 FROM support_conversation_messages m
        WHERE m.conversation_id=NEW.id AND m.is_agent IS TRUE AND m.sender_id IS NOT NULL
          AND COALESCE(m.message_type,'text') NOT IN ('internal_note','system')
          AND NOT (COALESCE(m.message_type,'text') IN ('outbound_email','outbound_channel') AND m.status IS NULL)
          AND COALESCE(m.status,'sent') IN ('sent','delivered','read')
          AND (NEW.reopened_at IS NULL OR m.created_at >= NEW.reopened_at AT TIME ZONE 'UTC')
          AND (NEW.guest_verified_at IS NULL OR m.created_at >= NEW.guest_verified_at AT TIME ZONE 'UTC')
      ) THEN
    NEW.first_response_at := OLD.first_response_at;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER prevent_legacy_support_response_stamp
BEFORE UPDATE OF first_response_at ON support_conversations
FOR EACH ROW EXECUTE FUNCTION prevent_legacy_support_response_stamp();

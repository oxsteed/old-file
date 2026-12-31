-- Operational operator-board evidence only; no new grants, activation, or inferred presence. Existing carrier and trial response shape is unchanged.
CREATE OR REPLACE FUNCTION dock_board(actor uuid,region text,side text,access_id uuid,local_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp SET timezone='UTC' AS $$
DECLARE s dock_scopes%ROWTYPE; p dock_plans%ROWTYPE;
BEGIN
  s:=dock_scope_for(actor,region,side,access_id);
  p:=dock_plan(s.warehouse_id,local_day);
  RETURN (CASE WHEN side='operator' AND session_user='oxsteed_hub_dock_schedule' THEN jsonb_build_object('operational',jsonb_build_object(
    'canArrive',EXISTS(SELECT 1 FROM dock_gate_grants gg WHERE gg.grant_id=s.id AND gg.active),
    'canOperate',EXISTS(SELECT 1 FROM dock_gate_grants gg WHERE gg.grant_id=s.id AND gg.active AND gg.can_operate),
    'canStageYard',EXISTS(SELECT 1 FROM dock_gate_grants gg WHERE gg.grant_id=s.id AND gg.active AND gg.can_stage_yard),
    'spots',coalesce((SELECT jsonb_agg(y.code ORDER BY y.code) FROM dock_yard_spots y WHERE y.warehouse_id=s.warehouse_id AND y.active AND EXISTS(SELECT 1 FROM dock_gate_grants gg WHERE gg.grant_id=s.id AND gg.active AND gg.can_stage_yard)),'[]'::jsonb),
    'arrivals',coalesce((SELECT jsonb_agg(jsonb_build_object('appointmentId',a.appointment_id,'arrivalId',a.id,'placementId',a.placement_id,'recordedAt',a.recorded_at) ORDER BY a.recorded_at) FROM dock_arrivals a JOIN dock_active act ON act.appointment_id=a.appointment_id AND act.event_id=a.placement_id WHERE a.custody_id=s.custody_id AND a.warehouse_id=s.warehouse_id AND (act.starts_at AT TIME ZONE s.zone)::date=local_day AND EXISTS(SELECT 1 FROM dock_gate_grants gg WHERE gg.grant_id=s.id AND gg.active)),'[]'::jsonb))) ELSE '{}'::jsonb END) || jsonb_build_object('id',s.id,'day',local_day,'zone',s.zone,'setup',s.setup,'planId',p.id,
    'revision',(SELECT coalesce(max(revision),0) FROM dock_plans WHERE warehouse_id=s.warehouse_id),
    'doors',coalesce((SELECT jsonb_agg(d.code ORDER BY d.code) FROM dock_resources r JOIN dock_doors d ON d.id=r.door_id
      WHERE r.plan_id=p.id),'[]'::jsonb),
    'loads',coalesce((SELECT jsonb_agg(jsonb_build_object('code',code,'minutes',minutes,'flow',flow,'lead',lead_minutes)
      ORDER BY code) FROM dock_templates WHERE plan_id=p.id),'[]'::jsonb),
    'appointments',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',e.appointment_id,'expected',e.id,'door',d.code,'load',e.template,'windowId',e.window_id,
      'carrier',b.business_name,'start',e.starts_at,'end',e.ends_at,'future',e.starts_at>clock_timestamp()) ORDER BY e.starts_at,d.code)
      FROM dock_active a JOIN dock_events e ON e.id=a.event_id JOIN dock_doors d ON d.id=e.door_id
      JOIN dock_grants g ON g.id=e.carrier_id JOIN businesses b ON b.id=g.carrier_business_id
      WHERE a.warehouse_id=s.warehouse_id AND e.custody_id=s.custody_id AND (side='operator' OR e.carrier_id=s.id)
        AND (e.starts_at AT TIME ZONE s.zone)::date=local_day),'[]'::jsonb),
    'intents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'code',w.code,'start',w.starts_at,'end',w.ends_at)
        ORDER BY w.starts_at) FROM dock_open_intents w WHERE w.grant_id=s.id AND w.custody_id=s.custody_id
        AND w.ends_at>clock_timestamp() AND (w.starts_at AT TIME ZONE s.zone)::date<=local_day
        AND (w.ends_at AT TIME ZONE s.zone)::date>=local_day
        AND NOT EXISTS (SELECT 1 FROM dock_active a WHERE a.window_id=w.id)),'[]'::jsonb),
    'configuration',CASE WHEN s.setup AND p.id IS NOT NULL THEN jsonb_build_object(
      'zone',s.zone,'first',p.first_day,'until',p.until_day,'concurrent',p.max_loads,'labor',p.labor,
      'doors',(SELECT jsonb_agg(jsonb_build_object('code',d.code,'capabilities',r.capabilities) ORDER BY d.code)
        FROM dock_resources r JOIN dock_doors d ON d.id=r.door_id WHERE r.plan_id=p.id),
      'hours',(SELECT jsonb_agg(jsonb_build_object('weekday',h.weekday,'opens',h.opens,'closes',h.closes)
        ORDER BY h.weekday) FROM dock_hours h WHERE h.plan_id=p.id),
      'loads',(SELECT jsonb_agg(jsonb_build_object('code',t.code,'flow',t.flow,'needs',t.needs,'minutes',t.minutes,
        'workers',t.workers,'lead',t.lead_minutes) ORDER BY t.code) FROM dock_templates t WHERE t.plan_id=p.id),
      'blackouts',coalesce((SELECT jsonb_agg(jsonb_build_object('door',d.code,'start',b.starts_at,'end',b.ends_at)
        ORDER BY b.starts_at,b.id) FROM dock_blackouts b LEFT JOIN dock_doors d ON d.id=b.door_id WHERE b.plan_id=p.id),'[]'::jsonb)
    ) END);
END $$;

REVOKE ALL ON FUNCTION dock_board(uuid,text,text,uuid,date) FROM PUBLIC;
-- The invitation trigger is intentionally the only reader of raw dock_grants
-- needed by the operational WMS writer. Do not grant that writer table reads.
ALTER FUNCTION dock_check_invitation() SECURITY DEFINER;
ALTER FUNCTION dock_check_invitation() SET search_path TO pg_catalog,public,pg_temp;
REVOKE ALL ON FUNCTION dock_check_invitation() FROM PUBLIC;

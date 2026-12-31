CREATE FUNCTION hub_meter_capacity_policy(site uuid,card uuid,actor uuid,starts_at timestamptz)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT hub_ops_lock_site(site,actor,'merchant') THEN RETURN NULL; END IF;
 SELECT jsonb_build_object('cardId',p.card_id,'digest',encode(p.digest,'hex'),'acceptedAt',p.accepted_at,'storageStartsAt',((p.accepted_at AT TIME ZONE 'UTC')::date+1)::text,'taxTreatment',p.tax_treatment,
  'rates',jsonb_build_object('receive_lpn',r.receive_lpn::text,'putaway_lpn',r.putaway_lpn::text,'pick_unit',r.pick_unit::text,
    'pack_order',r.pack_order::text,'ship_order',r.ship_order::text,'on_hand_lpn_day',r.on_hand_lpn_day::text))
 INTO result FROM hub_meter_policies p JOIN wms_approved_rates r ON r.id=p.card_id AND r.custody_id=p.custody_id
 WHERE p.custody_id=site AND p.card_id=card AND p.accepted_by=actor AND p.accepted_at<=starts_at
 AND r.currency='HTG' AND r.decimals=2
 AND (r.on_hand_lpn_day=0 OR NOT EXISTS(SELECT FROM wms_capacity_rate_terms c
  JOIN wms_capacity_resources x ON x.id=c.resource_id WHERE c.draft_id=card AND c.custody_id=site AND x.kind='pallet' AND c.unit_minor>0));
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION hub_meter_capacity_policy(uuid,uuid,uuid,timestamptz) FROM PUBLIC;
DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='oxsteed_hub_merchant') THEN
 GRANT EXECUTE ON FUNCTION hub_meter_capacity_policy(uuid,uuid,uuid,timestamptz) TO oxsteed_hub_merchant;
END IF; END $$;

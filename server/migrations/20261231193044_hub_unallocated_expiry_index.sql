-- Include fully untouched, expired requested orders in bounded compensation.
CREATE INDEX hub_marketplace_unallocated_expiry_candidates ON hub_marketplace_orders(expires_at,id)
 WHERE state='requested' AND allocation_actor_id IS NULL AND wms_order_id IS NULL AND shipment_id IS NULL;

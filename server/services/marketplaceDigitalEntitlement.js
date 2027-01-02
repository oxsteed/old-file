'use strict';
const {AppError}=require('../utils/apiError');
const fail=(code='digital_entitlement_unavailable',status=409)=>new AppError('A matching eligible paid digital purchase is required',status,code);
const positiveId=v=>/^[1-9]\d{0,18}$/.test(String(v))&&BigInt(v)<=9223372036854775807n;
const enabled=()=>process.env.MARKETPLACE_DIGITAL_ENTITLEMENTS_ENABLED==='true';
const uuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v));
/** Code-controlled aliases only; correlated current purchase truth.
 * No access based on a subscription row with a synthetic provider ID.
 */
const linkedListing=`EXISTS(SELECT 1 FROM marketplace_products p JOIN businesses b ON b.id=p.source_business_id
  JOIN business_products bp ON bp.id=p.business_product_id AND bp.business_id=b.id AND bp.marketplace_product_id=p.id
  WHERE p.id=ap.marketplace_product_id AND p.source='business' AND p.is_digital AND b.user_id=ap.creator_id
  AND b.is_active AND bp.deleted_at IS NULL)`;
const eligible=`ap.status='published' AND ap.pricing_type='one_time' AND ap.marketplace_product_id=oi.product_id
  AND oi.quantity>0 AND oi.unit_price_cents=ap.price_cents AND o.status IN ('paid','processing','completed') AND o.completed_at IS NOT NULL
  AND EXISTS(SELECT 1 FROM marketplace_transactions tr WHERE tr.order_id=o.id AND tr.status='succeeded'
    AND UPPER(tr.currency)=UPPER(COALESCE(o.currency_code,'USD')) AND tr.payment_intent_id NOT LIKE 'manual:%'
    AND tr.amount_cents=o.total_cents-COALESCE(o.bonus_paid_minor,0)-COALESCE(o.credit_paid_minor,0)
    AND COALESCE(tr.refunded_amount_cents,0)=0)
  AND NOT EXISTS(SELECT 1 FROM marketplace_transactions tr WHERE tr.order_id=o.id AND COALESCE(tr.refunded_amount_cents,0)>0)
  AND NOT EXISTS(SELECT 1 FROM order_return_requests r WHERE r.order_id=o.id AND r.user_id=o.customer_id AND r.status NOT IN ('declined','cancelled')
    AND (NOT EXISTS(SELECT 1 FROM order_return_request_lines x WHERE x.return_request_id=r.id)
      OR EXISTS(SELECT 1 FROM order_return_request_lines x WHERE x.return_request_id=r.id AND x.order_item_id=oi.id)))
  AND ${linkedListing}`;

async function validateListing(db,{productId,creatorId,priceCents,pricingType}){
 if(!enabled())throw fail('digital_entitlement_not_enabled');
 if(!uuid(productId)||!uuid(creatorId)||pricingType!=='one_time'||!Number.isSafeInteger(Number(priceCents))||Number(priceCents)<1)throw fail('digital_listing_invalid',400);
 const {rows:[p]}=await db.query(`SELECT mp.id FROM marketplace_products mp JOIN businesses b ON b.id=mp.source_business_id
   JOIN business_products bp ON bp.id=mp.business_product_id AND bp.business_id=b.id AND bp.marketplace_product_id=mp.id
   WHERE mp.id=$1 AND mp.source='business' AND mp.is_digital AND mp.is_active AND mp.price_cents=$3
   AND UPPER(mp.currency)='USD' AND b.user_id=$2 AND b.is_active AND bp.deleted_at IS NULL`,[productId,creatorId,priceCents]);
 if(!p)throw fail('digital_listing_not_owned',403);
 return p.id;
}
async function activate(client,{apiProductId,orderId,orderItemId,customerId}){
 if(!enabled())throw fail('digital_entitlement_not_enabled');
 if(!positiveId(apiProductId)||!positiveId(orderId)||!positiveId(orderItemId)||!uuid(customerId))throw fail('digital_entitlement_invalid',400);
 const {rows:[order]}=await client.query('SELECT id FROM marketplace_orders WHERE id=$1 AND customer_id=$2 FOR UPDATE',[orderId,customerId]);
 if(!order)throw fail('digital_entitlement_not_found',404);
 const {rows:[line]}=await client.query(`SELECT oi.id FROM marketplace_order_items oi JOIN marketplace_orders o ON o.id=oi.order_id
  JOIN api_products ap ON ap.id=$1 WHERE oi.id=$2 AND o.id=$3 AND o.customer_id=$4
  AND ${eligible} FOR SHARE OF oi,ap`,[apiProductId,orderItemId,orderId,customerId]);
 if(!line)throw fail();
 const {rows:[saved]}=await client.query(`INSERT INTO api_product_marketplace_entitlements(api_product_id,customer_id,order_item_id)
  VALUES($1,$2,$3) ON CONFLICT(order_item_id) DO NOTHING RETURNING *`,[apiProductId,customerId,orderItemId]);
 const result=saved||(await client.query('SELECT * FROM api_product_marketplace_entitlements WHERE order_item_id=$1',[orderItemId])).rows[0];
 if(!result||String(result.api_product_id)!==String(apiProductId)||String(result.customer_id)!==String(customerId))throw fail();
 return {...result,order_id:String(orderId),status:'active',billing_type:'one_time',replayed:!saved};
}
function productAccessSql(payer){
 if(!['$2','apk.customer_id'].includes(payer))throw new Error('Invalid digital access scope');
 return `(ap.creator_id=${payer} OR (ap.pricing_type IS DISTINCT FROM 'recurring' AND ap.marketplace_product_id IS NULL) OR EXISTS(
  SELECT 1 FROM api_product_marketplace_entitlements ent JOIN marketplace_order_items oi ON oi.id=ent.order_item_id
   JOIN marketplace_orders o ON o.id=oi.order_id WHERE ent.api_product_id=ap.id AND ent.customer_id=${payer}
    AND o.customer_id=ent.customer_id AND ${eligible}))`;
}
async function mayGenerateKey(db,{apiProductId,customerId}){
 const {rows:[row]}=await db.query(`SELECT ${productAccessSql('$2')} AS allowed FROM api_products ap WHERE ap.id=$1`,[apiProductId,customerId]);
 return row?.allowed===true;
}
module.exports={enabled,validateListing,activate,productAccessSql,mayGenerateKey};

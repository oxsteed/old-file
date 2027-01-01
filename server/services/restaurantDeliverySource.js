'use strict';
const AppError=require('../utils/appError');
const { consumeInventoryForOrder }=require('./restaurantInventoryOrderService');
const unavailable=()=>new AppError('Restaurant courier source unavailable',409,'delivery_source_ineligible');
const absent=()=>new AppError('Source not found',404,'delivery_source_not_found');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const enabled=()=>process.env.DELIVERY_SOURCE_BINDINGS_ENABLED==='true'&&process.env.DELIVERY_RESTAURANT_SOURCE_ENABLED==='true';
const us=v=>['US','USA'].includes(String(v||'').toUpperCase());
const phone=v=>{
  const x=String(v||'').trim();if(!/^\+?[0-9 ().-]{10,25}$/.test(x))return '';
  const digits=x.replace(/\D/g,'');return digits.length===11&&digits.startsWith('1')?digits.slice(1):digits.length===10?digits:'';
};
const safeText=(x,n)=>typeof x==='string'&&x.trim()&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const validPlace=p=>safeText(p?.address,500)&&safeText(p.city,120)&&safeText(p.state,120)&&us(p.country)&&
  /^\d{5}(?:-\d{4})?$/.test(p.postalCode||'')&&p.lat!=null&&p.lng!=null&&Number.isFinite(Number(p.lat))&&Number.isFinite(Number(p.lng))&&Math.abs(Number(p.lat))<=90&&Math.abs(Number(p.lng))<=180;
const norm=x=>String(x??'').trim().replace(/\s+/g,' ').toLowerCase();
function sameRoute(a,b){
  return a&&b&&['address','city','state'].every(k=>norm(a[k])===norm(b[k]))&&us(a.country)&&us(b.country)&&
    a.lat!=null&&a.lng!=null&&b.lat!=null&&b.lng!=null&&Math.abs(Number(a.lat)-Number(b.lat))<0.0001&&Math.abs(Number(a.lng)-Number(b.lng))<0.0001;
}
async function loadSource(db,source,actor,{lock=false,read=false,ongoing=false}={}){
  if(source.type!=='restaurant_order'||source.leg!=='dispatch')throw unavailable();
  const {rows:[o]}=await db.query(`SELECT o.*,b.user_id AS current_owner,b.deleted_at AS business_deleted,
    l.address_street,l.address_city,l.address_state,l.address_country,l.address_zip,l.latitude,l.longitude,l.phone AS location_phone,l.name AS location_name,l.status AS location_status,r.status AS restaurant_status
    FROM food_orders o JOIN food_restaurants r ON r.id=o.restaurant_id AND r.business_id=o.business_id
    JOIN businesses b ON b.id=r.business_id
    JOIN restaurant_locations l ON l.id=o.location_id AND l.restaurant_id=o.restaurant_id
    WHERE o.id=$1${lock?' FOR UPDATE OF o,b,l':''}`,[source.id]);
  if(!o||o.business_deleted||!(same(o.current_owner,actor)||read&&same(o.customer_id,actor)))throw absent();
  if(read)return {participant:true,canShip:same(o.current_owner,actor)&&enabled()};
  if((!ongoing&&!enabled())||o.status!=='ready'||o.fulfillment_type!=='delivery'||o.handed_off_at||o.payment_status!=='paid'||
     o.currency_code!=='USD'||o.location_status!=='active'||o.restaurant_status!=='active'||!o.customer_id||!o.stripe_payment_intent_id||
     o.metadata?.paymentMode!=='card'||!Number.isSafeInteger(Number(o.total_cents))||Number(o.total_cents)<=0)throw unavailable();
  const {rows:[proof]}=await db.query(`SELECT i.id FROM food_card_payment_intents i JOIN food_order_quotes q ON q.id=i.quote_id
    WHERE i.restaurant_id=$1 AND i.customer_id=$2 AND i.stripe_payment_intent_id=$3
      AND i.amount_cents=$4 AND i.currency_code='USD' AND COALESCE(i.bonus_paid_minor,0)=0
      AND q.restaurant_id=$1 AND q.customer_id=$2 AND q.payment_intent_id=$3 AND q.total_cents=$4
      AND q.currency_code='USD' AND q.status='consumed' AND q.consumed_order_id=$5 AND q.consumed_at IS NOT NULL
      AND q.location_id=$6 AND q.fulfillment_type='delivery' AND q.payment_mode='card' LIMIT 1`,
      [o.restaurant_id,o.customer_id,o.stripe_payment_intent_id,o.total_cents,o.id,o.location_id]);
  if(!proof)throw unavailable();
  const {rows:[runner]}=await db.query(`SELECT 1 FROM restaurant_runner_tasks WHERE food_order_id=$1 AND restaurant_id=$2
    AND task_type='Delivery' AND (assigned_to IS NOT NULL OR picked_up_at IS NOT NULL OR status NOT IN ('Queued','Ready','Cancelled')) LIMIT 1`,[o.id,o.restaurant_id]);
  if(runner)throw unavailable();
  const a=o.metadata?.deliveryAddress||o.metadata?.delivery_address;
  const origin={address:o.address_street,city:o.address_city,state:o.address_state,country:o.address_country,postalCode:o.address_zip,lat:o.latitude,lng:o.longitude};
  const destination={address:[a?.line1,a?.line2].filter(Boolean).join(', '),city:a?.city,state:a?.state,country:a?.country,postalCode:a?.zip,lat:a?.lat,lng:a?.lng};
  if(!validPlace(origin)||!validPlace(destination)||sameRoute(origin,destination)||!phone(o.location_phone)||!phone(o.guest_phone)||!safeText(o.location_name,160)||!safeText(o.guest_name,160))throw unavailable();
  return {origin,destination,restaurantOrder:{id:String(o.id),restaurantId:String(o.restaurant_id),locationId:String(o.location_id),
    originContact:{name:o.location_name,phone:o.location_phone},destinationContact:{name:o.guest_name,phone:o.guest_phone}}};
}
// Request shape differs from stored job shape; both must preserve the
// actual food and temperature-control requirements and recipient PIN proof.
function assertOperational(context,operational){
  if(!context?.restaurantOrder)throw unavailable();
  const food=operational?.contentsCategory??operational?.contents_category;
  const handling=operational?.handlingRequirements??operational?.handling_requirements;
  const proof=operational?.proofPreference??operational?.proof_preference;
  if(food!=='food'||operational.perishable!==true||handling?.temperatureControl!==true||proof!=='pin'||
     phone(operational.originContact?.phone??operational.origin_contact_phone)!==phone(context.restaurantOrder.originContact.phone)||
     phone(operational.destinationContact?.phone??operational.destination_contact_phone)!==phone(context.restaurantOrder.destinationContact.phone)||
     norm(operational.originContact?.name??operational.origin_contact_name)!==norm(context.restaurantOrder.originContact.name)||
     norm(operational.destinationContact?.name??operational.destination_contact_name)!==norm(context.restaurantOrder.destinationContact.name))throw unavailable();
}
async function completeRestaurantSource(db,job,actorId,{sourceRevision}={}){
  const {rows:[link]}=await db.query(`SELECT source_id FROM delivery_source_bindings WHERE delivery_job_id=$1 AND source_type='restaurant_order' AND leg='dispatch'`,[job.id]);
  if(!link)return null;
  const {rows:[verified]}=await db.query(`SELECT j.id,p.id AS proof_id FROM delivery_jobs j JOIN delivery_proofs p ON p.delivery_job_id=j.id
    WHERE j.id=$1 AND j.status='delivered' AND j.delivered_at IS NOT NULL AND j.proof_verified_at IS NOT NULL
    AND j.picked_up_at IS NOT NULL AND j.proof_preference='pin' AND p.proof_type='pin' AND p.verification_status='verified'
    AND p.verified_at IS NOT NULL AND p.verified_by_user_id=$2 AND j.proof_verified_by_user_id=$2
    AND (j.helper_user_id=$2 OR j.internal_driver_user_id=$2) ORDER BY p.id DESC LIMIT 1`,[job.id,actorId]);
  if(!verified)throw unavailable();
  const {rows:[o]}=await db.query('SELECT id,restaurant_id,location_id,status,payment_status,fulfillment_type FROM food_orders WHERE id=$1 FOR UPDATE',[link.source_id]);
  if(o?.status==='completed'){
    const {rows:[prior]}=await db.query(`SELECT 1 FROM restaurant_kitchen_events WHERE food_order_id=$1 AND event_type='order_delivery_handoff'
     AND metadata->>'courierJobId'=$2 AND metadata->>'proofId'=$3 LIMIT 1`,[o.id,String(job.id),String(verified.proof_id)]);
    if(prior)return {completed:true,duplicate:true,order:o};
  }
  const reconcile=async reason=>{
    await db.query(`INSERT INTO delivery_issues(delivery_job_id,code,description,reported_by_user_id,metadata)
      SELECT $1,'restaurant_source_reconciliation','Verified courier delivery; original restaurant order requires operations reconciliation.',$2,
       jsonb_build_object('reason',$3::text)
      WHERE NOT EXISTS (SELECT 1 FROM delivery_issues WHERE delivery_job_id=$1 AND code='restaurant_source_reconciliation')`,
    [job.id,actorId,reason]);
    return {completed:false,reconciliationRequired:true,reason};
  };
  if(!o||o.fulfillment_type!=='delivery'||o.payment_status!=='paid'||o.status!=='ready')return reconcile('food_order_state_changed');
  let context;
  try{
    context=await loadSource(db,{type:'restaurant_order',id:String(o.id),leg:'dispatch'},job.customer_user_id,{lock:true,ongoing:true});
    assertOperational(context,job);
    if(!sameRoute(context.origin,{address:job.origin_address,city:job.origin_city,state:job.origin_state,country:job.origin_country,lat:job.origin_lat,lng:job.origin_lng})||
       !sameRoute(context.destination,{address:job.destination_address,city:job.destination_city,state:job.destination_state,country:job.destination_country,lat:job.destination_lat,lng:job.destination_lng}))throw unavailable();
  }catch(err){if(err.code==='delivery_source_ineligible'||err.code==='delivery_source_not_found')return reconcile('food_order_terms_changed');throw err;}
  const {rows:[quote]}=await db.query('SELECT request_hash,input_snapshot FROM delivery_quotes WHERE id=$1 AND delivery_job_id=$2 AND customer_user_id=$3',[job.quote_id,job.id,job.customer_user_id]);
  if(typeof sourceRevision!=='function'||!quote?.input_snapshot?.sourceRevision||quote.input_snapshot.sourceRevision!==sourceRevision({type:'restaurant_order',id:String(o.id),leg:'dispatch'},context,quote.request_hash))return reconcile('food_order_terms_changed');
  await db.query('SAVEPOINT restaurant_source_inventory');
  try{await consumeInventoryForOrder(db,{restaurantId:o.restaurant_id,orderId:o.id,locationId:o.location_id,actorUserId:actorId});}
  catch(err){
    await db.query('ROLLBACK TO SAVEPOINT restaurant_source_inventory');
    if(err.statusCode===409||err.status===409){await db.query('RELEASE SAVEPOINT restaurant_source_inventory');return reconcile('food_inventory_reconciliation');}
    throw err;
  }
  await db.query('RELEASE SAVEPOINT restaurant_source_inventory');
  const {rows:[completed]}=await db.query(`UPDATE food_orders SET status='completed',kitchen_stage='handed_off',
    completed_at=COALESCE(completed_at,NOW()),handed_off_at=COALESCE(handed_off_at,NOW()),handed_off_by=COALESCE(handed_off_by,$2),updated_at=NOW()
    WHERE id=$1 AND status='ready' AND payment_status='paid' RETURNING id,restaurant_id,location_id,status`,[o.id,actorId]);
  if(!completed)throw unavailable();
  await db.query(`INSERT INTO restaurant_kitchen_events (restaurant_id,food_order_id,event_type,from_status,to_status,metadata,created_by)
    VALUES($1,$2,'order_delivery_handoff','ready','completed',jsonb_build_object('courierJobId',$3::bigint,'proofId',$4::bigint),$5)`,
  [o.restaurant_id,o.id,job.id,verified.proof_id,actorId]);
  return {completed:true,order:completed};
}
module.exports={enabled,loadSource,assertOperational,completeRestaurantSource};

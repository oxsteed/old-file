'use strict';
const crypto=require('node:crypto');
const {AppError}=require('../utils/apiError');
const {stripeObjectId,invoiceSubscriptionId,subscriptionPeriod}=require('../utils/stripePayload');
const {verifiedPurchaseSql}=require('./marketplaceVerifiedPurchase');
const {withTransaction}=require('../utils/transaction');
const {isPracticeMode}=require('../practice/runtime');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sid=v=>typeof v==='string'&&/^sub_[A-Za-z0-9_]+$/.test(v);
const pid=v=>/^[1-9]\d{0,18}$/.test(String(v))&&BigInt(v)<=9223372036854775807n;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const fail=(code='marketplace_recurring_unavailable',status=409)=>new AppError('Recurring billing requires verified provider and purchase evidence',status,code);
const enabled=()=>process.env.MARKETPLACE_RECURRING_RECONCILIATION_ENABLED==='true'&&!isPracticeMode();
// Deployment-approved seller/account/price contract. No guessed tariff,
// provider account, automatic collection, or recurring ledger write.
function policy(productId){
 if(!enabled())return null;
 try{const all=JSON.parse(process.env.MARKETPLACE_RECURRING_PROVIDER_POLICIES||'{}');
 const p=all[String(productId)];
 if(!p||!uuid(p.marketplaceProductId)||!/^acct_[A-Za-z0-9_]+$/.test(p.accountId)||!/^price_[A-Za-z0-9_]+$/.test(p.priceId)||
    p.currency!=='USD'||!Number.isSafeInteger(p.monthlyMinor)||p.monthlyMinor<=0||!(/^[a-f0-9]{64}$/.test(p.contractRevision)))return null;
 return {marketplaceProductId:p.marketplaceProductId,accountId:p.accountId,priceId:p.priceId,currency:p.currency,monthlyMinor:p.monthlyMinor,contractRevision:p.contractRevision};
 }catch{return null;}
}
const exact=(a,b)=>String(a)===String(b);
const opts=p=>({stripeAccount:p.accountId,timeout:10000,maxNetworkRetries:0});
const provider=()=>require('../practice/stripeClient').getStripeClient();
async function scoped(db,{apiProductId,actorId,orderItemId,subscriptionRowId},lock=false){
 if(!pid(apiProductId)||!uuid(actorId)||!pid(orderItemId)||!pid(subscriptionRowId))throw fail('marketplace_recurring_invalid',400);
 const config=policy(apiProductId);if(!config)throw fail('marketplace_recurring_unavailable',503);
 const {rows:[row]}=await db.query(`SELECT s.id,s.subscription_id,s.order_id,s.customer_id,s.api_product_id,oi.id AS order_item_id,
   ap.monthly_price_cents,mp.id AS marketplace_product_id,b.stripe_account_id
 FROM api_product_subscriptions s JOIN api_products ap ON ap.id=s.api_product_id
 JOIN marketplace_orders o ON o.id=s.order_id AND o.customer_id=s.customer_id
 JOIN marketplace_order_items oi ON oi.order_id=o.id AND oi.id=$3 AND oi.product_id=$5
 JOIN marketplace_products mp ON mp.id=oi.product_id AND mp.source='business' AND mp.is_digital
 JOIN businesses b ON b.id=mp.source_business_id AND b.user_id=ap.creator_id
 JOIN business_products bp ON bp.id=mp.business_product_id AND bp.business_id=b.id AND bp.marketplace_product_id=mp.id
 WHERE s.api_product_id=$1 AND s.customer_id=$2 AND s.id=$4 AND ap.pricing_type='recurring'
  AND oi.quantity=1 AND UPPER(mp.currency)='USD'
  ${lock?'FOR UPDATE OF s':''}`,[apiProductId,actorId,orderItemId,subscriptionRowId,config.marketplaceProductId]);
 if(!row||!sid(row.subscription_id))throw fail('marketplace_recurring_not_found',404);
 if(!exact(row.monthly_price_cents,config.monthlyMinor)||row.stripe_account_id!==config.accountId)throw fail('marketplace_recurring_provider_unverified');
 // Exact original line must still be paid and not subject to return/refund.
 const {rows:[proof]}=await db.query('SELECT '+verifiedPurchaseSql('$1','$2',{order:'$3',line:'$4'})+' AS verified',
  [config.marketplaceProductId,actorId,row.order_id,orderItemId]);
 return {row,config,paid:proof?.verified===true,
  binding:digest([String(row.id),String(row.api_product_id),String(row.order_id),String(row.order_item_id),row.customer_id,row.subscription_id,config])};
}
function snapshot(scope,subscription,now=Date.now()){
 const {row,config}=scope,meta=subscription?.metadata||{},items=subscription?.items?.data||[],item=items[0];
 const expected={oxsteed_kind:'marketplace_api_recurring',api_product_id:String(row.api_product_id),order_id:String(row.order_id),order_item_id:String(row.order_item_id),
  customer_id:String(row.customer_id),marketplace_product_id:config.marketplaceProductId,contract_revision:config.contractRevision};
 if(subscription?.id!==row.subscription_id||Object.entries(expected).some(([k,v])=>meta[k]!==v))throw fail('marketplace_recurring_provider_unverified');
 const priceVerified=items.length===1&&!subscription.items.has_more&&item?.quantity===1&&item?.price?.id===config.priceId&&item?.price?.unit_amount===config.monthlyMinor&&item?.price?.currency?.toUpperCase()===config.currency&&item?.price?.recurring?.interval==='month'&&item?.price?.recurring?.interval_count===1;
 const range=subscriptionPeriod(subscription),start=Number.isFinite(range.start)?new Date(range.start*1000):null,end=Number.isFinite(range.end)?new Date(range.end*1000):null;
 const invoice=subscription.latest_invoice,pi=invoice?.payment_intent,charge=pi?.latest_charge;
 const invoiceLine=invoice?.lines?.data?.[0],invoicePrice=invoiceLine?.pricing?.price_details?.price||invoiceLine?.price?.id;
 const invoiceDigest=invoice?.id?digest([config.accountId,invoice.id]):null;
 let state='review_required';
 if(subscription.status==='canceled'||subscription.status==='incomplete_expired')state='cancelled';
 else if(!scope.paid)state='review_required'; // original line no longer verified; do not invent a refund.
 else if(['incomplete','past_due','unpaid','paused','trialing'].includes(subscription.status))state='awaiting_payment';
 else if(priceVerified&&subscription.status==='active'&&start&&end&&start<end&&end.getTime()>now&&start.getTime()<=now&&
    invoiceDigest&&stripeObjectId(subscription.customer)&&invoiceSubscriptionId(invoice)===subscription.id&&stripeObjectId(invoice.customer)===stripeObjectId(subscription.customer)&&
    ['subscription_create','subscription_cycle'].includes(invoice.billing_reason)&&invoice.lines?.data?.length===1&&!invoice.lines.has_more&&
    invoicePrice===config.priceId&&invoiceLine?.quantity===1&&invoiceLine?.period?.start===range.start&&invoiceLine?.period?.end===range.end&&
    invoice.status==='paid'&&invoice.currency?.toUpperCase()===config.currency&&
    invoice.amount_paid===config.monthlyMinor&&pi?.id&&pi.status==='succeeded'&&pi.amount_received===config.monthlyMinor&&pi.currency?.toUpperCase()===config.currency&&
    charge?.id&&charge.paid===true&&typeof charge.refunded==='boolean'&&typeof charge.disputed==='boolean'&&charge.amount===config.monthlyMinor&&charge.currency?.toUpperCase()===config.currency&&
    stripeObjectId(charge.payment_intent)===pi.id&&Number.isSafeInteger(charge.amount_refunded)&&charge.amount_refunded>=0&&charge.amount_refunded<=charge.amount){
   state=charge.refunded||charge.amount_refunded>0?'refunded':charge.disputed?'review_required':subscription.cancel_at_period_end?'ending':'paid_current';
 }
 return {state,start:start&&end&&start<end?start:null,end:start&&end&&start<end?end:null,invoiceDigest,cancelAtPeriodEnd:subscription.cancel_at_period_end===true};
}
async function assertStoredBinding(db,scope){
 const {rows:[stored]}=await db.query('SELECT order_item_id,binding_digest FROM marketplace_api_recurring_reconciliations WHERE subscription_row_id=$1 FOR UPDATE',[scope.row.id]);
 if(stored&&(!exact(stored.order_item_id,scope.row.order_item_id)||stored.binding_digest!==scope.binding))throw fail('marketplace_recurring_binding_changed');
}
async function fetchSnapshot(scope,stripe){
 const subscription=await stripe.subscriptions.retrieve(scope.row.subscription_id,{expand:['latest_invoice.payment_intent.latest_charge']},opts(scope.config));
 return snapshot(scope,subscription);
}
async function save(db,scope,observed){
 const {rows:[saved]}=await db.query(`INSERT INTO marketplace_api_recurring_reconciliations(subscription_row_id,order_item_id,binding_digest,state,period_start,period_end,invoice_digest)
 VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(subscription_row_id) DO UPDATE SET state=EXCLUDED.state,period_start=EXCLUDED.period_start,
 period_end=EXCLUDED.period_end,invoice_digest=EXCLUDED.invoice_digest,refreshed_at=NOW()
 WHERE marketplace_api_recurring_reconciliations.order_item_id=EXCLUDED.order_item_id AND marketplace_api_recurring_reconciliations.binding_digest=EXCLUDED.binding_digest
 RETURNING state,period_start,period_end,refreshed_at`,[scope.row.id,scope.row.order_item_id,scope.binding,observed.state,observed.start,observed.end,observed.invoiceDigest]);
 if(!saved)throw fail('marketplace_recurring_binding_changed');
 return {status:saved.state,periodStart:saved.period_start,periodEnd:saved.period_end,checkedAt:saved.refreshed_at,enrollmentAvailable:false,changesAvailable:false,refundAvailable:false,entitlementGranted:false,cancelAtPeriodEnd:observed.cancelAtPeriodEnd};
}
async function reconcile(pool,input,stripe=null){
 return withTransaction(pool,async client=>{
 const scope=await scoped(client,input,true);
 await assertStoredBinding(client,scope);
 return save(client,scope,await fetchSnapshot(scope,stripe||provider()));
 },'marketplace_recurring_reconcile');
}
async function cancel(pool,input,stripe=null){
 return withTransaction(pool,async client=>{
 const scope=await scoped(client,input,true),remote=stripe||provider();
 await assertStoredBinding(client,scope);
 // Verify current provider identity before any mutation, retain exact
 // purchase scope even if original payment has since been refunded.
 const current=await remote.subscriptions.retrieve(scope.row.subscription_id,{expand:['latest_invoice.payment_intent.latest_charge']},opts(scope.config));
 snapshot(scope,current);
 if(current.status==='canceled'||current.cancel_at_period_end===true)return save(client,scope,snapshot(scope,current));
 const result=await remote.subscriptions.update(scope.row.subscription_id,{cancel_at_period_end:true,expand:['latest_invoice.payment_intent.latest_charge']},
  {...opts(scope.config),idempotencyKey:'marketplace-recurring-cancel-'+digest(scope.binding)});
 if(result.cancel_at_period_end!==true&&result.status!=='canceled')throw fail('marketplace_recurring_cancel_unverified');
 return save(client,scope,snapshot(scope,result));
 },'marketplace_recurring_cancel');
}
const supported=new Set(['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted','invoice.paid','invoice.payment_succeeded','invoice.payment_failed','charge.refunded']);
async function handleVerifiedEvent(pool,event,stripe=null){
 if(!enabled()||!event?.account||!supported.has(event.type)||!event.id)return {handled:false};
 const obj=event.data?.object||{},candidate=event.type.startsWith('customer.subscription.')?obj.id:invoiceSubscriptionId(obj);
 let rows=[];
 if(sid(candidate))rows=(await pool.query(`SELECT r.order_item_id,s.id,s.api_product_id,s.customer_id FROM marketplace_api_recurring_reconciliations r
 JOIN api_product_subscriptions s ON s.id=r.subscription_row_id WHERE s.subscription_id=$1`,[candidate])).rows;
 else if(event.type==='charge.refunded'&&stripeObjectId(obj.invoice))rows=(await pool.query(`SELECT r.order_item_id,s.id,s.api_product_id,s.customer_id FROM marketplace_api_recurring_reconciliations r
 JOIN api_product_subscriptions s ON s.id=r.subscription_row_id WHERE r.invoice_digest=$1`,[digest([event.account,stripeObjectId(obj.invoice)])])).rows;
 const matches=rows.filter(r=>policy(r.api_product_id)?.accountId===event.account);
 if(matches.length!==1)return {handled:false};
 const match=matches[0],eventDigest=digest([event.account,event.id]);
 return withTransaction(pool,async client=>{
 const scope=await scoped(client,{apiProductId:match.api_product_id,actorId:match.customer_id,orderItemId:match.order_item_id,subscriptionRowId:match.id},true);
 if(scope.config.accountId!==event.account)throw fail('marketplace_recurring_provider_unverified');
 await assertStoredBinding(client,scope);
 const {rowCount}=await client.query('INSERT INTO marketplace_api_recurring_events(event_digest,subscription_row_id,event_type) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[eventDigest,match.id,event.type]);
 if(!rowCount)return {handled:true,duplicate:true};
 await save(client,scope,await fetchSnapshot(scope,stripe||provider()));
 return {handled:true};
 },'marketplace_recurring_event');
}
// No provider calls or enrollment: discover only existing exact buyer-owned
// subscriptions whose current reviewed mapping identifies the purchased line.
// Cached observations are historical, not a bill or entitlement.
async function listForOrder(db,{orderId,actorId}){
 if(!pid(orderId)||!uuid(actorId))throw fail('marketplace_recurring_invalid',400);
 if(!enabled())return {enabled:false,items:[]};
 const {rows:[owner]}=await db.query('SELECT id FROM marketplace_orders WHERE id=$1 AND customer_id=$2',[orderId,actorId]);
 if(!owner)throw fail('marketplace_recurring_not_found',404);
 const {rows}=await db.query(`SELECT s.id AS subscription_row_id,s.api_product_id,oi.id AS order_item_id,oi.product_id
 FROM api_product_subscriptions s JOIN marketplace_order_items oi ON oi.order_id=s.order_id
 JOIN api_products ap ON ap.id=s.api_product_id AND ap.pricing_type='recurring'
 WHERE s.order_id=$1 AND s.customer_id=$2 ORDER BY s.id,oi.id LIMIT 501`,[orderId,actorId]);
 if(rows.length>500)throw fail('marketplace_recurring_unavailable',503);
 const items=[];
 for(const row of rows){
   const config=policy(row.api_product_id);
   if(!config||!exact(config.marketplaceProductId,row.product_id))continue;
   try{
     const scope=await scoped(db,{actorId,apiProductId:row.api_product_id,orderItemId:row.order_item_id,subscriptionRowId:row.subscription_row_id});
     const {rows:[saved]}=await db.query('SELECT order_item_id,binding_digest,state,period_start,period_end,refreshed_at FROM marketplace_api_recurring_reconciliations WHERE subscription_row_id=$1',[scope.row.id]);
     if(saved&&(!exact(saved.order_item_id,row.order_item_id)||saved.binding_digest!==scope.binding))continue;
     items.push({apiProductId:String(row.api_product_id),orderItemId:String(row.order_item_id),subscriptionRowId:String(row.subscription_row_id),
       currency:'USD',monthlyMinor:config.monthlyMinor,lastObservation:saved?{status:saved.state,periodStart:saved.period_start,periodEnd:saved.period_end,checkedAt:saved.refreshed_at}:null,
       entitlementGranted:false,enrollmentAvailable:false});
   }catch(error){if(!(error instanceof AppError)||![404,409].includes(error.status))throw error;}
 }
 return {enabled:true,items};
}
module.exports={enabled,policy,snapshot,reconcile,cancel,handleVerifiedEvent,listForOrder};

'use strict';
// Review/preview only. Read-only canonical evidence; no Credit writer dependency.
const {createHash}=require('node:crypto');
const {AppError}=require('../middleware/errorHandler');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const {quoteCheckoutTax}=require('./checkoutTaxEngine');
const BASIS='item_subtotal_excluding_tax_shipping',ROUNDING='floor_minor',TAX='proposed_rate_includes_applicable_fee_tax',STATUS='pending_signed_reversal_and_settlement';
function check(ok,code='conflict',status=409){if(!ok)throw new AppError('Hub merchant fee preview unavailable',status,'hub_fee_'+code);}
function uuid(v){check(typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v),'input',400);return v.toLowerCase();}
function int(v,max){check(Number.isSafeInteger(v)&&v>0&&v<=max,'input',400);return v;}
function shape(v,keys){check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','),'input',400);}
function gate(){assertHubOperationsEnabled();check(process.env.OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED==='true','pending',503);}
function hash(p){return createHash('sha256').update([p.id,p.custody_id,String(p.seller_business_id),p.merchant_user_id,String(p.revision),String(p.rate_bps),'HTG',BASIS,ROUNDING,TAX,STATUS].join('|')).digest('hex');}
function digest(p,expected){check(typeof expected==='string'&&/^[a-f0-9]{64}$/.test(expected)&&Buffer.from(p.digest).toString('hex')===expected&&hash(p)===expected,'terms',400);}
function quoteAmount(subtotalMinor,bps){const n=BigInt(subtotalMinor);check(n>0n&&n<=2147483647n,'amount',400);int(bps,9999);return (n*BigInt(bps)/10000n).toString();}
async function one(db,sql,args,code='scope'){const {rows}=await db.query(sql,args);check(rows.length===1,code,404);return rows[0];}
const siteSql=`SELECT c.id,b.id AS seller_business_id,b.user_id AS merchant_user_id,b.business_name,
 op.user_id AS operator_owner,w.name AS warehouse_name
 FROM hub_commerce_sites s JOIN hub_ops_sites h ON h.custody_id=s.custody_id AND h.enabled AND h.approved_at IS NOT NULL
 JOIN wms_custodies c ON c.id=s.custody_id AND c.active
 JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
 JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
 JOIN users u ON u.id=b.user_id AND u.is_active AND u.deleted_at IS NULL AND u.country='HT' AND NOT coalesce(u.is_banned,false)
 JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
 JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
 JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='HT'
 WHERE s.enabled AND s.approved_at IS NOT NULL`;
async function admin(db,actor){
 await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) AND NOT coalesce(is_restricted,false) AND NOT coalesce(is_suspended,false) FOR SHARE",[uuid(actor)]);
}
async function scope(db,site,actor,mode){
 site=uuid(site);actor=uuid(actor);
 if(mode==='admin')await admin(db,actor);
 // Same custody lock as authority and proposal guard, not a browser-supplied seller.
 await one(db,'SELECT id FROM wms_custodies WHERE id=$1 FOR UPDATE',[site]);
 const s=await one(db,siteSql+' AND c.id=$1 FOR SHARE OF s,h,c,cl,b,u,t,op,w',[site]);
 if(mode==='admin'){
  check(![s.merchant_user_id,s.operator_owner].includes(actor)&&!(await db.query('SELECT 1 FROM wms_assignments WHERE custody_id=$1 AND user_id=$2',[site,actor])).rowCount,'scope',403);
 }else{
  check(s.merchant_user_id===actor&&(await one(db,"SELECT hub_ops_lock_site($1,$2,'merchant') AS ok",[site,actor])).ok,'scope',403);
 }
 return s;
}
function policy(p,current=true){return {id:p.id,custodyId:p.custody_id,revision:p.revision,rateBps:p.rate_bps,currency:'HTG',basis:BASIS,rounding:ROUNDING,taxTreatment:TAX,postingStatus:STATUS,actualFeeMinor:'0',digest:Buffer.from(p.digest).toString('hex'),decision:p.decision,offeredAt:p.offered_at,decidedAt:p.decided_at,isCurrent:current};}
function preview(p){return {id:p.id,proposalId:p.proposal_id,custodyId:p.custody_id,productId:p.marketplace_product_id,offerId:p.offer_id,quantity:p.quantity,unitMinor:String(p.unit_minor),subtotalMinor:String(p.subtotal_minor),buyerTaxMinor:String(p.buyer_tax_minor),buyerTaxRateBps:p.buyer_tax_rate_bps,proposedFeeMinor:String(p.proposed_fee_minor),actualFeeMinor:'0',currency:'HTG',postingStatus:STATUS,createdAt:p.created_at};}
async function policies(db,site){
 const {rows}=await db.query('SELECT * FROM hub_merchant_fee_proposals WHERE custody_id=$1 ORDER BY revision DESC LIMIT 100',[site]);
 return rows.map((p,i)=>policy(p,i===0));
}
// The result is deliberately limited to identifiable Hub order references and
// financial links, not a claim that every partner journal entry is attributable.
async function reconcileLinkedFees(db,site,business){
 const row=await one(db,`WITH orders AS (
  SELECT id,fee_bps,total_minor FROM hub_marketplace_orders
  WHERE custody_id=$1 AND seller_business_id=$2
 ), attempts AS (
  SELECT f.* FROM hub_financial_orders f JOIN orders o ON o.id=f.order_id
 ), linked_journal AS (
  SELECT DISTINCT t.id,t.status,t.transaction_type,t.currency_code,t.amount_cents
  FROM oxsteed_credit_transactions t
  WHERE EXISTS(SELECT 1 FROM attempts a WHERE a.fee_transaction_id=t.id)
     OR (t.transaction_type='fee' AND (
        (t.reference_type='hub_marketplace_order' AND EXISTS(SELECT 1 FROM orders o WHERE o.id::text=t.reference_id))
        OR (t.reference_type='oxsteed_credit_purchase' AND EXISTS(
          SELECT 1 FROM oxsteed_credit_transactions p JOIN orders o ON o.id::text=p.reference_id
          WHERE p.transaction_type='purchase' AND p.reference_type='hub_marketplace_order' AND p.id::text=t.reference_id))
        OR (t.reference_type='oxsteed_credit_purchase' AND EXISTS(SELECT 1 FROM attempts a WHERE a.purchase_id::text=t.reference_id))
     ))
 ), checks AS (
  SELECT (SELECT count(*) FROM orders)::text order_count,
         (SELECT count(*) FROM attempts)::text attempt_count,
         (SELECT count(*) FROM orders WHERE fee_bps IS DISTINCT FROM 0)::text nonzero_order_count,
         (SELECT count(*) FROM attempts a JOIN orders o ON o.id=a.order_id
           WHERE a.fee_bps IS DISTINCT FROM 0 OR a.fee_minor IS DISTINCT FROM 0
              OR a.fee_state IS DISTINCT FROM 'not_due' OR a.fee_transaction_id IS NOT NULL
              OR a.custody_id IS DISTINCT FROM $1 OR a.seller_business_id IS DISTINCT FROM $2
              OR a.amount_minor IS DISTINCT FROM o.total_minor)::text inconsistent_attempt_count,
         (SELECT count(*) FROM linked_journal)::text linked_journal_count,
         (SELECT count(*) FROM linked_journal WHERE status='posted' AND transaction_type='fee')::text posted_fee_count,
         (SELECT coalesce(sum(amount_cents),0) FROM linked_journal WHERE status='posted' AND transaction_type='fee' AND currency_code='HTG')::text posted_fee_htg_minor
 ) SELECT * FROM checks`,[site,business]);
 const inconsistent=[row.nonzero_order_count,row.inconsistent_attempt_count,row.linked_journal_count].some(n=>BigInt(n)>0n);
 return {scope:'hub_order_and_purchase_references_only',status:inconsistent?'requires_review':row.order_count==='0'?'no_orders':'zero_for_linked_records',
  orderCount:row.order_count,attemptCount:row.attempt_count,nonzeroOrderCount:row.nonzero_order_count,
  inconsistentAttemptCount:row.inconsistent_attempt_count,linkedJournalCount:row.linked_journal_count,
  postedFeeCount:row.posted_fee_count,postedFeeHtgMinor:row.posted_fee_htg_minor,
  activationAllowed:false,postingStatus:STATUS};
}
async function adminSites(db,{actorUserId}){
 gate();await admin(db,actorUserId);
 const {rows}=await db.query(siteSql+' AND b.user_id<>$1 AND op.user_id<>$1 AND NOT EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=c.id AND a.user_id=$1) ORDER BY c.id LIMIT 100',[actorUserId]);
 const sites=[];for(const s of rows)sites.push({custodyId:s.id,businessName:s.business_name,warehouseName:s.warehouse_name,proposals:await policies(db,s.id),reconciliation:await reconcileLinkedFees(db,s.id,s.seller_business_id)});
 return {sites,postingStatus:STATUS,configuredFeeMinor:'0'};
}
async function offer(db,{actorUserId,custodyId,body}){
 gate();shape(body,['requestId','rateBps','taxTreatment','confirmed']);check(body.confirmed===true&&body.taxTreatment===TAX,'confirmation',400);
 const s=await scope(db,custodyId,actorUserId,'admin'),id=uuid(body.requestId),rate=int(body.rateBps,9999);
 const {rows:[old]}=await db.query('SELECT * FROM hub_merchant_fee_proposals WHERE id=$1 FOR UPDATE',[id]);
 if(old){check(old.custody_id===s.id&&old.offered_by===actorUserId&&old.rate_bps===rate&&old.merchant_user_id===s.merchant_user_id&&Buffer.from(old.digest).toString('hex')===hash(old),'conflict');return {...policy(old),replayed:true};}
 const {revision}=await one(db,'SELECT coalesce(max(revision),0)+1 AS revision FROM hub_merchant_fee_proposals WHERE custody_id=$1',[s.id]);
 const p={id,custody_id:s.id,seller_business_id:s.seller_business_id,merchant_user_id:s.merchant_user_id,revision,rate_bps:rate};
 const row=await one(db,`INSERT INTO hub_merchant_fee_proposals(id,custody_id,seller_business_id,merchant_user_id,revision,rate_bps,tax_treatment,digest,offered_by)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[id,s.id,s.seller_business_id,s.merchant_user_id,revision,rate,TAX,Buffer.from(hash(p),'hex'),actorUserId]);
 return policy(row);
}
async function workspace(db,{custodyId,actorUserId}){
 gate();const s=await scope(db,custodyId,actorUserId,'merchant');
 // Only the original recipient's proposal/preview history; a transferred
 // business cannot expose prior owner's decisions.
 const {rows:p}=await db.query('SELECT * FROM hub_merchant_fee_proposals WHERE custody_id=$1 AND merchant_user_id=$2 ORDER BY revision DESC LIMIT 100',[s.id,actorUserId]);
 const {revision}=await one(db,'SELECT max(revision) AS revision FROM hub_merchant_fee_proposals WHERE custody_id=$1',[s.id]);
 const {rows:v}=await db.query('SELECT * FROM hub_merchant_fee_previews WHERE custody_id=$1 AND merchant_user_id=$2 ORDER BY created_at DESC,id LIMIT 100',[s.id,actorUserId]);
 const {rows:products}=await db.query(`SELECT c.marketplace_product_id AS id,c.offer_id,m.name,c.unit_minor::text
 FROM hub_marketplace_catalog c JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms'
 WHERE c.custody_id=$1 AND c.merchant_user_id=$2 AND c.seller_business_id=$3 ORDER BY m.name,c.marketplace_product_id LIMIT 100`,[s.id,actorUserId,s.seller_business_id]);
 return {reconciliation:await reconcileLinkedFees(db,s.id,s.seller_business_id),proposals:p.map(x=>policy(x,x.revision===revision)),previews:v.map(preview),products:products.map(x=>({id:x.id,offerId:x.offer_id,name:x.name,unitMinor:x.unit_minor})),configuredFeeMinor:'0',postingStatus:STATUS};
}
async function current(db,site,actor,id,expected){
 const p=await one(db,'SELECT * FROM hub_merchant_fee_proposals WHERE id=$1 AND custody_id=$2 AND merchant_user_id=$3 FOR UPDATE',[uuid(id),site,actor]);
 digest(p,expected);
 const {revision}=await one(db,'SELECT max(revision) AS revision FROM hub_merchant_fee_proposals WHERE custody_id=$1',[site]);
 check(p.revision===revision,'stale');
 return p;
}
async function decide(db,{custodyId,actorUserId,proposalId,body}){
 gate();shape(body,['decision','digest','confirmed']);check(body.confirmed===true&&['accepted_preview_only','declined'].includes(body.decision),'confirmation',400);
 const s=await scope(db,custodyId,actorUserId,'merchant'),p=await current(db,s.id,actorUserId,proposalId,body.digest);
 if(p.decision!=='offered'){check(p.decision===body.decision&&p.decided_by===actorUserId,'conflict');return {...policy(p),replayed:true};}
 return policy(await one(db,'UPDATE hub_merchant_fee_proposals SET decision=$2,decided_by=$3,decided_at=clock_timestamp() WHERE id=$1 RETURNING *',[p.id,body.decision,actorUserId]));
}
async function createPreview(db,{custodyId,actorUserId,proposalId,body}){
 gate();shape(body,['requestId','digest','productId','offerId','quantity']);const id=uuid(body.requestId),product=uuid(body.productId),offerId=uuid(body.offerId),quantity=int(body.quantity,10000);
 const s=await scope(db,custodyId,actorUserId,'merchant'),p=await current(db,s.id,actorUserId,proposalId,body.digest);
 check(p.decision!=='declined','state');
 const {rows:[old]}=await db.query('SELECT * FROM hub_merchant_fee_previews WHERE id=$1 FOR UPDATE',[id]);
 if(old){check(old.custody_id===s.id&&old.proposal_id===p.id&&old.merchant_user_id===actorUserId&&old.marketplace_product_id===product&&old.offer_id===offerId&&old.quantity===quantity,'conflict');return {...preview(old),replayed:true};}
 const c=await one(db,`SELECT c.offer_id,c.unit_minor::text,c.tca_registered FROM hub_marketplace_catalog c JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms'
 WHERE c.custody_id=$1 AND c.merchant_user_id=$2 AND c.seller_business_id=$3 AND c.marketplace_product_id=$4 AND c.offer_id=$5 AND c.currency='HTG'`,[s.id,actorUserId,s.seller_business_id,product,offerId],'offer');
 const subtotal=BigInt(c.unit_minor)*BigInt(quantity),proposed=quoteAmount(subtotal,p.rate_bps);
 const buyerTax=quoteCheckoutTax({lines:[{amountCents:Number(subtotal),sellerCountry:'HT',sellerTcaRegistered:c.tca_registered,isDigital:false}],destination:{country:'HT'}});
 check(buyerTax.collectible&&!buyerTax.isEstimate&&buyerTax.kind==='haiti_tca_domestic'&&Number.isSafeInteger(buyerTax.taxCents)&&buyerTax.taxCents>=0&&Number.isInteger(buyerTax.rateBp)&&buyerTax.rateBp>=0&&subtotal+BigInt(buyerTax.taxCents)<=2147483647n,'tax');
 const row=await one(db,`INSERT INTO hub_merchant_fee_previews(id,proposal_id,custody_id,marketplace_product_id,offer_id,merchant_user_id,quantity,unit_minor,subtotal_minor,buyer_tax_minor,buyer_tax_rate_bps,rate_bps,proposed_fee_minor)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,[id,p.id,s.id,product,offerId,actorUserId,quantity,c.unit_minor,String(subtotal),buyerTax.taxCents,buyerTax.rateBp,p.rate_bps,proposed]);
 return preview(row);
}
// Draft and recorded-preview calculations are hypothetical only. The merchant
// scenario binds the exact immutable preview basis/rate, never current prices
// or a client-supplied original amount. No preview creates a payment or claim.
async function simulateDraft(db,{custodyId,actorUserId,body}){
 gate();shape(body,['merchandiseMinor','buyerTaxMinor','shippingMinor','depositMinor','rateBps','salePeriod','refunds']);
 await scope(db,custodyId,actorUserId,'admin');int(body.rateBps,9999);
 return require('./hubPricingAccountingPreview').marketplacePreview(body);
}
async function simulateRecordedRefund(db,{custodyId,actorUserId,previewId,body}){
 gate();shape(body,['salePeriod','refunds']);const s=await scope(db,custodyId,actorUserId,'merchant');
 const v=await one(db,`SELECT v.* FROM hub_merchant_fee_previews v JOIN hub_merchant_fee_proposals p ON p.id=v.proposal_id AND p.custody_id=v.custody_id
 WHERE v.id=$1 AND v.custody_id=$2 AND v.merchant_user_id=$3 AND p.merchant_user_id=$3 AND p.seller_business_id=$4`,[uuid(previewId),s.id,actorUserId,s.seller_business_id],'preview');
 const result=require('./hubPricingAccountingPreview').marketplacePreview({merchandiseMinor:String(v.subtotal_minor),buyerTaxMinor:String(v.buyer_tax_minor),shippingMinor:'0',depositMinor:'0',rateBps:v.rate_bps,...body});
 check(result.proposedFeeMinor===String(v.proposed_fee_minor),'terms');
 return {...result,previewId:v.id,proposalId:v.proposal_id};
}
module.exports={adminSites,offer,workspace,decide,createPreview,quoteAmount,hash,simulateDraft,simulateRecordedRefund};

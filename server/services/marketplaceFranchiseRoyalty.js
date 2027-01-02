'use strict';
const {createHash}=require('node:crypto');
const {findTerritoryAgreement}=require('./franchiseRoyaltyService');
const {isValidCountry}=require('../utils/countries');
const logger=require('../utils/logger');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const whole=v=>v!=null&&/^[0-9]+$/.test(String(v))&&Number.isSafeInteger(Number(v));
const basis=v=>whole(v)&&Number(v)<=10000;
const rounded=(gross,bps)=>Number((BigInt(gross)*BigInt(bps)+5000n)/10000n);
async function review(client,order,gross,reason,terms=null){
 const {rows:[saved]}=await client.query(`INSERT INTO marketplace_franchise_royalty_evidence(order_id,agreement_id,application_id,owner_user_id,gross_minor,currency_code,royalty_bps,marketing_bps,royalty_minor,marketing_minor,terms_digest,state,review_reason)
 VALUES($1,$2,$3,$4,$5,'USD',$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(order_id) DO NOTHING RETURNING state`,
 [order.id,terms?.agreement_id||null,terms?.application_id||null,terms?.owner_user_id||null,gross,terms?.royalty_bps??null,terms?.marketing_bps??null,terms?.royaltyMinor??null,terms?.marketingMinor??null,terms?.termsDigest??null,
 reason==='territory_not_matched'?'not_applicable':'review_required',reason]);
 return saved||null;
}
async function recordPaidMarketplaceRoyalty(client,{order,terms}){
 // Called inside the canonical successful USD retail settlement, locked
 // order, after exact tender capture. Outside cash and Station HTG do not
 // constitute this verified revenue event.
 if(order.status!=='paid'||order.payment_method==='manual_direct'||order.hub_marketplace_order_id!=null||order.currency_code!=='USD'||!whole(terms.total)||Number(order.total_cents)!==terms.total||terms.total<=0)return null;
 const addr=order.shipping_address;
 if(!addr||typeof addr!=='object'||Array.isArray(addr)||(!addr.city&&!addr.state)||order.fulfillment_method==='pickup')return null;
 const city=typeof addr.city==='string'?addr.city.trim():null,region=typeof addr.state==='string'?addr.state.trim():null,country=typeof addr.country==='string'?addr.country.trim().toUpperCase():'';
 if((!city&&!region)||!isValidCountry(country))return null;
 const gross=terms.total;
 const {rows:[existing]}=await client.query('SELECT state FROM marketplace_franchise_royalty_evidence WHERE order_id=$1',[order.id]);
 if(existing)return existing;
 await client.query('SAVEPOINT marketplace_royalty_terms');
 let agreement;
 try{
 const match=await findTerritoryAgreement(client,city,region,country);
 if(!match){await client.query('RELEASE SAVEPOINT marketplace_royalty_terms');return review(client,order,gross,'territory_not_matched');}
 const {rows:[locked]}=await client.query(`SELECT a.id AS agreement_id,a.application_id,f.owner_user_id,a.royalty_bps,a.marketing_fee_bps,a.currency,
 a.agreement_version,a.signed_at,a.countersigned_at FROM franchise_agreements a JOIN franchise_applications f ON f.id=a.application_id
 WHERE a.id=$1 AND f.status='launched' FOR UPDATE OF a FOR SHARE OF f`,[match.agreement_id]);
 if(!locked||!locked.owner_user_id||String(locked.owner_user_id)!==String(match.owner_user_id)||!basis(locked.royalty_bps)||
 (locked.marketing_fee_bps!=null&&!basis(locked.marketing_fee_bps))||!locked.agreement_version||!locked.signed_at||!locked.countersigned_at||
 Number(locked.royalty_bps)!==Number(match.royalty_bps)||Number(locked.marketing_fee_bps||0)!==Number(match.marketing_fee_bps||0)){
  await client.query('RELEASE SAVEPOINT marketplace_royalty_terms');return review(client,order,gross,'agreement_terms_unverified');
 }
 if(String(locked.currency).trim().toUpperCase()!=='USD'){await client.query('RELEASE SAVEPOINT marketplace_royalty_terms');return review(client,order,gross,'currency_mismatch');}
 const royalty_bps=Number(locked.royalty_bps),marketing_bps=Number(locked.marketing_fee_bps||0);
 const royaltyMinor=rounded(gross,royalty_bps),marketingMinor=rounded(gross,marketing_bps);
 agreement={...locked,royalty_bps,marketing_bps,royaltyMinor,marketingMinor,
  termsDigest:digest(['marketplace-gross-royalty-v1',String(order.id),locked.agreement_id,locked.application_id,locked.owner_user_id,locked.agreement_version,
    new Date(locked.signed_at).toISOString(),new Date(locked.countersigned_at).toISOString(),'USD',gross,royalty_bps,marketing_bps])};
 await client.query('RELEASE SAVEPOINT marketplace_royalty_terms');
 }catch(error){
 await client.query('ROLLBACK TO SAVEPOINT marketplace_royalty_terms');await client.query('RELEASE SAVEPOINT marketplace_royalty_terms');
 logger.warn('Marketplace franchise territory evidence unavailable',{orderId:String(order.id),code:error?.code||'territory_read_failed'});
 return review(client,order,gross,'territory_read_failed');
 }
 const a=agreement;
 const {rows:[record]}=await client.query(`INSERT INTO marketplace_franchise_royalty_evidence(order_id,agreement_id,application_id,owner_user_id,gross_minor,currency_code,
 royalty_bps,marketing_bps,royalty_minor,marketing_minor,terms_digest,state)
 VALUES($1,$2,$3,$4,$5,'USD',$6,$7,$8,$9,$10,'pending') ON CONFLICT(order_id) DO NOTHING RETURNING order_id`,
 [order.id,a.agreement_id,a.application_id,a.owner_user_id,gross,a.royalty_bps,a.marketing_bps,a.royaltyMinor,a.marketingMinor,a.termsDigest]);
 if(!record)return {state:'duplicate'};
 // Preserve the existing append-only ledger type/idempotency and exact
 // marketing accrual; both effects are all-or-nothing on the same evidence.
 await client.query('SAVEPOINT marketplace_royalty_post');
 try{
 const key='franchise-royalty:marketplace_sale:'+order.id;
 if(a.royaltyMinor>0)await client.query(`INSERT INTO platform_ledger(user_id,type,amount_cents,currency,description,metadata,source_type,idempotency_key)
 VALUES($1,'franchise_royalty',$2,'usd',$3,$4,'franchise_royalty',$5)`,[a.owner_user_id,a.royaltyMinor,'Territory royalty — marketplace order #'+order.id,JSON.stringify({source_type:'marketplace_sale',source_id:String(order.id),agreement_id:a.agreement_id,application_id:a.application_id,royalty_bps:a.royalty_bps,gross_cents:gross,terms_digest:a.termsDigest}),key]);
 if(a.marketingMinor>0)await client.query(`WITH fee AS (INSERT INTO franchise_marketing_fee_accruals(agreement_id,source_type,source_id,marketing_cents)
 VALUES($1,'marketplace_sale',$2,$3) RETURNING id)
 UPDATE franchise_agreements SET marketing_fee_accrued_cents=COALESCE(marketing_fee_accrued_cents,0)+$3,updated_at=NOW()
 WHERE id=$1 AND EXISTS(SELECT 1 FROM fee)`,[a.agreement_id,String(order.id),a.marketingMinor]);
 await client.query("UPDATE marketplace_franchise_royalty_evidence SET state='accrued',updated_at=NOW() WHERE order_id=$1 AND state='pending'",[order.id]);
 await client.query('RELEASE SAVEPOINT marketplace_royalty_post');
 return {state:'accrued',royaltyMinor:a.royaltyMinor,marketingMinor:a.marketingMinor};
 }catch(error){
 await client.query('ROLLBACK TO SAVEPOINT marketplace_royalty_post');await client.query('RELEASE SAVEPOINT marketplace_royalty_post');
 await client.query("UPDATE marketplace_franchise_royalty_evidence SET state='review_required',review_reason='canonical_write_failed',updated_at=NOW() WHERE order_id=$1 AND state='pending'",[order.id]);
 logger.warn('Marketplace franchise accrual requires review',{orderId:String(order.id),code:error?.code||'canonical_write_failed'});
 return {state:'review_required'};
 }
}
async function listReviews(db,{limit=50,offset=0}={}){
 const n=Math.max(1,Math.min(200,Number(limit)||50)),skip=Math.max(0,Math.min(100000,Number(offset)||0));
 const {rows}=await db.query(`SELECT order_id,agreement_id,gross_minor,currency_code,royalty_minor,marketing_minor,state,review_reason,refunded_card_minor,refund_review_required,order_refunded_status,updated_at
  ,(SELECT COUNT(*)::int FROM marketplace_transaction_refunds r JOIN marketplace_transactions t ON t.id=r.transaction_id AND t.order_id=r.order_id AND UPPER(t.currency)='USD' WHERE r.order_id=e.order_id AND r.status='succeeded' AND r.settled_at IS NOT NULL) AS settled_refund_count,
 (SELECT COUNT(*)::int FROM marketplace_transaction_refunds r JOIN marketplace_transactions t ON t.id=r.transaction_id AND t.order_id=r.order_id AND UPPER(t.currency)='USD' WHERE r.order_id=e.order_id AND r.status='succeeded' AND r.settled_at IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM marketplace_refund_item_allocations a WHERE a.refund_id=r.id)) AS unallocated_refund_count,
 (SELECT SUM(a.gross_merchandise_minor)::text FROM marketplace_refund_item_allocations a JOIN marketplace_transaction_refunds r ON r.id=a.refund_id
  JOIN marketplace_transactions t ON t.id=r.transaction_id AND t.order_id=r.order_id AND UPPER(t.currency)='USD'
  JOIN marketplace_order_items i ON i.id=a.order_item_id AND i.order_id=r.order_id
  WHERE r.order_id=e.order_id AND r.status='succeeded' AND r.settled_at IS NOT NULL) AS observed_allocated_merchandise_minor
 FROM marketplace_franchise_royalty_evidence e WHERE state='review_required' OR refund_review_required ORDER BY updated_at DESC,order_id DESC LIMIT $1 OFFSET $2`,[Math.trunc(n),Math.trunc(skip)]);
 return {items:rows,limit:Math.trunc(n),offset:Math.trunc(skip),reversalEnabled:false};
}
module.exports={recordPaidMarketplaceRoyalty,listReviews};

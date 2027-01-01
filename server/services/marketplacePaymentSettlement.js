'use strict';
const AppError=require('../utils/appError');
const mismatch=(code='marketplace_payment_verification_failed')=>new AppError('Payment does not match this order and requires reconciliation',409,code);
const int=(v,nullable=false)=>{
 if(v==null&&nullable)return 0;
 if((typeof v!=='number'&&typeof v!=='string')||String(v).trim()===''||!/^[0-9]+$/.test(String(v)))throw mismatch('checkout_ledger_mismatch');
 const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw mismatch('checkout_ledger_mismatch');return n;
};
function ledger(order){
 const total=int(order.total_cents),bonus=int(order.bonus_paid_minor,true),credit=int(order.credit_paid_minor,true);
 if(bonus+credit>total||!Number.isSafeInteger(bonus+credit)||String(order.currency_code||'').toUpperCase()!=='USD'||order.hub_marketplace_order_id!=null||order.payment_method==='manual_direct')throw mismatch('checkout_ledger_mismatch');
 return {total,bonus,credit,card:total-bonus-credit};
}
function verifyCardEvidence(order,transaction,intent,{requireSucceeded=true}={}){
 const terms=ledger(order),amount=int(transaction.amount_cents);
 if(terms.card<=0||amount!==terms.card)throw mismatch('checkout_ledger_mismatch');
 if(!intent?.id||String(intent.id)!==String(transaction.payment_intent_id)||!/^pi_/.test(intent.id)||
   String(transaction.currency||'').toLowerCase()!=='usd'||String(intent.currency||'').toLowerCase()!=='usd'||
   int(intent.amount)!==amount||(requireSucceeded&&(intent.status!=='succeeded'||int(intent.amount_received)!==amount)))throw mismatch();
 const metadata=intent.metadata||{};
 for(const [key,value] of [['orderId',order.id],['order_id',order.id],['userId',order.customer_id],['user_id',order.customer_id],['cartId',order.cart_id],['cart_id',order.cart_id]]){
   if(metadata[key]!=null&&String(metadata[key])!==''&&String(metadata[key])!==String(value))throw mismatch();
 }
 return terms;
}
async function assertBonusEvidence(client,order,bonus){
 if(!bonus)return;
 const {rows}=await client.query(`SELECT amount_minor,restored_minor,currency_code
    FROM credit_bonus_spend_allocations WHERE user_id=$1 AND reference_type='marketplace_order' AND reference_id=$2 ORDER BY id FOR UPDATE`,
    [order.customer_id,String(order.id)]);
 let total=0;for(const row of rows){if(row.currency_code!=='USD'||int(row.restored_minor)!==0)throw mismatch('checkout_ledger_mismatch');total+=int(row.amount_minor);}
 if(total!==bonus)throw mismatch('checkout_ledger_mismatch');
}
// For a newly pinned checkout, the only reusable Credit is its own exact
// durable active hold. Check current payer, wallet, seller participant,
// agreement, reference and allocation. Never add another order's balance.
async function assertPinnedTenderHolds(client,order){
 const terms=ledger(order);
 await assertBonusEvidence(client,order,terms.bonus);
 if(!terms.credit)return [];
 const {rows:allocations}=await client.query(`SELECT a.*,s.credit_paid_minor AS suborder_credit,s.seller_business_id AS suborder_seller
   FROM marketplace_credit_allocations a JOIN marketplace_suborders s ON s.id=a.suborder_id AND s.order_id=a.order_id
   WHERE a.order_id=$1 ORDER BY a.id FOR UPDATE OF a,s`,[order.id]);
 const {rows:[count]}=await client.query('SELECT count(*)::int AS n FROM marketplace_credit_allocations WHERE order_id=$1',[order.id]);
 if(count?.n!==allocations.length||!allocations.length)throw mismatch('credit_hold_mismatch');
 const wallets=new Map(),seen=new Set(),result=[];let total=0;
 for(const a of allocations){
   const amount=int(a.amount_minor);
   if(!amount||amount!==int(a.suborder_credit)||String(a.seller_business_id)!==String(a.suborder_seller)||
      !['held','hold_pending'].includes(a.status)||int(a.refunded_minor)!==0||a.purchase_transaction_id!=null||seen.has(String(a.seller_business_id)))throw mismatch('credit_hold_mismatch');
   seen.add(String(a.seller_business_id));
   const {rows:holds}=await client.query(`SELECT h.id,h.account_id,h.amount_cents,w.reserved_cents,p.didit_verified_at FROM oxsteed_credit_holds h
     JOIN oxsteed_credit_accounts w ON w.id=h.account_id AND w.account_type='customer_wallet' AND w.customer_id=h.customer_id AND w.currency_code=h.currency_code AND w.status='active'
     JOIN oxsteed_credit_partners partner ON partner.id=h.partner_id AND partner.status='active' AND partner.settlement_currency_code='USD'
     JOIN credit_participants p ON p.partner_id=h.partner_id AND p.participant_type='product_seller' AND p.business_id=$4 AND p.status='active' AND p.didit_verified IS TRUE AND 'products'=ANY(p.allowed_surfaces)
     JOIN oxsteed_credit_partner_agreements g ON g.id=h.agreement_id AND g.partner_id=h.partner_id AND g.status='active' AND g.starts_at<=clock_timestamp() AND (g.ends_at IS NULL OR g.ends_at>clock_timestamp())
     WHERE h.customer_id=$1 AND h.reference_type='marketplace_order' AND h.reference_id=$2 AND h.idempotency_key=$3
      AND h.amount_cents=$5 AND h.currency_code='USD' AND h.status='active' AND h.expires_at>clock_timestamp()
      AND ($6::uuid IS NULL OR h.id=$6) FOR UPDATE OF h,w,p,g,partner`,
      [order.customer_id,String(order.id),'marketplace-credit:'+order.id+':'+a.seller_business_id,a.seller_business_id,amount,a.hold_id??null]);
   if(holds.length!==1||!require('../utils/diditGate').isDiditVerificationFresh(holds[0].didit_verified_at))throw mismatch('credit_hold_mismatch');
   const h=holds[0],account=String(h.account_id);const previous=wallets.get(account)??0;
   if(int(h.reserved_cents)<previous+amount)throw mismatch('credit_hold_mismatch');
   wallets.set(account,previous+amount);total+=amount;
   result.push({sellerBusinessId:a.seller_business_id,amountMinor:amount});
 }
 if(total!==terms.credit)throw mismatch('credit_hold_mismatch');
 return result;
}
async function readPinnedTender(client,{orderId,customerId,cartId,requestHash}){
 const {rows:[order]}=await client.query(`SELECT * FROM marketplace_orders WHERE id=$1 AND customer_id=$2 AND cart_id=$3
   AND checkout_tender_request_hash=$4 AND status='pending' AND created_at>clock_timestamp()-interval '30 minutes' FOR UPDATE`,
   [orderId,customerId,cartId,requestHash]);
 if(!order)throw mismatch('checkout_tender_reconcile');
 const terms=ledger(order),allocations=await assertPinnedTenderHolds(client,order);
 return {bonusPaidMinor:terms.bonus,creditPaidMinor:terms.credit,creditAllocations:allocations};
}
// Caller holds the order transaction. DELETE first, then decrement only
// remaining rows; a quantity 3 after purchasing 2 remains 1. Exact source
// IDs avoid deleting a replacement row with the same product. Legacy rows
// without a snapshot are deliberately preserved, not guessed.
async function clearOrderedCartItems(client,order){
 if(!order.cart_id)return;
 const {rows}=await client.query(`UPDATE marketplace_orders SET checkout_cart_cleaned_at=NOW()
    WHERE id=$1 AND customer_id=$2 AND cart_id=$3 AND checkout_cart_cleaned_at IS NULL AND status='paid'
    RETURNING id`,[order.id,order.customer_id,order.cart_id]);
 if(!rows.length)return;
 const {rows:cart}=await client.query('SELECT id FROM shopping_carts WHERE id=$1 AND helper_id=$2 FOR UPDATE',[order.cart_id,order.customer_id]);
 if(!cart.length)return;
 await client.query(`SELECT sci.id FROM shopping_cart_items sci JOIN marketplace_order_items oi ON sci.id=oi.checkout_cart_item_id
  WHERE oi.order_id=$2 AND sci.cart_id=$1 AND sci.product_id=oi.product_id ORDER BY sci.id FOR UPDATE OF sci`,[order.cart_id,order.id]);
 await client.query(`DELETE FROM shopping_cart_items sci USING marketplace_order_items oi,shopping_carts sc
   WHERE oi.order_id=$2 AND sci.id=oi.checkout_cart_item_id AND sci.cart_id=$1 AND sci.product_id=oi.product_id AND (to_jsonb(sci)->>'business_variant_id') IS NOT DISTINCT FROM (to_jsonb(oi)->>'business_variant_id')
     AND sc.id=sci.cart_id AND sc.helper_id=$3 AND sci.quantity<=oi.quantity`,[order.cart_id,order.id,order.customer_id]);
 await client.query(`UPDATE shopping_cart_items sci SET quantity=sci.quantity-oi.quantity,updated_at=NOW()
   FROM marketplace_order_items oi,shopping_carts sc
   WHERE oi.order_id=$2 AND sci.id=oi.checkout_cart_item_id AND sci.cart_id=$1 AND sci.product_id=oi.product_id AND (to_jsonb(sci)->>'business_variant_id') IS NOT DISTINCT FROM (to_jsonb(oi)->>'business_variant_id')
     AND sc.id=sci.cart_id AND sc.helper_id=$3 AND sci.quantity>oi.quantity`,[order.cart_id,order.id,order.customer_id]);
}
async function assertSettlementStock(client,order){
 const {rows:lines}=await client.query('SELECT product_id,SUM(quantity)::int AS quantity FROM marketplace_order_items WHERE order_id=$1 GROUP BY product_id',[order.id]);
 if(!lines.length)throw mismatch('checkout_ledger_mismatch');
 const {rows:holds}=await client.query(`SELECT r.product_id,r.quantity,r.status,p.quantity_available,p.reserved_quantity FROM marketplace_stock_reservations r
    JOIN marketplace_products p ON p.id=r.product_id WHERE r.order_id=$1 ORDER BY r.product_id FOR UPDATE OF r,p`,[order.id]);
 // Preserve the explicitly grandfathered pre-reservation order path only.
 // A modern payable order missing its stock cannot claim successful fulfillment.
 if(!holds.length&&Date.parse(order.created_at)<Date.parse('2026-12-15T14:45:00Z'))return;
 if(holds.length!==lines.length)throw mismatch('checkout_stock_mismatch');
 for(const line of lines){
   const held=holds.find(h=>String(h.product_id)===String(line.product_id));
   if(!held||held.status!=='reserved'||Number(held.quantity)!==line.quantity||Number(held.reserved_quantity)<line.quantity||
      Number(held.quantity_available)<Number(held.reserved_quantity))throw mismatch('checkout_stock_mismatch');
 }
}
async function transitionPaid(client,order,terms,req){
 await assertSettlementStock(client,order);
 await require('./marketplaceVariants').assertReservedVariants(client,order.id);
 if(order.checkout_tender_request_hash)await assertPinnedTenderHolds(client,order);
 else await assertBonusEvidence(client,order,terms.bonus);
 const {rows:[updated]}=await client.query(`UPDATE marketplace_orders SET status='paid',updated_at=CURRENT_TIMESTAMP,completed_at=CURRENT_TIMESTAMP
    WHERE id=$1 AND status='pending' RETURNING *`,[order.id]);
 if(!updated)throw mismatch('order_state_conflict');
 await require('./marketplaceStock').commitStockForOrder(client,order.id);
 await require('./marketplaceCreditTender').captureCreditTenderInTransaction(client,{orderId:order.id,amountMinor:terms.credit});
 await require('./promoRedemptionService').markRedeemed(client,{surface:'marketplace',referenceId:order.id});
 await clearOrderedCartItems(client,updated);
 await require('./marketplaceFranchiseRoyalty').recordPaidMarketplaceRoyalty(client,{order:updated,terms});
 const {emitDomainEvent,commerceEventProps}=require('../growth/emit');
 await emitDomainEvent(client,'marketplace.order_paid',commerceEventProps({id:order.id,amount_minor:terms.card,currency:'USD'}),{userId:order.customer_id,...(req?{req}:{})});
 return updated;
}
async function lockOrder(client,orderId,customerId=null){
 const {rows:[order]}=await client.query('SELECT * FROM marketplace_orders WHERE id=$1 AND ($2::uuid IS NULL OR customer_id=$2) FOR UPDATE',[orderId,customerId]);
 if(!order)throw mismatch();return order;
}
async function settleCardInTransaction(client,{orderId,paymentIntent,customerId=null,req=null}){
 const order=await lockOrder(client,orderId,customerId);
 const {rows:txs}=await client.query(`SELECT id,payment_intent_id,amount_cents,currency,status FROM marketplace_transactions WHERE order_id=$1 AND payment_intent_id=$2 FOR UPDATE`,[orderId,paymentIntent?.id]);
 if(txs.length!==1)throw mismatch();
 const tx=txs[0],terms=verifyCardEvidence(order,tx,paymentIntent);
 if(order.status==='refunded'&&tx.status==='succeeded'&&!customerId)return {order,transitioned:false};
 if(['cancelled','refunded'].includes(order.status))throw mismatch('order_not_payable');
 if(['paid','processing','completed'].includes(order.status)){
   if(tx.status!=='succeeded')throw mismatch();
   return {order,transitioned:false};
 }
 if(order.status!=='pending'||!['requires_payment_method','requires_confirmation','requires_action','processing','succeeded'].includes(tx.status))throw mismatch();
 // Pending orders cannot have two live or succeeded charge attempts.
 const {rows:other}=await client.query(`SELECT id FROM marketplace_transactions WHERE order_id=$1 AND id<>$2 AND status IN ('requires_payment_method','requires_confirmation','requires_action','processing','succeeded') LIMIT 1`,[orderId,tx.id]);
 if(other.length)throw mismatch();
 await client.query(`UPDATE marketplace_transactions SET status='succeeded',updated_at=CURRENT_TIMESTAMP,completed_at=COALESCE(completed_at,CURRENT_TIMESTAMP) WHERE id=$1`,[tx.id]);
 return {order:await transitionPaid(client,order,terms,req),transitioned:true};
}
async function settleZeroInTransaction(client,{orderId,customerId,req}){
 const order=await lockOrder(client,orderId,customerId),terms=ledger(order);
 if(order.status!=='pending'||terms.card!==0)throw mismatch();
 const {rows:existing}=await client.query('SELECT id FROM marketplace_transactions WHERE order_id=$1 LIMIT 1',[orderId]);
 if(existing.length)throw mismatch();
 await client.query(`INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,currency,status,completed_at)
 VALUES($1,$2,0,'usd','succeeded',CURRENT_TIMESTAMP)`,[orderId,(terms.credit?'credit':terms.bonus?'bonus':'promo')+':'+orderId]);
 return {order:await transitionPaid(client,order,terms,req),transitioned:true};
}
// Public settlement entry points record a durable, deduplicated operations
// exception only after a verified provider success could not settle locally.
// Record outside the rolled-back money/stock/cart transaction.
async function settleCard(pool,options){
 try{return await require('../utils/transaction').withTransaction(pool,client=>settleCardInTransaction(client,options),'marketplace_paid_settlement');}
 catch(error){
  if(options.paymentIntent?.status==='succeeded'&&/^[1-9]\d{0,18}$/.test(String(options.orderId))){
    const reason=['checkout_ledger_mismatch','marketplace_payment_verification_failed','order_not_payable','order_state_conflict','credit_hold_mismatch','checkout_stock_mismatch'].includes(error.code)?error.code:'local_settlement_failed';
    await require('./reconciliationExceptions').recordException({domain:'payment_capture',referenceId:'marketplace_order:'+String(options.orderId),severity:'critical',
      summary:'Marketplace provider payment succeeded but local settlement requires review',details:{surface:'marketplace',reason}});
  }
  throw error;
 }
}
module.exports={ledger,verifyCardEvidence,assertPinnedTenderHolds,readPinnedTender,settleCard,settleCardInTransaction,settleZeroInTransaction,clearOrderedCartItems};

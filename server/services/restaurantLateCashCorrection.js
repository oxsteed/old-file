'use strict';

const AppError = require('../utils/appError');
const { assertScopedLocation } = require('./restaurantStoreBoundary');
const { loadFoodOrderPayable, assertPosCollectable, reconcilePosOrderPayment } = require('./restaurantPosPaymentLedgerService');

const REASON = 'verified_closed_drawer_cash_overage';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SALE_KEY = /^[A-Za-z0-9_-]{1,100}$/;
const missing = () => new AppError('Offline cash sale cannot be verified', 409, 'late_cash_unverified');
const conflict = () => new AppError('Review evidence has changed; review again', 409, 'late_cash_review_changed');
function positiveId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') throw missing();
  if(typeof value==='number' && !Number.isSafeInteger(value))throw missing();
  const id = String(value);
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id)>9223372036854775807n) throw missing();
  return id;
}
function minor(value, allowZero=false) {
  if (value == null || typeof value === 'boolean' || (typeof value!=='string' && typeof value!=='number') || String(value).trim()==='') throw missing();
  if (!/^\d{1,10}$/.test(String(value))) throw missing();
  const n=Number(value);
  if (!Number.isInteger(n) || n>2147483647 || n<(allowZero?0:1)) throw missing();
  return n;
}
function currency(value) {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value.trim())) throw missing();
  return value.trim();
}
function actor(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw missing();
  return value.toLowerCase();
}
function parseSale(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw missing();
  const clientOrderId = input.clientOrderId;
  if (typeof clientOrderId !== 'string' || !SALE_KEY.test(clientOrderId) ||
      input.paymentKey !== `pos-payment:${clientOrderId}` || input.confirmedTender !== true) throw missing();
  return {
    orderId: positiveId(input.orderId), shiftId: positiveId(input.shiftId),
    clientOrderId, paymentKey: input.paymentKey,
    originalActorId: actor(input.originalActorId), amountCents: minor(input.amountCents),
    currencyCode: currency(input.currencyCode),
  };
}
function closedCount(shift) {
  const metadata = shift?.metadata;
  if (!shift || shift.status !== 'closed' || !shift.closed_at || !metadata) throw missing();
  const counted = minor(shift.closing_cash_cents,true);
  const expected = minor(metadata.expectedCashCents,true);
  const overage = counted - expected;
  if (minor(metadata.closingCashCents,true)!==counted ||
      !Number.isInteger(Number(metadata.cashOverShortCents)) ||
      Number(metadata.cashOverShortCents)!==overage || overage<=0) throw missing();
  return {countedCents:counted,expectedCents:expected,overageCents:overage,currencyCode:currency(metadata.currencyCode)};
}
function orderEvidence(order,shift,sale) {
  if (!order || !shift || String(order.id)!==sale.orderId ||
    String(order.restaurant_id)!==String(shift.restaurant_id) ||
    String(order.location_id)!==String(shift.location_id) || !shift.location_id ||
    !['counter','tablet'].includes(order.order_source) ||
    order.client_order_id!==sale.clientOrderId ||
    String(order.metadata?.shiftId)!==sale.shiftId ||
    order.metadata?.pos!==true ||
    currency(order.currency_code)!==sale.currencyCode || minor(order.total_cents)!==sale.amountCents ||
    actor(shift.staff_user_id)!==sale.originalActorId) throw missing();
  const createdBy=order.metadata?.posCreatedByUserId;
  const actingStaff=order.acting_staff_user_id;
  // For pre-upgrade tickets, a server-recorded acting staff identity can
  // prove ownership. An unstamped legacy actor is not inferred from a drawer.
  if (!createdBy && !actingStaff) throw missing();
  if ((createdBy && actor(createdBy)!==sale.originalActorId) ||
      (actingStaff && actor(actingStaff)!==sale.originalActorId)) throw missing();
  if (Date.parse(order.created_at)<Date.parse(shift.opened_at) ||
      Date.parse(order.created_at)>Date.parse(shift.closed_at) ||
      !Number.isFinite(Date.parse(order.created_at)) || !Number.isFinite(Date.parse(shift.opened_at)) || !Number.isFinite(Date.parse(shift.closed_at))) throw missing();
}
function reviewEvidence(input, review) {
  if (input.countReviewed!==true || input.cashTenderVerified!==true || input.reasonCode!==REASON ||
    minor(input.countedCents,true)!==review.countedCents ||
    minor(input.expectedCents,true)!==review.expectedCents ||
    minor(input.overageCents)!==review.overageCents ||
    minor(input.priorCorrectionsCents,true)!==review.priorCorrectionsCents) throw conflict();
}
function publicCorrection(row) {
  return {
    correctionId:String(row.id), orderId:String(row.food_order_id), shiftId:String(row.shift_id),
    locationId:String(row.location_id), paymentId:String(row.pos_payment_id),
    originalActorId:row.original_staff_user_id,managerId:row.manager_user_id,
    amountCents:Number(row.amount_cents),currencyCode:String(row.currency_code).trim(),
    countedCents:Number(row.counted_cents),expectedCents:Number(row.expected_cents),
    overageCents:Number(row.overage_cents),priorCorrectionsCents:Number(row.prior_corrections_cents),
    reasonCode:row.reason_code,createdAt:row.created_at,
  };
}
async function loadReview(client,{restaurantId,locationScope,sale,lock=false}) {
  // Same order mutex as ordinary POS settlement, then the original drawer
  // mutex serializes corrections for *different* orders in that drawer.
  const {rows:[order]}=await client.query(
    `SELECT * FROM food_orders WHERE id=$1 AND restaurant_id=$2${lock?' FOR UPDATE':''}`,
    [sale.orderId,restaurantId]);
  if (!order) throw missing();
  assertScopedLocation(locationScope,Number(order.location_id));
  const {rows:[shift]}=await client.query(
    `SELECT * FROM restaurant_pos_shifts WHERE id=$1 AND restaurant_id=$2${lock?' FOR UPDATE':''}`,
    [sale.shiftId,restaurantId]);
  if (!shift) throw missing();
  assertScopedLocation(locationScope,Number(shift.location_id));
  orderEvidence(order,shift,sale);
  const counts=closedCount(shift);
  if(counts.currencyCode!==sale.currencyCode)throw missing();
  const {rows:[existing]}=await client.query(
    `SELECT c.*,p.idempotency_key,p.status AS payment_status,p.payment_type,p.shift_id AS payment_shift_id
       FROM restaurant_pos_late_cash_corrections c
       JOIN restaurant_pos_payments p ON p.id=c.pos_payment_id AND p.restaurant_id=c.restaurant_id
      WHERE c.restaurant_id=$1 AND c.food_order_id=$2`,[restaurantId,sale.orderId]);
  if(existing) {
    if(String(existing.shift_id)!==sale.shiftId || existing.idempotency_key!==sale.paymentKey ||
      actor(existing.original_staff_user_id)!==sale.originalActorId ||
      minor(existing.amount_cents)!==sale.amountCents || currency(existing.currency_code)!==sale.currencyCode ||
      existing.payment_type!=='cash' || existing.payment_shift_id!=null ||
      !['recorded','captured','refunded'].includes(existing.payment_status)) throw conflict();
    return {existing:publicCorrection(existing),order};
  }
  // No other tender, even if failed or refunded: this path never guesses
  // which payment leg an offline intent refers to.
  const {rows:[priorPayment]}=await client.query(
    `SELECT id FROM restaurant_pos_payments
      WHERE restaurant_id=$1 AND (food_order_id=$2 OR idempotency_key=$3) LIMIT 1`,
    [restaurantId,sale.orderId,sale.paymentKey]);
  if(priorPayment)throw missing();
  if(order.payment_status!=='unpaid' || order.metadata?.restaurantPaymentMode!=='pay_at_restaurant' ||
     Number(order.bonus_paid_minor||0)!==0 || order.stripe_payment_intent_id) throw missing();
  const payable=await loadFoodOrderPayable(client,order);
  assertPosCollectable(order,payable,sale.amountCents);
  if(Number(payable.availableCents)!==sale.amountCents || Number(payable.cashDueCents)!==sale.amountCents)throw missing();
  const {rows:[used]}=await client.query(
    `SELECT COALESCE(SUM(amount_cents),0)::bigint AS applied
       FROM restaurant_pos_late_cash_corrections WHERE restaurant_id=$1 AND shift_id=$2`,
    [restaurantId,sale.shiftId]);
  const priorCorrectionsCents=minor(used?.applied??0,true);
  const review={...sale,...counts,locationId:String(shift.location_id),
    priorCorrectionsCents,remainingOverageCents:counts.overageCents-priorCorrectionsCents};
  if(review.remainingOverageCents<sale.amountCents)throw missing();
  return {order,review};
}
async function preview(client,context,input) {
  const sale=parseSale(input);
  const result=await loadReview(client,{...context,sale});
  return result.existing?{corrected:true,correction:result.existing}:{corrected:false,review:result.review};
}
async function correct(client,context,input) {
  const sale=parseSale(input);
  const managerId=actor(context.managerId);
  const result=await loadReview(client,{...context,sale,lock:true});
  if(result.existing) {
    reviewEvidence(input,result.existing);
    return {corrected:true,replayed:true,correction:result.existing};
  }
  const {order,review}=result;
  reviewEvidence(input,review);
  // No processor transaction, no physical drawer transfer, no new receipt.
  // The separate immutable correction links this ledger row to the already
  // counted historical drawer. Ordinary collection now sees settled cash.
  const {rows:[payment]}=await client.query(
    `INSERT INTO restaurant_pos_payments
       (restaurant_id,food_order_id,shift_id,payment_type,amount_cents,status,metadata,idempotency_key,created_by,acting_staff_user_id,location_id)
     VALUES($1,$2,NULL,'cash',$3,'recorded',$4::jsonb,$5,$6,$7,$8) RETURNING id`,
    [context.restaurantId,sale.orderId,sale.amountCents,JSON.stringify({source:'late_cash_correction',originalShiftId:sale.shiftId,alreadyCounted:true}),sale.paymentKey,managerId,sale.originalActorId,review.locationId]);
  if(!payment?.id)throw new Error('Missing correction payment');
  const {rows:[row]}=await client.query(
    `INSERT INTO restaurant_pos_late_cash_corrections
       (restaurant_id,location_id,shift_id,food_order_id,pos_payment_id,original_staff_user_id,manager_user_id,
        amount_cents,currency_code,counted_cents,expected_cents,overage_cents,prior_corrections_cents,reason_code)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [context.restaurantId,review.locationId,sale.shiftId,sale.orderId,payment.id,sale.originalActorId,managerId,
      sale.amountCents,sale.currencyCode,review.countedCents,review.expectedCents,review.overageCents,review.priorCorrectionsCents,REASON]);
  if(!row?.id)throw new Error('Missing correction audit record');
  const settled=await reconcilePosOrderPayment(client,order.id);
  if(settled?.order?.payment_status!=='paid')throw new Error('Correction did not exactly settle the order');
  return {corrected:true,replayed:false,correction:publicCorrection(row)};
}
async function reviewHold(client,{restaurantId,locationScope,managerId},input) {
  const sale=parseSale(input);
  const {rows:[order]}=await client.query('SELECT * FROM food_orders WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',[sale.orderId,restaurantId]);
  if(!order)throw missing();
  assertScopedLocation(locationScope,Number(order.location_id));
  const {rows:[shift]}=await client.query('SELECT * FROM restaurant_pos_shifts WHERE id=$1 AND restaurant_id=$2 FOR UPDATE',[sale.shiftId,restaurantId]);
  if(!shift||shift.status!=='closed'||!shift.closed_at)throw missing();
  assertScopedLocation(locationScope,Number(shift.location_id));
  orderEvidence(order,shift,sale);
  // The manager is not authorizing a payment or adjustment. The original
  // record remains pending; only unrelated queue work may continue.
  return {...sale,locationId:String(shift.location_id),managerId:actor(managerId),held:true};
}
async function list(client,{restaurantId,locationScope},limit,offset) {
  const params=[restaurantId,limit,offset];
  const scope=locationScope.mode==='assigned'?` AND location_id = ANY($${params.push(locationScope.location_ids)}::bigint[])`:'';
  const {rows}=await client.query(
    `SELECT * FROM restaurant_pos_late_cash_corrections WHERE restaurant_id=$1${scope}
     ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3`,params);
  return rows.map(publicCorrection);
}
// Ordinary cash retry must match the original server-priced order too.
function validateOpenReplayOrder(order,sale,userId) {
  if(String(order.id)!==sale.orderId || order.client_order_id!==sale.clientOrderId ||
    String(order.metadata?.shiftId)!==sale.shiftId || order.metadata?.pos!==true ||
    !['counter','tablet'].includes(order.order_source) ||
    currency(order.currency_code)!==sale.currencyCode || minor(order.total_cents)!==sale.amountCents ||
    actor(userId)!==sale.originalActorId ||
    actor(order.metadata?.posCreatedByUserId||order.acting_staff_user_id)!==sale.originalActorId ||
    (order.acting_staff_user_id&&actor(order.acting_staff_user_id)!==sale.originalActorId)) throw missing();
}
function validateOpenReplayShift(shift,order,sale) {
  if(!shift||String(shift.id)!==sale.shiftId||String(shift.location_id)!==String(order.location_id)||
    actor(shift.staff_user_id)!==sale.originalActorId||currency(shift.metadata?.currencyCode)!==sale.currencyCode)throw missing();
}
module.exports={preview,correct,list,reviewHold,REASON,parseSale,validateOpenReplayOrder,validateOpenReplayShift,_test:{parseSale,closedCount,orderEvidence,reviewEvidence}};

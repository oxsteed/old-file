'use strict';
const { preview,correct,list,REASON,parseSale,validateOpenReplayOrder,validateOpenReplayShift,_test }=require('../services/restaurantLateCashCorrection');
const ledger=require('../services/restaurantPosPaymentLedgerService');
jest.mock('../services/restaurantPosPaymentLedgerService',()=>({
 loadFoodOrderPayable:jest.fn(),assertPosCollectable:jest.fn(),reconcilePosOrderPayment:jest.fn(),
}));
const cashier='00000000-0000-4000-8000-000000000001';
const manager='00000000-0000-4000-8000-000000000002';
const scope={restaurantId:1,locationScope:{mode:'assigned',location_ids:[7]},managerId:manager};
const sale={orderId:'10',shiftId:'2',clientOrderId:'sale-abc',paymentKey:'pos-payment:sale-abc',confirmedTender:true,
 originalActorId:cashier,amountCents:700,currencyCode:'USD'};
const order={id:10,restaurant_id:1,location_id:7,order_source:'counter',client_order_id:'sale-abc',total_cents:700,currency_code:'USD',
 metadata:{pos:true,shiftId:2,posCreatedByUserId:cashier,restaurantPaymentMode:'pay_at_restaurant'},payment_status:'unpaid',
 created_at:'2026-12-30T18:01:00Z'};
const shift={id:2,restaurant_id:1,location_id:7,status:'closed',staff_user_id:cashier,opened_at:'2026-12-30T18:00:00Z',
 closed_at:'2026-12-30T19:00:00Z',closing_cash_cents:2000,metadata:{currencyCode:'USD',closingCashCents:2000,expectedCashCents:1000,cashOverShortCents:1000}};
const evidence={...sale,countReviewed:true,cashTenderVerified:true,reasonCode:REASON,
 countedCents:2000,expectedCents:1000,overageCents:1000,priorCorrectionsCents:0};
const correction={id:3,restaurant_id:1,location_id:7,food_order_id:10,shift_id:2,pos_payment_id:11,
 original_staff_user_id:cashier,manager_user_id:manager,amount_cents:700,currency_code:'USD',counted_cents:2000,expected_cents:1000,
 overage_cents:1000,prior_corrections_cents:0,reason_code:REASON,created_at:'2026-12-30T20:00:00Z'};
function fixture({prior=0,orderRow=order,shiftRow=shift,existing,otherPayment}={}){
 return {query:jest.fn(async sql=>{
  if(/SELECT \* FROM food_orders/.test(sql))return{rows:[orderRow]};
  if(/SELECT \* FROM restaurant_pos_shifts/.test(sql))return{rows:[shiftRow]};
  if(/SELECT c\.\*,p\.idempotency_key/.test(sql))return{rows:existing?[existing]:[]};
  if(/SELECT id FROM restaurant_pos_payments/.test(sql))return{rows:otherPayment?[{id:99}]:[]};
  if(/SUM\(amount_cents\)/.test(sql))return{rows:[{applied:prior}]};
  if(/INSERT INTO restaurant_pos_payments/.test(sql))return{rows:[{id:11}]};
  if(/INSERT INTO restaurant_pos_late_cash_corrections/.test(sql))return{rows:[correction]};
  if(/SELECT \* FROM restaurant_pos_late_cash_corrections/.test(sql))return{rows:[correction]};
  throw Error('Unexpected SQL');
 })};
}
beforeEach(()=>{
 jest.clearAllMocks();
 ledger.loadFoodOrderPayable.mockResolvedValue({availableCents:700,cashDueCents:700});
 ledger.reconcilePosOrderPayment.mockResolvedValue({order:{payment_status:'paid'}});
});
test('preview exposes exact count and original actor without posting; confirm needs explicit attestation',async()=>{
 const db=fixture();
 const result=await preview(db,scope,sale);
 expect(result.review).toMatchObject({originalActorId:cashier,countedCents:2000,expectedCents:1000,overageCents:1000,remainingOverageCents:1000});
 expect(db.query.mock.calls.some(([sql])=>/INSERT|UPDATE\s+restaurant_pos_shifts/.test(sql))).toBe(false);
 await expect(correct(db,scope,{...evidence,cashTenderVerified:false})).rejects.toMatchObject({code:'late_cash_review_changed'});
 expect(db.query.mock.calls.some(([sql])=>/INSERT INTO restaurant_pos_payments/.test(sql))).toBe(false);
});
test('authoritative correction locks order and drawer, inserts no-shift ledger with original identity, and settles exact order',async()=>{
 const db=fixture();
 const result=await correct(db,scope,evidence);
 expect(result).toMatchObject({corrected:true,replayed:false,correction:{orderId:'10',shiftId:'2',paymentId:'11',managerId:manager,originalActorId:cashier,amountCents:700}});
 const calls=db.query.mock.calls;
 expect(calls[0][0]).toContain('FOR UPDATE');
 expect(calls[1][0]).toContain('FOR UPDATE');
 expect(calls.find(([q])=>q.includes('SUM(amount_cents)'))[1]).toEqual([1,'2']);
 const payment=calls.find(([q])=>q.includes('INSERT INTO restaurant_pos_payments'));
 expect(payment[0]).toContain("VALUES($1,$2,NULL,'cash',$3,'recorded'");
 expect(payment[1]).toEqual([1,'10',700,JSON.stringify({source:'late_cash_correction',originalShiftId:'2',alreadyCounted:true}),sale.paymentKey,manager,cashier,'7']);
 expect(calls.find(([q])=>q.includes('INSERT INTO restaurant_pos_late_cash_corrections'))[1]).toEqual([1,'7','2','10',11,cashier,manager,700,'USD',2000,1000,1000,0,REASON]);
 expect(ledger.reconcilePosOrderPayment).toHaveBeenCalledWith(db,10);
 expect(calls.some(([q])=>/UPDATE\s+restaurant_pos_shifts|printer_jobs|receipt_events/.test(q))).toBe(false);
});
test.each([
 ['remaining overage', {prior:500}, evidence],
 ['stale count', {}, {...evidence,countedCents:3000}],
 ['unconfirmed legacy', {}, {...evidence,confirmedTender:false}],
 ['unknown actor', {orderRow:{...order,metadata:{...order.metadata,posCreatedByUserId:null}}},evidence],
 ['wrong currency', {shiftRow:{...shift,metadata:{...shift.metadata,currencyCode:'CAD'}}},evidence],
 ['unstamped currency', {shiftRow:{...shift,metadata:{...shift.metadata,currencyCode:undefined}}},evidence],
 ['other tender', {otherPayment:true},evidence],
 ['wrong location', {orderRow:{...order,location_id:8}},evidence],
 ['wrong sale key', {},{...evidence,paymentKey:'pos-payment:wrong'}],
 ['open shift', {shiftRow:{...shift,status:'open'}},evidence],
])('fails closed for %s',async(_,opts,input)=>{
 const db=fixture(opts);
 await expect(correct(db,scope,input)).rejects.toBeTruthy();
 expect(db.query.mock.calls.some(([q])=>q.includes('INSERT INTO restaurant_pos_payments'))).toBe(false);
});
test('retry returns same immutable correction, does not post again; list remains store scoped',async()=>{
 const db=fixture({existing:{...correction,idempotency_key:sale.paymentKey,payment_status:'recorded',payment_type:'cash',payment_shift_id:null}});
 expect(await correct(db,scope,evidence)).toMatchObject({corrected:true,replayed:true,correction:{correctionId:'3'}});
 expect(db.query.mock.calls.some(([q])=>q.includes('INSERT INTO'))).toBe(false);
 await expect(correct(db,scope,{...evidence,expectedCents:1100})).rejects.toMatchObject({code:'late_cash_review_changed'});
 const report=await list(db,scope,25,0);
 expect(report[0]).toMatchObject({correctionId:'3',shiftId:'2',managerId:manager});
 expect(db.query.mock.calls.at(-1)[0]).toContain('location_id = ANY($4::bigint[])');
 expect(db.query.mock.calls.at(-1)[1]).toEqual([1,25,0,[7]]);
});

test('ordinary confirmed cash replay cannot move actor, store, original drawer, total or currency',()=>{
 const exact=parseSale(sale);
 expect(()=>validateOpenReplayOrder(order,exact,cashier)).not.toThrow();
 expect(()=>validateOpenReplayShift({...shift,status:'open'},order,exact)).not.toThrow();
 for(const altered of [{...order,total_cents:800},{...order,currency_code:'CAD'},
   {...order,metadata:{...order.metadata,shiftId:11}},{...order,metadata:{...order.metadata,posCreatedByUserId:manager}}]) {
   expect(()=>validateOpenReplayOrder(altered,exact,cashier)).toThrow();
 }
 expect(()=>validateOpenReplayOrder(order,exact,manager)).toThrow();
 for(const altered of [{...shift,location_id:8},{...shift,staff_user_id:manager},{...shift,metadata:{currencyCode:'CAD'}}])
   expect(()=>validateOpenReplayShift(altered,order,exact)).toThrow();
});

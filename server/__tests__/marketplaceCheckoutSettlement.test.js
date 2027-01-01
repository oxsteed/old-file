'use strict';
jest.unmock('../utils/transaction');
const express=require('express'),request=require('supertest');
const mockRetrieve=jest.fn();
const mockQuery=jest.fn(),mockRelease=jest.fn();
jest.mock('../db',()=>({query:(...a)=>mockQuery(...a),connect:async()=>({query:(...a)=>mockQuery(...a),release:mockRelease})}));
jest.mock('../practice/stripeClient.js',()=>({getStripeClient:()=>({paymentIntents:{retrieve:mockRetrieve}})}));
jest.mock('../practice/runtime',()=>({...jest.requireActual('../practice/runtime'),isPracticeMode:()=>false}));
const mockRecord=jest.fn();
jest.mock('../services/reconciliationExceptions',()=>({recordException:(...a)=>mockRecord(...a)}));
jest.mock('../services/orderNotificationService',()=>({sendOrderConfirmationEmail:jest.fn().mockResolvedValue(true),sendPaymentReceivedEmail:jest.fn().mockResolvedValue(true)}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn().mockResolvedValue(true)}));
jest.mock('../services/franchiseRoyaltyService',()=>({accrueTerritoryRoyalty:jest.fn().mockResolvedValue(null)}));
jest.mock('../services/retailCashbackService',()=>({hookRetailCashback:jest.fn()}));
const {confirmPayment}=require('../controllers/cartCheckoutController');
const payer='00000000-0000-4000-8000-000000000123',cart='00000000-0000-4000-8000-000000000456';
const app=express();app.use(express.json());app.post('/cart/:cartId/confirm',(req,res)=>{req.user={id:payer};return confirmPayment(req,res);});
let order,transaction;
beforeEach(()=>{
 jest.clearAllMocks();order={id:7,customer_id:payer,cart_id:cart,status:'pending',currency_code:'USD',total_cents:1000,bonus_paid_minor:0,credit_paid_minor:0};
 transaction={id:8,payment_intent_id:'pi_exact',amount_cents:1000,currency:'usd',status:'requires_payment_method'};
 mockRetrieve.mockResolvedValue({id:'pi_exact',status:'succeeded',amount:1000,amount_received:1000,currency:'usd',metadata:{orderId:'7',userId:payer,cartId:cart}});
 mockRecord.mockResolvedValue('fixture-incident');
 mockQuery.mockImplementation(async(sql,args)=>{
  if(sql.includes('SELECT * FROM marketplace_orders')&&sql.includes('customer_id'))return {rows:[{...order}]};
  if(sql.includes('SELECT id, payment_intent_id')||sql.includes('SELECT id,payment_intent_id'))return {rows:[{...transaction}]};
  if(sql.includes('SELECT product_id,SUM(quantity)'))return {rows:[{product_id:'prod',quantity:2}]};
  if(sql.includes('FROM marketplace_stock_reservations r'))return {rows:[{product_id:'prod',quantity:2,status:'reserved',quantity_available:2,reserved_quantity:2}]};
  if(sql.includes('UPDATE marketplace_transactions SET status=\'succeeded\'')){transaction.status='succeeded';return {rows:[]};}
  if(sql.includes("UPDATE marketplace_orders SET status='paid'")){order.status='paid';return {rows:[{...order}]};}
  if(sql.includes('SET checkout_cart_cleaned_at'))return {rows:[{id:7}]};
  if(sql.includes('SELECT id FROM shopping_carts'))return {rows:[{id:cart}]};
  if(sql.includes("UPDATE marketplace_stock_reservations"))return {rows:[{product_id:'prod',quantity:2}]};
  if(sql.includes('SELECT business_product_id'))return {rows:[{business_product_id:null}]};
  if(sql.includes('FROM marketplace_transactions WHERE order_id=$1 AND id<>'))return {rows:[]};
  return {rows:[],rowCount:1};
 });
});
test('mounted buyer confirmation fails closed against current locked order evidence and records discrepancy',async()=>{
 order.total_cents=1010;
 const result=await request(app).post('/cart/'+cart+'/confirm').send({orderId:7,paymentIntentId:'pi_exact'});
 expect(result.status).toBe(409);expect(result.body.code).toBe('checkout_ledger_mismatch');
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes('FOR UPDATE'))).toBe(true);
 expect(mockQuery.mock.calls.some(([sql])=>sql.includes("SET status='paid'")||sql.includes('UPDATE marketplace_stock_reservations'))).toBe(false);
 expect(mockRecord).toHaveBeenCalledTimes(1);
 expect(mockRecord.mock.calls[0][0]).toMatchObject({domain:'payment_capture',referenceId:'marketplace_order:7',severity:'critical'});
 expect(order.status).toBe('pending');
});
test('mounted buyer confirmation settles and replays without a second stock/cart transition',async()=>{
 const first=await request(app).post('/cart/'+cart+'/confirm').send({orderId:7,paymentIntentId:'pi_exact'});
 expect(first.status).toBe(200);expect(first.body.data.status).toBe('paid');
 const sql=mockQuery.mock.calls.map(([s])=>s);
 const committed=sql.findIndex(s=>s.includes('UPDATE marketplace_stock_reservations')),cleared=sql.findIndex(s=>s.includes('SET checkout_cart_cleaned_at'));
 expect(committed).toBeGreaterThan(sql.findIndex(s=>s.includes("SET status='paid'")));
 const redeemed=sql.findIndex(s=>s.includes("UPDATE promo_redemptions SET status = 'redeemed'"));
 expect(redeemed).toBeGreaterThan(committed);
 expect(mockQuery.mock.calls[redeemed][1].slice(0,2)).toEqual(['marketplace','7']);
 expect(cleared).toBeGreaterThan(redeemed);
 expect(cleared).toBeLessThan(sql.lastIndexOf('COMMIT'));
 mockQuery.mockClear();
 const second=await request(app).post('/cart/'+cart+'/confirm').send({orderId:7,paymentIntentId:'pi_exact'});
 expect(second.status).toBe(200);expect(second.body.data.alreadyPaid).toBe(true);
 expect(mockQuery.mock.calls.some(([s])=>s.includes('UPDATE marketplace_stock_reservations')||s.includes('SET checkout_cart_cleaned_at')||s.includes("UPDATE promo_redemptions SET status = 'redeemed'"))).toBe(false);
});

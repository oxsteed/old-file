'use strict';
const {quoteCheckoutShipping,calculateCheckoutShipping,calculateShipping}=require('../services/shippingService');
const {defaults,preview}=require('../pricing/operationalPolicySpecs/retail_shipping');
const {validateTerms}=require('../pricing/operationalPolicies');
const {findManualCheckoutReplay}=require('../services/marketplaceManualOrder');
const {proofFingerprints}=require('../services/marketplaceSuborders');
const address={street:'1 Main St',unit:null,city:'Springfield',state:'OH',zip:'45501',country:'US'};
const env=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
afterEach(()=>{if(env===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=env;});
test('gate off exactly preserves supported checkout baseline, including line cap and weight rounding',async()=>{
 delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 const db={query:jest.fn()};
 for(const state of ['OH','AK','HI'])for(const count of [1,2,10,11,30])for(const weight of [0,80,401.5,2000]){
  const a={...address,state};expect(await quoteCheckoutShipping(db,a,count,weight)).toEqual({amountCents:calculateCheckoutShipping(a,count,weight),policyVersion:0});
 }
 expect(db.query).not.toHaveBeenCalled();
 expect(calculateShipping({country:'CA'},1)).toBe(800); // legacy estimate remains, checkout does not authorize it
 await expect(quoteCheckoutShipping(db,{country:'CA'},1)).rejects.toMatchObject({code:'checkout_shipping_unavailable'});
});
test('reviewed exact zone rate changes only supported shipping with bounded policy and fail-closed errors',async()=>{
 process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 const terms={...defaults,alaska_base:1800,alaska_per_additional_line:250,alaska_max_lines:2,weight_threshold_oz_per_line:50,weight_excess_minor_per_oz:8};
 const db={query:jest.fn().mockResolvedValue({rows:[{revision:7,terms}]})};
 expect(await quoteCheckoutShipping(db,{...address,state:'AK'},3,160)).toEqual({amountCents:2130,policyVersion:7});
 expect(await quoteCheckoutShipping(db,address,1,0)).toEqual({amountCents:500,policyVersion:7});
 expect(db.query.mock.calls[0][1]).toEqual(['retail_shipping']);
 expect(preview(terms,{zone:'alaska',lineCount:3,weightOunces:160})).toMatchObject({amountCents:2130,currency:'USD'});
 expect(()=>preview(terms,{zone:'other',lineCount:1,weightOunces:0})).toThrow();
 expect(()=>validateTerms('retail_shipping',{...terms,europe_base:1})).toThrow();
 expect(()=>validateTerms('retail_shipping',{...terms,continental_us_max_lines:0})).toThrow();
 db.query.mockResolvedValue({rows:[{revision:7,terms},{revision:8,terms}]});
 await expect(quoteCheckoutShipping(db,address,1)).rejects.toMatchObject({status:503});
 db.query.mockRejectedValue(new Error('database unavailable'));
 await expect(quoteCheckoutShipping(db,address,1)).rejects.toMatchObject({code:'checkout_shipping_unavailable'});
});
test('exact accepted manual record replay uses proof fingerprint and old order amount without pricing any cart',async()=>{
 const input={userId:'buyer',idempotencyKey:'idempotent',cartId:'cart',amountCents:3144,body:{fulfillmentMethod:'shipping',shippingAddress:address},promoCode:null,provider:'synthetic',proofLink:null,confirmationCode:'CHECK1'};
 const prints=proofFingerprints({...input,payerId:input.userId,payeeId:'seller',amountMinor:input.amountCents});
 const row={id:1,requester_id:'buyer',payer_id:'buyer',payee_id:'seller',source_id:'cart',source_type:'other',settlement_mode:'manual_direct',currency_code:'USD',amount_cents:3144,external_provider:'synthetic',metadata:{checkoutCart:true},replay_order_id:5,order_customer_id:'buyer',order_cart_id:'cart',replay_amount:3144,replay_total:3144,replay_address:address,replay_fulfillment:'shipping',proof_fingerprint:prints.proofFingerprint,confirmation_fingerprint:prints.confirmationFingerprint,status:'confirmed'};
 const db={query:jest.fn().mockResolvedValue({rows:[row]})};
 expect(await findManualCheckoutReplay(db,input)).toBe(row);
 expect(db.query.mock.calls[0][1]).toEqual(['buyer','idempotent']);
 for(const change of [{amountCents:4000},{confirmationCode:'CHECK2'},{cartId:'other'},{body:{...input.body,shippingAddress:{...address,state:'AK'}}},{promoCode:'different'}])
  await expect(findManualCheckoutReplay(db,{...input,...change})).rejects.toMatchObject({code:'checkout_manual_replay_conflict'});
});
test('actual manual checkout pricing consumes the same reviewed policy and never trusts submitted shipping amount',async()=>{
 process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 const {priceManualProofCart}=require('../services/manualProofPromoService');
 let sharedSource=false,sharedHandoff=false;
 const db={query:jest.fn(async(sql,args)=>{
  if(sql.includes('FROM marketplace_shared_cart_checkouts')){expect(args).toEqual(['cart']);return {rows:sharedHandoff?[{id:'handoff',payer_id:'buyer'}]:[]};}
  if(sql.includes('FROM shared_carts')){expect(args).toEqual(['cart']);return {rows:sharedSource?[{id:'share'}]:[]};}
  if(sql.includes('FROM shopping_carts'))return {rows:[{id:'cart',currency:'USD'}]};
  if(sql.includes('FROM shopping_cart_items'))return {rows:[{product_id:'product',quantity:1,price_cents:2500,product_currency:'USD',is_active:true,is_available:true}]};
  if(sql.includes('pricing_operational_policies'))return {rows:[{revision:9,terms:{...defaults,continental_us_base:750}}]};
  throw Error('Unexpected query '+sql);
 })};
 const priced=await priceManualProofCart(db,{userId:'buyer',cartId:'cart',body:{fulfillmentMethod:'shipping',shippingAddress:address,shippingCents:1}});
 expect(priced).toMatchObject({shippingCents:750,shippingPolicyVersion:9,subtotalCents:2500,taxCents:144,totalCents:3394});
 expect(db.query.mock.calls.some(([sql])=>/INSERT|UPDATE/.test(sql))).toBe(false);
 const input={userId:'buyer',cartId:'cart',body:{fulfillmentMethod:'shipping',shippingAddress:address}};
 sharedSource=true;
 db.query.mockClear();
 await expect(priceManualProofCart(db,input)).rejects.toMatchObject({code:'shared_cart_explicit_payer_required'});
 expect(db.query.mock.calls.some(([sql])=>sql.includes('pricing_operational_policies'))).toBe(false);
 sharedSource=false;sharedHandoff=true;
 db.query.mockClear();
 await expect(priceManualProofCart(db,input)).rejects.toMatchObject({code:'shared_cart_manual_checkout_unavailable'});
 expect(db.query.mock.calls.some(([sql])=>sql.includes('pricing_operational_policies'))).toBe(false);
});

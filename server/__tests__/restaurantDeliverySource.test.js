'use strict';
const mockConsume=jest.fn(async()=>({consumed:1}));
jest.mock('../services/restaurantInventoryOrderService',()=>({consumeInventoryForOrder:(...args)=>mockConsume(...args)}));
const service=require('../services/restaurantDeliverySource');
const source={type:'restaurant_order',id:'42',leg:'dispatch'};
const fixture={id:'42',restaurant_id:'10',location_id:'11',business_id:1,current_owner:'merchant',customer_id:'customer',
 status:'ready',fulfillment_type:'delivery',payment_status:'paid',currency_code:'USD',location_status:'active',restaurant_status:'active',
 stripe_payment_intent_id:'synthetic',total_cents:2000,metadata:{paymentMode:'card',deliveryAddress:{line1:'100 Synthetic Ave',city:'Fixture',state:'OH',country:'US',zip:'43001',lat:40.5,lng:-83.1}},
 address_street:'1 Fixture Street',address_city:'Fixture',address_state:'OH',address_country:'US',address_zip:'43002',latitude:40.4,longitude:-83.2,
 location_phone:'5550101000',guest_phone:'5550102000',location_name:'Fixture Restaurant',guest_name:'Fixture Recipient'};
const request={contentsCategory:'food',perishable:true,handlingRequirements:{temperatureControl:true},proofPreference:'pin',
 originContact:{name:'Fixture Restaurant',phone:'555-010-1000'},destinationContact:{name:'Fixture Recipient',phone:'555-010-2000'}};
beforeEach(()=>{process.env.DELIVERY_SOURCE_BINDINGS_ENABLED='true';process.env.DELIVERY_RESTAURANT_SOURCE_ENABLED='true';});
afterEach(()=>{delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;delete process.env.DELIVERY_RESTAURANT_SOURCE_ENABLED;});
function db(overrides={},runner=false){return{query:jest.fn().mockResolvedValueOnce({rows:[{...fixture,...overrides}]}).mockResolvedValueOnce({rows:[{id:1}]}).mockResolvedValueOnce({rows:runner?[{}]:[]})};}
test('authoritative owner, exact paid USD card source, authoritative route and food requirements',async()=>{
 const d=db();const ctx=await service.loadSource(d,source,'merchant',{lock:true});
 expect(d.query.mock.calls[0][0]).toContain('FOR UPDATE OF o,b,l');
 expect(ctx.destination.address).toBe('100 Synthetic Ave');expect(ctx.destination.postalCode).toBe('43001');expect(d.query.mock.calls[1][0]).toContain("q.status='consumed' AND q.consumed_order_id=$5");expect(d.query.mock.calls[1][1]).toEqual(['10','customer','synthetic',2000,'42','11']);expect(()=>service.assertOperational(ctx,request)).not.toThrow();
 for(const bad of [{...request,perishable:false},{...request,handlingRequirements:{}},{...request,proofPreference:'photo'},{...request,destinationContact:{phone:'5559999999'}}])expect(()=>service.assertOperational(ctx,bad)).toThrow();
});
test('flag off, sibling, COD, refunded, Haiti unsupported and active runner refuse',async()=>{
 process.env.DELIVERY_RESTAURANT_SOURCE_ENABLED='false';await expect(service.loadSource(db(),source,'merchant')).rejects.toMatchObject({code:'delivery_source_ineligible'});
 process.env.DELIVERY_RESTAURANT_SOURCE_ENABLED='true';await expect(service.loadSource(db(),source,'other')).rejects.toMatchObject({code:'delivery_source_not_found'});
 for(const overrides of [{payment_status:'refunded'},{currency_code:'HTG'},{metadata:{paymentMode:'pay_at_restaurant'}},{status:'completed'}])await expect(service.loadSource(db(overrides),source,'merchant')).rejects.toMatchObject({code:'delivery_source_ineligible'});
 await expect(service.loadSource(db({},true),source,'merchant')).rejects.toMatchObject({code:'delivery_source_ineligible'});
});
test('linked source completion refuses before verified assigned-driver PIN proof',async()=>{
 const d={query:jest.fn().mockResolvedValueOnce({rows:[{source_id:42}]}).mockResolvedValueOnce({rows:[]})};
 await expect(service.completeRestaurantSource(d,{id:1},'driver')).rejects.toMatchObject({code:'delivery_source_ineligible'});expect(d.query).toHaveBeenCalledTimes(2);
});


const job={id:1,quote_id:8,customer_user_id:'merchant',contents_category:'food',perishable:true,handling_requirements:{temperatureControl:true},proof_preference:'pin',
 origin_contact_name:fixture.location_name,origin_contact_phone:fixture.location_phone,destination_contact_name:fixture.guest_name,destination_contact_phone:fixture.guest_phone,
 origin_address:fixture.address_street,origin_city:'Fixture',origin_state:'OH',origin_country:'US',origin_lat:40.4,origin_lng:-83.2,
 destination_address:'100 Synthetic Ave',destination_city:'Fixture',destination_state:'OH',destination_country:'US',destination_lat:40.5,destination_lng:-83.1};
const sourceRevision=()=> 'pinned';
test('verified canonical courier completion consumes original inventory once and records original order transition',async()=>{
 const finished={id:'42',restaurant_id:'10',location_id:'11',status:'completed'};
 const d={query:jest.fn().mockResolvedValueOnce({rows:[{source_id:'42'}]}).mockResolvedValueOnce({rows:[{id:1,proof_id:9}]})
   .mockResolvedValueOnce({rows:[{...fixture}]}).mockResolvedValueOnce({rows:[fixture]}).mockResolvedValueOnce({rows:[{id:5}]}).mockResolvedValueOnce({rows:[]})
   .mockResolvedValueOnce({rows:[{request_hash:'h',input_snapshot:{sourceRevision:'pinned'}}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]})
   .mockResolvedValueOnce({rows:[finished]}).mockResolvedValueOnce({rows:[]})};
 await expect(service.completeRestaurantSource(d,job,'driver',{sourceRevision})).resolves.toEqual({completed:true,order:finished});
 expect(mockConsume).toHaveBeenCalledWith(d,{restaurantId:'10',orderId:'42',locationId:'11',actorUserId:'driver'});
 expect(d.query.mock.calls.at(-1)[1]).toEqual(['10','42',1,9,'driver']);
 expect(d.query.mock.calls.at(-2)[0]).toContain("payment_status='paid'");
});
test('verified physical delivery survives canceled/refunded meal; authenticated operations issue and no source transition',async()=>{
 mockConsume.mockClear();
 const d={query:jest.fn().mockResolvedValueOnce({rows:[{source_id:'42'}]}).mockResolvedValueOnce({rows:[{id:1,proof_id:9}]})
 .mockResolvedValueOnce({rows:[{...fixture,status:'refunded',payment_status:'refunded'}]}).mockResolvedValueOnce({rows:[]})};
 await expect(service.completeRestaurantSource(d,job,'driver',{sourceRevision})).resolves.toEqual({completed:false,reconciliationRequired:true,reason:'food_order_state_changed'});
 expect(d.query.mock.calls.at(-1)[0]).toContain('restaurant_source_reconciliation');expect(d.query.mock.calls.at(-1)[1]).toEqual([1,'driver','food_order_state_changed']);
 expect(mockConsume).not.toHaveBeenCalled();expect(d.query.mock.calls.some(([sql])=>sql.startsWith('UPDATE food_orders'))).toBe(false);
});
test('postal revision mismatch after physical proof records exception rather than completing meal',async()=>{
 mockConsume.mockClear();
 const d={query:jest.fn().mockResolvedValueOnce({rows:[{source_id:'42'}]}).mockResolvedValueOnce({rows:[{id:1,proof_id:9}]})
   .mockResolvedValueOnce({rows:[fixture]}).mockResolvedValueOnce({rows:[fixture]}).mockResolvedValueOnce({rows:[{id:5}]}).mockResolvedValueOnce({rows:[]})
   .mockResolvedValueOnce({rows:[{request_hash:'h',input_snapshot:{sourceRevision:'old'}}]}).mockResolvedValueOnce({rows:[]})};
 await expect(service.completeRestaurantSource(d,job,'driver',{sourceRevision})).resolves.toMatchObject({completed:false,reconciliationRequired:true,reason:'food_order_terms_changed'});
 expect(mockConsume).not.toHaveBeenCalled();
});

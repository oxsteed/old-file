'use strict';
const {mockQuery,resetMocks}=require('./setup');
const parcels=require('../services/oxsteedLogisticsService');
const booking={
  senderUserId:'00000000-0000-4000-8000-000000000001',
  recipientUserId:'00000000-0000-4000-8000-000000000002',
  recipientName:'Synthetic recipient',prohibitedAttested:true,
  idempotencyKey:'synthetic-booking',serviceType:'merchant',weightGrams:1000,
};
const seeded={...parcels.DEFAULTS};
const rows=config=>({rows:Object.entries(config).map(([key,value])=>({key,value}))});
const policy=sql=>/^(?:SET TRANSACTION ISOLATION LEVEL READ COMMITTED|LOCK TABLE logistics_parcel_config IN SHARE MODE|SELECT key, value FROM logistics_parcel_config)$/.test(sql);
beforeEach(resetMocks);
function bookingRead(result){
 mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce(result);
}
test('failed read cannot supply enabled defaults or leak raw database error',async()=>{
 mockQuery.mockRejectedValueOnce(Error('PRIVATE fixture'));
 await expect(parcels.quote(booking)).rejects.toMatchObject({status:503,code:'parcel_config_unavailable'});
 expect(mockQuery).toHaveBeenCalledTimes(1);
});
test.each([
 [{},'parcel_disabled'],[{...seeded,enabled:'true'},'parcel_disabled'],[{...seeded,enabled:false},'parcel_disabled'],
 [{...seeded,merchant_enabled:null},'parcel_service_disabled'],[{...seeded,merchant_enabled:false},'parcel_service_disabled'],
])('exact parcel master/lane decision required for quote and booking',async(config,code)=>{
 mockQuery.mockResolvedValueOnce(rows(config));await expect(parcels.quote(booking)).rejects.toMatchObject({status:503,code});
 bookingRead(rows(config));await expect(parcels.createShipment(booking)).rejects.toMatchObject({status:503,code});
 expect(mockQuery.mock.calls.map(([sql])=>sql)).toEqual([
  'SELECT key, value FROM logistics_parcel_config','SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
  'LOCK TABLE logistics_parcel_config IN SHARE MODE','SELECT key, value FROM logistics_parcel_config',
 ]);
});
test.each([
 {...seeded,base_minor_usd:null},{...seeded,driver_share_bps:10001},{...seeded,storage_free_days:30,storage_hold_days:7},
 {...seeded,prohibited_categories:[null]},{...seeded,per_kg_minor_usd:1.2},
 Object.fromEntries(Object.entries(seeded).filter(([k])=>k!=='insurance_rate_bps')),
])('incomplete/malformed seeded booking policy refuses instead of pricing from defaults',async(config)=>{
 mockQuery.mockResolvedValueOnce(rows(config));await expect(parcels.quote(booking)).rejects.toMatchObject({status:503,code:'parcel_config_unavailable'});
 bookingRead(rows(config));await expect(parcels.createShipment(booking)).rejects.toMatchObject({status:503,code:'parcel_config_unavailable'});
 expect(mockQuery.mock.calls.every(([sql])=>policy(sql))).toBe(true);
});
test('a valid independent lane retains exact current terms when unrelated merchant decision is absent',async()=>{
 const config={...seeded,merchant_enabled:null,base_minor_usd:410,handling_fee_minor_usd:90};
 mockQuery.mockResolvedValueOnce(rows(config));
 await expect(parcels.quote({serviceType:'station_station',weightGrams:1000})).resolves.toMatchObject({baseMinor:410,currency:'USD',driverNeverCash:true});
 expect(mockQuery).toHaveBeenCalledTimes(1);
});
test('booking lock failure refuses before shipment/escrow/identity access',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[]}).mockRejectedValueOnce(Object.assign(Error('private lock details'),{code:'55P03'}));
 await expect(parcels.createShipment(booking)).rejects.toMatchObject({status:503,code:'parcel_config_unavailable'});
 expect(mockQuery.mock.calls.map(([sql])=>sql)).toEqual(['SET TRANSACTION ISOLATION LEVEL READ COMMITTED','LOCK TABLE logistics_parcel_config IN SHARE MODE']);
});
test('ordinary current settings retain valid values and missing booleans false, no blanket disable of existing custody/redress',async()=>{
 mockQuery.mockResolvedValueOnce(rows({...seeded,base_minor_usd:481,merchant_enabled:null}));
 await expect(parcels.getConfig()).resolves.toMatchObject({enabled:true,station_parcels_enabled:true,merchant_enabled:false,base_minor_usd:481});
 expect(mockQuery).toHaveBeenCalledTimes(1);
});
test('duplicate or malformed stored row shape is unavailable',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{key:'enabled',value:true},{key:'enabled',value:false}]});
 await expect(parcels.getConfig()).rejects.toMatchObject({status:503,code:'parcel_config_unavailable'});
});

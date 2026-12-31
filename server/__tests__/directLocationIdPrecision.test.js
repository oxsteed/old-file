'use strict';
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
// Historical SQL-only fixture; strict actual PG16 ID precision and rollback
// are independently required by directSavedAddressEncryption.test.js.
jest.mock('../security/directSavedAddressActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
jest.mock('../utils/storage',()=>({}));
jest.mock('../services/notificationService',()=>({}));
jest.mock('../services/directCatalogAI',()=>({}));
jest.mock('../services/geoRouteProviderService',()=>({}));
jest.mock('../services/directSlotEngine',()=>({}));
jest.mock('../services/directServiceAreas',()=>({}));
jest.mock('../services/directCatalogService',()=>({}));
const direct=require('../controllers/directController');
const owner='00000000-0000-4000-8000-000000000111';
const exact='9007199254740993';
const body={label:'Synthetic',addressLine1:'Fixture address',city:'Fixture city'};
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
beforeEach(()=>{resetMocks();Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});});
test('location PATCH preserves exact BIGSERIAL ID instead of rounding adjacent same-owner row',async()=>{
  mockQuery.mockImplementation(async(sql)=>({rows:sql.includes('UPDATE direct_customer_locations')?[{id:exact,label:'Synthetic'}]:[]}));
  const res=response();await direct.saveLocation({params:{locationId:exact},body,user:{id:owner}},res);
  const [,args]=mockQuery.mock.calls.find(([sql])=>sql.includes('UPDATE direct_customer_locations'));
  expect(args[9]).toBe(exact);expect(args[10]).toBe(owner);expect(res.status).toHaveBeenCalledWith(200);
});
test('location DELETE preserves exact BIGSERIAL and owner scope',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[{id:exact}]});
  const res=response();await direct.deleteLocation({params:{locationId:exact},user:{id:owner}},res);
  expect(mockQuery.mock.calls[0][1]).toEqual([exact,owner]);
});
test.each([0,'0','1suffix','1.5',9007199254740992,'9223372036854775808',{},'NaN'])('explicit malformed/unsafe update ID does not become insert or target another row %j',async locationId=>{
  const res=response();await direct.saveLocation({params:{locationId},body,user:{id:owner}},res);
  expect(res.status).toHaveBeenCalledWith(400);expect(mockQuery).not.toHaveBeenCalled();
});
test('valid legacy signed/zero-padded decimal ID keeps exact numeric identity',async()=>{
  mockQuery.mockImplementation(async(sql)=>({rows:sql.includes('UPDATE direct_customer_locations')?[{id:'-12',label:'Synthetic'}]:[]}));
  await direct.saveLocation({params:{},body:{...body,location_id:' -00012 '},user:{id:owner}},response());
  expect(mockQuery.mock.calls.find(([sql])=>sql.includes('UPDATE direct_customer_locations'))[1][9]).toBe('-12');
});
test('no location ID still creates a row exactly as prior POST',async()=>{
  mockQuery.mockImplementation(async(sql)=>({rows:sql.includes('INSERT INTO direct_customer_locations')?[{id:'3',label:'Synthetic'}]:[]}));
  const res=response();await direct.saveLocation({params:{},body,user:{id:owner}},res);
  expect(res.status).toHaveBeenCalledWith(201);expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO direct_customer_locations'))).toBe(true);
});

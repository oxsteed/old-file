'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/transaction',()=>({withTransaction:jest.fn(async(db,fn)=>fn(db))}));
jest.mock('../middleware/adminAuth',()=>({lookupGrants:jest.fn()}));
const db=require('../db');
const {lookupGrants}=require('../middleware/adminAuth');
const caps=require('../services/oxsteedMailCapabilities');
const masterRows=()=>Object.entries({enabled:true,station_parcels_enabled:true,mail_boxes_enabled:true,storage_free_days:7,storage_hold_days:30}).map(([key,value])=>({key,value}));
const row=(enabled=false)=>({capability_key:'digital',enabled,revision:1,approved_at:enabled?'2026-12-31T00:00:00Z':null,readiness_ref:enabled?'APPROVED-001':null});
beforeEach(()=>{jest.clearAllMocks();});
test('missing, disabled or global-paused capability fails closed',async()=>{
 for(const candidate of [[],[row(false)],[{...row(true),approved_at:null}]]){
  db.query.mockReset().mockResolvedValueOnce({rows:masterRows()}).mockResolvedValueOnce({rows:candidate});
  await expect(caps.requireCapability(db,'digital')).rejects.toMatchObject({code:'mail_capability_unavailable'});
 }
 db.query.mockReset().mockResolvedValueOnce({rows:masterRows().map(r=>r.key==='mail_boxes_enabled'?{...r,value:false}:r)}).mockResolvedValueOnce({rows:[row(true)]});
 await expect(caps.requireCapability(db,'digital')).rejects.toMatchObject({code:'mail_capability_unavailable'});
});
test('active row returns only public feature state, not readiness ref',async()=>{
 db.query.mockResolvedValueOnce({rows:masterRows()}).mockResolvedValueOnce({rows:[row(true)]});
 await expect(caps.requireCapability(db,'digital')).resolves.toEqual({key:'digital',enabled:true,revision:1,approvedAt:row(true).approved_at});
});
test('readiness activation requires exact known checks and opaque reference',async()=>{
 await expect(caps.setCapability({key:'digital',enabled:true,revision:1,readinessRef:'APPROVED-001',confirmedRequirements:['privacy_review'],actorUserId:'a'})).rejects.toMatchObject({code:'mail_capability_readiness_required'});
 await expect(caps.setCapability({key:'digital',enabled:true,revision:1,readinessRef:'https://private.example',confirmedRequirements:caps.REQUIREMENTS.digital,actorUserId:'a'})).rejects.toMatchObject({code:'mail_capability_input_invalid'});
 expect(db.query).not.toHaveBeenCalled();
});
test('regional grants are refused and stale revisions cannot activate',async()=>{
 const payload={key:'digital',enabled:true,revision:1,readinessRef:'APPROVED-001',confirmedRequirements:caps.REQUIREMENTS.digital,actorUserId:'a'};
 db.query.mockResolvedValueOnce({rows:[{id:'a',role:'admin'}]});lookupGrants.mockResolvedValueOnce([{region_id:9}]);
 await expect(caps.setCapability(payload)).rejects.toMatchObject({code:'mail_capability_forbidden'});
 db.query.mockReset().mockResolvedValueOnce({rows:[{id:'a',role:'super_admin'}]}).mockResolvedValueOnce({rows:[{revision:2,enabled:false}]});
 await expect(caps.setCapability(payload)).rejects.toMatchObject({code:'mail_capability_conflict'});
 expect(db.query.mock.calls.every(([sql])=>!sql.includes('UPDATE oxsteed_mail_capabilities'))).toBe(true);
});
test('successful authenticated authorization atomically records new revision and event',async()=>{
 db.query.mockReset().mockResolvedValueOnce({rows:[{id:'a',role:'admin'}]}).mockResolvedValueOnce({rows:[{revision:1,enabled:false}]}).mockResolvedValueOnce({rows:[{revision:2}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:masterRows()}).mockResolvedValueOnce({rows:[{...row(true),revision:2}]});
 lookupGrants.mockResolvedValueOnce([{region_id:null}]);
 const res=await caps.setCapability({key:'digital',enabled:true,revision:1,readinessRef:'APPROVED-001',confirmedRequirements:caps.REQUIREMENTS.digital,actorUserId:'a'});
 expect(db.query.mock.calls[3][1]).toEqual(['digital',2,true,'a','APPROVED-001']);
 expect(res.capabilities.find(x=>x.key==='digital')).toMatchObject({enabled:true,revision:2,configured:true});
});

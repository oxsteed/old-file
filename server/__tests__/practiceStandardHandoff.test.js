'use strict';
jest.mock('../db',()=>({connect:jest.fn()}));
jest.mock('../middleware/auth',()=>({generateTokens:jest.fn()}));
jest.mock('../controllers/authController',()=>({formatAuthUser:jest.fn()}));
jest.mock('../utils/authCookies',()=>({setSessionCookies:jest.fn()}));
jest.mock('../middleware/csrf',()=>({issueSessionCsrf:jest.fn()}));
jest.mock('../utils/encryption',()=>({decrypt:jest.fn()}));
jest.mock('../security/userContactRead',()=>({authUserProjection:jest.fn(),userContactRead:{}}));
jest.mock('../practice/stripeClient',()=>({forgetPracticeWorldPaymentState:jest.fn()}));
jest.mock('../services/practiceWorldService',()=>({}));
jest.mock('../utils/logger',()=>({error:jest.fn(),warn:jest.fn()}));
const controller=require('../controllers/practiceController');
const handoff=require('../services/practiceHandoffService');
const pool=require('../db');
const {currentPracticeContext}=require('../practice/worldScope');
const {forgetPracticeWorldPaymentState}=require('../practice/stripeClient');
const link='89abcdef-0123-4567-89ab-cdef01234567';
const world='fedcba98-7654-4321-89ab-cdef01234567';
const secret='disposable-fixture-secret-not-a-production-key';
const host='practice.oxsteed.test';
const response=()=>({set:jest.fn(),status:jest.fn(function(){return this;}),json:jest.fn(function(){return this;})});
let original;
beforeEach(()=>{original={...process.env};delete process.env.OXSTEED_APP_MODE;delete process.env.PRACTICE_APP_URL;delete process.env.PRACTICE_HANDOFF_SECRET;jest.clearAllMocks();});
afterEach(()=>{process.env=original;jest.restoreAllMocks();});
test('standard deployment stays OFF with no practice URL/secret and cannot issue user links',async()=>{
  const res=response();controller.getPracticeStatus({},res);expect(res.json).toHaveBeenCalledWith({enabled:false,practiceMode:false,appUrl:null});
  await controller.startPractice({user:{id:link,role:'customer'}},res);expect(res.status).toHaveBeenCalledWith(503);expect(pool.connect).not.toHaveBeenCalled();
});
test('privileged role guard rejects support_agent and actual current database denial returns 403',async()=>{
  Object.assign(process.env,{PRACTICE_APP_URL:`https://${host}`,PRACTICE_HANDOFF_SECRET:secret});
  const issue=jest.spyOn(handoff,'issueHandoffCode').mockResolvedValue(null);
  for(const role of ['admin','SUPER_ADMIN','employee','support_agent',' SUPPORT_AGENT ']){
    const res=response();await controller.startPractice({user:{id:link,role}},res);expect(res.status).toHaveBeenCalledWith(403);
  }
  expect(issue).not.toHaveBeenCalled();const res=response();await controller.startPractice({user:{id:link,role:'helper'}},res);
  expect(issue).toHaveBeenCalledWith(pool,{userId:link,practiceHost:host});expect(res.status).toHaveBeenCalledWith(403);
  expect(res.json).toHaveBeenCalledWith({error:'practice_not_available_for_this_account'});
});
test('signed world deletion requires practice mode, valid signature and real system context; only returned world forgotten',async()=>{
  const ts=String(Date.now());const signature=handoff.createWorldDeletionSignature({secret,linkId:link,host,timestamp:ts});
  const req={body:{linkId:link},get:key=>({'X-Oxsteed-Practice-Host':host,'X-Oxsteed-Practice-Timestamp':ts,'X-Oxsteed-Practice-Signature':signature})[key]};
  const res=response();await controller.deletePracticeWorldByLink(req,res);expect(res.status).toHaveBeenCalledWith(404);expect(pool.connect).not.toHaveBeenCalled();
  Object.assign(process.env,{OXSTEED_APP_MODE:'practice',PRACTICE_APP_URL:`https://${host}`,PRACTICE_HANDOFF_SECRET:secret});
  const invalid=response();await controller.deletePracticeWorldByLink({...req,get:key=>key==='X-Oxsteed-Practice-Signature'?'bad':req.get(key)},invalid);
  expect(invalid.status).toHaveBeenCalledWith(401);expect(pool.connect).not.toHaveBeenCalled();
  const client={release:jest.fn(),query:jest.fn(async(sql,params)=>{
    expect(currentPracticeContext()).toMatchObject({system:true,worldId:null});
    if(sql.includes('SELECT practice_world_id FROM practice_worlds')){expect(params).toEqual([link]);return {rows:[{practice_world_id:world}]};}
    if(sql.includes('UPDATE practice_worlds')){expect(params).toEqual([link]);return {rows:[{practice_world_id:world}],rowCount:1};}
    return {rows:[]};
  })};
  pool.connect.mockImplementation(async()=>{expect(currentPracticeContext()).toMatchObject({system:true});return client;});
  const ok=response();await controller.deletePracticeWorldByLink(req,ok);expect(ok.json).toHaveBeenCalledWith({success:true,retired:1});
  expect(forgetPracticeWorldPaymentState).toHaveBeenCalledTimes(1);expect(forgetPracticeWorldPaymentState).toHaveBeenCalledWith(world);expect(client.release).toHaveBeenCalledTimes(1);
  expect(currentPracticeContext()).toBeNull();
});

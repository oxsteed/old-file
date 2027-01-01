'use strict';
const crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{
 if(!req.get('x-actor'))return res.sendStatus(401);req.user={id:req.get('x-actor')};req.isImpersonated=req.get('x-impersonate')==='true';next();
}}));
const express=require('express'),request=require('supertest'),ring=require('../utils/encryptionKeyring');
const app=express();app.use('/delivery',require('../routes/localDelivery'));app.use((err,_req,res,_next)=>res.status(err.status||500).json({code:err.code}));
const actor='00000000-0000-4000-8000-000000000010';
const keys=['DELIVERY_ASSIGNMENT_CHAT_ENABLED','DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED','OXSTEED_KEK','OXSTEED_DEK_KEYRING'];
const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
const endpoint='/delivery/assignment-chats';
beforeEach(()=>{
 resetMocks();process.env.DELIVERY_ASSIGNMENT_CHAT_ENABLED='true';process.env.DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED='true';
 const kek=crypto.randomBytes(32).toString('hex');process.env.OXSTEED_KEK=kek;process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'inboxtest'}));ring.resetKeyringCacheForTests();
 mockQuery.mockImplementation(async(sql,args)=>{
  if(sql.startsWith('BEGIN')||sql.startsWith('SET LOCAL')||sql==='COMMIT'||sql==='ROLLBACK')return {rows:[]};
  if(sql.includes('FROM delivery_jobs j'))return {rows:[{job_id:12,reservation_id:24,reference:'DLV-TEST',status:'assigned',role:args[2]==='driver'?'driver':'customer'}]};
  throw Error('Unexpected query '+sql);
 });
});
afterAll(()=>{for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}ring.resetKeyringCacheForTests();});
test('mounted authenticated inbox selects only exact assignment metadata, no ordinary conversation/body or unread',async()=>{
 const r=await request(app).get(endpoint+'?side=driver').set('x-actor',actor);
 expect(r.status).toBe(200);expect(r.headers['cache-control']).toBe('private, no-store');
 expect(r.body).toEqual({enabled:true,hasMore:false,assignments:[{jobId:'12',reservationId:'24',reference:'DLV-TEST',status:'assigned',role:'driver'}]});
 const [sql,args]=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM delivery_jobs j'));
 expect(args).toEqual([actor,['assigned','picked_up','in_transit','failed'],'driver']);
 expect(sql).toContain("r.status='active'");expect(sql).toContain('user_blocks');
 expect(sql).not.toMatch(/delivery_assignment_messages|body_encrypted|conversation|unread/);
});
test('authentication, impersonation and disabled pilot never read the assignment',async()=>{
 expect((await request(app).get(endpoint)).status).toBe(401);
 expect((await request(app).get(endpoint).set('x-actor',actor).set('x-impersonate','true')).status).toBe(403);
 process.env.DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED='false';
 const paused=await request(app).get(endpoint).set('x-actor',actor);
 expect(paused.body).toEqual({enabled:false,assignments:[],hasMore:false});
 expect(mockQuery).not.toHaveBeenCalled();
});
test('invalid scope and missing encryption readiness fail closed, no metadata',async()=>{
 expect((await request(app).get(endpoint+'?side=admin').set('x-actor',actor)).status).toBe(400);
 delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;ring.resetKeyringCacheForTests();
 const r=await request(app).get(endpoint).set('x-actor',actor);
 expect(r.status).toBe(503);expect(r.body.assignments).toBeUndefined();
});

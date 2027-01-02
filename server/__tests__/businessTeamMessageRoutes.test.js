'use strict';
const express=require('express'),request=require('supertest');
const actor='10000000-0000-4000-8000-000000000001',thread='20000000-0000-4000-8000-000000000002',message='30000000-0000-4000-8000-000000000003';
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{if(!req.get('x-fixture-auth'))return res.sendStatus(401);req.user={id:'10000000-0000-4000-8000-000000000001'};req.isImpersonated=req.get('x-impersonated')==='yes';next();},optionalAuth:(_req,_res,next)=>next()}));
jest.mock('../middleware/requireBusinessAccess',()=>()=> (req,_res,next)=>{req.business={id:Number(req.params.businessId)};req.permissions=new Set(['business.view','messages.view_assigned',...(req.get('x-viewer')==='yes'?[]:['messages.reply'])]);next();});
jest.mock('../services/businessTeamMessageActions',()=>({mutate:jest.fn()}));
jest.mock('../utils/transaction',()=>({withTransaction:(_pool,operation)=>operation({})}));
jest.mock('../services/socketService',()=>({broadcastToBusinessInbox:jest.fn().mockResolvedValue(undefined)}));
const actions=require('../services/businessTeamMessageActions');
const app=express();app.use(express.json());app.use('/api/businesses',require('../routes/businessOperations'));
app.use((error,_req,res,_next)=>res.status(error.status||500).json({code:error.code}));
const base='/api/businesses/41/messages/'+thread+'/messages/'+message;
test('actual business routes reject unauthenticated, impersonated and viewer writes',async()=>{
 for(const [method,path] of [['put',base],['post',base+'/reactions'],['delete',base+'/reactions'],['post',base+'/report']]){
  expect((await request(app)[method](path).send({})).status).toBe(401);
  expect((await request(app)[method](path).set('x-fixture-auth','yes').set('x-impersonated','yes').send({})).status).toBe(403);
  expect((await request(app)[method](path).set('x-fixture-auth','yes').set('x-viewer','yes').send({})).status).toBe(403);
 }
 expect(actions.mutate).not.toHaveBeenCalled();
});
test('actual route passes authenticated actor rather than caller body and returns scoped metadata',async()=>{
 actions.mutate.mockResolvedValueOnce({allReactions:[{reaction:'heart',count:1,user_reacted:true}]});
 const res=await request(app).post(base+'/reactions').set('x-fixture-auth','yes').send({actorId:'forged',businessId:999,conversationId:'foreign',reaction:'heart'});
 expect(res.status).toBe(200);expect(res.headers['cache-control']).toBe('private, no-store');
 expect(actions.mutate).toHaveBeenCalledWith(expect.anything(),{actorId:actor,businessId:'41',conversationId:thread,messageId:message,action:'add'},expect.objectContaining({reaction:'heart'}));
 expect(res.body).toEqual({allReactions:[{reaction:'heart',count:1,user_reacted:true}]});
});

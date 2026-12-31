'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const express=require('express'),request=require('supertest');
const {authenticate,generateTokens}=require('../middleware/auth');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const ctrl=require('../controllers/chatController');
const socketService=require('../services/socketService');
const id=generateUserId(),helperId=generateUserId(),email='current@example.test';
const contact=userContactColumns(id,{email,phone:null});
const other=userContactColumns(helperId,{email:'other@example.test',phone:null});
const auth=()=>({rows:[{...contact,role:'customer',is_active:true,email_verified:true}]});
const token=()=>`Bearer ${generateTokens({id,email:'stale@example.test',role:'customer'}).accessToken}`;
function app(){const a=express();a.post('/api/chat/sessions/guest/claim',authenticate,ctrl.claimGuestProfileChatSessions);a.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code}));return a;}
beforeEach(()=>{resetMocks();socketService.broadcastToUser=jest.fn();});
test('verified current row locked then exact copied guest history, stale token address ignored',async()=>{
 const session={id:generateUserId(),helper_id:helperId,business_id:null,guest_name:'Guest Fixture',guest_email:email,message:'Fixture message'};
 const convId=generateUserId();
 mockQuery.mockResolvedValueOnce(auth()).mockResolvedValueOnce({rows:[{...contact,first_name:'Current',email_verified:true,is_active:true}]}).mockResolvedValueOnce({rows:[session]}).mockResolvedValueOnce({rows:[{id:convId}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:'fixture-message'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
 const r=await request(app()).post('/api/chat/sessions/guest/claim').set('Authorization',token());expect(r.status).toBe(200);expect(r.body.count).toBe(1);
 const [owner,match]=mockQuery.mock.calls.slice(1);expect(owner[0]).toContain('email_encrypted');expect(owner[0]).not.toMatch(/\bemail\b/);expect(owner[0]).toContain('FOR UPDATE');expect(owner[0]).toContain('email_verified = TRUE');expect(owner[1]).toEqual([id]);expect(match[1]).toEqual([email]);expect(r.body.claimed[0].conversationId).toBe(convId);
});
test.each(['unverified','deleted','wrong-aad'])('strict guest claim %s refuses read/claim of guest history',async reason=>{
 mockQuery.mockResolvedValueOnce(auth()).mockResolvedValueOnce({rows:reason==='deleted'?[]:[{...contact,is_active:true,email_verified:reason!=='unverified',...(reason==='wrong-aad'?{email_encrypted:other.email_encrypted}:{})}]});
 const r=await request(app()).post('/api/chat/sessions/guest/claim').set('Authorization',token());expect(r.status).toBeGreaterThanOrEqual(400);expect(mockQuery).toHaveBeenCalledTimes(2);expect(socketService.broadcastToUser).not.toHaveBeenCalled();
});

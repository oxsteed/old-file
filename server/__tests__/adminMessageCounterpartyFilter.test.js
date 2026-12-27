'use strict';
const {mockQuery,resetMocks}=require('./setup');const express=require('express'),request=require('supertest'),crypto=require('crypto');const {requireAdmin,requirePermission}=require('../middleware/adminAuth');const {generateTokens}=require('../middleware/auth');const {listConversations}=require('../controllers/adminMessageController');
const adminId=crypto.randomUUID(),counterpartyId=crypto.randomUUID();
function app(){const a=express();a.get('/api/admin/messages/conversations',requireAdmin,requirePermission('message_users'),listConversations);return a;}
const header=()=>`Bearer ${generateTokens({id:adminId,email:'admin@example.test',role:'super_admin'}).accessToken}`;
beforeEach(()=>resetMocks());
test('legacy exact counterparty scope requires no email and uses same owner and count filters',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:adminId,email:'admin@example.test',role:'super_admin',is_active:true,totp_enabled:true}]}).mockResolvedValueOnce({rows:[{id:'fixture-conv',user_id:counterpartyId,user_email:'masked@example.test'}]}).mockResolvedValueOnce({rows:[{count:'1'}]});
 const res=await request(app()).get('/api/admin/messages/conversations').query({counterpartyId}).set('Authorization',header());expect(res.status).toBe(200);expect(res.body.conversations).toHaveLength(1);expect(res.body.conversations[0].user_id).toBe(counterpartyId);const [list,count]=mockQuery.mock.calls.slice(1);expect(list[0]).toContain('AND (CASE WHEN c.helper_id = $1 THEN a.id ELSE u.id END) = $7::uuid');expect(count[0]).toContain('AND (CASE WHEN c.helper_id = $2 THEN a.id ELSE u.id END) = $5::uuid');expect(list[1]).toEqual([adminId,true,'','%%',50,0,counterpartyId]);expect(count[1]).toEqual([true,adminId,'','%%',counterpartyId]);
});
test('invalid counterparty rejects before conversation reads',async()=>{mockQuery.mockResolvedValueOnce({rows:[{id:adminId,email:'admin@example.test',role:'super_admin',is_active:true,totp_enabled:true}]});const res=await request(app()).get('/api/admin/messages/conversations').query({counterpartyId:'masked@example.test'}).set('Authorization',header());expect(res.status).toBe(400);expect(mockQuery).toHaveBeenCalledTimes(1);});

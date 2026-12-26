'use strict';
const { mockQuery,resetMocks }=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const express=require('express');const request=require('supertest');
const { generateTokens }=require('../middleware/auth');const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const { userContactColumns,generateUserId }=require('../security/contactFields');
const ctrl=require('../controllers/adminMessageController');
const adminId=generateUserId(),counterpartyId=generateUserId(),convId=generateUserId();
const admin=userContactColumns(adminId,{email:'operator@example.test',phone:null});
const email='counterparty@example.test',phone='+15550100000';
const other=userContactColumns(counterpartyId,{email,phone});
const token=()=>`Bearer ${generateTokens({id:adminId,email:admin.email,role:'super_admin'}).accessToken}`;
function app(){const a=express();a.get('/api/admin/messages/recipients',requireAdmin,requirePermission('message_users'),ctrl.searchRecipients);a.get('/api/admin/messages/conversations',requireAdmin,requirePermission('message_users'),ctrl.listConversations);a.get('/api/admin/messages/conversations/:userId',requireAdmin,requirePermission('message_users'),ctrl.getThread);return a;}
function authRow(){return {rows:[{...admin,role:'super_admin',is_active:true,totp_enabled:true}]};}
function projection(overrides={}){return{__uc_other_id:counterpartyId,__uc_other_deleted_at:null,__uc_other_email_encrypted:other.email_encrypted,__uc_other_email_blind_index:other.email_blind_index,...overrides};}
beforeEach(()=>resetMocks());

test('conversation exact-email lookup selects only designated counterpart AAD, same row/count predicate and index',async()=>{
 mockQuery.mockResolvedValueOnce(authRow()).mockResolvedValueOnce({rows:[{id:convId,user_id:counterpartyId,...projection()}]}).mockResolvedValueOnce({rows:[{count:'1'}]});
 const res=await request(app()).get('/api/admin/messages/conversations').query({q:email}).set('Authorization',token());expect(res.status).toBe(200);
 expect(res.body.conversations[0]).toEqual({id:convId,user_id:counterpartyId,user_email:email});
 expect(res.body.contact_search.mode).toBe('exact_email');
 const [list,count]=mockQuery.mock.calls.slice(1);expect(list[0]).toContain('CASE WHEN c.helper_id = $1 THEN a.id ELSE u.id END AS __uc_other_id');
 expect(list[0]).toContain('a.email_blind_index = $7');expect(list[0]).toContain('u.email_blind_index = $7');expect(list[1][6]).toBe(other.email_blind_index);
 expect(count[0]).toContain('a.email_blind_index = $5');expect(count[0]).toContain('u.email_blind_index = $5');expect(count[1][4]).toBe(other.email_blind_index);
 expect(list[0]).not.toMatch(/\b(?:a|u)\.email\b/);expect(count[0]).not.toMatch(/\b(?:a|u)\.email\b/);
});

test('partial name/ID and phone input never expands prior email-only search authority, recipient scope remains role/grant and internal-domain gated',async()=>{
 for(const q of ['counterparty',phone,email]){
  resetMocks();mockQuery.mockResolvedValueOnce(authRow()).mockResolvedValueOnce({rows:[{...other,role:'customer'}]});
  const res=await request(app()).get('/api/admin/messages/recipients').query({q}).set('Authorization',token());expect(res.status).toBe(200);expect(res.body.users[0].email).toBe(email);expect(res.body.users[0]).not.toHaveProperty('email_encrypted');
  const [sql,params]=mockQuery.mock.calls[1];expect(sql).toContain('is_internal_contact_domain IS FALSE');expect(sql).toContain("id::text <> '00000000-0000-4000-8000-000000000001'");expect(sql).toContain('g.permissions ? $4');expect(sql).toContain('id::text ILIKE $2');expect(sql).not.toContain('email ILIKE');expect(sql).not.toContain('phone_blind_index');
  if(q===email){expect(sql).toContain('email_blind_index = $5');expect(params[4]).toBe(other.email_blind_index)}else{expect(sql).not.toContain('blind_index =');expect(params).toHaveLength(4)}
 }
});

test('exact selected conversation with caller on helper side returns customer-side admin only; wrong owner contact fails before message read',async()=>{
 const selected={conversation_id:convId,customer_id:counterpartyId,helper_id:adminId,user_id:adminId,first_name:'Actor',last_name:'Fixture',role:'super_admin',admin_user_id:counterpartyId,admin_first_name:'Counterparty',admin_last_name:'Fixture',admin_role:'admin',...projection()};
 mockQuery.mockResolvedValueOnce(authRow()).mockResolvedValueOnce({rows:[selected]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{count:'0'}]});
 const res=await request(app()).get(`/api/admin/messages/conversations/${counterpartyId}`).query({conversationId:convId}).set('Authorization',token());expect(res.status).toBe(200);expect(res.body.user).toEqual({id:counterpartyId,first_name:'Counterparty',last_name:'Fixture',email,role:'admin'});
 expect(mockQuery.mock.calls[1][0]).toContain('CASE WHEN c.helper_id = $3 THEN a.id ELSE u.id END AS __uc_other_id');expect(mockQuery.mock.calls[1][0]).not.toMatch(/\b(?:a|u)\.email\b/);
 resetMocks();mockQuery.mockResolvedValueOnce(authRow()).mockResolvedValueOnce({rows:[{...selected,__uc_other_id:adminId}]});const failed=await request(app()).get(`/api/admin/messages/conversations/${counterpartyId}`).query({conversationId:convId}).set('Authorization',token());expect(failed.status).toBe(500);expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('explicit counterparty ID binds one exact participant after owner scope; no email required even in strict mode',async()=>{
 for(const q of ['',email]){resetMocks();mockQuery.mockResolvedValueOnce(authRow()).mockResolvedValueOnce({rows:[{id:convId,user_id:counterpartyId,...projection()}]}).mockResolvedValueOnce({rows:[{count:'1'}]});const res=await request(app()).get('/api/admin/messages/conversations').query({q,counterpartyId}).set('Authorization',token());expect(res.status).toBe(200);const [list,count]=mockQuery.mock.calls.slice(1);expect(list[0]).toContain('AND ($2 OR c.customer_id = $1 OR (c.helper_id = $1');expect(count[0]).toContain('AND ($1 OR c.customer_id = $2 OR (c.helper_id = $2');expect(list[0]).toContain(`AND (CASE WHEN c.helper_id = $1 THEN a.id ELSE u.id END) = $${q?8:7}::uuid`);expect(count[0]).toContain(`AND (CASE WHEN c.helper_id = $2 THEN a.id ELSE u.id END) = $${q?6:5}::uuid`);expect(list[1].at(-1)).toBe(counterpartyId);expect(count[1].at(-1)).toBe(counterpartyId);expect(res.body.conversations[0].user_id).toBe(counterpartyId);}
});

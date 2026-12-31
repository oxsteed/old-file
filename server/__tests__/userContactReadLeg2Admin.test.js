'use strict';
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../security/userContactReadActivation', () => ({ encryptedReads:true }));
jest.mock('../utils/schemaProbe', () => ({ ...jest.requireActual('../utils/schemaProbe'), tableExists:jest.fn().mockResolvedValue(false),columnExists:jest.fn().mockResolvedValue(true) }));
jest.mock('../services/auditService', () => ({ logAdminAction:jest.fn().mockResolvedValue(undefined),logUserAction:jest.fn().mockResolvedValue(undefined) }));
const express=require('express');const request=require('supertest');
const { userContactColumns,generateUserId }=require('../security/contactFields');
const { generateTokens }=require('../middleware/auth');
const { requireAdmin,requirePermission }=require('../middleware/adminAuth');
const { strictLimiter }=require('../middleware/rateLimiter');
const ctrl=require('../controllers/superAdminController');
const email='fixture@example.test',phone='+15550100000';
const adminId=generateUserId(),id=generateUserId();
const admin=userContactColumns(adminId,{email:'admin-fixture@example.test',phone:null});
const user=userContactColumns(id,{email,phone});
const header=()=>`Bearer ${generateTokens({id:adminId,email:admin.email,role:'super_admin'}).accessToken}`;
const joinRow=(prefix,overrides={})=>({ [`__uc_${prefix}_id`]:id,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:user.email_encrypted,[`__uc_${prefix}_email_blind_index`]:user.email_blind_index,[`__uc_${prefix}_phone_encrypted`]:user.phone_encrypted,[`__uc_${prefix}_phone_blind_index`]:user.phone_blind_index,...overrides });
function app(){const a=express();a.get('/api/admin/users',requireAdmin,requirePermission('manage_users'),ctrl.getUsers);a.get('/api/admin/users/:userId',requireAdmin,requirePermission('manage_users'),ctrl.getUserDetail);a.get('/api/admin/export/:type',requireAdmin,requirePermission('export_data'),strictLimiter,ctrl.exportData);return a;}
function install({detail=false,unknown=false,deleted=false,exportOnly=false}={}){
  mockQuery.mockImplementation(async(sql,params=[])=>{
    if(sql.includes('COALESCE(totp_enabled')&&sql.includes('FROM users WHERE id = $1'))return{rows:[{...admin,role:'super_admin',is_active:true,totp_enabled:true}]};
    if(sql.includes('COUNT(*) FILTER'))return{rows:[{total:'1',active:'1',customers:'1'}]};
    if(sql.includes('SELECT COUNT(*) FROM users'))return{rows:[{count:'1'}]};
    if(sql.includes('SELECT u.id')&&sql.includes('FROM users u')){
      const common={id,first_name:'Synthetic',last_name:'User',role:'customer',is_active:!deleted};
      if(exportOnly){const r=joinRow('user');delete r.__uc_user_phone_encrypted;delete r.__uc_user_phone_blind_index;return{rows:[{...common,created_at:'2026-12-26',...r}]};}
      const projected=joinRow('user',deleted?{__uc_user_deleted_at:new Date(),__uc_user_email_encrypted:null,__uc_user_email_blind_index:null,__uc_user_phone_encrypted:null,__uc_user_phone_blind_index:null}:{});
      return{rows:[{...common,...projected,...(detail?{is_internal_contact_domain:unknown?null:false,phone_number:phone}:{}),deleted_at:deleted?new Date():null}]};
    }
    return{rows:[]};
  });
}
beforeEach(()=>{resetMocks();});

test('exact full email and phone searches bind indexes, partial name/id search never contacts, row/count scope and page match',async()=>{
  for(const [search,index] of [[email,user.email_blind_index],[phone,user.phone_blind_index],['fixture',null]]){
    resetMocks();install();const res=await request(app()).get('/api/admin/users').query({search,sort:'email',order:'asc',page:2,limit:25}).set('Authorization',header());
    expect(res.status).toBe(200);expect(res.body.contact_search.mode).toBe('exact_email_phone');expect(res.body.users[0]).toEqual(expect.objectContaining({id,email,phone}));expect(res.body.users[0]).not.toHaveProperty('__uc_user_email_encrypted');
    const list=mockQuery.mock.calls.find(([q])=>q.includes('SELECT u.id')&&q.includes('LIMIT'));
    const count=mockQuery.mock.calls.find(([q])=>q.includes('SELECT COUNT(*) FROM users'));
    expect(list[0]).toContain('u.is_internal_contact_domain IS FALSE');expect(count[0]).toContain('u.is_internal_contact_domain IS FALSE');
    expect(list[0]).toContain('u.first_name ASC NULLS LAST, u.last_name ASC NULLS LAST, u.id ASC');
    expect(list[0]).not.toMatch(/u\.(?:email|phone)\s+ILIKE|LOWER\(u.email\)|ORDER BY u.email/);
    expect(list[0]).toContain('u.id::text ILIKE $1');
    expect(list[1].slice(0,-2)).toEqual(count[1]);
    expect(list[1].slice(-2)).toEqual([25,25]);
    if(index){expect(count[1][1]).toBe(index);expect(count[0]).toContain(search===email?'u.email_blind_index = $2':'u.phone_blind_index = $2');}
    else{expect(count[1]).toHaveLength(1);expect(count[0]).not.toContain('blind_index =');}
  }
});

test('strict user detail unknown internal classification denies before hydration; deleted contact and verified phone not exposed',async()=>{
  install({detail:true,unknown:true});const hidden=await request(app()).get(`/api/admin/users/${id}`).set('Authorization',header());expect(hidden.status).toBe(404);
  resetMocks();install({detail:true,deleted:true});const found=await request(app()).get(`/api/admin/users/${id}`).set('Authorization',header());expect(found.status).toBe(200);
  const record=found.body.user;expect(record.email).toBeNull();expect(record.phone).toBeNull();expect(record.phone_number).toBeNull();expect(record).not.toHaveProperty('is_internal_contact_domain');expect(JSON.stringify(record)).not.toContain('__uc_');
});

test('strict user CSV export honors same internal exclusion and exact email, preserves explicit columns without crypto metadata',async()=>{
  install({exportOnly:true});const res=await request(app()).get('/api/admin/export/users').query({search:email}).set('Authorization',header());expect(res.status).toBe(200);
  const q=mockQuery.mock.calls.find(([q])=>q.includes('FROM users u')&&q.includes('LIMIT 10000'));expect(q[0]).toContain('u.is_internal_contact_domain IS FALSE');expect(q[0]).toContain('u.email_blind_index = $2');expect(q[1][1]).toBe(user.email_blind_index);
  expect(res.text.split('\n')[0]).toBe('"id","first_name","last_name","email","role","is_active","created_at"');expect(res.text).toContain(email);expect(res.text).not.toContain('encrypted');expect(res.text).not.toContain(user.email_blind_index);
});

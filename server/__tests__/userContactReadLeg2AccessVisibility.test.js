'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
const express=require('express'),request=require('supertest');
const {generateTokens}=require('../middleware/auth');
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const profile=require('../controllers/profileVisibilityController'),approvals=require('../controllers/profileVisibilityApprovalsController');
const country=require('../services/countryAccessService'),mode=require('../services/modePlatformApprovalService');
const actorId=generateUserId(),ownerId=generateUserId();
const actor=userContactColumns(actorId,{email:'admin@example.test',phone:null}),owner=userContactColumns(ownerId,{email:'owner@example.test',phone:null});
const token=()=>`Bearer ${generateTokens({id:actorId,email:actor.email,role:'super_admin'}).accessToken}`;
const auth=()=>({rows:[{...actor,role:'super_admin',is_active:true,totp_enabled:true}]});
function row(prefix,c=owner){return{[`__uc_${prefix}_id`]:c.id,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:c.email_encrypted,[`__uc_${prefix}_email_blind_index`]:c.email_blind_index};}
function app(){const a=express();a.get('/api/admin/profile-visibility/search',requireAdmin,requirePermission('manage_profile_visibility'),profile.searchProfiles);a.get('/api/admin/profile-visibility/export',requireAdmin,requirePermission('manage_profile_visibility'),profile.exportAllProfiles);return a;}
beforeEach(()=>resetMocks());
test('profile directory search/export exact current owner AAD and same filter, restaurant detail remains noncontact',async()=>{
 const profiles=[{profile_type:'helper',profile_id:ownerId,display_name:'Owner',total_count:2,is_active:true,owner_visible:true,...row('subject')},{profile_type:'restaurant',profile_id:'7',display_name:'Fixture Restaurant',detail:'Business',__uc_subject_id:null,__uc_subject_deleted_at:null,__uc_subject_email_encrypted:null,__uc_subject_email_blind_index:null}];
 mockQuery.mockResolvedValueOnce(auth()).mockResolvedValueOnce({rows:profiles}).mockResolvedValueOnce(auth()).mockResolvedValueOnce({rows:profiles});
 const s=await request(app()).get('/api/admin/profile-visibility/search').query({q:owner.email}).set('Authorization',token());expect(s.status).toBe(200);expect(s.body.results[0].detail).toBe(owner.email);expect(s.body.results[1].detail).toBe('Business');expect(s.body.contact_search.mode).toBe('exact_email');
 const x=await request(app()).get('/api/admin/profile-visibility/export').query({q:owner.email}).set('Authorization',token());expect(x.status).toBe(200);expect(x.text).toContain(owner.email);expect(x.text).not.toContain(owner.email_encrypted);
 const [search,exp]=mockQuery.mock.calls.filter(([sql])=>sql.includes('WITH')&&sql.includes('profiles AS'));expect(search[0]).not.toMatch(/u\.email\b/);expect(exp[0]).not.toMatch(/u\.email\b/);expect(search[1].slice(0,5)).toEqual(exp[1]);expect(exp[1][4]).toBe(owner.email_blind_index);
});
test('mode and country historical identity rows bind actual owner ID and omit storage metadata; deleted actors null',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:1,user_id:ownerId,...row('applicant')}]}).mockResolvedValueOnce({rows:[{id:1,actor_id:ownerId,country_code:'US',...row('actor'),__uc_actor_deleted_at:'2026-01-01'}]});
 const m=await mode.listPendingApprovals();expect(m[0]).toEqual({id:1,user_id:ownerId,email:owner.email});
 const a=await country.listAudit();expect(a[0].actor.email).toBeNull();expect(mockQuery.mock.calls[0][0]).not.toMatch(/u\.email\b/);expect(mockQuery.mock.calls[1][0]).not.toMatch(/u\.email\b/);
});
test('visibility approval list uses exact requester, not approval record identity',async()=>{
 const res={status:jest.fn().mockReturnThis(),json:jest.fn()};mockQuery.mockResolvedValueOnce({rows:[{id:1,requested_by:ownerId,...row('requester')}]});
 await approvals.listApprovals({query:{},user:{id:actorId}},res);expect(res.json.mock.calls[0][0]).toEqual({approvals:[{id:1,requested_by:ownerId,requested_by_email:owner.email}]});
});
test('automatic sector invite discovery ignores unverified canonical address and corrupt verified address',async()=>{
 const {claimInvites}=require('../services/access/accessAreas');
 mockQuery.mockResolvedValueOnce({rows:[{...owner,email_verified:false}]}).mockResolvedValueOnce({rows:[]});
 expect(await claimInvites(ownerId)).toEqual([]);expect(mockQuery.mock.calls[1][1]).toEqual([ownerId,'']);
 resetMocks();mockQuery.mockResolvedValueOnce({rows:[{...owner,email_verified:true,email_encrypted:actor.email_encrypted}]});
 expect(await claimInvites(ownerId)).toEqual([]);expect(mockQuery).toHaveBeenCalledTimes(1);
});
test('eligible reviewer picker preserves actual permissions with no incidental canonical email and stable ID tie',async()=>{
 const review=require('../services/access/reviewService'),reg=require('../services/access/policyRegistry');
 const capability=reg.listCapabilities().find(c=>c.reviewerClass==='platform').key;
 mockQuery.mockResolvedValueOnce({rows:[{id:actorId,role:'super_admin',is_active:true}]}).mockResolvedValueOnce({rows:[{id:'1',applicant_id:generateUserId(),capability}]}).mockResolvedValueOnce({rows:[{id:ownerId,role:'super_admin',first_name:'',last_name:'',email:'legacy@example.test'}]}).mockResolvedValueOnce({rows:[{id:ownerId,role:'super_admin',is_active:true}]});
 const r=await review.listEligibleReviewers({id:actorId},'1');expect(r.reviewers).toEqual([{id:ownerId,displayName:ownerId,role:'super_admin'}]);expect(mockQuery.mock.calls[2][0]).not.toMatch(/\bemail\b/);expect(mockQuery.mock.calls[2][0]).toContain('ORDER BY first_name, last_name, id');
});

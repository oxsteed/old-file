'use strict';

jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
const { mockQuery, resetMocks } = require('./setup');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { acceptedInviteContactBindings } = require('../services/franchiseInviteContactLookup');
const { sendFranchiseStandardReminders } = require('../jobs/franchiseStandardReminders');
const { sendNotification } = require('../services/notificationService');
const app=generateUserId(), invitation=generateUserId(), email='franchise-member@example.test';
function fixture() { const u=userContactColumns(generateUserId(),{email,phone:null}); return { id:u.id, invitation_id:invitation, invite_email:email.toUpperCase(), email_encrypted:u.email_encrypted, email_blind_index:u.email_blind_index }; }
beforeEach(() => { resetMocks(); sendNotification.mockClear(); });

test('scope resolves only accepted invitations to exact authenticated current user and recheck binds', async () => {
  const user=fixture(); mockQuery.mockResolvedValueOnce({rows:[{id:invitation,email:email.toUpperCase()}]}).mockResolvedValueOnce({rows:[user]});
  const result=await acceptedInviteContactBindings({query:mockQuery},app);
  expect(result).toEqual([[invitation],[email.toUpperCase()],[user.email_blind_index],[user.id]]);
  expect(mockQuery.mock.calls[0][1]).toEqual([app]); expect(mockQuery.mock.calls[0][0]).toContain("status = 'accepted'");
  const [sql,params]=mockQuery.mock.calls[1]; expect(sql).toContain('u.email_blind_index = v.contact_index AND u.deleted_at IS NULL'); expect(sql).not.toMatch(/\bu\.email\b/); expect(params).toEqual([app,[invitation],[email.toUpperCase()],[user.email_blind_index]]);
});

test('corrupt, wrong-owner or ambiguous invitation match stops, no partial membership list', async () => {
  const user=fixture(); mockQuery.mockResolvedValueOnce({rows:[{id:invitation,email}]}).mockResolvedValueOnce({rows:[{...user,id:generateUserId()}]});
  await expect(acceptedInviteContactBindings({query:mockQuery},app)).rejects.toThrow('User contact read unavailable');
  mockQuery.mockResolvedValueOnce({rows:[{id:invitation,email}]}).mockResolvedValueOnce({rows:[user,user]});
  await expect(acceptedInviteContactBindings({query:mockQuery},app)).rejects.toThrow('Ambiguous encrypted invitation identity');
});

test('reminder job rechecks accepted application membership with user ID/index, skips acked recipients', async () => {
  const user=fixture(), standard=generateUserId();
  mockQuery.mockResolvedValueOnce({rows:[{id:standard,application_id:app,version:2,standard_title:'Synthetic'}]})
    .mockResolvedValueOnce({rows:[{id:app}]})
    .mockResolvedValueOnce({rows:[{id:invitation,email}]})
    .mockResolvedValueOnce({rows:[user]})
    .mockResolvedValueOnce({rows:[{user_id:user.id}]})
    .mockResolvedValueOnce({rows:[{exists:1}]});
  expect(await sendFranchiseStandardReminders({db:{query:mockQuery},force:true})).toEqual({reminded:[],skipped:1});
  const [sql,params]=mockQuery.mock.calls[4]; expect(sql).toContain('iu.id = v.user_id AND iu.email_blind_index = v.contact_index'); expect(sql).toContain("i.application_id = $1 AND i.status = 'accepted'"); expect(params).toEqual([app,[invitation],[email.toUpperCase()],[user.email_blind_index],[user.id]]); expect(sendNotification).not.toHaveBeenCalled();
});

test('reminder job fails closed on corrupted recipient before reminders or notifications', async () => {
  const user=fixture(); mockQuery.mockResolvedValueOnce({rows:[{id:generateUserId(),application_id:app,version:2}]}).mockResolvedValueOnce({rows:[{id:app}]}).mockResolvedValueOnce({rows:[{id:invitation,email}]}).mockResolvedValueOnce({rows:[{...user,email_encrypted:'invalid'}]});
  await expect(sendFranchiseStandardReminders({db:{query:mockQuery},force:true})).rejects.toThrow('User contact read unavailable'); expect(mockQuery.mock.calls).toHaveLength(4); expect(sendNotification).not.toHaveBeenCalled();
});

test('owner-scoped territory helper discovery hydrates canonical email but not metadata; unauthorized owner sees no contacts', async () => {
  const territory = require('../controllers/franchiseTerritoryController');
  const user=fixture(), owner=generateUserId();
  function response(){const r={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};return r;}
  mockQuery.mockResolvedValueOnce({rows:[{id:app,desired_region:'TX',desired_city:'Austin',acceptance_status:'accepted'}]})
    .mockResolvedValueOnce({rows:[{exists:1}]})
    .mockResolvedValueOnce({rows:[{user_id:user.id,first_name:'Fixture',__uc_helper_id:user.id,__uc_helper_deleted_at:null,__uc_helper_email_encrypted:user.email_encrypted,__uc_helper_email_blind_index:user.email_blind_index}]})
    .mockResolvedValueOnce({rows:[]});
  const res=response(); await territory.getTerritoryHelpers({user:{id:owner},query:{application_id:app}},res);
  const body=res.json.mock.calls[0][0];expect(body.helpers[0]).toMatchObject({email,opening_team:false,user_id:user.id});expect(JSON.stringify(body)).not.toMatch(/__uc_|email_encrypted|email_blind_index/);
  expect(mockQuery.mock.calls[0][1]).toEqual([owner,app]);expect(mockQuery.mock.calls[0][0]).toContain('owner_user_id = $1');expect(mockQuery.mock.calls[2][1]).toEqual(['Austin','TX']);expect(mockQuery.mock.calls[2][0]).not.toMatch(/\bu\.email\b/);
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[]});const forbidden=response();await territory.getTerritoryHelpers({user:{id:generateUserId()},query:{application_id:app}},forbidden);expect(forbidden.json).toHaveBeenCalledWith({helpers:[]});expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('admin franchise application list decrypts two explicitly bound owners without changing application search/pagination', async () => {
  const franchise=require('../controllers/franchiseController');const owner=userContactColumns(generateUserId(),{email:'owner@example.test',phone:null});const launch=userContactColumns(generateUserId(),{email:'launch@example.test',phone:null});
  const bound=(u,prefix)=>({[`__uc_${prefix}_id`]:u.id,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:u.email_encrypted,[`__uc_${prefix}_email_blind_index`]:u.email_blind_index});
  const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
  mockQuery.mockResolvedValueOnce({rows:[{total:31}]}).mockResolvedValueOnce({rows:[{id:app,email:'application-intake@example.test',...bound(owner,'owner'),...bound(launch,'launch')}]});
  const res=response();await franchise.listFranchiseApplications({query:{status:'approved',search:'fixture',page:2,limit:20}},res);
  const body=res.json.mock.calls[0][0];expect(body.data[0]).toMatchObject({id:app,email:'application-intake@example.test',owner_email:'owner@example.test',launch_requested_by_email:'launch@example.test'});expect(body.pagination).toMatchObject({page:2,total:31,pages:2});expect(JSON.stringify(body)).not.toMatch(/__uc_|email_encrypted|email_blind_index/);expect(mockQuery.mock.calls[1][1]).toEqual([...mockQuery.mock.calls[0][1],20,20]);expect(mockQuery.mock.calls[1][0]).not.toMatch(/\b(owner|launch_requester)\.email\b/);
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[{total:1}]}).mockResolvedValueOnce({rows:[{id:app,...bound(owner,'owner'),...bound(launch,'launch'),__uc_owner_email_encrypted:launch.email_encrypted}]});const err=response();await franchise.listFranchiseApplications({query:{}},err);expect(err.status).toHaveBeenCalledWith(500);expect(JSON.stringify(err.json.mock.calls)).not.toContain(launch.email_encrypted);
});

test('location manager assignment rejects nonmember and corrupt invite identity before mutation', async () => {
  const franchise=require('../controllers/franchiseController');const candidate=userContactColumns(generateUserId(),{email,phone:null});const location=generateUserId(), admin=generateUserId();
  function useFixture(corrupt){mockQuery.mockImplementation(async(sql)=>{
    if(sql==='BEGIN'||sql==='ROLLBACK'||sql==='COMMIT') return {rows:[]};
    if(sql.includes('FROM franchise_applications WHERE id = $1')||sql.includes('FROM franchise_applications\n')) return {rows:[{id:app,status:'launched'}]};
    if(sql.includes('FROM franchise_locations WHERE')) return {rows:[{id:location,name:'Synthetic'}]};
    if(sql.includes('FROM users WHERE')&&sql.includes('is_active')) return {rows:[{id:candidate.id}]};
    if(sql.includes('FROM franchise_applications fa')) return {rows:[]};
    if(sql.includes('FROM users WHERE')&&sql.includes('email_encrypted')) return {rows:[{id:candidate.id,email_encrypted:corrupt?'bad':candidate.email_encrypted,email_blind_index:candidate.email_blind_index}]};
    return {rows:[]};
  });}
  const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});const req={params:{id:app,locationId:location},body:{manager_user_id:candidate.id},user:{id:admin,role:'admin'}};
  useFixture(false);const missing=res();await franchise.assignLocationManagerAsAdmin(req,missing);expect(missing.status).toHaveBeenCalledWith(404);const check=mockQuery.mock.calls.find(([sql])=>sql.includes('JOIN users u ON u.id = $2 AND u.email_blind_index'));expect(check[1]).toEqual([app,candidate.id,email,candidate.email_blind_index]);expect(check[0]).toContain("i.status = 'accepted'");expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO franchise_location_managers'))).toBe(false);
  resetMocks();useFixture(true);const invalid=res();await franchise.assignLocationManagerAsAdmin(req,invalid);expect(invalid.status).toHaveBeenCalledWith(500);expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO franchise_location_managers'))).toBe(false);expect(sendNotification).not.toHaveBeenCalled();
});

test('all-status invitation display resolves an exact current identity, but does not confer accepted membership', async () => {
  const {displayInviteContactBindings,VERIFIED_INVITE_DISPLAY_JOIN}=require('../services/franchiseInviteContactLookup');const user=fixture();
  mockQuery.mockResolvedValueOnce({rows:[{id:invitation,email}]}).mockResolvedValueOnce({rows:[user]});
  const b=await displayInviteContactBindings({query:mockQuery},app);expect(b).toEqual([[invitation],[email.toUpperCase()],[user.email_blind_index],[user.id]]);expect(mockQuery.mock.calls[0][0]).not.toContain("status = 'accepted'");expect(mockQuery.mock.calls[1][0]).not.toContain("i.status = 'accepted'");expect(VERIFIED_INVITE_DISPLAY_JOIN).toContain('LEFT JOIN users iu ON iu.id = v.user_id AND iu.email_blind_index = v.contact_index AND iu.deleted_at IS NULL');
});

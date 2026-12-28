'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../security/userContactSuccessor',()=>{
 const actual=jest.requireActual('../security/userContactSuccessor');
 return {...actual,finishUserContactSuccessorWrite:jest.fn(actual.finishUserContactSuccessorWrite),
  runUserContactStrictRestorationBoundary:jest.fn(actual.runUserContactStrictRestorationBoundary)};
});
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn(),logUserAction:jest.fn()}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
jest.mock('../services/superAdminLifecycleNotifications',()=>({notifyForApprovedRequest:jest.fn().mockResolvedValue({notified:0})}));
const actual=jest.requireActual('../security/userContactSuccessor');
const {finishUserContactSuccessorWrite:hook,runUserContactStrictRestorationBoundary:boundary}=require('../security/userContactSuccessor');
const {reinstateStrictUserContact}=require('../security/userContactRestoration');
const ctrl=require('../controllers/superAdminController');
const approvals=require('../services/adminAccountRequestService');
const {logAdminAction,logUserAction}=require('../services/auditService');
const {notifyForApprovedRequest}=require('../services/superAdminLifecycleNotifications');
const {sendNotification}=require('../services/notificationService');
const {userContactColumns}=require('../security/contactFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');

const old='61'.repeat(32),kek='62'.repeat(32),next='63'.repeat(32);
const env=Object.freeze({ENCRYPTION_KEY:old,OXSTEED_KEK:kek,
 OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'restorefixture'})),
 OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-restore-fixture-2'});
const expected=actual.testOnly.createSyntheticProof(env),opts={env,expectedKeyProof:expected};
const target='00000000-0000-4000-8000-000000000001',maker='00000000-0000-4000-8000-000000000002',
 checker='00000000-0000-4000-8000-000000000003',requestId='00000000-0000-4000-8000-000000000004';
const email='restore@example.invalid',phone='+15550101111';
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');

test('source-off restoration dispatcher never invokes candidate and does not require strict mode',async()=>{
 const legacy=jest.fn().mockResolvedValue('legacy'),candidate=jest.fn();
 await expect(actual.runUserContactStrictRestorationBoundary(legacy,candidate)).resolves.toBe('legacy');
 expect(candidate).not.toHaveBeenCalled();expect(actual.requireStrictSuccessorRestorationMode(false)).toBeUndefined();
});

test('isolated hypothetical gate flip refuses legacy restore and cannot enable the strict successor provider',()=>{
 jest.isolateModules(()=>{
  jest.doMock('../security/userContactSuccessorActivation',()=>({dualWriteEnabled:true}));
  const hypothetical=jest.requireActual('../security/userContactSuccessor');
  const legacy=jest.fn(),candidate=jest.fn();
  expect(()=>hypothetical.requireStrictSuccessorRestorationMode(false)).toThrow(expect.objectContaining({code:'contact_successor_restore_strict_mode_required'}));
  expect(()=>hypothetical.requireStrictSuccessorRestorationMode(true)).not.toThrow();
  expect(()=>hypothetical.runUserContactStrictRestorationBoundary(legacy,candidate)).toThrow(expect.objectContaining({code:'contact_successor_writer_incomplete'}));
  expect(legacy).not.toHaveBeenCalled();expect(candidate).not.toHaveBeenCalled();
  jest.dontMock('../security/userContactSuccessorActivation');
 });
});

const pg=process.env.PGLITE_MODULE,socket=process.env.CONTACT_RESTORE_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-contact-restore-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&
 fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw new Error('Explicit private restoration fixture socket required');
(pg||native?describe:describe.skip)('actual strict restoration and approval on isolated SQL',()=>{
 let db,query,prior;
 const users=async()=> (await query('SELECT * FROM users ORDER BY id')).rows;
 const side=async()=> (await query('SELECT * FROM user_contact_successor_indexes ORDER BY user_id')).rows;
 const requests=async()=> (await query('SELECT * FROM admin_account_requests')).rows;
 const audits=async()=> (await query('SELECT * FROM fixture_audit ORDER BY id')).rows;
 const grants=async()=> (await query('SELECT * FROM fixture_grants ORDER BY user_id')).rows;
 const enable=(bad=false)=>{
  boundary.mockImplementation((legacy,successor)=>successor());
  hook.mockImplementation((client,written,id)=>actual.testOnly.finishWrite(client,written,id,
    bad?{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}}:opts));
 };
 const seed=async({id=target,role='customer',deleted=true,complete=false,precise=false,keys=env}={})=>{
  const addr=id===target?email:id+'@example.invalid';
  const contact=userContactColumns(id,{email:addr,phone},keys);
  // Millisecond dates are used for the current strict-off function. The
  // candidate separately proves database lossless timestamps in PostgreSQL.
  const d=deleted? (precise?'clock_timestamp()':"date_trunc('milliseconds',clock_timestamp())"): 'NULL';
  const schedule=deleted?(precise?"clock_timestamp()+interval '30 minutes'":"date_trunc('milliseconds',clock_timestamp()+interval '30 minutes')"):'NULL';
  await query(`INSERT INTO users(id,role,is_active,email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,
   deleted_at,deletion_scheduled_at,deletion_type,original_email_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,${d},${schedule},$10,$11)`,
   [id,role,!deleted,addr,phone,complete?contact.email_encrypted:null,complete?contact.email_blind_index:null,
    complete?contact.phone_encrypted:null,complete?contact.phone_blind_index:null,deleted?'admin':null,deleted?hash(addr):null]);
 };
 const approvalFixture=async()=>{
  await seed({role:'admin',precise:true});await seed({id:maker,role:'super_admin',deleted:false,complete:true});
  await seed({id:checker,role:'super_admin',deleted:false,complete:true});
  await query("INSERT INTO admin_account_requests(id,action_type,payload,requested_by,status,expires_at) VALUES($1,'restore_admin_account',$2::jsonb,$3,'pending',NOW()+interval '1 hour')",
   [requestId,JSON.stringify({user_id:target}),maker]);
  await query("INSERT INTO fixture_grants(user_id,capability) VALUES($1,'fixture-capability')",[target]);
 };
 const approve=uid=>approvals.approveRequest({requestId,approverId:uid,freshAuth:{completedAt:new Date()},req:{headers:{}}});
 const restore=()=>ctrl.reinstateAfterPendingAdminDeletion(target);
 beforeEach(async()=>{
  resetMocks();boundary.mockReset().mockImplementation(actual.runUserContactStrictRestorationBoundary);
  hook.mockReset().mockImplementation(actual.finishUserContactSuccessorWrite);
  logAdminAction.mockReset().mockImplementation(({client,action})=>client.query('INSERT INTO fixture_audit(action) VALUES($1)',[action]));
  logUserAction.mockReset();notifyForApprovedRequest.mockClear();sendNotification.mockClear();
  prior=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
  if(native){
   const {Pool}=jest.requireActual('pg');
   const realPool=new Pool({host:socket,port:55484,user:'fixture',database:'successor_restore_fixture',max:4,statement_timeout:10000,lock_timeout:5000});
   db={exec:q=>realPool.query(q),close:()=>realPool.end()};query=(q,args)=>realPool.query(q,args);
   require('pg').Pool.mockConnect.mockImplementation(()=>realPool.connect());
   await db.exec('DROP TABLE IF EXISTS public.admin_account_request_break_glass,public.admin_account_requests,public.fixture_audit,public.fixture_grants,public.user_contact_successor_indexes,public.users CASCADE');
  }else{
   const {PGlite}=require(pg);db=new PGlite();query=async(q,args)=>{const r=await db.query(q,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
  }
  await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active bool,email text,phone text,
   email_blind_index text,phone_blind_index text,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,
   deletion_scheduled_at timestamptz,deletion_type text,deletion_reason text,deletion_admin_id uuid,updated_at timestamptz,original_email_hash text);
   CREATE UNIQUE INDEX uq_users_email_lower ON users(lower(email));
   CREATE TABLE admin_account_requests(id uuid PRIMARY KEY,action_type text,payload jsonb,requested_by uuid,status text,
    expires_at timestamptz,decided_by uuid,decided_at timestamptz,self_approved bool,executed_at timestamptz,result_user_id uuid);
   CREATE TABLE admin_account_request_break_glass(id uuid PRIMARY KEY,request_id uuid,sealed_by uuid,unlocked_by uuid);
   CREATE TABLE fixture_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,action text);
   CREATE TABLE fixture_grants(user_id uuid,capability text);`);
  for(const f of ['20261223093000_encryption_users_contact_leg1.sql','20261227025501_user_internal_system_classification.sql','20261227051400_users_contact_successor_indexes.sql'])await db.exec(read(f));
  mockQuery.mockImplementation(query);
 });
 afterEach(async()=>{
  expect(sendNotification).not.toHaveBeenCalled();
  for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(db)await db.close();
 });

 test('source-off strict restoration unchanged; no candidate lifecycle query or write',async()=>{
  await seed();
  expect(await restore()).toEqual({email});expect(await side()).toEqual([]);expect(hook).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.every(([q])=>!q.includes('SAVEPOINT')&&!q.includes('exact_deleted_at')&&!q.includes('user_contact_successor_indexes'))).toBe(true);
 });
 test('candidate restores retained exact hash under lock then stages active canonical pair only',async()=>{
  await seed({precise:true});enable();
  const out=await restore();expect(out).toEqual({email});
  const [u]=await users(),[s]=await side();
  expect(u).toMatchObject({is_active:true,deleted_at:null,deletion_scheduled_at:null,pseudonymized_at:null,original_email_hash:hash(email)});
  expect(u.email_encrypted).toMatch(/^v2\./);expect(s.user_id).toBe(target);expect(s.email_blind_index).not.toBe(u.email_blind_index);
  expect(JSON.stringify(out)).not.toContain(u.email_encrypted);expect(hook).toHaveBeenCalledTimes(1);
 });
 test('already complete retained/active encrypted contacts stage without rewriting canonical source',async()=>{
  await seed({complete:true,precise:true});
  const original=(await users())[0];enable();await restore();
  const after=(await users())[0];expect(after.email_encrypted).toBe(original.email_encrypted);expect(after.phone_encrypted).toBe(original.phone_encrypted);
  const [before]=await side();await restore();expect(await side()).toEqual([before]);
 });
 test('pseudonymized, self-deleted, finalized, expired and hash-mismatched identities refuse and preserve state',async()=>{
  enable();
  for(const sql of [
   'UPDATE users SET pseudonymized_at=NOW()',
   "UPDATE users SET deletion_type='self'",
   'UPDATE users SET deletion_finalized_at=NOW()',
   "UPDATE users SET deletion_scheduled_at=NOW()-interval '1 minute'",
   "UPDATE users SET original_email_hash=repeat('0',64)",
   "UPDATE users SET email_blind_index=repeat('1',64)",
  ]){
   await query('DELETE FROM users');await seed();await query(sql);
   const before=await users();
   await expect(restore()).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
   expect(await users()).toEqual(before);expect(await side()).toEqual([]);
  }
  expect(hook).not.toHaveBeenCalled();
 });
 test('bad proof and authenticated plaintext mismatch roll back retained lifecycle and source reconstruction',async()=>{
  await seed();const before=await users();enable(true);
  await expect(restore()).rejects.toMatchObject({code:'contact_successor_key_continuity_required'});
  expect(await users()).toEqual(before);expect(await side()).toEqual([]);
  await query('DELETE FROM users');await seed({deleted:false,complete:true});
  await query("UPDATE users SET email='conflict@example.invalid'");
  const wrong=await users();enable();
  await expect(restore()).rejects.toMatchObject({code:'contact_successor_writer_failed'});
  expect(await users()).toEqual(wrong);expect(await side()).toEqual([]);
 });
 test('actual maker-checker approval and audit are atomic with candidate, grants unchanged and denied maker cannot restore',async()=>{
  await approvalFixture();enable();const before=await users(),beforeReq=await requests(),beforeGrant=await grants();
  // Direct helper without approval, and same maker with two super-admins.
  await expect(restore()).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
  await expect(approve(maker)).rejects.toMatchObject({code:'admin_account_second_approver_required'});
  expect(await users()).toEqual(before);expect(await requests()).toEqual(beforeReq);expect(await side()).toEqual([]);
  const out=await approve(checker);expect(out.status).toBe('approved');expect(out.result_user_id).toBe(target);
  expect((await users()).find(r=>r.id===target).deleted_at).toBeNull();expect((await side()).map(s=>s.user_id)).toEqual([target]);
  expect((await audits()).map(r=>r.action)).toEqual(['user_restoration','admin_account_request_approved']);
  expect(await grants()).toEqual(beforeGrant);expect(notifyForApprovedRequest).toHaveBeenCalledTimes(1);
 });
 test('actual approval proof failure and downstream audit failure undo request, retained repair and sidecar',async()=>{
  await approvalFixture();const before=await users(),beforeReq=await requests(),beforeGrant=await grants();
  enable(true);
  await expect(approve(checker)).rejects.toMatchObject({code:'contact_successor_key_continuity_required'});
  expect(await users()).toEqual(before);expect(await requests()).toEqual(beforeReq);expect(await side()).toEqual([]);expect(await audits()).toEqual([]);
  enable();await db.exec("ALTER TABLE fixture_audit ADD CHECK(action <> 'admin_account_request_approved')");
  await expect(approve(checker)).rejects.toMatchObject({code:'23514'});
  expect(await users()).toEqual(before);expect(await requests()).toEqual(beforeReq);expect(await side()).toEqual([]);expect(await audits()).toEqual([]);
  expect(await grants()).toEqual(beforeGrant);expect(notifyForApprovedRequest).not.toHaveBeenCalled();
 });
 (native?test:test.skip)('native fractional timestamp legacy CAS would miss; candidate exact locked text avoids truncation',async()=>{
  await seed();
  await query("UPDATE users SET deleted_at=date_trunc('milliseconds',clock_timestamp())+interval '123 microseconds', deletion_scheduled_at=date_trunc('milliseconds',clock_timestamp()+interval '30 minutes')+interval '456 microseconds'");
  const original=await users();
  await expect(restore()).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
  expect(await users()).toEqual(original);
  enable();expect(await restore()).toEqual({email});expect(await side()).toHaveLength(1);
 });
 (native?test:test.skip)('actual approval rechecks concurrently changed role or already-restored state under parent lock',async()=>{
  for(const mutation of [
   "UPDATE users SET role='customer' WHERE id=$1",
   "UPDATE users SET deleted_at=NULL,deletion_scheduled_at=NULL,is_active=TRUE WHERE id=$1"
  ]){
   await query('DELETE FROM admin_account_requests');await query('DELETE FROM fixture_grants');await query('DELETE FROM users');
   await approvalFixture();enable();
   boundary.mockImplementation(async(legacy,successor)=>{await query(mutation,[target]);return successor();});
   await expect(approve(checker)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
   expect((await requests())[0].status).toBe('pending');expect(await side()).toEqual([]);expect(await audits()).toEqual([]);
  }
  expect(hook).not.toHaveBeenCalled();expect(notifyForApprovedRequest).not.toHaveBeenCalled();
 });
 test('candidate refuses autocommit invocation before any source change',async()=>{
  await seed();enable();const before=await users();
  await expect(reinstateStrictUserContact({query},target,env)).rejects.toMatchObject({code:'25P01'});
  expect(await users()).toEqual(before);expect(await side()).toEqual([]);expect(hook).not.toHaveBeenCalled();
 });
});

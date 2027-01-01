'use strict';
// This isolated street-sidecar schema tests the historical contact path;
// strict contact/address integration is explicit in the native cohort suite.
jest.mock('../security/userContactReadActivation',()=>({...jest.requireActual('../security/userContactReadActivation'),selfProfileContactWrites:false}));
jest.mock('../security/mobileProfileContactCohort',()=>({...jest.requireActual('../security/mobileProfileContactCohort'),enabled:()=>false}));

const fs=require('node:fs'),path=require('node:path');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('../security/userProfileStreetActivation',()=>({dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false}));
const activation=require('../security/userProfileStreetActivation');
const helper=require('../security/userProfileStreetEncryption');
const {testOnly}=helper;
const auth=require('../controllers/authController'),mobile=require('../controllers/mobileController');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222',empty='00000000-0000-0000-0000-000000000000';
const kek='91'.repeat(32),old='92'.repeat(32),env=Object.freeze({OXSTEED_KEK:kek,ENCRYPTION_KEY:old,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'streetfixture'}))});
const read=name=>fs.readFileSync(path.join(__dirname,'../',name),'utf8');
test('literal gates OFF, no owner proof or write from supplied env, ZIP not staged',async()=>{
 const pool={connect:jest.fn()},client={query:jest.fn()};
 expect(Object.values(jest.requireActual('../security/userProfileStreetActivation')).every(v=>v===false)).toBe(true);
 await helper.afterStreetWrite(client,{id:owner,expected:{address_line1:'fixture'}});expect(client.query).not.toHaveBeenCalled();
 await expect(helper.verifyUserProfileStreet(pool,{env})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
 expect(()=>helper.applyUserProfileStreet()).toThrow();
 const registry=require('../security/dataClassificationRegistry.json');
 expect(registry.tables['public.users'].zip_code[1]).toBe('plaintext-debt');
 expect(Object.keys(registry.tables['public.user_profile_street_private']).sort()).toEqual(['address_line1_encrypted','address_line2_encrypted','user_id']);
});
const socket=process.env.STREET_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-street-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private synthetic street socket required');
(native?describe:describe.skip)('native synthetic actual profile entrypoints and exact street CAS',()=>{
 let pool,query,priorEnv;
 const row=async id=>(await query('SELECT '+testOnly.selectColumns+' FROM public.users u LEFT JOIN public.user_profile_street_private p ON p.user_id=u.id WHERE u.id=$1',[id])).rows[0];
 const sides=async()=> (await query('SELECT * FROM user_profile_street_private ORDER BY user_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,batchSize:2,...opts});
 const insert=s=>testOnly.insertMissing(pool,s,env);
 const res=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
 const req=(body,id=owner)=>({user:{id,role:'customer',default_mode:'customer',country:'US'},body});
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();activation.dualWrite=false;priorEnv=process.env;process.env={...priorEnv,...env};
  const {Pool}=jest.requireActual('pg');pool=new Pool({host:socket,port:55491,user:'fixture',database:'street_fixture',max:4,statement_timeout:10000,lock_timeout:5000});query=(q,a)=>pool.query(q,a);
  await query('DROP TABLE IF EXISTS public.user_profile_street_private,public.users CASCADE');
  await query(`CREATE TABLE users(id UUID PRIMARY KEY,first_name text,last_name text,email text,phone text,phone_encrypted text,phone_blind_index text,
    display_name_preference text,preferred_language text,role text DEFAULT 'customer',default_mode text DEFAULT 'customer',country text DEFAULT 'US',
    city text,state text,zip_code varchar(20),address_line1 varchar(255),address_line2 varchar(255),is_active bool DEFAULT TRUE,
    deleted_at timestamptz,pseudonymized_at timestamptz,deletion_scheduled_at timestamptz,updated_at timestamptz DEFAULT NOW(),
    username text,bio text,profile_photo_url text,phone_number text,phone_e164 text,email_encrypted text,email_blind_index text,
    phone_verified bool,phone_verified_at timestamptz,password_hash text,totp_secret text,totp_enabled bool,backup_codes text,country_confirmed bool);
    INSERT INTO users(id,first_name,last_name,zip_code,address_line1,address_line2) VALUES
    ('${owner}','Fixture','Owner','43215','  Initial Fixture  ',''),('${other}','Other','Fixture','90210','Foreign fixture','Unit B'),('${empty}','Null','Fixture',NULL,NULL,NULL);`);
  await query(read('migrations/20261227054200_user_profile_street_private.sql'));await query(read('migrations/20261227054200_user_profile_street_private.sql'));
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
 });
 afterEach(async()=>{process.env=priorEnv;activation.dualWrite=false;if(pool)await pool.end();});
 test('complete UUID census, typed null vs empty and whitespace, no ZIP/source alteration, real concurrent missing CAS',async()=>{
  const before=(await query('SELECT * FROM users ORDER BY id')).rows;
  expect(await proof()).toMatchObject({ready:false,complete:true,exactStreetCoverage:false,counts:{missing:'3'}});
  const first=await row(owner);
  const outcomes=await Promise.all([insert(first),insert(first)]);
  expect(outcomes.reduce((n,v)=>n+v.inserted,0)).toBe(1);expect(outcomes.reduce((n,v)=>n+v.concurrent,0)).toBe(1);
  for(const id of [other,empty])expect(await insert(await row(id))).toMatchObject({inserted:1});
  expect(await proof()).toMatchObject({ready:false,exactStreetCoverage:true,counts:{authenticatedCurrent:'3'}});
  expect((await query('SELECT * FROM users ORDER BY id')).rows).toEqual(before);
  expect(await proof({batchSize:1,maxBatches:1})).toMatchObject({complete:false,exactStreetCoverage:false});
  expect(JSON.stringify(await proof())).not.toMatch(/Initial Fixture|Foreign fixture|43215|90210|v2\./);
 });
 test('actual auth and mobile profile source-OFF unchanged, staged updates atomic, exact clear/omission/foreign scope',async()=>{
  let out=res();
  await auth.updateProfile(req({address_line1:'  Web fixture  ',address_line2:'  Unit 2  ',zip_code:'10001'}),out);
  expect(out.json).toHaveBeenCalledWith(expect.objectContaining({success:true,user:expect.objectContaining({address_line1:'Web fixture',address_line2:'Unit 2',zip_code:'10001'})}));
  expect(await sides()).toEqual([]);
  activation.dualWrite=true;out=res();await auth.updateProfile(req({address_line2:'  '}),out);
  expect(out.json).toHaveBeenCalledWith(expect.objectContaining({success:true,user:expect.objectContaining({address_line1:'Web fixture',address_line2:null,zip_code:'10001'})}));
  expect(await sides()).toHaveLength(1);expect((await proof()).counts.authenticatedCurrent).toBe('1');
  const next=jest.fn();out=res();await mobile.updateMobileProfile(req({addressLine1:'Mobile fixture'}),out,next);
  expect(next).not.toHaveBeenCalled();expect(out.json).toHaveBeenCalledWith(expect.objectContaining({success:true}));
  expect((await row(owner)).address_line1).toBe('Mobile fixture');expect((await row(owner)).address_line2).toBeNull();
  expect((await row(other)).address_line1).toBe('Foreign fixture');expect((await row(owner)).sidecar_id).toBe(owner);
  expect((await query('SELECT zip_code FROM users WHERE id=$1',[owner])).rows[0].zip_code).toBe('10001');
  expect(JSON.stringify(out.json.mock.calls)).not.toMatch(/address_line1_encrypted|v2\./);
 });
 test('actual profile rollback on failure restores source and sidecar; no autocommit helper allowed',async()=>{
  await insert(await row(owner));const before=await row(owner);activation.dualWrite=true;
  await query('ALTER TABLE user_profile_street_private ADD CONSTRAINT fixture_rollback CHECK (user_id<>\''+other+'\')');
  const out=res();await auth.updateProfile(req({address_line1:'Rollback fixture'},other),out);
  expect(out.status).toHaveBeenCalledWith(500);expect((await row(other)).address_line1).toBe('Foreign fixture');expect((await row(other)).sidecar_id).toBeNull();
  expect(await row(owner)).toEqual(before);
  await expect(testOnly.writeInTransaction({query},{id:owner,expected:{address_line1:before.address_line1}},env)).rejects.toThrow();
 });
 test('source mutation/erasure invalidates, lifecycle blocker and exact stale CAS, field binding',async()=>{
  const snap=await row(owner);await query("UPDATE users SET address_line2='new' WHERE id=$1",[owner]);
  expect(await insert(snap)).toMatchObject({concurrent:1});
  await insert(await row(owner));await insert(await row(other));
  await query('UPDATE user_profile_street_private SET address_line1_encrypted=address_line2_encrypted WHERE user_id=$1',[owner]);
  expect((await proof()).counts.invalid).toBe('1');
  await query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);
  expect((await proof()).counts.retainedInactiveSource).toBe('1');expect((await row(owner)).sidecar_id).toBeNull();
  expect(await insert(await row(owner))).toMatchObject({blocked:1});
  await query('DELETE FROM users WHERE id=$1',[other]);expect(await sides()).toEqual([]);
 });
 test('actual privacy retention UPDATE leaves plaintext street, sidecar invalidates without modifying old policy',async()=>{
  await insert(await row(owner));
  const sql=read('services/privacyRetentionService.js').match(/\x60(UPDATE users SET first_name = 'Deleted',[\s\S]*?WHERE id = \$1)\x60/)[1];
  await query(sql,[owner]);const data=await row(owner);
  expect(data.address_line1).toBeNull();expect(data.address_line2).toBeNull();expect(data.source_present).toBe(true);expect(data.pseudonymized_at_exact).not.toBeNull();
  expect((await query('SELECT address_line1,address_line2 FROM users WHERE id=$1',[owner])).rows[0]).toEqual({address_line1:'  Initial Fixture  ',address_line2:''});
  expect(data.sidecar_id).toBeNull();expect((await proof()).counts.retainedInactiveSource).toBe('1');
  expect((await query('SELECT zip_code FROM users WHERE id=$1',[owner])).rows[0].zip_code).toBeNull();
  const scheduled=read('jobs/scheduledDeletionJob.js').match(/UPDATE users\s+SET first_name = 'Deleted',[\s\S]*?WHERE id::text = \$1/)[0];
  expect(scheduled).toContain('address_line1 = NULL');expect(scheduled).not.toContain('address_line2');
  await insert(await row(other));await query(scheduled,[other]);
  expect((await query('SELECT address_line1,address_line2,is_active FROM users WHERE id=$1',[other])).rows[0]).toEqual({address_line1:null,address_line2:'Unit B',is_active:false});
  expect((await row(other)).sidecar_id).toBeNull();
  const route=read('routes/privacy.js').match(/const baseSets = (\[[\s\S]*?\]);/)[1];expect(route).toContain('address_line1 = NULL');expect(route).not.toContain('address_line2');
  // Evaluate only the repo's constant assignment array; no route/other side effects.
  const baseSets=require('node:vm').runInNewContext(route,Object.create(null),{timeout:100});
  await query("UPDATE users SET address_line1='Route fixture', address_line2='Route unit' WHERE id=$1",[empty]);
  await insert(await row(empty));
  await query('UPDATE users SET '+baseSets.join(', ')+' WHERE id::text=$1',[empty]);
  expect((await query('SELECT address_line1,address_line2,is_active FROM users WHERE id=$1',[empty])).rows[0]).toEqual({address_line1:null,address_line2:'Route unit',is_active:false});
  expect((await row(empty)).sidecar_id).toBeNull();
 });
 test('restricted old writer invalidates without private grants; guard drift denies proof',async()=>{
  await insert(await row(owner));const role='fixture_street_'+require('node:crypto').randomBytes(4).toString('hex');
  await query('CREATE ROLE '+role+'; GRANT USAGE ON SCHEMA public TO '+role+'; GRANT SELECT(id,address_line1),UPDATE(address_line1) ON users TO '+role);
  const client=await pool.connect();try{
   await client.query('SET ROLE '+role);await expect(client.query('SELECT * FROM user_profile_street_private')).rejects.toMatchObject({code:'42501'});
   await client.query("UPDATE users SET address_line1='legacy fixture' WHERE id=$1",[owner]);
  }finally{await client.query('RESET ROLE');client.release();}
  expect(await sides()).toEqual([]);await query('ALTER TABLE users DISABLE TRIGGER trg_user_profile_street_invalidate');await expect(proof()).rejects.toThrow();
 });
});

'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {mockQuery,resetMocks}=require('./setup');
const activation=require('../security/businessEinSuccessorActivation');
const {verifyBusinessEinSuccessor,applyBusinessEinSuccessor,testOnly}=require('../security/businessEinSuccessor');
const {encryptEin}=require('../security/businessEin');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const controller=require('../controllers/businessController');
const old='91'.repeat(32),kek='92'.repeat(32),next='93'.repeat(32);
const env=Object.freeze({ENCRYPTION_KEY:old,OXSTEED_KEK:kek,
 OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'einfixture'})),
 OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-ein-fixture-2'});
const expected=testOnly.createSyntheticProof(env);
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const ein='HT-FIXTURE-1234',ein2='HT-FIXTURE-9876';
const migration='20261227052800_business_ein_successor_indexes.sql';
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
test('all gates OFF; proof/apply fail before DB, owner proof key continuity before any query',async()=>{
 const pool={connect:jest.fn()};
 expect(activation).toEqual({ownerProofEnabled:false,ownerApplyEnabled:false,dualWriteEnabled:false,successorReadsEnabled:false,writerCoverageComplete:false});
 await expect(verifyBusinessEinSuccessor(pool,{env,expectedKeyProof:expected})).rejects.toMatchObject({code:'ein_successor_proof_inactive'});
 expect(()=>applyBusinessEinSuccessor()).toThrow(expect.objectContaining({code:'ein_successor_apply_inactive'}));
 expect(()=>testOnly.createSyntheticProof(process.env)).toThrow();
 expect(()=>testOnly.createSyntheticProof({ENCRYPTION_KEY:old,OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-ein-fixture-2'})).toThrow();
 await expect(testOnly.prove(pool,{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}})).rejects.toMatchObject({code:'ein_successor_key_continuity_required'});
 expect(pool.connect).not.toHaveBeenCalled();
});
test('additive sidecar has nonunique BI; no source tax ID, eligibility, provider or schema change',()=>{
 const sql=read(migration);expect(sql).toContain('ON DELETE CASCADE');expect(sql).toContain('AFTER UPDATE ON public.businesses');
 expect(sql).not.toMatch(/CREATE UNIQUE INDEX|ALTER TABLE public\.businesses|DROP TABLE|DROP COLUMN/);
});

const pg=process.env.PGLITE_MODULE,socket=process.env.EIN_SUCCESSOR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-ein-successor-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&
 fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw new Error('Explicit private EIN fixture socket required');
(pg||native?describe:describe.skip)('actual isolated EIN sidecar, proof, lifecycle and existing owner list',()=>{
 let db,query,pool;
 const row=async id=>(await query(`SELECT ${testOnly.selectColumns} FROM public.businesses b
  LEFT JOIN public.business_ein_successor_indexes s ON s.business_id=b.id WHERE b.id=$1`,[id])).rows[0];
 const source=async()=> (await query('SELECT * FROM businesses ORDER BY id')).rows;
 const side=async()=> (await query('SELECT * FROM business_ein_successor_indexes ORDER BY business_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,expectedKeyProof:expected,batchSize:2,...opts});
 const insert=r=>testOnly.insertMissing(pool,r,{env,expectedKeyProof:expected});
 const seed=async(id,user,value,{keys=env,plain=null,bind=id,active=true,deleted=false,legacyOnly=false}={})=>{
  const cols=legacyOnly?{ein_encrypted:null,ein_blind_index:null,ein_last4:null}:encryptEin(bind,value,keys);
  await query(`INSERT INTO businesses(id,user_id,business_name,ein,ein_encrypted,ein_blind_index,ein_last4,is_active,deleted_at,business_mode,business_kind)
    VALUES($1,$2,'Fixture',$3,$4,$5,$6,$7,CASE WHEN $8::bool THEN NOW() ELSE NULL END,'service','service')`,
   [id,user,plain,cols.ein_encrypted,cols.ein_blind_index,cols.ein_last4,active,deleted]);
 };
 beforeEach(async()=>{
  resetMocks();
  if(native){
   const {Pool}=jest.requireActual('pg');
   const real=new Pool({host:socket,port:55487,user:'fixture',database:'ein_successor_fixture',max:4,statement_timeout:10000,lock_timeout:5000});
   pool=real;query=(q,args)=>real.query(q,args);db={exec:q=>real.query(q),close:()=>real.end()};
   await db.exec('DROP TABLE IF EXISTS public.business_ein_successor_indexes,public.food_restaurants,public.businesses,public.users CASCADE');
  }else{
   const {PGlite}=require(pg);db=new PGlite();query=async(q,args)=>{const r=await db.query(q,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
   pool={connect:async()=>({query,release(){}})};
  }
  await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
   CREATE TABLE businesses(id SERIAL PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,business_name text NOT NULL,
    ein text,ein_encrypted text,ein_blind_index text,ein_last4 text,is_active bool,is_primary bool DEFAULT FALSE,deleted_at timestamp,
    business_type text,industry_category text,business_mode text,business_kind text,setup_status text,timezone text,currency_code text,
    published_at timestamptz,profile_version int,description text,website text,phone text,address_city text,address_state text,address_country text,
    is_listed bool,tax_rate numeric,logo_url text,created_at timestamptz DEFAULT NOW(),active_template text);
   CREATE INDEX idx_businesses_ein_blind_index ON businesses(ein_blind_index) WHERE ein_blind_index IS NOT NULL;
   CREATE TABLE food_restaurants(id int,business_id int,status text,discovery_status text,accepts_online_orders bool,is_accepting_orders_now bool);`);
  await query('INSERT INTO users VALUES($1),($2)',[owner,other]);
  await seed(-1,owner,null);
  await seed(0,owner,ein);
  await seed(1,other,ein,{active:false,deleted:true,plain:ein});
  const before=await source();await db.exec(read(migration));await db.exec(read(migration));
  expect(await source()).toEqual(before);expect(await side()).toEqual([]);
  mockQuery.mockImplementation(query);
 });
 afterEach(async()=>{if(db)await db.close();});
 test('signed SERIAL keyset, absent no candidate, duplicate HMAC allowed, retained deleted counted and no source changed',async()=>{
  const before=await source();
  expect(await proof()).toMatchObject({ready:false,currentRootComplete:true,successorCoverageComplete:false,censusComplete:true,guardReady:true,
   historicalOwnerAAD:false,counts:{all:'3',absent:'1',deletedSeen:'1',inactiveSeen:'1',legacyPresent:'1',missingSuccessor:'2'}});
  expect(await insert(await row(-1))).toMatchObject({blocked:1});
  expect(await insert(await row(0))).toMatchObject({inserted:1});expect(await insert(await row(1))).toMatchObject({inserted:1});
  const s=await side();expect(s[0].ein_blind_index).toBe(s[1].ein_blind_index);expect(s[0].ein_blind_index).not.toBe(before[1].ein_blind_index);
  expect(await source()).toEqual(before);
  const r=await proof();expect(r).toMatchObject({ready:false,writerCoverageComplete:false,currentRootComplete:true,successorCoverageComplete:true,counts:{successorVerified:'2'}});
  const json=JSON.stringify(r);for(const secret of [old,kek,next,owner,other,ein,before[1].ein_encrypted,before[1].ein_blind_index,s[0].ein_blind_index])expect(json).not.toContain(secret);
  expect(await proof({batchSize:1,maxBatches:1})).toMatchObject({censusComplete:false,currentRootComplete:false});
 });
 test('actual owner business list unchanged with sidecar installed; no other-owner EIN or candidate hash',async()=>{
  await insert(await row(0));await insert(await row(1));
  const r={json:jest.fn()},next=jest.fn();
  await controller.listBusinesses({user:{id:owner}},r,next);
  expect(next).not.toHaveBeenCalled();
  const data=r.json.mock.calls[0][0].businesses;
  expect(data.map(x=>x.id).sort((a,b)=>a-b)).toEqual([-1,0]);expect(data.find(x=>x.id===0)).toMatchObject({ein_last4:'1234',ein_on_file:true});
  expect(JSON.stringify(data)).not.toMatch(/ein_encrypted|ein_blind_index|successor|HT-FIXTURE/);
  expect(mockQuery.mock.calls.every(([q])=>!q.includes('business_ein_successor_indexes'))).toBe(true);
 });
 test('legacy-only, blank, wrong business AAD, invalid last4, mismatching retained source and stale nonnull index fail closed',async()=>{
  await seed(2,owner,ein,{plain:ein,legacyOnly:true});await seed(3,owner,null,{plain:' ',legacyOnly:true});
  await seed(4,owner,ein,{bind:0});await seed(5,owner,ein);
  await query("UPDATE businesses SET ein_last4='0000' WHERE id=5");
  await seed(6,owner,ein,{plain:ein2});await seed(7,owner,ein,{keys:{...env,OXSTEED_BLIND_INDEX_KEY:'94'.repeat(32)}});
  const historic={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'einoldfixture'}))};
  await seed(8,owner,ein,{keys:historic});
  const before=await source(),r=await proof();
  expect(r).toMatchObject({currentRootComplete:false,counts:{legacyOnly:'1',legacyBlank:'1',ciphertextInvalid:'1',last4Mismatch:'1',legacyMismatch:'1',legacyRootMismatch:'1',nonCurrentCiphertext:'1'}});
  for(let id=2;id<=8;id++)expect(await insert(await row(id))).toMatchObject({blocked:1});
  expect(await source()).toEqual(before);expect(await side()).toEqual([]);
 });
 test('owner transfer, exact stale CAS and lifecycle changes invalidate; delete cascades without key',async()=>{
  const snap=await row(0);await query('UPDATE businesses SET user_id=$1 WHERE id=0',[other]);
  expect(await insert(snap)).toEqual({inserted:0,concurrent:1,blocked:0});
  await insert(await row(0));await insert(await row(1));
  expect((await side())[0].owner_user_id).toBe(other);
  await query('UPDATE businesses SET is_active=FALSE WHERE id=0');
  expect((await side()).map(x=>x.business_id)).not.toContain(0);
  await insert(await row(0));
  const cols=encryptEin(0,ein2,env);
  await query('UPDATE businesses SET ein=NULL,ein_encrypted=$1,ein_blind_index=$2,ein_last4=$3 WHERE id=0',[cols.ein_encrypted,cols.ein_blind_index,cols.ein_last4]);
  expect((await side()).map(x=>x.business_id)).not.toContain(0);
  await query('DELETE FROM users WHERE id=$1',[other]);
  expect(await side()).toEqual([]);expect((await source()).map(x=>x.id)).toEqual([-1]);
 });
 test('candidate wrong owner, unknown generation, insert failure, schema drift refuse without source mutation',async()=>{
  await expect(query("INSERT INTO business_ein_successor_indexes VALUES(0,$1,'bi-unknown-fixture',repeat('a',64))",[other])).rejects.toMatchObject({code:'23514'});
  await query("INSERT INTO business_ein_successor_indexes VALUES(0,$1,'bi-unknown-fixture',repeat('a',64))",[owner]);
  const before=await source(),prior=await side();
  expect(await insert(await row(0))).toMatchObject({blocked:1});expect(await side()).toEqual(prior);
  expect((await proof()).counts.successorGenerationMismatch).toBe('1');
  await query('DELETE FROM business_ein_successor_indexes');
  await db.exec('ALTER TABLE business_ein_successor_indexes ADD CHECK(business_id<>0)');
  expect(await insert(await row(0))).toMatchObject({blocked:1});expect(await side()).toEqual([]);
  expect(await source()).toEqual(before);
  await db.exec('ALTER TABLE businesses DISABLE TRIGGER trg_business_ein_successor_invalidate');
  expect(await proof()).toMatchObject({guardReady:false,currentRootComplete:false});
 });
 test('ownerless retained tax ID blocks, and restricted legacy source role invalidates without candidate permissions',async()=>{
  await insert(await row(0));
  // Simulate a historical drift fixture only; the additive migration
  // never changes original owner NOT NULL or FK constraints.
  await db.exec('ALTER TABLE businesses ALTER COLUMN user_id DROP NOT NULL');
  await query('UPDATE businesses SET user_id=NULL WHERE id=1');
  expect((await proof()).counts.ownerUnavailable).toBe('1');expect(await insert(await row(1))).toMatchObject({blocked:1});
  const role='fixture_ein_legacy_'+require('node:crypto').randomBytes(4).toString('hex');
  await db.exec(`CREATE ROLE ${role}; GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT(id,ein),UPDATE(ein) ON businesses TO ${role}`);
  const client=await pool.connect();
  try{
    await client.query(`SET ROLE ${role}`);
    await expect(client.query('SELECT * FROM business_ein_successor_indexes')).rejects.toMatchObject({code:'42501'});
    await client.query("UPDATE businesses SET ein='legacy-value' WHERE id=0");
    await expect(client.query('SELECT * FROM business_ein_successor_indexes')).rejects.toMatchObject({code:'42501'});
  }finally{await client.query('RESET ROLE');client.release();}
  expect(await side()).toEqual([]);expect((await proof()).currentRootComplete).toBe(false);
 });
 (native?test:test.skip)('native separate connections race candidate CAS/owner transfer safely',async()=>{
  const first=await row(0);
  const outcomes=await Promise.all([insert(first),insert(first)]);
  expect(outcomes.reduce((n,r)=>n+r.inserted,0)).toBe(1);expect(outcomes.reduce((n,r)=>n+r.concurrent,0)).toBe(1);
  const second=await row(1);
  await Promise.all([insert(second),query('UPDATE businesses SET user_id=$1 WHERE id=1',[owner])]);
  expect((await side()).map(x=>x.business_id)).not.toContain(1);
 });
});

'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup'); const mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('node-fetch',()=>jest.fn());
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const {sendNotification}=require('../services/notificationService');
const controller=require('../controllers/verificationController');
const activation=require('../security/backgroundCandidateSuccessorActivation');
const {verifyBackgroundCandidateSuccessor,applyBackgroundCandidateSuccessor,testOnly}=require('../security/backgroundCandidateSuccessor');
const {encodeField,FIELDS,CANDIDATE,insertBackgroundCheck,legacyIntegrity}=require('../security/backgroundCheckIdentity');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const old='81'.repeat(32),kek='82'.repeat(32),next='83'.repeat(32),current='84'.repeat(32);
const env=Object.freeze({ENCRYPTION_KEY:old,OXSTEED_KEK:kek,OXSTEED_BLIND_INDEX_KEY:current,
 OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'bgfixture'})),
 OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-bg-fixture-2'});
const expected=testOnly.createSyntheticProof(env);
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const cand='Candidate-FIX/A',otherCand='candidate-fix/a',secret='synthetic-checkr-signature';
const migration='20261227053600_background_candidate_successor_indexes.sql';
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
test('source gates hard OFF before DB, continuity required',async()=>{
 const pool={connect:jest.fn()};
 expect(Object.values(activation).every(x=>x===false)).toBe(true);
 await expect(verifyBackgroundCandidateSuccessor(pool,{env,expectedKeyProof:expected})).rejects.toMatchObject({code:'background_candidate_successor_proof_inactive'});
 expect(()=>applyBackgroundCandidateSuccessor()).toThrow();
 await expect(testOnly.prove(pool,{env,expectedKeyProof:{...expected,candidateProbe:'0'.repeat(64)}})).rejects.toMatchObject({code:'background_candidate_successor_key_continuity_required'});
 expect(pool.connect).not.toHaveBeenCalled();
});
const pg=process.env.PGLITE_MODULE,socket=process.env.BG_SUCCESSOR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-bg-successor-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private background fixture socket required');
(pg||native?describe:describe.skip)('actual isolated source, candidate uniqueness, status and webhook',()=>{
 let db,query,pool,priorEnv;
 const row=async id=>(await query('SELECT '+testOnly.selectColumns+' FROM public.background_checks b LEFT JOIN public.background_candidate_successor_indexes s ON s.background_check_id=b.id WHERE b.id=$1',[id])).rows[0];
 const source=async()=> (await query('SELECT * FROM background_checks ORDER BY id')).rows;
 const side=async()=> (await query('SELECT * FROM background_candidate_successor_indexes ORDER BY background_check_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,expectedKeyProof:expected,batchSize:2,...opts});
 const insert=r=>testOnly.insertMissing(pool,r,{env,expectedKeyProof:expected});
 async function seed(id,user,value,{keys=env,plain=value,bind=id,unclassified=false}={}){
  const cols=unclassified?{checkr_candidate_id_encrypted:null,checkr_candidate_id_blind_index:null,checkr_candidate_id_present:null}:encodeField(bind,CANDIDATE,value,keys);
  await query('INSERT INTO background_checks(id,user_id,checkr_candidate_id,checkr_candidate_id_encrypted,checkr_candidate_id_blind_index,checkr_candidate_id_present,checkr_invitation_id_present,checkr_report_id_present) VALUES($1,$2,$3,$4,$5,$6,FALSE,FALSE)',
   [id,user,plain,cols.checkr_candidate_id_encrypted,cols.checkr_candidate_id_blind_index,cols.checkr_candidate_id_present]);
 }
 function webhook(id,candidateId,createdAt,reportId='Report-FIX'){
  const body=Buffer.from(JSON.stringify({id,created_at:createdAt,type:'report.completed',data:{object:{id:reportId,candidate_id:candidateId,adjudication:'clear'}}}));
  return {body,headers:{'x-checkr-signature':crypto.createHmac('sha256',secret).update(body).digest('hex')}};
 }
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();priorEnv=process.env;process.env={...priorEnv,...env,CHECKR_WEBHOOK_SECRET:secret};
  if(native){
   const {Pool}=jest.requireActual('pg');const real=new Pool({host:socket,port:55489,user:'fixture',database:'bg_successor_fixture',max:4,statement_timeout:10000,lock_timeout:5000});
   pool=real;query=(q,args)=>real.query(q,args);db={exec:q=>real.query(q),close:()=>real.end()};
   await db.exec('DROP TABLE IF EXISTS public.background_candidate_successor_indexes,public.background_checks,public.helper_profiles,public.badges,public.identity_verifications,public.webhook_event_receipts,public.users CASCADE');
  }else{const {PGlite}=require(pg);db=new PGlite();query=async(q,args)=>{const r=await db.query(q,args);return {...r,rowCount:r.affectedRows??r.rows.length};};pool={connect:async()=>({query,release(){}})};}
  await db.exec("CREATE TABLE users(id UUID PRIMARY KEY,preferred_language text DEFAULT 'en',background_check_status text,background_check_passed bool,background_check_passed_at timestamptz,background_check_expiry timestamptz); CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,is_background_checked bool);");
  await db.exec(read('011_phase3_create_background_checks.sql'));await db.exec(read('20261227025503_background_check_provider_id_encryption.sql'));
  await db.exec("ALTER TABLE background_checks ADD COLUMN last_report_event_created_at timestamptz; CREATE TABLE webhook_event_receipts(id serial PRIMARY KEY,provider text,event_id text,event_type text,object_type text,object_id text,event_created bigint,status text,processed_at timestamptz,last_seen_at timestamptz,UNIQUE(provider,event_id));");
  await query('INSERT INTO users(id) VALUES($1),($2)',[owner,other]);await query('INSERT INTO helper_profiles VALUES($1,FALSE),($2,FALSE)',[owner,other]);
  await seed(-1,null,null);await seed(0,owner,cand);await seed(1,other,otherCand);await seed(2,owner,'');
  const before=await source();await db.exec(read(migration));await db.exec(read(migration));expect(await source()).toEqual(before);
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
 });
 afterEach(async()=>{process.env=priorEnv;if(db)await db.close();});
 test('full signed keyset, exact case-sensitive empty-v-null, global uniqueness, no source mutation',async()=>{
  const before=await source();expect(await proof()).toMatchObject({ready:false,currentRootComplete:true,successorCoverageComplete:false,censusComplete:true,guardReady:true,counts:{all:'4',absent:'1',missingSuccessor:'3'}});
  expect(await insert(await row(-1))).toMatchObject({blocked:1});
  for(let id=0;id<=2;id++)expect(await insert(await row(id))).toMatchObject({inserted:1});
  const data=await side();expect(new Set(data.map(x=>x.checkr_candidate_id_blind_index)).size).toBe(3);
  expect(data[0].checkr_candidate_id_blind_index).not.toBe(before[1].checkr_candidate_id_blind_index);
  await expect(seed(3,other,cand)).rejects.toMatchObject({code:'23505'});
  await expect(query('UPDATE background_candidate_successor_indexes SET checkr_candidate_id_blind_index=$1 WHERE background_check_id=1',[data[0].checkr_candidate_id_blind_index])).rejects.toMatchObject({code:'23505'});
  expect(await source()).toEqual(before);
  expect(await proof()).toMatchObject({ready:false,writerCoverageComplete:false,currentRootComplete:true,successorCoverageComplete:true});
  expect(await proof({batchSize:1,maxBatches:1})).toMatchObject({censusComplete:false,currentRootComplete:false});
  const json=JSON.stringify(await proof());for(const value of [old,kek,next,current,owner,cand,data[0].checkr_candidate_id_blind_index,before[1].checkr_candidate_id_encrypted])expect(json).not.toContain(value);
 });
 test('unknown root, ownerless, legacy-only, current DEK mismatch and wrong field/row fail closed',async()=>{
  await seed(3,owner,'legacy-only',{unclassified:true});
  await seed(4,owner,'wrong-row',{bind:99});
  await seed(5,owner,'different-cipher',{plain:'different-plain'});
  await seed(6,owner,'stale-root',{keys:{...env,OXSTEED_BLIND_INDEX_KEY:'85'.repeat(32)}});
  await seed(7,null,'ownerless');
  const historic={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'oldbgfixture'}))};
  await seed(8,owner,'retired-dek',{keys:historic});
  expect(await proof()).toMatchObject({currentRootComplete:false,counts:{unclassified:'1',ciphertextInvalid:'1',legacyMismatch:'1',legacyRootMismatch:'1',ownerUnavailable:'1',nonCurrentCiphertext:'1'}});
  for(let id=3;id<=8;id++)expect(await insert(await row(id))).toMatchObject({blocked:1});
  expect(await side()).toEqual([]);
 });
 test('actual signed webhook, receipt retry, watermark and owner status projection unchanged',async()=>{
  await insert(await row(0));await insert(await row(1));const before=await side();
  const now=new Date();
  let res={json:jest.fn()},nextFn=jest.fn();
  await controller.checkrWebhook(webhook('event1',cand,now),res,nextFn);
  expect(nextFn).not.toHaveBeenCalled();expect(res.json).toHaveBeenCalledWith({received:true});
  expect((await query('SELECT user_id,status,result FROM background_checks WHERE id=0')).rows[0]).toMatchObject({user_id:owner,status:'complete',result:'clear'});
  expect((await query('SELECT status FROM background_checks WHERE id=1')).rows[0].status).toBe('pending');
  expect(await side()).toEqual(before);expect(sendNotification).toHaveBeenCalledTimes(1);
  res={json:jest.fn()};await controller.checkrWebhook(webhook('event1',cand,now),res,nextFn);expect(res.json).toHaveBeenCalledWith({received:true,duplicate:true});
  await controller.checkrWebhook(webhook('event-old',cand,new Date(now.getTime()-1000),'Report-old'),res,nextFn);
  expect(sendNotification).toHaveBeenCalledTimes(1);
  const status={json:jest.fn()};await controller.getBackgroundCheckStatus({user:{id:owner}},status,nextFn);
  expect(nextFn).not.toHaveBeenCalled();expect(JSON.stringify(status.json.mock.calls)).not.toMatch(/checkr_|successor|Candidate/);
  const originalIndex=(await row(0)).checkr_candidate_id_blind_index;
  await query("UPDATE background_checks SET checkr_candidate_id_blind_index=repeat('e',64) WHERE id=0");
  nextFn=jest.fn();await controller.checkrWebhook(webhook('event-failed',cand,new Date(now.getTime()+1000)),res,nextFn);
  expect(nextFn).toHaveBeenCalled();expect((await query("SELECT id FROM webhook_event_receipts WHERE event_id='event-failed'")).rows).toEqual([]);
  expect((await side()).map(x=>x.background_check_id)).toEqual([1]);
  // Fixture-only exact restoration, not an owner repair/reindex action.
  await query('UPDATE background_checks SET checkr_candidate_id_blind_index=$1 WHERE id=0',[originalIndex]);
  nextFn=jest.fn();await controller.checkrWebhook(webhook('event-failed',cand,new Date(now.getTime()+1000)),res,nextFn);
  expect(nextFn).not.toHaveBeenCalled();expect((await query("SELECT status FROM webhook_event_receipts WHERE event_id='event-failed'")).rows[0].status).toBe('processed');
  expect(sendNotification).toHaveBeenCalledTimes(2);
  // Critical existing active legacy dependency: simply replacing the old
  // root fails webhook integrity even with strict read disabled.
  process.env.OXSTEED_BLIND_INDEX_KEY='86'.repeat(32);
  nextFn=jest.fn();await controller.checkrWebhook(webhook('event-new-root',cand,new Date(now.getTime()+2000)),res,nextFn);
  expect(nextFn).toHaveBeenCalled();expect((await query("SELECT id FROM webhook_event_receipts WHERE event_id='event-new-root'")).rows).toEqual([]);

 });
 test('actual source-only insertion and stale CAS, owner transfer, erasure cascade, independent report updates',async()=>{
  const snap=await row(0);await query('UPDATE background_checks SET user_id=$1 WHERE id=0',[other]);
  expect(await insert(snap)).toEqual({inserted:0,concurrent:1,blocked:0});
  await insert(await row(0));await insert(await row(1));
  await query("UPDATE background_checks SET status='suspended' WHERE id=0");expect((await side()).length).toBe(2);
  await query('DELETE FROM users WHERE id=$1',[other]);expect(await side()).toEqual([]);
  await query("SELECT setval(pg_get_serial_sequence('public.background_checks','id'),10)");
  await insertBackgroundCheck({query},{userId:owner,candidateId:'Fresh-provider-fixture',invitationId:'Invite-fixture'},env);
  const fresh=(await source()).find(r=>r.id===11);expect(legacyIntegrity(fresh,CANDIDATE,env)).toBe('Fresh-provider-fixture');expect(await side()).toEqual([]);
 });
 test('sidecar conflict, guard drift, restricted old writer and rollback',async()=>{
  await expect(query("INSERT INTO background_candidate_successor_indexes VALUES(0,$1,'bi-unknown',repeat('a',64))",[other])).rejects.toMatchObject({code:'23514'});
  await insert(await row(0));
  await query('UPDATE background_candidate_successor_indexes SET generation_id=\'bi-unknown\' WHERE background_check_id=0');
  expect((await proof()).counts.successorGenerationMismatch).toBe('1');
  const before=await source();await db.exec('ALTER TABLE background_candidate_successor_indexes ADD CHECK(background_check_id<>1)');
  expect(await insert(await row(1))).toMatchObject({blocked:1});expect(await source()).toEqual(before);
  const role='fixture_bg_legacy_'+crypto.randomBytes(4).toString('hex');
  await db.exec('CREATE ROLE '+role+'; GRANT USAGE ON SCHEMA public TO '+role+'; GRANT SELECT(id,checkr_candidate_id),UPDATE(checkr_candidate_id) ON background_checks TO '+role);
  const client=await pool.connect();try{
   await client.query('SET ROLE '+role);
   await expect(client.query('SELECT * FROM background_candidate_successor_indexes')).rejects.toMatchObject({code:'42501'});
   await client.query("UPDATE background_checks SET checkr_candidate_id='legacy-writer' WHERE id=0");
  }finally{await client.query('RESET ROLE');client.release();}
  expect(await side()).toEqual([]);
  await db.exec('ALTER TABLE background_checks DISABLE TRIGGER trg_background_candidate_successor_invalidate');
  expect(await proof()).toMatchObject({guardReady:false,currentRootComplete:false});
 });
 (native?test:test.skip)('native separate connections CAS races, owner changes invalidate',async()=>{
  const snap=await row(0),results=await Promise.all([insert(snap),insert(snap)]);
  expect(results.reduce((n,r)=>n+r.inserted,0)).toBe(1);expect(results.reduce((n,r)=>n+r.concurrent,0)).toBe(1);
  const second=await row(1);await Promise.all([insert(second),query('UPDATE background_checks SET user_id=$1 WHERE id=1',[owner])]);
  expect((await side()).map(x=>x.background_check_id)).not.toContain(1);
 });
});

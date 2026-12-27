'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup');
const activation=require('../security/bookingUpdateEmailSuccessorActivation');
const {verifyBookingUpdateEmailSuccessor,applyBookingUpdateEmailSuccessor,testOnly}=require('../security/bookingUpdateEmailSuccessor');
const {encryptBookingUpdateEmail,decryptBookingUpdateEmail}=require('../security/contactFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {issueBearerToken}=require('../security/bearerTokens');
const ctrl=require('../controllers/bookingRecipientController');
const {sendEmail}=require('../utils/email');
const old='81'.repeat(32),kek='82'.repeat(32),next='83'.repeat(32);
const env=Object.freeze({ENCRYPTION_KEY:old,OXSTEED_KEK:kek,
 OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'bookingfixture'})),
 OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-booking-fixture-2'});
const expected=testOnly.createSyntheticProof(env);
const ids=Array.from({length:14},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
const [a,b,c,d,e,f,g,booking1,booking2,recipient,site,booker,stranger,deliveryId]=ids;
const email='scope@example.invalid',otherEmail='other@example.invalid';
const migration='20261227052200_booking_update_email_successor_indexes.sql';
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});

test('owner proof/apply and writer/read gates OFF; no DB work or candidate activation from key presence',async()=>{
 const pool={connect:jest.fn()};
 expect(activation).toEqual({ownerProofEnabled:false,ownerApplyEnabled:false,dualWriteEnabled:false,successorReadsEnabled:false,writerCoverageComplete:false});
 await expect(verifyBookingUpdateEmailSuccessor(pool,{env,expectedKeyProof:expected})).rejects.toMatchObject({code:'booking_successor_proof_inactive'});
 expect(()=>applyBookingUpdateEmailSuccessor(pool,{env,expectedKeyProof:expected})).toThrow(expect.objectContaining({code:'booking_successor_apply_inactive'}));
 expect(pool.connect).not.toHaveBeenCalled();expect(Object.isFrozen(activation)).toBe(true);
 expect(()=>testOnly.createSyntheticProof(process.env)).toThrow();
});
test('explicit wrapped current contact DEK and independently expected fixed probes are mandatory',async()=>{
 const pool={connect:jest.fn()};
 expect(()=>testOnly.createSyntheticProof({ENCRYPTION_KEY:old,OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-booking-fixture-2'})).toThrow();
 await expect(testOnly.prove(pool,{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}})).rejects.toMatchObject({code:'booking_successor_key_continuity_required'});
 await expect(testOnly.prove(pool,{env,expectedKeyProof:expected,maxBatches:201})).rejects.toMatchObject({code:'booking_successor_bounds_invalid'});
 expect(pool.connect).not.toHaveBeenCalled();
});
test('only booking subscription sidecar added; no delivery evidence, canonical schema or old constraint edits',()=>{
 const sql=read(migration);
 expect(sql).toContain('ON DELETE CASCADE');expect(sql).toContain('booking_id,link_kind,generation_id,email_blind_index');
 expect(sql).not.toMatch(/ALTER TABLE public\.booking_link_update_emails|DROP TABLE|DROP COLUMN|ALTER TABLE.*booking_link_deliveries/);
 expect(sql).toContain('SECURITY DEFINER');expect(sql).toContain('AFTER UPDATE ON public.booking_link_update_emails');
});

const pg=process.env.PGLITE_MODULE,socket=process.env.BOOKING_SUCCESSOR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-booking-successor-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&
 fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw new Error('Explicit private booking fixture socket required');
(pg||native?describe:describe.skip)('real scoped update-email migration, proof and legacy entrypoints in disposable SQL',()=>{
 let db,pool,query,prior,tokens;
 const selectRow=async id=>(await query(`SELECT ${testOnly.selectColumns} FROM public.booking_link_update_emails u
    LEFT JOIN public.booking_update_email_successor_indexes s ON s.update_email_id=u.id WHERE u.id=$1`,[id])).rows[0];
 const source=async()=> (await query('SELECT * FROM booking_link_update_emails ORDER BY id')).rows;
 const side=async()=> (await query('SELECT * FROM booking_update_email_successor_indexes ORDER BY update_email_id')).rows;
 const delivery=async()=> (await query('SELECT * FROM booking_link_deliveries')).rows;
 const proof=(options={})=>testOnly.prove(pool,{env,expectedKeyProof:expected,batchSize:2,...options});
 const insert=row=>testOnly.insertMissing(pool,row,{env,expectedKeyProof:expected});
 const seed=async(id,booking,kind,value,{keys=env,plain=null,cipherBooking=booking,legacyOnly=false}={})=>{
  const cols=legacyOnly?{email_encrypted:null,email_blind_index:null}:encryptBookingUpdateEmail(cipherBooking,value,keys);
  await query(`INSERT INTO booking_link_update_emails(id,booking_id,link_kind,email,email_encrypted,email_blind_index,created_at,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,clock_timestamp(),clock_timestamp())`,[id,booking,kind,plain,cols.email_encrypted,cols.email_blind_index]);
 };
 const tokenCall=async(method,token,email)=>{const r=res();await ctrl[method]({params:{token},body:{email}},r);return r;};
 const accountCall=async(method,bookingId,userId,email)=>{const r=res();await ctrl[method]({params:{bookingId},user:{id:userId},body:{email}},r);return r;};
 beforeEach(async()=>{
  resetMocks();sendEmail.mockClear();
  prior=Object.fromEntries([...Object.keys(env),'OXSTEED_BLIND_INDEX_KEY'].map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);delete process.env.OXSTEED_BLIND_INDEX_KEY;
  if(native){
   const {Pool}=jest.requireActual('pg');
   const real=new Pool({host:socket,port:55486,user:'fixture',database:'booking_successor_fixture',max:4,statement_timeout:10000,lock_timeout:5000});
   db={exec:q=>real.query(q),close:()=>real.end()};pool=real;query=(q,args)=>real.query(q,args);
   await db.exec('DROP TABLE IF EXISTS public.booking_update_email_successor_indexes,public.booking_link_update_emails,public.booking_link_deliveries,public.booking_sponsorships,public.booking_requests CASCADE');
  }else{
   const {PGlite}=require(pg);db=new PGlite();query=async(q,args)=>{const r=await db.query(q,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
   pool={connect:async()=>({query,release(){}})};
  }
  await db.exec(`CREATE TABLE booking_requests(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,recipient_user_id uuid,site_contact_user_id uuid,
    recipient_token text,status_token text,status_token_expires_at timestamptz,status_token_revoked_at timestamptz);
    CREATE TABLE booking_link_deliveries(id uuid PRIMARY KEY,booking_id uuid REFERENCES booking_requests(id) ON DELETE CASCADE,link_kind text,
      token text,revoked_at timestamptz,delivered_to_email_blind_index text,delivered_to_user_id uuid);
    CREATE TABLE booking_sponsorships(id uuid PRIMARY KEY,booking_id uuid,invite_token text,sponsor_user_id uuid,status text);
    CREATE TABLE booking_link_update_emails(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),booking_id uuid NOT NULL REFERENCES booking_requests(id) ON DELETE CASCADE,
      link_kind varchar(20) NOT NULL CHECK(link_kind IN ('recipient','site_contact')),email varchar(320),email_encrypted text,
      email_blind_index text CHECK(email_blind_index IS NULL OR email_blind_index ~ '^[a-f0-9]{64}$'),
      created_at timestamptz NOT NULL DEFAULT NOW(),updated_at timestamptz NOT NULL DEFAULT NOW(),UNIQUE(booking_id,link_kind,email));
    CREATE UNIQUE INDEX idx_booking_link_update_emails_blind ON booking_link_update_emails(booking_id,link_kind,email_blind_index) WHERE email_blind_index IS NOT NULL;`);
  tokens={recipient:issueBearerToken(),site:issueBearerToken(),recipient2:issueBearerToken(),site2:issueBearerToken(),alternate:issueBearerToken()};
  for(const [bid,r,s] of [[booking1,tokens.recipient,tokens.site],[booking2,tokens.recipient2,tokens.site2]])await query(
   "INSERT INTO booking_requests(id,customer_id,recipient_user_id,site_contact_user_id,recipient_token,status_token,status_token_expires_at) VALUES($1,$2,$3,$4,$5,$6,NOW()+interval '1 hour')",
   [bid,booker,recipient,site,r.stored,s.stored]);
  // Frozen delivery HMAC-only fixture deliberately has an unreconstructible
  // value; no candidate code may inspect or change it.
  await query("INSERT INTO booking_link_deliveries(id,booking_id,link_kind,token,delivered_to_email_blind_index,delivered_to_user_id) VALUES($1,$2,'recipient',$3,$4,$5)",
    [deliveryId,booking1,tokens.alternate.stored,'a'.repeat(64),recipient]);
  await seed(a,booking1,'recipient',email);
  await seed(b,booking1,'site_contact',email);
  await seed(c,booking2,'recipient',email);
  await seed(d,booking1,'recipient',otherEmail,{plain:otherEmail});
  const before=await source(),evidence=await delivery();
  await db.exec(read(migration));await db.exec(read(migration));
  expect(await source()).toEqual(before);expect(await delivery()).toEqual(evidence);expect(await side()).toEqual([]);
  mockQuery.mockImplementation(query);
 });
 afterEach(async()=>{
  expect(sendEmail).not.toHaveBeenCalled();
  for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(db)await db.close();
 });

 test('complete booked-id AAD/current-root proof, same address across different booking/kinds remains legal',async()=>{
  const before=await source(),evidence=await delivery();
  let report=await proof();
  expect(report).toMatchObject({ready:false,writerCoverageComplete:false,guardReady:true,censusComplete:true,currentRootComplete:true,
   successorCoverageComplete:false,sourceAssurance:'booking-id-aad-plus-exact-db-scope',historicalSubscriptionRoleAAD:false,
   counts:{all:'4',currentRootVerified:'4',legacyPlaintextPresent:'1',missingSuccessor:'4',authenticatedScopeConflictGroups:'0'}});
  for(const id of [a,b,c,d])expect(await insert(await selectRow(id))).toEqual({inserted:1,concurrent:0,blocked:0});
  const rows=await side();
  expect(rows[0].email_blind_index).toBe(rows[1].email_blind_index);expect(rows[1].email_blind_index).toBe(rows[2].email_blind_index);
  expect(rows[0].email_blind_index).not.toBe(before[0].email_blind_index);
  expect(await source()).toEqual(before);expect(await delivery()).toEqual(evidence);
  report=await proof();expect(report).toMatchObject({ready:false,currentRootComplete:true,successorCoverageComplete:true,counts:{successorVerified:'4'}});
  const json=JSON.stringify(report);
  for(const secret of [old,kek,next,email,otherEmail,before[0].email_encrypted,before[0].email_blind_index,rows[0].email_blind_index,a,booking1,tokens.alternate.stored])expect(json).not.toContain(secret);
  expect(await proof({batchSize:1,maxBatches:1})).toMatchObject({censusComplete:false,currentRootComplete:false,successorCoverageComplete:false});
 });
 test('actual legacy token/account register dedupes exact scope, unsubscribe removes only authorized booking/kind including plaintext fallback',async()=>{
  for(const id of [a,b,c,d])await insert(await selectRow(id));
  const before=await side(),evidence=await delivery();
  const duplicate=await tokenCall('registerUpdateEmail',tokens.recipient.token,'SCOPE@example.invalid');
  expect(duplicate.json).toHaveBeenCalledWith({success:true,data:{email,kind:'recipient'}});
  expect(await source()).toHaveLength(4);expect(await side()).toEqual(before);
  const account=await accountCall('registerAccountUpdateEmail',booking2,site,email);
  expect(account.json).toHaveBeenCalledWith({success:true,data:{email,kind:'site_contact'}});
  expect(await source()).toHaveLength(5);expect(await side()).toHaveLength(4); // source-off writer unchanged
  const denied=await accountCall('removeAccountUpdateEmail',booking1,stranger,email);expect(denied.status).toHaveBeenCalledWith(403);
  const deniedBooker=await accountCall('removeAccountUpdateEmail',booking1,booker,email);expect(deniedBooker.status).toHaveBeenCalledWith(403);
  const removed=await tokenCall('removeUpdateEmail',tokens.recipient.token,'Scope@example.invalid');
  expect(removed.json).toHaveBeenCalledWith({success:true,data:{removed:true}});
  expect((await side()).map(r=>r.update_email_id)).not.toContain(a);
  expect((await side()).map(r=>r.update_email_id)).toEqual([b,c,d]);
  const removedSite=await accountCall('removeAccountUpdateEmail',booking1,site,email);
  expect(removedSite.json).toHaveBeenCalledWith({success:true,data:{removed:true}});
  expect((await side()).map(r=>r.update_email_id)).toEqual([c,d]);
  await seed(e,booking1,'recipient','fallback@example.invalid',{plain:'fallback@example.invalid',legacyOnly:true});
  const fallback=await tokenCall('removeUpdateEmail',tokens.recipient.token,'fallback@example.invalid');
  expect(fallback.json).toHaveBeenCalledWith({success:true,data:{removed:true}});
  expect((await source()).map(r=>r.id)).not.toContain(e);
  // Alternate credential stays booking/role scoped, and a revoked link
  // cannot unsubscribe. No new candidate/evidence query in product route.
  await tokenCall('removeUpdateEmail',tokens.alternate.token,otherEmail);
  expect((await side()).map(r=>r.update_email_id)).toEqual([c]);
  await query('UPDATE booking_link_deliveries SET revoked_at=NOW() WHERE id=$1',[deliveryId]);
  const revoked=await tokenCall('removeUpdateEmail',tokens.alternate.token,email);expect(revoked.status).toHaveBeenCalledWith(404);
  expect((await side()).map(r=>r.update_email_id)).toEqual([c]);
  expect((await delivery())[0].delivered_to_email_blind_index).toBe(evidence[0].delivered_to_email_blind_index);
  expect(mockQuery.mock.calls.every(([q])=>!q.includes('booking_update_email_successor_indexes'))).toBe(true);
 });
 test('historical authenticated scope collision under stale old root blocks candidate, no dedupe/merge or evidence rewrite',async()=>{
  await seed(e,booking1,'recipient',email,{keys:{...env,OXSTEED_BLIND_INDEX_KEY:'84'.repeat(32)}});
  const before=await source(),evidence=await delivery();
  const report=await proof();
  expect(report).toMatchObject({ready:false,currentRootComplete:false,successorCoverageComplete:false,
   counts:{legacyRootMismatch:'1',authenticatedScopeConflictGroups:'1',authenticatedScopeConflictRows:'2'}});
  expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
  expect(await insert(await selectRow(e))).toMatchObject({blocked:1});
  expect(await insert(await selectRow(b))).toMatchObject({inserted:1}); // separate kind unaffected
  expect(await source()).toEqual(before);expect(await delivery()).toEqual(evidence);
 });
 test('legacy plaintext-only, wrong booking AAD, retired/noncurrent DEK and mismatched dual-read source fail closed',async()=>{
  await seed(e,booking1,'recipient','fallback@example.invalid',{plain:'fallback@example.invalid',legacyOnly:true});
  await seed(f,booking2,'site_contact','wrong-bind@example.invalid',{cipherBooking:booking1});
  const oldRing={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'historicfixture'}))};
  await seed(g,booking2,'recipient','retired@example.invalid',{keys:oldRing});
  await query("UPDATE booking_link_update_emails SET email='mismatch@example.invalid' WHERE id=$1",[d]);
  const before=await source(),r=await proof();
  expect(r).toMatchObject({currentRootComplete:false,counts:{legacyPlaintextOnly:'1',ciphertextInvalid:'1',nonCurrentCiphertext:'1',plaintextMismatch:'1'}});
  for(const id of [a,d,e,f,g])expect(await insert(await selectRow(id))).toMatchObject({blocked:1});
  expect(await source()).toEqual(before);expect(await side()).toEqual([]);
  expect(decryptBookingUpdateEmail({booking_id:booking1,email:'fallback@example.invalid',email_encrypted:null},env)).toBe('fallback@example.invalid');
  expect(()=>decryptBookingUpdateEmail({booking_id:booking2,email:'fallback@example.invalid',email_encrypted:before.find(x=>x.id===f).email_encrypted},env)).toThrow();
 });
 test('candidate exact CAS, old source invalidation, unsubscribe/delete and booking cascade rollback',async()=>{
  const stale=await selectRow(a);
  await query("UPDATE booking_link_update_emails SET updated_at=updated_at+interval '1 microsecond' WHERE id=$1",[a]);
  expect(await insert(stale)).toEqual({inserted:0,concurrent:1,blocked:0});
  for(const id of [a,b,c,d])await insert(await selectRow(id));
  const before=await source(),beforeSide=await side();
  const tx=await pool.connect();
  try{
    await tx.query('BEGIN');await tx.query('DELETE FROM booking_link_update_emails WHERE id=$1',[a]);await tx.query('ROLLBACK');
  }finally{tx.release();}
  expect(await source()).toEqual(before);expect(await side()).toEqual(beforeSide);
  await query("UPDATE booking_link_update_emails SET link_kind='site_contact' WHERE id=$1",[d]); // distinct email
  expect((await side()).map(r=>r.update_email_id)).not.toContain(d);
  await query('DELETE FROM booking_requests WHERE id=$1',[booking1]);
  expect((await source()).map(r=>r.id)).toEqual([c]);expect((await side()).map(r=>r.update_email_id)).toEqual([c]);
 });
 test('scope guard and uniqueness, unknown candidate and downstream insert failure cannot alter source or silently merge',async()=>{
  await expect(query("INSERT INTO booking_update_email_successor_indexes VALUES($1,$2,'site_contact','bi-fixture-unknown',repeat('a',64))",[a,booking1])).rejects.toMatchObject({code:'23514'});
  await query("INSERT INTO booking_update_email_successor_indexes VALUES($1,$2,'recipient','bi-fixture-unknown',repeat('a',64))",[a,booking1]);
  await expect(query("INSERT INTO booking_update_email_successor_indexes VALUES($1,$2,'recipient','bi-fixture-unknown',repeat('a',64))",[d,booking1])).rejects.toMatchObject({code:'23505'});
  const before=await source(),sideBefore=await side();
  expect(await insert(await selectRow(d))).toMatchObject({blocked:1});
  expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
  expect(await side()).toEqual(sideBefore);expect(await source()).toEqual(before);
  await query('DELETE FROM booking_update_email_successor_indexes');
  await db.exec("ALTER TABLE booking_update_email_successor_indexes ADD CHECK(link_kind<>'site_contact')");
  expect(await insert(await selectRow(b))).toMatchObject({blocked:1});
  expect(await side()).toEqual([]);expect(await source()).toEqual(before);
  await db.exec('ALTER TABLE booking_link_update_emails DISABLE TRIGGER trg_booking_update_email_successor_invalidate');
  expect(await proof()).toMatchObject({guardReady:false,currentRootComplete:false,successorCoverageComplete:false});
 });
 test('legacy restricted writer can invalidate sidecar without direct read/delete access; BEFORE trigger and id change are covered',async()=>{
  await insert(await selectRow(a));await insert(await selectRow(b));await insert(await selectRow(c));
  const role='fixture_booking_legacy_'+crypto.randomBytes(4).toString('hex');
  await db.exec(`CREATE ROLE ${role}; GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT(id,email),UPDATE(email) ON booking_link_update_emails TO ${role}`);
  const roleClient=await pool.connect();
  try{
    await roleClient.query(`SET ROLE ${role}`);
    await expect(roleClient.query('SELECT * FROM booking_update_email_successor_indexes')).rejects.toMatchObject({code:'42501'});
    await roleClient.query("UPDATE booking_link_update_emails SET email='changed@example.invalid' WHERE id=$1",[a]);
    await expect(roleClient.query('SELECT * FROM booking_update_email_successor_indexes')).rejects.toMatchObject({code:'42501'});
  }finally{await roleClient.query('RESET ROLE');roleClient.release();}
  expect((await side()).map(r=>r.update_email_id)).not.toContain(a);
  await db.exec(`CREATE OR REPLACE FUNCTION public.fixture_booking_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.email:=NULL;NEW.email_blind_index:=NULL;RETURN NEW;END $$;
    CREATE TRIGGER fixture_booking_rewrite BEFORE UPDATE OF updated_at ON booking_link_update_emails FOR EACH ROW EXECUTE FUNCTION public.fixture_booking_rewrite();`);
  await query('UPDATE booking_link_update_emails SET updated_at=NOW() WHERE id=$1',[b]);
  expect((await side()).map(r=>r.update_email_id)).not.toContain(b);
  await query('UPDATE booking_link_update_emails SET id=$2 WHERE id=$1',[c,e]);
  expect((await side()).map(r=>r.update_email_id)).not.toContain(c);
  expect((await source()).find(r=>r.id===e)).toBeDefined();
 });
 (native?test:test.skip)('native separate connections serialize scope CAS and source delete without stale candidate',async()=>{
  const row=await selectRow(a);
  const outcomes=await Promise.all([insert(row),insert(row)]);
  expect(outcomes.reduce((n,x)=>n+x.inserted,0)).toBe(1);expect(outcomes.reduce((n,x)=>n+x.concurrent,0)).toBe(1);
  const other=await selectRow(b);
  await Promise.all([insert(other),query('DELETE FROM booking_link_update_emails WHERE id=$1',[b])]);
  expect((await side()).map(r=>r.update_email_id)).not.toContain(b);
  expect((await proof()).currentRootComplete).toBe(true);
 });
});

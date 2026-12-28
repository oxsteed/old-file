'use strict';
const fs=require('node:fs');
const path=require('node:path');
const activation=require('../security/pendingRegistrationSuccessorActivation');
const {verifyPendingRegistrationSuccessor,applyPendingRegistrationSuccessor,testOnly}=require('../security/pendingRegistrationSuccessor');
const {blindIndex}=require('../utils/blindIndex');
const {mockQuery,resetMocks}=require('./setup');
const fixtureOtpSecret='fixture-pending-otp-hmac-only';
process.env.OTP_HMAC_SECRET=fixtureOtpSecret;
const auth=require('../controllers/authController');
const {issueBearerToken,hashBearerToken}=require('../security/bearerTokens');
const env=Object.freeze({ENCRYPTION_KEY:'71'.repeat(32),OXSTEED_BLIND_INDEX_NEXT_KEY:'72'.repeat(32),
  OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-pending-fixture-2'});
const expected=testOnly.createSyntheticProof(env);
const ids=Array.from({length:7},(_,i)=>'00000000-0000-4000-8000-'+String(i+1).padStart(12,'0'));
const [a,b,c,d,e,f,linkedUser]=ids;
const phone='+15550101111';
const migration='20261227051800_pending_registration_successor_indexes.sql';
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');

test('owner and writer/read gates OFF; proof cannot consult DB even with keys',async()=>{
  const pool={connect:jest.fn()};
  expect(activation).toEqual({ownerProofEnabled:false,ownerApplyEnabled:false,dualWriteEnabled:false,
    successorReadsEnabled:false,writerCoverageComplete:false});
  expect(Object.isFrozen(activation)).toBe(true);
  await expect(verifyPendingRegistrationSuccessor(pool,{env,expectedKeyProof:expected})).rejects.toMatchObject({code:'pending_successor_proof_inactive'});
  expect(()=>applyPendingRegistrationSuccessor(pool,{env,expectedKeyProof:expected})).toThrow(expect.objectContaining({code:'pending_successor_apply_inactive'}));
  expect(pool.connect).not.toHaveBeenCalled();
  expect(()=>testOnly.createSyntheticProof(process.env)).toThrow();
});
test('exact expected root/generation continuity checked before DB, and bounds fail closed',async()=>{
  const pool={connect:jest.fn()};
  await expect(testOnly.prove(pool,{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}})).rejects.toMatchObject({code:'pending_successor_key_continuity_required'});
  await expect(testOnly.prove(pool,{env,expectedKeyProof:expected,maxBatches:201})).rejects.toMatchObject({code:'pending_successor_bounds_invalid'});
  expect(pool.connect).not.toHaveBeenCalled();
  expect(testOnly.createSyntheticProof({...env,OXSTEED_BLIND_INDEX_KEY:'73'.repeat(32)}).legacyRootSource).toBe('dedicated');
});
test('migration adds private FK sidecar only; no old source/uniqueness changes',()=>{
  const sql=read(migration);
  expect(sql).toContain('ON DELETE CASCADE');
  expect(sql).toContain('REVOKE ALL ON TABLE public.pending_registration_successor_indexes FROM PUBLIC');
  expect(sql).not.toMatch(/CREATE UNIQUE INDEX|ALTER TABLE public\.pending_registrations|DROP TABLE|DROP COLUMN/);
  expect(sql).toContain('AFTER UPDATE ON public.pending_registrations');
  expect(sql).toContain('SECURITY DEFINER');
});

const pg=process.env.PGLITE_MODULE,socket=process.env.PENDING_SUCCESSOR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-pending-successor-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&
 fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw new Error('Explicit private pending-registration fixture socket required');
(pg||native?describe:describe.skip)('actual additive migration and proof in disposable SQL',()=>{
  let db,pool,query;
  const selectRow=async id=>(await query(`SELECT ${testOnly.selectColumns} FROM public.pending_registrations p
    LEFT JOIN public.pending_registration_successor_indexes s ON s.registration_id=p.id WHERE p.id=$1`,[id])).rows[0];
  const source=async()=> (await query('SELECT * FROM public.pending_registrations ORDER BY id')).rows;
  const side=async()=> (await query('SELECT * FROM public.pending_registration_successor_indexes ORDER BY registration_id')).rows;
  const proof=(opts={})=>testOnly.prove(pool,{env,expectedKeyProof:expected,batchSize:2,...opts});
  const insert=row=>testOnly.insertMissing(pool,row,{env,expectedKeyProof:expected});
  const seed=async(id,email,num,{expired=false,role=null,mode=null,created=false,userId=null,keys=env}={})=>{
    await query(`INSERT INTO pending_registrations(id,email,phone,email_blind_index,phone_blind_index,expires_at,updated_at,
      role,default_mode,account_created,user_id,token,password_hash,otp_code)
      VALUES($1,$2,$3,$4,$5,clock_timestamp()+$6::interval,clock_timestamp(),$7,$8,$9,$10,$11,'fixture-password','fixture-otp')`,
      [id,email,num,blindIndex('contact-email','email',email,keys),blindIndex('contact-phone','phone',num,keys),expired?'-1 minute':'30 minutes',
        role,mode,created,userId,'fixture-'+id]);
  };
  beforeEach(async()=>{
    if(native){
      const {Pool:RealPool}=jest.requireActual('pg');
      const real=new RealPool({host:socket,port:55485,user:'fixture',database:'pending_successor_fixture',max:4,statement_timeout:10000,lock_timeout:5000});
      db={exec:q=>real.query(q),close:()=>real.end()};pool=real;query=(q,args)=>real.query(q,args);
      await db.exec('DROP TABLE IF EXISTS public.pending_registration_successor_indexes,public.pending_registrations,public.users CASCADE');
    }else{
      const {PGlite}=require(pg);db=new PGlite();query=async(q,args)=>{const r=await db.query(q,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
      pool={connect:async()=>({query,release(){}})};
    }
    // The original historical migration specifies NOT NULL phone, but
    // the nullable fixture explicitly covers environments with permissible
    // absent phone values and original HMAC null semantics. No migration
    // changes the parent nullability.
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE pending_registrations(id uuid PRIMARY KEY,email varchar(255) NOT NULL,phone varchar(20),
        email_blind_index text CHECK(email_blind_index IS NULL OR email_blind_index ~ '^[a-f0-9]{64}$'),
        phone_blind_index text CHECK(phone_blind_index IS NULL OR phone_blind_index ~ '^[a-f0-9]{64}$'),
        expires_at timestamptz NOT NULL,updated_at timestamptz,role varchar(20),default_mode text,
        account_created bool NOT NULL DEFAULT FALSE,user_id uuid REFERENCES users(id) ON DELETE SET NULL,
        token text UNIQUE,password_hash text,otp_code text,otp_attempts int DEFAULT 0,
        otp_expires_at timestamptz,otp_locked_until timestamptz,otp_last_sent_at timestamptz,
        CONSTRAINT pending_registrations_email_unique UNIQUE(email));
      CREATE INDEX idx_pending_registrations_email_blind_index ON pending_registrations(email_blind_index) WHERE email_blind_index IS NOT NULL;
      CREATE INDEX idx_pending_registrations_phone_blind_index ON pending_registrations(phone_blind_index) WHERE phone_blind_index IS NOT NULL;`);
    await query('INSERT INTO users(id) VALUES($1)',[linkedUser]);
    await seed(a,'case@example.invalid',phone,{role:'customer',mode:'customer'});
    await seed(b,'Case@example.invalid',phone,{role:'helper',mode:null});
    await seed(c,'null@example.invalid',null,{expired:true});
    await seed(d,'consumed@example.invalid','',{role:'helper',created:true,userId:linkedUser});
    await seed(e,'general@example.invalid',phone,{role:'helper',mode:'customer',created:true,userId:linkedUser});
    const before=await source();
    await db.exec(read(migration));await db.exec(read(migration));
    expect(await source()).toEqual(before);expect(await side()).toEqual([]);
  });
  afterEach(async()=>{if(db)await db.close();});

  test('full physical census includes expired, consumed and helper scope; equality proof only, null/shared/case collisions preserved',async()=>{
    const before=await source();
    let report=await proof();
    expect(report).toMatchObject({ready:false,writerCoverageComplete:false,encryptedSourceAuthenticated:false,
      sourceAssurance:'normalized-plaintext-current-root-hmac-only',guardReady:true,censusComplete:true,currentRootComplete:true,successorCoverageComplete:false,
      counts:{all:'5',unexpired:'4',expiredSeen:'1',helperDiscriminatorSeen:'2',accountCreatedSeen:'2',linkedSeen:'2',currentRootVerified:'5',missingSuccessor:'5'}});
    for(const id of [a,b,c,d,e])expect(await insert(await selectRow(id))).toEqual({inserted:1,concurrent:0,blocked:0});
    expect(await source()).toEqual(before);
    const indexes=await side();
    expect(indexes[0].email_blind_index).toBe(indexes[1].email_blind_index);
    expect(indexes[0].phone_blind_index).toBe(indexes[1].phone_blind_index);
    expect(indexes[2].phone_blind_index).toBeNull();expect(indexes[3].phone_blind_index).toBeNull();
    expect(indexes[0].email_blind_index).not.toBe(before[0].email_blind_index);
    report=await proof();
    expect(report).toMatchObject({ready:false,currentRootComplete:true,successorCoverageComplete:true,writerCoverageComplete:false,counts:{successorVerified:'5'}});
    const out=JSON.stringify(report);
    for(const secret of [env.ENCRYPTION_KEY,env.OXSTEED_BLIND_INDEX_NEXT_KEY,before[0].email,before[0].email_blind_index,
      before[0].token,before[0].password_hash,before[0].otp_code,a,indexes[0].email_blind_index])expect(out).not.toContain(secret);
    expect(await proof({batchSize:1,maxBatches:1})).toMatchObject({ready:false,censusComplete:false,currentRootComplete:false,successorCoverageComplete:false});
  });
  test('exact source lookup preserves OR plaintext, expiry and newest row before helper discriminator',async()=>{
    for(const id of [a,b,c,d,e])await insert(await selectRow(id));
    const lookup=async email=> (await query(`SELECT id,role,default_mode FROM pending_registrations
      WHERE (email_blind_index=$2 OR email=$1) AND expires_at>NOW() ORDER BY updated_at DESC LIMIT 1`,
      [email,blindIndex('contact-email','email',email,env)])).rows[0];
    await query("UPDATE pending_registrations SET updated_at=NOW()+interval '1 hour' WHERE id=$1",[b]);
    const result=await lookup('case@example.invalid');expect(result.id).toBe(b);
    expect(result.role==='helper'&&result.default_mode===null).toBe(true); // old rejects *after* selection
    expect(await lookup('null@example.invalid')).toBeUndefined();
    expect((await lookup('general@example.invalid')).id).toBe(e); // consumed flag isn't a legacy lookup predicate
    expect((await source())[0]).not.toHaveProperty('generation_id');
    expect((await source())[0]).not.toHaveProperty('successor_email_blind_index');
  });
  test('actual legacy resume entrypoint keeps OTP authority, token rotation, fallback and helper/consumed ordering with sidecar installed',async()=>{
    const oldEnv=process.env.ENCRYPTION_KEY,oldRoot=process.env.OXSTEED_BLIND_INDEX_KEY;
    process.env.ENCRYPTION_KEY=env.ENCRYPTION_KEY;delete process.env.OXSTEED_BLIND_INDEX_KEY;
    resetMocks();mockQuery.mockImplementation(query);
    const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
    const resume=async(email,otp)=>{const r=response();await auth.resumeRegistration({body:{email,otp}},r);return r;};
    try{
      const tokens=new Map();
      const otp='123456',storedOtp=require('node:crypto').createHmac('sha256',fixtureOtpSecret).update(otp).digest('hex');
      for(const id of [a,b,c,d,e]){
        const token=issueBearerToken();tokens.set(id,token);
        await query("UPDATE pending_registrations SET token=$2,otp_code=$3,otp_expires_at=NOW()+interval '10 minutes' WHERE id=$1",[id,token.stored,storedOtp]);
      }
      await query("UPDATE pending_registrations SET updated_at=NOW()+interval '1 hour' WHERE id=$1",[a]);
      for(const id of [a,b,c,d,e])await insert(await selectRow(id));
      const before=await side();
      const wrong=await resume('case@example.invalid','999999');
      expect(wrong.status).toHaveBeenCalledWith(400);expect(wrong.json).toHaveBeenCalledWith(expect.objectContaining({code:'otp_invalid',attemptsRemaining:2}));
      expect(await side()).toEqual(before);
      const right=await resume('case@example.invalid',otp);
      expect(right.status).not.toHaveBeenCalled();
      const payload=right.json.mock.calls[0][0];expect(payload.otpSent).toBe(true);expect(payload.token).not.toBe(tokens.get(a).token);
      const saved=(await source())[0];expect(saved.token).toBe(hashBearerToken(payload.token));expect(saved.otp_code).toBe(storedOtp);
      expect(JSON.stringify(payload)).not.toMatch(/password_hash|otp_code|generation_id|blind_index/);expect(await side()).toEqual(before);
      await query("UPDATE pending_registrations SET updated_at=NOW()+interval '2 hours' WHERE id=$1",[b]);
      await insert(await selectRow(b));
      const helper=await resume('case@example.invalid',otp);
      expect(helper.status).toHaveBeenCalledWith(400);expect((await source())[1].token).toBe(tokens.get(b).stored);
      const expired=await resume('null@example.invalid',otp);expect(expired.status).toHaveBeenCalledWith(400);
      const consumedGeneral=await resume('general@example.invalid',otp);expect(consumedGeneral.status).not.toHaveBeenCalled();
      // Old plaintext exact fallback is still authorized only by OTP;
      // a stale current-root HMAC stays a proof blocker.
      await query("UPDATE pending_registrations SET email_blind_index=repeat('0',64) WHERE id=$1",[e]);
      expect((await proof()).currentRootComplete).toBe(false);
      const fallback=await resume('general@example.invalid',otp);expect(fallback.status).not.toHaveBeenCalled();
      expect((await source()).find(x=>x.id===e).email_blind_index).toBe('0'.repeat(64));
      expect(mockQuery.mock.calls.every(([sql])=>!sql.includes('pending_registration_successor_indexes'))).toBe(true);
    }finally{
      if(oldEnv===undefined)delete process.env.ENCRYPTION_KEY;else process.env.ENCRYPTION_KEY=oldEnv;
      if(oldRoot===undefined)delete process.env.OXSTEED_BLIND_INDEX_KEY;else process.env.OXSTEED_BLIND_INDEX_KEY=oldRoot;
    }
  });
  test('old canonical/contact/lifecycle writers revoke candidates; token/OTP and natural time do not extend retention',async()=>{
    for(const id of [a,b,c,d,e])await insert(await selectRow(id));
    await query("UPDATE pending_registrations SET token='fixture-rotated',otp_attempts=otp_attempts+1 WHERE id=$1",[a]);
    expect(await side()).toHaveLength(5); // auth still checked by old reader, no new authority
    await query("UPDATE pending_registrations SET phone='different' WHERE id=$1",[a]);
    expect((await side()).map(r=>r.registration_id)).not.toContain(a);
    await query("UPDATE pending_registrations SET account_created=FALSE WHERE id=$1",[d]);
    expect((await side()).map(r=>r.registration_id)).not.toContain(d);
    await query('DELETE FROM users WHERE id=$1',[linkedUser]); // SET NULL on linked draft invalidates
    expect((await side()).map(r=>r.registration_id)).not.toContain(e);
    await query('DELETE FROM pending_registrations WHERE expires_at<=NOW()');
    expect((await side()).map(r=>r.registration_id)).not.toContain(c);
    await query('DELETE FROM pending_registrations');
    expect(await side()).toEqual([]);
    expect(await proof()).toMatchObject({censusComplete:true,currentRootComplete:true,successorCoverageComplete:true,ready:false,counts:{all:'0'}});
  });
  test('exact CAS refuses stale timestamps/contact and unknown roots without rewriting old data',async()=>{
    const stale=await selectRow(a);await query("UPDATE pending_registrations SET updated_at=updated_at+interval '1 microsecond' WHERE id=$1",[a]);
    expect(await insert(stale)).toEqual({inserted:0,concurrent:1,blocked:0});
    expect(await insert(await selectRow(a))).toMatchObject({inserted:1});
    await query("UPDATE pending_registrations SET email_blind_index=repeat('0',64) WHERE id=$1",[b]);
    const before=await source();const report=await proof();
    expect(report).toMatchObject({currentRootComplete:false,successorCoverageComplete:false,counts:{legacyRootMismatch:'1'}});
    expect(await insert(await selectRow(b))).toMatchObject({blocked:1});
    expect(await source()).toEqual(before);
    await query("UPDATE pending_registrations SET phone_blind_index=NULL WHERE id=$1",[e]);
    expect((await proof()).counts.legacyRootMismatch).toBe('2');
  });
  (native?test:test.skip)('native separate-connection CAS race and old source update cannot leave a stale sidecar',async()=>{
    const initial=await selectRow(a);
    const raced=await Promise.all([insert(initial),insert(initial)]);
    expect(raced.reduce((n,x)=>n+x.inserted,0)).toBe(1);
    expect(raced.reduce((n,x)=>n+x.concurrent,0)).toBe(1);
    const row=await selectRow(b);
    const newPhone='+15550109999',newHash=blindIndex('contact-phone','phone',newPhone,env);
    await Promise.all([insert(row),query('UPDATE pending_registrations SET phone=$2,phone_blind_index=$3 WHERE id=$1',[b,newPhone,newHash])]);
    expect((await side()).map(s=>s.registration_id)).not.toContain(b);
    expect((await proof()).currentRootComplete).toBe(true);
  });
  test('ownerless candidate refused; retained unknown generation never overwritten; guard and uniqueness proof detects drift',async()=>{
    await expect(query("INSERT INTO pending_registration_successor_indexes VALUES($1,'bi-fixture-unknown',repeat('1',64),NULL)",[f])).rejects.toMatchObject({code:'23514'});
    await query("INSERT INTO pending_registration_successor_indexes VALUES($1,'bi-fixture-unknown',repeat('1',64),NULL)",[a]);
    const before=await side();
    expect(await insert(await selectRow(a))).toMatchObject({blocked:1});
    expect(await side()).toEqual(before);
    expect((await proof()).counts.successorGenerationMismatch).toBe('1');
    await db.exec('ALTER TABLE pending_registrations DISABLE TRIGGER trg_pending_registration_successor_invalidate');
    expect(await proof()).toMatchObject({guardReady:false,currentRootComplete:false,successorCoverageComplete:false});
    await db.exec('ALTER TABLE pending_registrations ENABLE TRIGGER trg_pending_registration_successor_invalidate; CREATE UNIQUE INDEX fixture_extra_uq ON pending_registration_successor_indexes(email_blind_index)');
    expect((await proof()).guards.no_extra_sidecar_unique).toBe(false);
  });
  test('legacy restricted writer can invalidate candidate without sidecar read or delete grants',async()=>{
    await insert(await selectRow(a));
    const role='fixture_pending_legacy_'+require('node:crypto').randomBytes(4).toString('hex');
    await db.exec(`CREATE ROLE ${role}; GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT(id,email),UPDATE(email) ON pending_registrations TO ${role}`);
    // Native pooled errors can evict a connection. Keep one actual
    // checkout for SET ROLE, both denied reads and the legacy mutation.
    const roleClient=await pool.connect();
    try {
      await roleClient.query(`SET ROLE ${role}`);
      await expect(roleClient.query('SELECT * FROM pending_registration_successor_indexes')).rejects.toMatchObject({code:'42501'});
      await roleClient.query("UPDATE pending_registrations SET email='legacy@example.invalid' WHERE id=$1",[a]);
      await expect(roleClient.query('SELECT * FROM pending_registration_successor_indexes')).rejects.toMatchObject({code:'42501'});
    }finally{await roleClient.query('RESET ROLE');roleClient.release();}

    expect(await side()).toEqual([]);
    expect((await proof()).currentRootComplete).toBe(false);
  });
});

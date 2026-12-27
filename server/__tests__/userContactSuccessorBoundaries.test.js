'use strict';
const fs=require('node:fs');
const path=require('node:path');
const { mockQuery, resetMocks }=require('./setup');
const { userContactColumns }=require('../security/contactFields');
const { generateExplicitKeyring }=require('../utils/encryptionKeyring');
jest.unmock('../utils/transaction');
jest.mock('../security/userContactSuccessor',()=>{
  const actual=jest.requireActual('../security/userContactSuccessor');
  return {...actual,finishUserContactSuccessorWrite:jest.fn(actual.finishUserContactSuccessorWrite),
    runUserContactSourceWrite:jest.fn(actual.runUserContactSourceWrite)};
});
const actual=jest.requireActual('../security/userContactSuccessor');
const {finishUserContactSuccessorWrite:hook,runUserContactSourceWrite:boundary}=require('../security/userContactSuccessor');
const { withTransaction }=require('../utils/transaction');
const model=require('../models/userModel');
const helper=require('../controllers/helperRegistrationController');
const admin=require('../controllers/superAdminController');
const self=require('../controllers/adminSelfSettingsController');
const old='41'.repeat(32),kek='42'.repeat(32),next='43'.repeat(32);
const env=Object.freeze({
  ENCRYPTION_KEY:old,OXSTEED_KEK:kek,
  OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'boundaryfixture'})),
  OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-boundary-fixture-2',
});
const expected=actual.testOnly.createSyntheticProof(env);
const opts={env,expectedKeyProof:expected};
const id='00000000-0000-4000-8000-000000000001', other='00000000-0000-4000-8000-000000000002';
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');

test('source-off boundary executes the existing pool query without acquiring a transaction',async()=>{
  const pool={connect:jest.fn(),query:jest.fn().mockResolvedValue('result')};
  await expect(actual.runUserContactSourceWrite(pool,client=>client.query('fixture'),'fixture')).resolves.toBe('result');
  expect(pool.connect).not.toHaveBeenCalled();expect(pool.query).toHaveBeenCalledTimes(1);
});

test('source-off boundary retains a pre-existing strict-read transaction independently',async()=>{
  const client={query:jest.fn().mockResolvedValue({rows:[]}),release:jest.fn()};
  const pool={connect:jest.fn().mockResolvedValue(client),query:jest.fn()};
  const result=await actual.runUserContactSourceWrite(pool,async runner=>runner.query('fixture'), 'strict-fixture',{existingTransaction:true});
  expect(result).toEqual({rows:[]});
  expect(client.query.mock.calls.map(([sql])=>sql)).toEqual(['BEGIN','fixture','COMMIT']);
  expect(pool.query).not.toHaveBeenCalled();expect(client.release).toHaveBeenCalledTimes(1);
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?describe:describe.skip)('actual narrow contact mutation boundaries on isolated SQL',()=>{
  let db,query,priorEnv;
  const users=async()=> (await query('SELECT * FROM users ORDER BY id')).rows;
  const side=async()=> (await query('SELECT * FROM user_contact_successor_indexes ORDER BY user_id')).rows;
  const enableSynthetic=(bad=false)=>{
    boundary.mockImplementation((pool,operation,name)=>withTransaction(pool,operation,name));
    hook.mockImplementation((client,contact,returnedId)=>actual.testOnly.finishWrite(client,contact,returnedId,
      bad?{env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}}:opts));
  };
  const seed=async(userId,role)=>{
    const x=userContactColumns(userId,{email:role+'@example.invalid',phone:'+15550101111'},env);
    await query('INSERT INTO users(id,role,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [userId,role,x.email,x.phone,x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index]);
    return x;
  };
  const modelInput={email:'model@example.invalid',password:'fixture-password-123',firstName:'Fixture',lastName:'User'};
  const helperCall=async(userId=id)=>{
    const r=res();await helper.submitOnboardingProfile({user:{id:userId,role:'helper'},body:{phone:'+15550102222',city:'Fixture City',state:'TX',zip_code:'75001'}},r);return r;
  };
  const adminCall=async()=>{
    const r=res();await admin.createUser({user:{id,role:'super_admin'},body:{first_name:'Fixture',last_name:'User',email:'direct@example.invalid',password:'fixture-password-123',role:'customer'}},r);return r;
  };
  const selfCall=async(body)=>{
    const r=res(),next=jest.fn();await self.updateMyProfile({user:{id,role:'admin'},body},r,next);return {r,next};
  };
  beforeEach(async()=>{
    resetMocks();hook.mockReset().mockImplementation(actual.finishUserContactSuccessorWrite);
    boundary.mockReset().mockImplementation(actual.runUserContactSourceWrite);
    priorEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
    const {PGlite}=require(modulePath);db=new PGlite();
    query=async(sql,args)=>{const r=await db.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
    await db.exec(`CREATE TABLE users(
      id uuid PRIMARY KEY,first_name text,last_name text,email text,phone text,role text,password_hash text,
      email_blind_index text,phone_blind_index text,deleted_at timestamptz,pseudonymized_at timestamptz,
      deletion_finalized_at timestamptz,original_email_hash text,created_at timestamptz DEFAULT NOW(),updated_at timestamptz,
      last_known_ip_hash text,preferred_language text,email_verify_token text,email_verify_expires timestamptz,
      email_verified boolean,is_active boolean,onboarding_completed boolean,onboarding_status text,membership_tier text,
      city text,state text,zip_code text,profile_completed boolean,contact_completed boolean);
      CREATE UNIQUE INDEX uq_users_email_lower ON users(lower(email));
      CREATE TABLE user_consents(user_id uuid,consent_type text,version text,ip_hash text,user_agent text,content_version text);
      CREATE TABLE activity_tracking_rollout(id int,policy_version text,legal_review_ref text,translations_reviewed boolean,state text,effective_at timestamptz);
      CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,tier text,bio_long text,service_city text,service_state text,service_zip text,
       is_listed boolean,created_at timestamptz,updated_at timestamptz);`);
    for(const name of ['20261223093000_encryption_users_contact_leg1.sql','20261227025501_user_internal_system_classification.sql',
      '20261227051400_users_contact_successor_indexes.sql'])await db.exec(read(name));
    mockQuery.mockImplementation(query);
  });
  afterEach(async()=>{
    jest.restoreAllMocks();for(const [k,v] of Object.entries(priorEnv))if(v===undefined)delete process.env[k];else process.env[k]=v;
    if(db)await db.close();
  });

  test('source-off model create unchanged; successful source staged before independent consent effects',async()=>{
    const out=await model.create(modelInput);expect(out.user.email).toBe(modelInput.email);
    expect(await side()).toEqual([]);expect((await query('SELECT * FROM user_consents')).rows).toHaveLength(2);
    expect(mockQuery.mock.calls.every(([sql])=>!sql.includes('user_contact_successor_indexes')&&!sql.includes('SAVEPOINT')&&sql!=='BEGIN')).toBe(true);
    enableSynthetic();
    const created=await model.create({...modelInput,email:'second@example.invalid'});
    expect((await side()).map(r=>r.user_id)).toEqual([created.user.id]);
    expect((await query('SELECT * FROM user_consents')).rows).toHaveLength(4);
  });
  test('candidate failure rolls back model create without consent; pre-existing consent failure semantics preserved',async()=>{
    enableSynthetic(true);
    await expect(model.create(modelInput)).rejects.toMatchObject({code:'contact_successor_key_continuity_required'});
    expect(await users()).toEqual([]);expect(await side()).toEqual([]);
    expect((await query('SELECT * FROM user_consents')).rows).toEqual([]);
    enableSynthetic();
    await db.exec("ALTER TABLE user_consents ADD CHECK(consent_type <> 'terms_of_service')");
    await expect(model.create(modelInput)).rejects.toMatchObject({code:'23514'});
    expect(await users()).toHaveLength(1);expect(await side()).toHaveLength(1);
  });
  test('helper source boundary preserves role predicate and separate profile upsert; rollback prevents false profile success',async()=>{
    await seed(id,'helper');await seed(other,'customer');
    const off=await helperCall();expect(off.json).toHaveBeenCalledWith(expect.objectContaining({onboarding_step:'profile_complete'}));
    expect(await side()).toEqual([]);expect((await query('SELECT * FROM helper_profiles')).rows).toHaveLength(1);
    enableSynthetic();
    const forbidden=await helperCall(other);expect(forbidden.status).toHaveBeenCalledWith(404);expect(await side()).toEqual([]);
    await helperCall();expect((await side()).map(r=>r.user_id)).toEqual([id]);
    const before=await users(),beforeSide=await side();
    enableSynthetic(true);
    const fail=await helperCall();expect(fail.status).toHaveBeenCalledWith(500);
    expect(await users()).toEqual(before);expect(await side()).toEqual(beforeSide);
  });
  test('source-off direct admin create and synthetic staged create respect duplicate scope; failure rolls back user',async()=>{
    enableSynthetic(true);
    const fail=await adminCall();expect(fail.status).toHaveBeenCalledWith(500);expect(await users()).toEqual([]);expect(await side()).toEqual([]);
    boundary.mockImplementation(actual.runUserContactSourceWrite);hook.mockImplementation(actual.finishUserContactSuccessorWrite);
    const off=await adminCall();expect(off.status).toHaveBeenCalledWith(201);expect(await side()).toEqual([]);
    enableSynthetic();
    const dup=await adminCall();expect(dup.status).toHaveBeenCalledWith(409);expect(await users()).toHaveLength(1);expect(await side()).toEqual([]);
    await query('DELETE FROM users');
    const success=await adminCall();expect(success.status).toHaveBeenCalledWith(201);expect(await side()).toHaveLength(1);
  });
  test('admin self phone stays self-scoped, omitted phone skips candidate, and failed proof rolls back prior sidecar',async()=>{
    await seed(id,'admin');await seed(other,'customer');
    const off=await selfCall({phone:'+15550102222'});
    expect(off.next).not.toHaveBeenCalled();expect(await side()).toEqual([]);
    enableSynthetic();
    const omit=await selfCall({first_name:'Fixture'});expect(omit.next).not.toHaveBeenCalled();expect(await side()).toEqual([]);
    const yes=await selfCall({phone:'+15550103333'});expect(yes.next).not.toHaveBeenCalled();
    expect((await side()).map(r=>r.user_id)).toEqual([id]);expect((await users()).find(r=>r.id===other).phone).toBe('+15550101111');
    const before=await users(),beforeSide=await side();
    enableSynthetic(true);
    const fail=await selfCall({phone:'+15550104444'});expect(fail.next).toHaveBeenCalled();expect(fail.r.json).not.toHaveBeenCalled();
    expect(await users()).toEqual(before);expect(await side()).toEqual(beforeSide);
  });
});

'use strict';
const fs=require('node:fs');
const path=require('node:path');
const { mockQuery, resetMocks }=require('./setup');
const { userContactColumns }=require('../security/contactFields');
const { generateExplicitKeyring }=require('../utils/encryptionKeyring');
const { issueBearerToken }=require('../security/bearerTokens');

jest.unmock('../utils/transaction');

jest.mock('../security/userContactSuccessor',()=>{
  const actual=jest.requireActual('../security/userContactSuccessor');
  return {...actual,finishUserContactSuccessorWrite:jest.fn(actual.finishUserContactSuccessorWrite)};
});
const actual=jest.requireActual('../security/userContactSuccessor');
const hook=require('../security/userContactSuccessor').finishUserContactSuccessorWrite;
const agent=require('../controllers/agentOnboardingController');
const auth=require('../controllers/authController');
const employer=require('../services/supportEmployerService');
const old='11'.repeat(32), kek='22'.repeat(32), nextKey='33'.repeat(32);
const env=Object.freeze({
  ENCRYPTION_KEY:old, OXSTEED_KEK:kek,
  OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'writerfixture'})),
  OXSTEED_BLIND_INDEX_NEXT_KEY:nextKey, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-writer-fixture-2',
});
const expected=actual.testOnly.createSyntheticProof(env);
const options={env,expectedKeyProof:expected};
const id='00000000-0000-4000-8000-000000000001';
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');

test('runtime hook does nothing before evaluating keys, row arguments or client',()=>{
  const client={query:jest.fn()};
  expect(actual.finishUserContactSuccessorWrite(client,null,null)).toBeUndefined();
  expect(client.query).not.toHaveBeenCalled();
});

const modulePath=process.env.PGLITE_MODULE;
(modulePath?describe:describe.skip)('real entrypoint SQL inside isolated postgres-compatible transactions',()=>{
  let db,query,priorEnv,ownerTokens;
  const user=async()=> (await query('SELECT * FROM users ORDER BY id')).rows;
  const side=async()=> (await query('SELECT * FROM user_contact_successor_indexes ORDER BY user_id')).rows;
  const enableSynthetic=()=>hook.mockImplementation((client,written,returnedId)=>actual.testOnly.finishWrite(client,written,returnedId,options));
  const body={first_name:'Fixture',last_name:'Agent',email:'agent@example.invalid',phone:'+15550101111',
    timezone:'UTC',availability_start:'09:00',availability_end:'17:00',skills:['support']};
  const onboard=async (input=body)=>{
    const r=res();
    await agent.onboardAgent({body:input,user:{id,role:'admin'}},r);
    return r;
  };
  const confirm=async body=>{
    const r=res(),next=jest.fn();
    await auth.confirmEmailChange({body,user:{id},ip:'127.0.0.1'},r,next);
    return {r,next};
  };
  const seed=async()=>{
    const x=userContactColumns(id,{email:'old@example.invalid',phone:'+15550101111'},env);
    const a=issueBearerToken(),b=issueBearerToken();
    ownerTokens={oldToken:a.token,newToken:b.token};
    await query(`INSERT INTO users (id,email,phone,email_encrypted,phone_encrypted,email_blind_index,phone_blind_index,
      pending_email,email_change_old_token,email_change_new_token,email_change_requested_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,'new@example.invalid',$8,$9,NOW())`,
      [x.id,x.email,x.phone,x.email_encrypted,x.phone_encrypted,x.email_blind_index,x.phone_blind_index,a.stored,b.stored]);
    return x;
  };
  beforeEach(async()=>{
    resetMocks(); hook.mockReset().mockImplementation(actual.finishUserContactSuccessorWrite);
    priorEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
    Object.assign(process.env,env);
    const {PGlite}=require(modulePath);
    db=new PGlite();
    query=async(sql,args)=>{const r=await db.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,email text,phone text,
      password_hash text,role text,is_active boolean,email_verified boolean,
      email_blind_index text,phone_blind_index text,deleted_at timestamptz,pseudonymized_at timestamptz,
      deletion_finalized_at timestamptz,original_email_hash text,
      pending_email text,email_change_old_token text,email_change_new_token text,
      email_change_requested_at timestamptz,email_change_old_confirmed_at timestamptz,email_change_new_confirmed_at timestamptz,updated_at timestamptz);
      CREATE UNIQUE INDEX uq_users_email_lower ON users(lower(email));
      CREATE TABLE support_agents(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,employer_id text,business_id bigint,user_id uuid,
      hire_date timestamptz,status text,timezone text NOT NULL,availability_start text,availability_end text,skills jsonb,languages jsonb,
      experience_level text CHECK(experience_level <> 'break-fixture'));`);
    for(const name of ['20261223093000_encryption_users_contact_leg1.sql',
      '20261227025501_user_internal_system_classification.sql','20261227051400_users_contact_successor_indexes.sql'])await db.exec(read(name));
    mockQuery.mockImplementation(query);
    jest.spyOn(employer,'resolveEmployerIdFromBody').mockResolvedValue('fixture-employer');
    jest.spyOn(employer,'getEmployerById').mockResolvedValue({kind:'business',business_id:42});
  });
  afterEach(async()=>{
    jest.restoreAllMocks();
    for(const [k,v] of Object.entries(priorEnv))if(v===undefined)delete process.env[k];else process.env[k]=v;
    if(db)await db.close();
  });

  test('actual source-OFF onboarding creates only legacy source and agent, no sidecar query',async()=>{
    const r=await onboard();
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({success:true}));
    expect(await user()).toHaveLength(1); expect(await side()).toEqual([]);
    expect(hook).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls.every(([sql])=>!sql.includes('user_contact_successor_indexes')&&!sql.includes('SAVEPOINT'))).toBe(true);
  });

  test('actual onboarding with synthetic hook atomically writes both generations; existing account is never re-keyed',async()=>{
    enableSynthetic();
    const r=await onboard();
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({success:true}));
    const [u]=await user(),[s]=await side();
    expect(s.user_id).toBe(u.id); expect(s.email_blind_index).not.toBe(u.email_blind_index);
    expect(s.phone_blind_index).not.toBe(u.phone_blind_index);
    expect(hook).toHaveBeenCalledTimes(1);
    employer.resolveEmployerIdFromBody.mockResolvedValue('other-fixture-employer');
    await onboard({...body,phone:'+15550109999'});
    expect(hook).toHaveBeenCalledTimes(1);
    expect(await user()).toEqual([u]); expect(await side()).toEqual([s]);
  });
  test('actual onboarding rolls back both sources on later downstream SQL failure or bad candidate proof',async()=>{
    enableSynthetic();
    const r=await onboard({...body,experience_level:'break-fixture'});
    expect(r.status).toHaveBeenCalledWith(500);
    expect(await user()).toEqual([]); expect(await side()).toEqual([]);
    hook.mockImplementation((client,written,returnedId)=>actual.testOnly.finishWrite(client,written,returnedId,
      {env,expectedKeyProof:{...expected,legacyProbe:'0'.repeat(64)}}));
    const failed=await onboard();
    expect(failed.status).toHaveBeenCalledWith(500);
    expect(await user()).toEqual([]); expect(await side()).toEqual([]);
  });
  test('actual two-token email change only writes after both confirmations and rotates sidecar within transaction',async()=>{
    const oldContact=await seed();
    await query('BEGIN'); await actual.testOnly.finishWrite({query},oldContact,id,options); await query('COMMIT');
    const [before]=await side();
    enableSynthetic();
    const one=await confirm({type:'old',token:ownerTokens.oldToken});
    expect(one.next).not.toHaveBeenCalled();expect(one.r.json).toHaveBeenCalledWith(expect.objectContaining({emailChanged:false}));
    expect(hook).not.toHaveBeenCalled();expect(await side()).toEqual([before]);
    const both=await confirm({type:'new',token:ownerTokens.newToken});
    expect(both.next).not.toHaveBeenCalled();expect(both.r.json).toHaveBeenCalledWith(expect.objectContaining({emailChanged:true}));
    const [u]=await user(),[s]=await side();
    expect(u.email).toBe('new@example.invalid');expect(u.pending_email).toBeNull();
    expect(u.email_change_new_token).toBeNull();expect(u.email_change_old_token).toBeNull();
    expect(s.email_blind_index).not.toBe(before.email_blind_index);expect(s.phone_blind_index).toBe(before.phone_blind_index);
    expect(hook).toHaveBeenCalledTimes(1);
    const replay=await confirm(ownerTokens);
    expect(replay.next).toHaveBeenCalledWith(expect.objectContaining({code:'invalid_tokens'}));
    expect(hook).toHaveBeenCalledTimes(1);
  });
  test('actual two-token change rolls back canonical fields, token consumption and prior sidecar on successor failure',async()=>{
    const contact=await seed();
    await query('BEGIN'); await actual.testOnly.finishWrite({query},contact,id,options); await query('COMMIT');
    const beforeUser=await user(),beforeSide=await side();
    hook.mockImplementation((client,written,returnedId)=>actual.testOnly.finishWrite(client,written,returnedId,
      {env,expectedKeyProof:{...expected,candidateProbe:'0'.repeat(64)}}));
    const failed=await confirm(ownerTokens);
    expect(failed.next).toHaveBeenCalled(); expect(failed.r.json).not.toHaveBeenCalled();
    expect(await user()).toEqual(beforeUser); expect(await side()).toEqual(beforeSide);
  });
  test('synthetic core requires actual transaction, exact canonical writer binding, and rejects unknown existing generation',async()=>{
    const contact=await seed();
    await expect(actual.testOnly.finishWrite({query},contact,id,options)).rejects.toMatchObject({code:'contact_successor_writer_failed'});
    expect(await side()).toEqual([]);
    await query('BEGIN');
    await expect(actual.testOnly.finishWrite({query},{...contact,email:'other@example.invalid'},id,options)).rejects.toMatchObject({code:'contact_successor_writer_failed'});
    await query('ROLLBACK'); expect(await side()).toEqual([]);
    await query("INSERT INTO user_contact_successor_indexes VALUES($1,'bi-unknown-fixture',$2,NULL)",[id,'a'.repeat(64)]);
    await query('BEGIN');
    await expect(actual.testOnly.finishWrite({query},contact,id,options)).rejects.toMatchObject({code:'contact_successor_writer_failed'});
    await query('ROLLBACK');
    expect((await side())[0].generation_id).toBe('bi-unknown-fixture');
  });
});

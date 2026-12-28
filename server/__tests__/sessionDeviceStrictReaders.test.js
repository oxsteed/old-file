'use strict';
const fs=require('fs'),path=require('path'),crypto=require('node:crypto');
jest.mock('../security/sessionDeviceContextActivation',()=>({dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false}));
const gates=require('../security/sessionDeviceContextActivation');
const svc=require('../security/sessionDeviceContextEncryption');
const aml=require('../services/creditCompliance/amlRules');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'71'.repeat(32),ENCRYPTION_KEY:'72'.repeat(32),OXSTEED_SESSION_DEVICE_HMAC_KEY:'73'.repeat(32),OXSTEED_SESSION_DEVICE_HMAC_KEY_ID:'device-fixture-1'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const mod=process.env.SESSION_CONTEXT_PGLITE_MODULE;
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222',C='00000000-0000-4000-8000-000000000333',D='00000000-0000-4000-8000-000000000444',E='00000000-0000-4000-8000-000000000555',F='00000000-0000-4000-8000-000000000666',G='00000000-0000-4000-8000-000000000777';
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const missing=(id,owner=A)=>({id,__ctx_owner:owner,__ctx_sidecar_id:null,__ctx_ip_null:true,__ctx_ua_null:true,__ctx_device_null:true,__ctx_cipher:null,__ctx_index:null,__ctx_generation:null});
const encodeRow=(id,user_id,ip_address,user_agent,device_info,keys)=>{
  const value={ip_address,user_agent,device_info},bytes=svc.testOnly.equality(value);
  return {id:String(id),user_id,...value,...svc.testOnly.encode({id:String(id),user_id,...value,equality_hex:bytes===null?null:bytes.toString('hex')},keys)};
};
const project=(r)=>({id:Number(r.id),__ctx_owner:r.user_id,__ctx_sidecar_id:r.id,__ctx_ip_null:r.ip_address===null,__ctx_ua_null:r.user_agent===null,__ctx_device_null:r.device_info===null,__ctx_cipher:r.context_encrypted,__ctx_index:r.device_bidx,__ctx_generation:r.device_index_key_id});
let saved;
beforeEach(()=>{saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);Object.assign(gates,{dualWrite:true,strictDisplay:true,strictAml:true});});
afterEach(()=>{Object.assign(gates,{dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false});for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
test('independent source gates OFF, transitional all-null absence only, present current exact owner and HMAC, no metadata',()=>{
  expect(jest.requireActual('../security/sessionDeviceContextActivation')).toEqual({dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false});
  expect(svc.hydrateDisplays([missing(0)],A)).toEqual([{id:0,ip_address:null,user_agent:null}]);
  for(const key of ['__ctx_ip_null','__ctx_ua_null','__ctx_device_null'])expect(()=>svc.hydrateDisplays([{...missing(0),[key]:false}],A)).toThrow();
  expect(()=>svc.hydrateDisplays([missing(0,B)],A)).toThrow();
  const keys=svc.testOnly.prepareKeys(env),r=project(encodeRow(1,A,'fixture','','device fallback',keys));
  expect(svc.hydrateDisplays([r],A.toUpperCase())).toEqual([{id:1,ip_address:'fixture',user_agent:''}]);
  for(const bad of [{__ctx_sidecar_id:'2'},{__ctx_owner:B},{__ctx_generation:'stale'},{__ctx_index:'0'.repeat(64)},{__ctx_cipher:'bad'},{__ctx_ua_null:true}])
    expect(()=>svc.hydrateDisplays([{...r,...bad}],A)).toThrow();
  const n=project(encodeRow(2,A,null,null,'fallback',keys));
  expect(svc.hydrateDisplays([n],A)).toEqual([{id:2,ip_address:null,user_agent:'fallback'}]);
  gates.strictDisplay=false;expect(svc.hydrateDisplays([{id:1,ip_address:'legacy'}],A)).toEqual([{id:1,ip_address:'legacy'}]);
});
test('strict AML requires owned connection, never pool query BEGIN or ambient transaction',async()=>{
  const client={query:jest.fn()};
  await expect(svc.strictDeviceGroups(client)).rejects.toThrow('Session device context encryption unavailable');
  expect(client.query).not.toHaveBeenCalled();
});
(mod?test:test.skip)('actual PG full >5000 scoped group parity, legacy case dedupe/replay, incomplete/corrupt failure and rule order',async()=>{
  const {PGlite}=require(mod),pg=new PGlite();
  const keys=svc.testOnly.prepareKeys(env);
  let queries=[],released=0,readOnlyAttempted=false;
  const db={query:async(sql,args=[])=>{queries.push(sql);return pg.query(sql,args);},connect:async()=>({query:async(sql,args=[])=>{
    queries.push(sql);
    // An attempted write during the strict scoped scan is rejected by actual PG.
    if(!readOnlyAttempted&&sql.startsWith('WITH payers AS')&&sql.includes('__ctx_owner')){
      try{await pg.query("UPDATE sessions SET user_agent='should not write' WHERE id=1");}catch(err){readOnlyAttempted=/read-only/i.test(err.message);}
    }
    return pg.query(sql,args);
  },release:()=>{released++;}})};
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE credit_cashout_requests(id bigserial PRIMARY KEY,user_id uuid,created_at timestamptz,status text,country_code text,currency text,amount_minor bigint,destination_id bigint);
      CREATE TABLE credit_payout_destinations(id bigint PRIMARY KEY,country_code text);`);
    await pg.exec(read('migrations/025_merge_legacy_unique_fields.sql').match(/CREATE TABLE IF NOT EXISTS sessions\s*\([\s\S]*?;/)[0]);
    await pg.exec('ALTER TABLE sessions ADD COLUMN is_revoked boolean DEFAULT false');
    await pg.exec(read('migrations/777_session_context.sql'));
    await pg.exec(read('migrations/20261227045200_session_device_context_encryption.sql'));
    await pg.exec(read('migrations/638_oxsteed_credit_compliance.sql').match(/CREATE TABLE IF NOT EXISTS oxsteed_credit_compliance_cases\s*\([\s\S]*?;/)[0]);
    const patch=read('migrations/20261027110300_credit_compliance_foundations.sql').match(/ALTER TABLE oxsteed_credit_compliance_cases\s+DROP CONSTRAINT IF EXISTS oxsteed_credit_compliance_cases_case_type_check;[\s\S]*?ADD CONSTRAINT oxsteed_credit_compliance_cases_case_type_check[\s\S]*?;/)[0];await pg.exec(patch);
    await pg.exec(read('migrations/20261027130000_credit_safeguarding_aml_kyc.sql').match(/CREATE TABLE IF NOT EXISTS credit_kyc_requirements\s*\([\s\S]*?;/)[0]);
    await pg.exec('CREATE UNIQUE INDEX uq_credit_kyc_requirement_open ON credit_kyc_requirements(user_id,trigger) WHERE status=\'open\'');
    await pg.query('INSERT INTO users SELECT x FROM unnest($1::uuid[]) x',[[A,B,C,D,E,F,G]]);
    // Payer scope deliberately includes cancelled cashouts, but not old-only/no payer.
    await pg.query("INSERT INTO credit_cashout_requests(user_id,created_at,status,country_code,currency,amount_minor) SELECT x,NOW(),'cancelled','HT','USD',1 FROM unnest($1::uuid[]) x",[[A,B,C,F,G]]);
    await pg.query("INSERT INTO credit_cashout_requests(user_id,created_at,status,country_code,currency,amount_minor) VALUES($1,NOW()-INTERVAL '31 days','cancelled','HT','USD',1)",[D]);
    // 5,100 eligible repeated historical sessions for one user must count once.
    await pg.query(`INSERT INTO sessions(id,user_id,refresh_token,ip_address,user_agent,device_info,created_at,expires_at,is_valid,is_revoked)
      SELECT i,$1,lpad(i::text,64,'0'),'a|b','c',NULL,NOW()-INTERVAL '2 days',NOW()-INTERVAL '1 day',false,true FROM generate_series(1,5100) i`,[A]);
    const add=async(id,owner,ip,ua,device,age='1 day')=>pg.query(`INSERT INTO sessions(id,user_id,refresh_token,ip_address,user_agent,device_info,created_at,expires_at,is_valid,is_revoked)
      VALUES($1,$2,lpad($1::integer::text,64,'0'),$3,$4,$5,NOW()-$6::interval,NOW()-INTERVAL '1 day',false,true)`,[id,owner,ip,ua,device,age]);
    await add(5101,B,'a','b|c',null);await add(5102,C,'a','b|c','ignored');
    // A second group on non-null empty IP and exact fallback/empty semantics.
    await add(5103,A,'',null,'é');await add(5104,B,'','é','fallback');await add(5105,C,'','é',null);
    // Same IP + empty UA != NULL UA fallback, decomposed Unicode also distinct.
    await add(5106,F,'','','é');await add(5107,G,'','e\u0301',null);
    await add(5108,D,'a','b|c',null); // old payer excluded
    await add(5109,E,'a','b|c',null); // no payer excluded
    await add(5110,F,'a','b|c',null,'31 days'); // old session excluded
    await add(5111,F,null,'b|c',null); // exact NULL IP excluded
    await add(5112,null,'a','b|c',null); // ownerless never in payer join
    await add(5113,G,null,null,null); // fresh blank session absence
    const rows=(await pg.query('SELECT id,user_id,ip_address,user_agent,device_info FROM sessions WHERE user_id IS NOT NULL AND id<>5113')).rows;
    const shadows=rows.map(r=>encodeRow(r.id,r.user_id,r.ip_address,r.user_agent,r.device_info,keys));
    await pg.query('INSERT INTO session_device_context_private(session_id,context_encrypted,device_bidx,device_index_key_id) SELECT * FROM unnest($1::int[],$2::text[],$3::text[],$4::text[])',
      [shadows.map(r=>Number(r.id)),shadows.map(r=>r.context_encrypted),shadows.map(r=>r.device_bidx),shadows.map(r=>r.device_index_key_id)]);
    const {rows:legacy}=await pg.query(`WITH payers AS (SELECT DISTINCT user_id FROM credit_cashout_requests WHERE created_at >= NOW()-INTERVAL '30 days'),
      fp AS (SELECT s.user_id,md5(COALESCE(s.ip_address,'')||'|'||COALESCE(s.user_agent,s.device_info,'')) fingerprint FROM sessions s JOIN payers p ON p.user_id=s.user_id WHERE s.created_at>=NOW()-INTERVAL '30 days' AND s.ip_address IS NOT NULL)
      SELECT fingerprint,array_agg(DISTINCT user_id::text) AS users FROM fp GROUP BY fingerprint HAVING COUNT(DISTINCT user_id)>=3 ORDER BY fingerprint`);
    // Actual SQL read-only proof: attempt write once per first scan, catch rejection.
    // PostgreSQL aborts txn on write error, so first probe must fail whole.
    await expect(svc.strictDeviceGroups(db)).rejects.toThrow();expect(readOnlyAttempted).toBe(true);
    const groups=await svc.strictDeviceGroups(db);
    expect(groups).toEqual(legacy);expect(groups).toHaveLength(2);
    expect(groups.every(g=>g.users.join(',')===[A,B,C].join(','))).toBe(true);
    expect(groups.map(g=>g.fingerprint).sort()).toEqual([crypto.createHash('md5').update('a|b|c').digest('hex'),crypto.createHash('md5').update('|é').digest('hex')].sort());
    await expect(svc.strictDeviceGroups(db,{maxRows:5000})).rejects.toThrow();
    expect(released).toBe(3);
    // Existing legacy cases created once; strict rerun must dedupe to exact
    // persisted IDs and evidence, not substitute HMAC fingerprint.
    gates.strictAml=false;expect((await aml.runBatchRules({client:db})).deviceLinkage).toBe(2);
    const cases=await pg.query("SELECT id::text,subject_id,severity,evidence,dedupe_key FROM oxsteed_credit_compliance_cases WHERE case_type='device_linkage' ORDER BY dedupe_key");
    expect(cases.rows).toHaveLength(6);
    gates.strictAml=true;expect((await aml.runBatchRules({client:db})).deviceLinkage).toBe(2);
    expect((await pg.query("SELECT id::text,subject_id,severity,evidence,dedupe_key FROM oxsteed_credit_compliance_cases WHERE case_type='device_linkage' ORDER BY dedupe_key")).rows).toEqual(cases.rows);
    // Out-of-scope corrupt sidecar ignored by exact historical payer/session scope.
    await pg.query("UPDATE session_device_context_private SET context_encrypted='bad' WHERE session_id IN (5108,5109,5110,5111)");
    expect(await svc.strictDeviceGroups(db)).toEqual(legacy);
    // A new structuring group is written in original order before device scan.
    // In-scope corruption fails whole device scan; no device case added and
    // following cross/large/KYC rules don't run, same as original query failure.
    await pg.query('UPDATE sessions SET ip_address=NULL WHERE id=5108'); // new payer's deliberately corrupt old device is now NULL-ineligible
    await pg.query("INSERT INTO credit_cashout_requests(user_id,created_at,status,country_code,currency,amount_minor) SELECT $1,NOW(),'paid','HT','USD',90000 FROM generate_series(1,3)",[D]);
    await pg.query("UPDATE session_device_context_private SET device_bidx=$1 WHERE session_id=5102",['0'.repeat(64)]);
    queries=[];await expect(aml.runBatchRules({client:db})).rejects.toThrow('Session device context encryption unavailable');
    expect((await pg.query("SELECT count(*)::int n FROM oxsteed_credit_compliance_cases WHERE case_type='structuring' AND subject_id=$1",[D])).rows[0].n).toBe(1);
    expect((await pg.query("SELECT count(*)::int n FROM oxsteed_credit_compliance_cases WHERE case_type='device_linkage'")).rows[0].n).toBe(6);
    expect(queries.some(sql=>sql.includes('JOIN credit_payout_destinations'))).toBe(false);
    expect(queries.some(sql=>sql.includes('INSERT INTO credit_kyc_requirements'))).toBe(false);
    // Direct source change invalidates shadow; an eligible current non-null
    // missing context also fails instead of silently removing the fraud link.
    await pg.query("UPDATE sessions SET ip_address='changed fixture' WHERE id=5102");
    await expect(svc.strictDeviceGroups(db)).rejects.toThrow();
  }finally{await pg.close();}
},120000);

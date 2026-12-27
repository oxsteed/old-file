'use strict';
const fs=require('fs'),path=require('path');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/lastLoginIpActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
const gates=require('../security/lastLoginIpActivation');
const svc=require('../security/lastLoginIpEncryption');
const keyring=require('../utils/encryptionKeyring');
jest.mock('../services/fraudCaseService',()=>({createFraudCase:jest.fn()}));
const fraud=require('../services/affiliateAntiFraudService');
const env={OXSTEED_KEK:'61'.repeat(32),ENCRYPTION_KEY:'62'.repeat(32),OXSTEED_LAST_LOGIN_IP_HMAC_KEY:'63'.repeat(32),OXSTEED_LAST_LOGIN_IP_HMAC_KEY_ID:'ip-fixture-1'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const modulePath=process.env.LAST_LOGIN_IP_PGLITE_MODULE;
const A='00000000-0000-4000-8000-000000100001',B='00000000-0000-4000-8000-000000100002',C='00000000-0000-4000-8000-000000100003',D='00000000-0000-4000-8000-000000100004',E='00000000-0000-4000-8000-000000100005',F='00000000-0000-4000-8000-000000100006',G='00000000-0000-4000-8000-000000100007';
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const suppress=(row)=>({id:row.id,__lip_source_null:row.display===null,__lip_owner:row.id,__lip_cipher:row.ip_encrypted,__lip_index:row.ip_bidx,__lip_generation:row.ip_index_key_id});
const missing=id=>({id,__lip_source_null:true,__lip_owner:null,__lip_cipher:null,__lip_index:null,__lip_generation:null});
const key=()=>svc.testOnly.prepareKeys(env);
let savedEnv;
beforeEach(()=>{resetMocks();savedEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);gates.dualWrite=true;gates.strictRead=true;});
afterEach(()=>{Object.assign(gates,{dualWrite:false,strictRead:false,ownerMaintenance:false});for(const[k,v]of Object.entries(savedEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
test('exact null absence allowed only while legacy NULL, present bad/missing/stale fails current strict hydration',()=>{
  expect(svc.hydrateDisplay(missing(A))).toEqual({id:A,last_login_ip:null});
  expect(()=>svc.hydrateDisplay({...missing(A),__lip_source_null:false})).toThrow();
  expect(()=>svc.hydrateDisplay({...missing(A),__lip_cipher:'bad'})).toThrow();
  const row={id:A,display:'192.0.2.7',equality:'02200004c0000207'};
  const projected=suppress({...row,...svc.testOnly.encode(row,key())});
  expect(svc.hydrateDisplay(projected)).toEqual({id:A,last_login_ip:'192.0.2.7'});
  for(const bad of [{__lip_source_null:true},{__lip_owner:B},{__lip_generation:'stale-key'},{__lip_index:'0'.repeat(64)},{__lip_cipher:'garbage'}])
    expect(()=>svc.hydrateDisplay({...projected,...bad})).toThrow();
  const nullRow={id:B,display:null,equality:null};
  const nullProjected=suppress({...nullRow,...svc.testOnly.encode(nullRow,key())});
  expect(svc.hydrateDisplay(nullProjected)).toEqual({id:B,last_login_ip:null});
  expect(()=>svc.hydrateDisplay({...nullProjected,__lip_source_null:false})).toThrow();
});
test('strict projection only legacy presence, no raw INET value, activation source OFF',()=>{
  expect(svc.projection()).toContain('u.last_login_ip IS NULL');
  expect(svc.projection()).not.toMatch(/SELECT u\.last_login_ip|inet_out|inet_send/);
  expect(jest.requireActual('../security/lastLoginIpActivation')).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});
});
(modulePath?test:test.skip)('actual PG scoped >5000 rows, exact equality, null coverage, stable ordering, no partial result, fraud fail closed',async()=>{
  const {PGlite}=require(modulePath),pg=new PGlite();
  const client={query:(sql,args)=>pg.query(sql,args),release:()=>{}},db={query:client.query,connect:async()=>client};
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,last_login_at timestamptz,created_at timestamptz,role text DEFAULT 'customer',deleted_at timestamptz,city text);
      CREATE TABLE marketplace_orders(id bigint PRIMARY KEY,customer_id uuid,total_cents integer,created_at timestamptz,refunded_at timestamptz);
      CREATE TABLE affiliate_commissions(order_id bigint,commission_cents integer,status text);`);
    await pg.exec(read('migrations/154_user_impersonation_notes_status.sql').match(/ALTER TABLE users\s+ADD COLUMN IF NOT EXISTS is_suspended[\s\S]*?;/)[0]);
    await pg.exec(read('migrations/20261227044400_users_last_login_ip_encryption.sql'));
    await pg.exec(`INSERT INTO users(id,created_at,city)
       SELECT ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,now(),'Fixture'
       FROM generate_series(1,5100) i`);
    await pg.query(`INSERT INTO users(id,created_at,city,role,deleted_at) VALUES
      ($1,'2020-01-01 00:00:00.000002+00','Fixture','customer',NULL),
      ($2,'2020-01-01 00:00:00.000001+00','Fixture','customer',NULL),
      ($3,NULL,'Fixture','customer',NULL),($4,now(),'Fixture','admin',NULL),
      ($5,now(),'Other','customer',NULL),($6,now(),'Fixture','customer',now()),
      ($7,now(),'Fixture','customer',NULL)`,[A,B,C,D,E,F,G]);
    await svc.writeLastLoginIp(db,'192.0.2.7',A);
    await svc.writeLastLoginIp(db,'192.0.2.7/32',B);
    await svc.writeLastLoginIp(db,'::ffff:192.0.2.7',C);
    await svc.writeLastLoginIp(db,'192.0.2.7',D);
    await svc.writeLastLoginIp(db,'192.0.2.7',E);
    await svc.writeLastLoginIp(db,'192.0.2.7',F);
    await svc.writeLastLoginIp(db,'192.0.2.7/24',G);
    const scope="u.deleted_at IS NULL AND u.role NOT IN ('admin','super_admin') AND u.city=$1";
    const groups=async(opts={})=>{
      await pg.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      try{const result=await svc.strictGroups(client,scope,['Fixture'],opts);await pg.query('COMMIT');return result;}
      catch(err){await pg.query('ROLLBACK');throw err;}
    };
    expect(await groups()).toEqual([{user_ids:[B,A]}]);
    // Full scope count and no raw labels; a 5,000-row explicit limit must fail,
    // never return an empty/partial group.
    await expect(groups({maxRows:5000})).rejects.toThrow('Last login IP encryption unavailable');
    await expect(svc.strictGroups(client,scope,['Fixture'])).rejects.toThrow(); // no read-only snapshot
    const proof=await svc.testOnly.verify(client,{env,maxRows:6000,batchSize:100});
    expect(proof).toMatchObject({complete:true,ready:false,transitionalReady:true,legacyNullAbsent:5100,authenticatedNonNullCurrent:7});
    expect(await svc.sameIpPair(client,A,B)).toBe(true);
    expect(await svc.sameIpPair(client,A,C)).toBe(false);
    expect(await svc.sameIpPair(client,A,G)).toBe(false);
    expect(await svc.sameIpPair(client,A,'00000000-0000-4000-8000-000000000001')).toBe(false);
    const rows=await pg.query(`SELECT u.id::text AS id,${svc.projection()} FROM users u ${svc.strictJoin} WHERE u.id=ANY($1::uuid[])`,[[A,B,C,G]]);
    expect(svc.hydrateDisplays(rows.rows).map(r=>r.last_login_ip).sort()).toEqual(['192.0.2.7','192.0.2.7','192.0.2.7/24','::ffff:192.0.2.7'].sort());
    await pg.query("INSERT INTO marketplace_orders VALUES(1,$1,1000,now(),null)",[A]);
    expect((await fraud.detectAffiliateeFraud(1,B,client)).should_block).toBe(true);
    expect((await fraud.detectAffiliateeFraud(1,C,client)).should_block).toBe(false);
    // Corrupt unrelated out-of-scope row must not break scoped group nor get read.
    await pg.query("UPDATE user_last_login_ip_private SET ip_encrypted='bad' WHERE user_id=$1",[D]);
    expect(await groups()).toEqual([{user_ids:[B,A]}]);
    // Corrupt in scope fails entire grouping and existing affiliate HOLD contract.
    await pg.query("UPDATE user_last_login_ip_private SET ip_bidx=$1 WHERE user_id=$2",['0'.repeat(64),B]);
    await expect(groups()).rejects.toThrow();
    expect(await fraud.detectAffiliateeFraud(1,B,client)).toBeNull();
    // Exact legacy source changed -> trigger removed sidecar, non-null unavailable.
    await pg.query("UPDATE users SET last_login_ip='198.51.100.7' WHERE id=$1",[B]);
    await expect(groups()).rejects.toThrow();
    expect(await fraud.detectAffiliateeFraud(1,B,client)).toBeNull();
    // A same-snapshot scoped exclusion is safe; not a silent truncated group.
    await pg.query("UPDATE users SET city='Other' WHERE id=$1",[B]);
    expect(await groups()).toEqual([]);
    // Verify actual trigger presence; disable in disposable PG only.
    await pg.exec('ALTER TABLE users DISABLE TRIGGER trg_user_last_login_ip_private_invalidate');
    await expect(svc.testOnly.verify(client,{env})).rejects.toThrow();
    await pg.exec('ALTER TABLE users ENABLE TRIGGER trg_user_last_login_ip_private_invalidate');
  }finally{await pg.close();}
},60000);

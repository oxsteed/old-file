'use strict';
const fs=require('fs'),path=require('path');
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/sessionDeviceContextActivation',()=>({dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn().mockResolvedValue(undefined),logUserAction:jest.fn().mockResolvedValue(undefined)}));
const gates=require('../security/sessionDeviceContextActivation');
const svc=require('../security/sessionDeviceContextEncryption');
const own=require('../controllers/adminSelfSettingsController');
const privileged=require('../controllers/superAdminController');
const {hashRefreshToken}=require('../utils/sessionContext');
const {logAdminAction}=require('../services/auditService');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'71'.repeat(32),ENCRYPTION_KEY:'72'.repeat(32),OXSTEED_SESSION_DEVICE_HMAC_KEY:'73'.repeat(32),OXSTEED_SESSION_DEVICE_HMAC_KEY_ID:'device-fixture-1'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const mod=process.env.SESSION_CONTEXT_PGLITE_MODULE;
const A='00000000-0000-4000-8000-000000000abc',B='00000000-0000-4000-8000-000000000222',SUPER='00000000-0000-4000-8000-000000000333';
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const response=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
const ownReq={user:{id:A,role:'customer'},headers:{cookie:'oxsteed_rt=fixture-current-only'},params:{},query:{}};
const adminReq={user:{id:SUPER,role:'super_admin'},params:{userId:A.toUpperCase()},query:{},headers:{},get:()=>null};
test('existing route guards shared own and super-only admin unchanged',()=>{
  expect(read('routes/users.js')).toContain("router.get('/me/sessions', authenticatedLimiter, authenticate, listMySessions);");
  expect(read('routes/admin.js')).toContain("router.get('/settings/me/sessions', requireAdmin, selfSettingsCtrl.listMySessions);");
  expect(read('routes/admin.js')).toContain("router.get('/super/users/:userId/sessions', requireSuperAdmin, superCtrl.listUserSessions);");
});
(mod?test:test.skip)('actual PG own and privileged display scope/current/ordering/limit/audit parity, fresh NULL and corruption',async()=>{
  const {PGlite}=require(mod),pg=new PGlite(),saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    resetMocks();Object.assign(process.env,env);gates.dualWrite=true;
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,email text)');
    await pg.exec(read('migrations/025_merge_legacy_unique_fields.sql').match(/CREATE TABLE IF NOT EXISTS sessions\s*\([\s\S]*?;/)[0]);
    await pg.exec('ALTER TABLE sessions ADD COLUMN is_revoked boolean DEFAULT false');
    await pg.exec(read('migrations/777_session_context.sql'));
    await pg.exec(read('migrations/765_session_absolute_expiry.sql').match(/ALTER TABLE sessions ADD COLUMN IF NOT EXISTS absolute_expires_at TIMESTAMPTZ;/)[0]);
    await pg.exec(read('migrations/20261227045200_session_device_context_encryption.sql'));
    await pg.query("INSERT INTO users VALUES($1,'a@example.invalid'),($2,'b@example.invalid'),($3,'super@example.invalid')",[A,B,SUPER]);
    const insert=(id,owner,hash,ip,ua,device,valid,revoked,expired)=>pg.query(`INSERT INTO sessions(id,user_id,refresh_token,ip_address,user_agent,device_info,is_valid,is_revoked,created_at,last_used_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,'2020-01-01',NOW()+(($1::int)*interval '1 second'),CASE WHEN $9::boolean THEN NOW()-INTERVAL '1 day' ELSE NOW()+INTERVAL '1 day' END)`,[id,owner,hash,ip,ua,device,valid,revoked,expired]);
    await insert(1,A,hashRefreshToken('fixture-current-only'),'synthetic ip',null,'device fallback',true,false,false);
    await insert(2,A,'fixture-hash-2',null,null,null,true,false,false);
    await insert(3,A,'fixture-hash-3','',null,'',false,true,false);
    await insert(4,A,'fixture-hash-4','expired fixture','','ignored',true,false,true);
    await insert(5,B,'fixture-hash-5','foreign fixture','foreign',null,true,false,false);
    // More than 100 older revoked rows; own list excludes them, admin limit unchanged.
    await pg.query(`INSERT INTO sessions(id,user_id,refresh_token,is_valid,is_revoked,created_at,last_used_at,expires_at)
       SELECT i,$1,'fixture-hash-'||i::text,false,true,'2019-01-01','2019-01-01'::timestamptz+i*interval '1 second','2020-01-01'
       FROM generate_series(6,110) i`,[A]);
    let seen=[];
    mockQuery.mockImplementation(async(sql,args=[])=>{
      seen.push(sql);const r=await pg.query(sql,args.map(v=>v===undefined?null:v));return {...r,rowCount:r.affectedRows??r.rows.length};
    });
    const client={query:mockQuery,release:jest.fn()};Pool.mockConnect.mockResolvedValue(client);
    const db={query:mockQuery,connect:async()=>client};
    await svc.writeContext(db,hashRefreshToken('fixture-current-only'),null,null);
    await svc.writeContext(db,'fixture-hash-3',null,null);
    await svc.writeContext(db,'fixture-hash-4',null,null);
    await svc.writeContext(db,'fixture-hash-5',null,null);
    const proof=await svc.testOnly.verify(client,{env,batchSize:10});
    expect(proof).toMatchObject({complete:true,ready:false,transitionalReady:true,authenticatedCurrent:4,legacyAllNullAbsent:106});
    const oldOwn=response(),oldAdmin=response(),next=jest.fn();
    await own.listMySessions(ownReq,oldOwn,next);await privileged.listUserSessions(adminReq,oldAdmin);
    expect(next).not.toHaveBeenCalled();
    const ownData=oldOwn.json.mock.calls[0][0].sessions,adminData=oldAdmin.json.mock.calls[0][0].sessions;
    expect(ownData.map(x=>x.id).sort()).toEqual([1,2]);
    expect(ownData.find(x=>x.id===1)).toMatchObject({is_current:true,ip_address:'synthetic ip',user_agent:'device fallback'});
    expect(ownData.find(x=>x.id===2)).toMatchObject({is_current:false,ip_address:null,user_agent:null});
    expect(adminData).toHaveLength(100);expect(adminData.map(x=>x.id)).not.toContain(5);
    expect(adminData.find(x=>x.id===3)).toMatchObject({ip_address:'',user_agent:'',is_valid:false,is_revoked:true});
    expect(adminData.find(x=>x.id===4)).toMatchObject({user_agent:'',ip_address:'expired fixture'});
    gates.strictDisplay=true;seen=[];logAdminAction.mockClear();
    const strictOwn=response(),strictAdmin=response();
    await own.listMySessions(ownReq,strictOwn,next);await privileged.listUserSessions(adminReq,strictAdmin);
    expect(next).not.toHaveBeenCalled();
    expect(strictOwn.json.mock.calls[0][0]).toEqual(oldOwn.json.mock.calls[0][0]);
    expect(strictAdmin.json.mock.calls[0][0]).toEqual(oldAdmin.json.mock.calls[0][0]);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({action:'user_sessions_viewed',targetId:A.toUpperCase()}));
    expect(JSON.stringify(strictAdmin.json.mock.calls[0][0])).not.toMatch(/__ctx_|refresh_token|access_token_hash|device_info|v2\./);
    expect(seen.filter(sql=>sql.includes('FROM sessions s')).every(sql=>!sql.includes('COALESCE(s.user_agent, s.device_info)')&&sql.includes('s.ip_address IS NULL')&&sql.includes('s.user_agent IS NULL')&&sql.includes('s.device_info IS NULL'))).toBe(true);
    // Foreign corruption cannot affect either exact owner scope.
    await pg.query("UPDATE session_device_context_private SET context_encrypted='bad' WHERE session_id=5");
    const f=response();await own.listMySessions(ownReq,f,next);expect(f.json.mock.calls[0][0]).toEqual(oldOwn.json.mock.calls[0][0]);
    // Missing but non-null legacy UA cannot be called no-context.
    await pg.query("UPDATE sessions SET user_agent='legacy UA only' WHERE id=2");
    const bad=response(),n=jest.fn();await own.listMySessions(ownReq,bad,n);
    expect(n.mock.calls[0][0].message).toBe('Session device context encryption unavailable');expect(bad.json).not.toHaveBeenCalled();
    logAdminAction.mockClear();const badAdmin=response();await privileged.listUserSessions(adminReq,badAdmin);
    expect(badAdmin.status).toHaveBeenCalledWith(500);expect(logAdminAction).not.toHaveBeenCalled();
  }finally{
    Object.assign(gates,{dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false});
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},60000);

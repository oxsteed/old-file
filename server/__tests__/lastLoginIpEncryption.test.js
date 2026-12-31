'use strict';
const fs=require('fs'),path=require('path');
jest.mock('../security/lastLoginIpActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
const activation=require('../security/lastLoginIpActivation');
const svc=require('../security/lastLoginIpEncryption');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'81'.repeat(32),ENCRYPTION_KEY:'82'.repeat(32),OXSTEED_LAST_LOGIN_IP_HMAC_KEY:'83'.repeat(32),OXSTEED_LAST_LOGIN_IP_HMAC_KEY_ID:'ip-fixture-1'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',c='00000000-0000-4000-8000-000000000003',d='00000000-0000-4000-8000-000000000004',e='00000000-0000-4000-8000-000000000005';
const modulePath=process.env.LAST_LOGIN_IP_PGLITE_MODULE;
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const source={id:a,display:'192.0.2.7',equality:'02200004c0000207'};
test('hard OFF owner gate refuses before database connect, legacy SQL exact for both modes',async()=>{
  const gates=jest.requireActual('../security/lastLoginIpActivation');expect(gates).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});expect(Object.isFrozen(gates)).toBe(true);
  const db={query:jest.fn().mockResolvedValue({rows:[]}),connect:jest.fn()};
  await svc.writeLastLoginIp(db,'fixture',a);
  await svc.writeLastLoginIp(db,null,b,{touchTimestamp:true});
  expect(db.query.mock.calls).toEqual([
    ['UPDATE users SET last_login_ip = $1 WHERE id = $2',['fixture',a]],
    ['UPDATE users SET last_login_at = NOW(), last_login_ip = $1 WHERE id = $2',[null,b]],
  ]);
  await expect(svc.runOwnerMaintenance({pool:db})).rejects.toThrow('Last login IP encryption unavailable');
  expect(db.connect).not.toHaveBeenCalled();
});
test('six source callsites preserve combined vs separate time and nonfatal semantics',()=>{
  for(const [name,count,mode] of [['authController',2,false],['logisticsInternalAccessController',1,false],['passkeyController',1,true],['userPasskeyController',2,true]]){
    const s=read('controllers/'+name+'.js');
    const calls=s.match(/await writeLastLoginIp\([^\n]+\.catch\(\(\) => \{\}\);/g);
    expect(calls).toHaveLength(count);
    for(const call of calls)expect(call.includes('touchTimestamp: true')).toBe(mode);
    if(!mode)expect(s).toContain('UPDATE users SET last_login_at = NOW() WHERE id = $1');
    expect(s).toContain('INSERT INTO user_login_history');
    expect(s).not.toContain('UPDATE users SET last_login_ip = $1');
  }
  const passkeys=read('controllers/userPasskeyController.js');
  const strict=passkeys.slice(passkeys.indexOf('async function completeBoundDirectSession('),passkeys.indexOf('async function issueUserSession('));
  const legacy=passkeys.slice(passkeys.indexOf('async function issueUserSession('),passkeys.indexOf('async function verifyAuthentication('));
  const strictWrite='await writeLastLoginIp(db, req.ip || null, current.id, { touchTimestamp: true }).catch(() => {});';
  const legacyWrite='await writeLastLoginIp(db, req.ip || null, user.id, { touchTimestamp: true }).catch(() => {});';
  expect(strict).toContain(strictWrite);
  expect(legacy).toContain(legacyWrite);
  expect(strict.indexOf('if (!committed) return res.status(401)')).toBeGreaterThan(strict.indexOf('const committed = await commitVerifiedDirectPasskey(db,'));
  expect(strict.indexOf(strictWrite)).toBeGreaterThan(strict.indexOf('const { user: current, tokens, issued } = committed;'));
  expect(strict.indexOf(strictWrite)).toBeGreaterThan(strict.indexOf('if (!committed) return res.status(401)'));
  expect(legacy.indexOf(legacyWrite)).toBeGreaterThan(legacy.indexOf('const issued = await insertSession(db, { user, tokens });'));
  const commit=read('security/userPasskeyPostVerifyCommit.js');
  expect(commit.indexOf("if (committed.command !== 'COMMIT')")).toBeGreaterThan(commit.indexOf("const committed = await client.query('COMMIT')"));
  expect(commit.indexOf('return receipt;')).toBeGreaterThan(commit.indexOf("if (committed.command !== 'COMMIT')"));
  expect(passkeys).toMatch(/if \(userPasskeyPostVerifyCommit === true\) \{[\s\S]*?return await completeBoundDirectSession\(user, generation, stored, counter, req, res\)/);
  const activation=jest.requireActual('../security/userContactReadActivation');
  expect(activation.userPasskeyPostVerifyCommit).toBe(false);
  expect(Object.isFrozen(activation)).toBe(true);
});
test.each([{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:undefined},{...env,OXSTEED_LAST_LOGIN_IP_HMAC_KEY:undefined},{...env,OXSTEED_LAST_LOGIN_IP_HMAC_KEY:env.OXSTEED_KEK},{...env,OXSTEED_IP_HMAC_KEY:env.OXSTEED_LAST_LOGIN_IP_HMAC_KEY},{...env,OXSTEED_LAST_LOGIN_IP_HMAC_KEY_ID:undefined}])('explicit dedicated wrapped and equality key required',bad=>{
  expect(()=>svc.testOnly.prepareKeys(bad)).toThrow('Last login IP encryption unavailable');
});
test('typed owner-bound encryption and index check, null distinct, wrong owner fails',()=>{
  const keys=svc.testOnly.prepareKeys(env),cipher=svc.testOnly.encode(source,keys);
  const row={...source,...cipher,sidecar_id:a};
  expect(svc.testOnly.inspect(row,keys)).toBe('authenticatedCurrent');
  expect(svc.testOnly.inspect({...row,id:b,sidecar_id:b},keys)).toBe('invalid');
  expect(svc.testOnly.inspect({...row,ip_bidx:'0'.repeat(64)},keys)).toBe('indexMismatch');
  expect(svc.testOnly.inspect({...row,ip_index_key_id:'ip-other'},keys)).toBe('staleIndexGeneration');
  const n={id:b,display:null,equality:null};const nc=svc.testOnly.encode(n,keys);
  expect(nc.ip_bidx).toBeNull();expect(svc.testOnly.authenticate({...n,...nc},keys).value).toBeNull();
  expect(()=>svc.testOnly.encode({id:b,display:null,equality:source.equality},keys)).toThrow();
});
test('registry keeps legacy debt and only the new sidecar classified; generic rotation not used',()=>{
  const registry=require('../security/dataClassificationRegistry.json');
  expect(registry.tables['public.users'].last_login_ip[1]).toBe('plaintext-debt');
  expect(registry.tables['public.user_last_login_ip_private'].ip_encrypted[1]).toBe('encrypted');
  expect(registry.tables['public.user_last_login_ip_private'].ip_bidx[1]).toBe('hashed');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(x=>x.table==='public.user_last_login_ip_private')).toBe(false);
});
(modulePath?test:test.skip)('actual canonical INET SQL aliases, masks, mapped IPv6, atomic timestamp distinction and owner proof CAS',async()=>{
  const {PGlite}=require(modulePath),pg=new PGlite();
  const original=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,last_login_at timestamptz)');
    // Execute the original migration statement introducing the column and status fields.
    const migration=read('migrations/154_user_impersonation_notes_status.sql').match(/ALTER TABLE users\s+ADD COLUMN IF NOT EXISTS is_suspended[\s\S]*?;/)[0];
    await pg.exec(migration);
    const ddl=read('migrations/20261227044400_users_last_login_ip_encryption.sql');await pg.exec(ddl);await pg.exec(ddl);
    await pg.query("INSERT INTO users(id,last_login_at) SELECT x,'2020-01-01 01:02:03.123456+00' FROM unnest($1::uuid[]) x",[[a,b,c,d,e]]);
    const keyset=[a,b,c,d,e];let failStage=false;
    const client={query:async(sql,args=[])=>{
      if(failStage&&sql.startsWith('INSERT INTO public.user_last_login_ip_private'))throw Error('synthetic failure');
      const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};
    },release:()=>{}};
    const db={query:client.query,connect:async()=>client};
    await svc.writeLastLoginIp(db,'192.0.2.7',a); // legacy no sidecar
    expect((await pg.query('SELECT count(*)::int n FROM user_last_login_ip_private')).rows[0].n).toBe(0);
    const missing=await svc.testOnly.verify(client,{env,batchSize:2});expect(missing).toMatchObject({complete:true,ready:false,checked:5,missing:5,nullSource:4,nonNullSource:1});
    const prior=(await pg.query('SELECT id::text,last_login_at::text FROM users ORDER BY id')).rows;
    expect((await svc.testOnly.repair(client,{env})).changed).toBe(5);
    expect((await pg.query('SELECT id::text,last_login_at::text FROM users ORDER BY id')).rows).toEqual(prior);
    expect((await svc.testOnly.verify(client,{env,maxRows:4}))).toMatchObject({complete:false,ready:false,checked:4});
    expect((await svc.testOnly.verify(client,{env}))).toMatchObject({complete:true,ready:true,authenticatedCurrent:5});
    Object.assign(process.env,env);activation.dualWrite=true;
    const get=async(id)=>(await pg.query(`SELECT u.id::text AS id,u.last_login_at::text,inet_out(u.last_login_ip)::text display,encode(inet_send(u.last_login_ip),'hex') equality,
      p.user_id::text sidecar_id,p.ip_encrypted,p.ip_bidx,p.ip_index_key_id FROM users u JOIN user_last_login_ip_private p ON p.user_id=u.id WHERE u.id=$1`,[id])).rows[0];
    const keys=svc.testOnly.prepareKeys(env);
    await svc.writeLastLoginIp(db,'192.0.2.7/32',b);
    await svc.writeLastLoginIp(db,'::ffff:192.0.2.7',c);
    await svc.writeLastLoginIp(db,'192.0.2.7/24',d);
    await svc.writeLastLoginIp(db,null,e);
    const rows=await Promise.all(keyset.map(get));
    expect(rows[0].ip_bidx).toBe(rows[1].ip_bidx);
    expect(rows[0].ip_bidx).not.toBe(rows[2].ip_bidx);
    expect(rows[0].ip_bidx).not.toBe(rows[3].ip_bidx);
    expect(rows[4].ip_bidx).toBeNull();
    expect(rows.map(x=>svc.testOnly.authenticate(x,keys).value)).toEqual(rows.map(x=>svc.testOnly.sourceValue(x)));
    expect(rows.map(x=>x.display)).toEqual(['192.0.2.7','192.0.2.7','::ffff:192.0.2.7','192.0.2.7/24',null]);
    expect(rows.every((x,i)=>x.last_login_at===prior[i].last_login_at)).toBe(true);
    await svc.writeLastLoginIp(db,'192.0.2.8/24',c);
    expect((await get(c)).ip_bidx).not.toBe((await get(d)).ip_bidx); // host bits within same mask remain distinct
    await svc.writeLastLoginIp(db,'2001:db8::1/64',a);
    await svc.writeLastLoginIp(db,'2001:0db8:0000:0000:0000:0000:0000:0001/64',b,{touchTimestamp:true});
    expect((await get(a)).ip_bidx).toBe((await get(b)).ip_bidx);
    expect((await get(a)).last_login_at).toBe(prior[0].last_login_at);
    expect((await get(b)).last_login_at).not.toBe(prior[1].last_login_at);
    const old=await get(b);failStage=true;
    await expect(svc.writeLastLoginIp(db,'198.51.100.9',b,{touchTimestamp:true})).rejects.toThrow();
    expect(await get(b)).toEqual(old);failStage=false;
    await expect(svc.writeLastLoginIp(db,'invalid-fixture',b,{touchTimestamp:true})).rejects.toThrow();
    expect(await get(b)).toEqual(old);
    // Original transaction distinction: a separate timestamp update remains committed
    // even if the subsequent nonfatal IP update fails.
    await pg.query('UPDATE users SET last_login_at=NOW() WHERE id=$1',[a]);const separate=await get(a);
    failStage=true;await expect(svc.writeLastLoginIp(db,'198.51.100.9',a)).rejects.toThrow();failStage=false;
    expect(await get(a)).toEqual(separate);
    // Actual read-only proof rejects write attempts.
    let readOnly=false;
    const probe={query:async(sql,args)=>{
      const r=await pg.query(sql,args);
      if(sql.startsWith('BEGIN')){try{await pg.query('DELETE FROM user_last_login_ip_private');}catch(err){readOnly=/read-only/i.test(err.message);}await pg.query('ROLLBACK');throw Error('fixture probe');}
      return r;
    }};
    await expect(svc.testOnly.verify(probe,{env})).rejects.toThrow();expect(readOnly).toBe(true);
    const retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('address',keys.ring.keys.get('address-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'user-last-login-ip:v1:'+JSON.stringify(svc.testOnly.sourceValue(old)),
      {purpose:'address',table:'user_last_login_ip_private',column:'ip_encrypted',rowId:b});
    await pg.query('UPDATE user_last_login_ip_private SET ip_encrypted=$1 WHERE user_id=$2',[retired,b]);
    expect((await svc.testOnly.verify(client,{env})).authenticatedRetired).toBe(1);
    expect((await svc.testOnly.repair(client,{env,mode:'rotate'})).changed).toBe(1);
    await pg.query("UPDATE user_last_login_ip_private SET ip_index_key_id='old-key' WHERE user_id=$1",[b]);
    expect((await svc.testOnly.verify(client,{env})).staleIndexGeneration).toBe(1);
    await pg.query('UPDATE user_last_login_ip_private SET ip_index_key_id=$1,ip_bidx=$2 WHERE user_id=$3',[keys.indexId,'0'.repeat(64),b]);
    expect((await svc.testOnly.verify(client,{env})).indexMismatch).toBe(1);
    expect((await svc.testOnly.repair(client,{env})).changed).toBe(0);
    await pg.query('UPDATE user_last_login_ip_private SET ip_encrypted=$1 WHERE user_id=$2',[(await get(a)).ip_encrypted,b]);
    expect((await svc.testOnly.verify(client,{env})).invalid).toBe(1);
    // Source change deletes only derived sidecar, then exact apply can repair.
    await pg.query("UPDATE users SET last_login_ip='198.51.100.10/25' WHERE id=$1",[b]);
    expect((await svc.testOnly.verify(client,{env})).missing).toBe(1);
    // Simulate a source change in the same synthetic transaction immediately
    // before the guarded INSERT; the actual PostgreSQL CAS must skip it.
    let raced=false;
    const race={query:async(sql,args)=>{
      if(!raced&&sql.startsWith('INSERT INTO public.user_last_login_ip_private')){
        raced=true;await pg.query("UPDATE users SET last_login_ip='198.51.100.11/25' WHERE id=$1",[b]);
      }
      return client.query(sql,args);
    }};
    expect((await svc.testOnly.repair(race,{env}))).toMatchObject({changed:0,skipped:1});
    expect(raced).toBe(true);
    expect((await svc.testOnly.verify(client,{env})).missing).toBe(1);
    expect((await svc.testOnly.repair(client,{env})).changed).toBe(1);
    expect((await svc.testOnly.verify(client,{env})).ready).toBe(true);
    await pg.query('DELETE FROM users WHERE id=$1',[e]);
    expect((await pg.query('SELECT count(*)::int n FROM user_last_login_ip_private WHERE user_id=$1',[e])).rows[0].n).toBe(0);
  } finally{
    activation.dualWrite=false;
    for(const[k,v]of Object.entries(original)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},30000);

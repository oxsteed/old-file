'use strict';
const fs=require('fs'),path=require('path');
jest.mock('../security/sessionDeviceContextActivation',()=>({dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false}));
const activation=require('../security/sessionDeviceContextActivation');
const svc=require('../security/sessionDeviceContextEncryption');
const {recordSessionContext}=require('../utils/sessionContext');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'71'.repeat(32),ENCRYPTION_KEY:'72'.repeat(32),OXSTEED_SESSION_DEVICE_HMAC_KEY:'73'.repeat(32),OXSTEED_SESSION_DEVICE_HMAC_KEY_ID:'device-fixture-1'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222';
const token=n=>Number(n).toString(16).padStart(64,'0'); // synthetic hashes only
const mod=process.env.SESSION_CONTEXT_PGLITE_MODULE;
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const source={id:'1',user_id:A,ip_address:'fixture',user_agent:null,device_info:'synthetic',equality_hex:Buffer.from('fixture|synthetic').toString('hex')};
test('source gates hard OFF and actual current writer preserves SQL, inputs, nonfatal contract',async()=>{
  expect(jest.requireActual('../security/sessionDeviceContextActivation')).toEqual({dualWrite:false,strictDisplay:false,strictAml:false,ownerMaintenance:false});
  expect(Object.isFrozen(jest.requireActual('../security/sessionDeviceContextActivation'))).toBe(true);
  const db={query:jest.fn().mockResolvedValue({rows:[]}),connect:jest.fn()};
  await recordSessionContext(db,token(1),{ip:'a'.repeat(70),headers:{'user-agent':'x'.repeat(600)}});
  expect(db.query.mock.calls[0][0]).toBe(`UPDATE sessions
          SET last_used_at = NOW(),
              ip_address = COALESCE($2, ip_address),
              user_agent = COALESCE($3, user_agent)
        WHERE refresh_token = $1`);
  expect(db.query.mock.calls[0][1]).toEqual([token(1),'a'.repeat(64),'x'.repeat(512)]);
  db.query.mockRejectedValueOnce(Error('fixture failure'));
  await expect(recordSessionContext(db,token(2),{})).resolves.toBeUndefined();
  await expect(svc.runOwnerMaintenance({pool:db})).rejects.toThrow('Session device context encryption unavailable');
  expect(db.connect).not.toHaveBeenCalled();
});
test.each([{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:undefined},{...env,OXSTEED_SESSION_DEVICE_HMAC_KEY:undefined},{...env,OXSTEED_SESSION_DEVICE_HMAC_KEY:env.OXSTEED_KEK},{...env,OXSTEED_LAST_LOGIN_IP_HMAC_KEY:env.OXSTEED_SESSION_DEVICE_HMAC_KEY},{...env,OXSTEED_SESSION_DEVICE_HMAC_KEY_ID:undefined}])('dedicated wrapped and HMAC keys required',bad=>{
  expect(()=>svc.testOnly.prepareKeys(bad)).toThrow('Session device context encryption unavailable');
});
test('exact type and composite row/owner binding: source SQL byte equality, empty overrides fallback',()=>{
  const keys=svc.testOnly.prepareKeys(env),cipher=svc.testOnly.encode(source,keys);
  const row={...source,...cipher,sidecar_id:'1'};
  expect(svc.testOnly.inspect(row,keys)).toBe('authenticatedCurrent');
  expect(svc.testOnly.inspect({...row,id:'2',sidecar_id:'2'},keys)).toBe('invalid');
  expect(svc.testOnly.inspect({...row,user_id:B},keys)).toBe('invalid');
  expect(svc.testOnly.inspect({...row,user_id:null},keys)).toBe('ownerless');
  expect(svc.testOnly.inspect({...row,device_bidx:'0'.repeat(64)},keys)).toBe('indexMismatch');
  expect(svc.testOnly.inspect({...row,device_index_key_id:'old-key'},keys)).toBe('staleIndexGeneration');
  expect(()=>svc.testOnly.encode({...source,equality_hex:'00'},keys)).toThrow();
  const empty={...source,user_agent:'',equality_hex:Buffer.from('fixture|').toString('hex')};
  expect(svc.testOnly.encode(empty,keys).device_bidx).not.toBe(cipher.device_bidx);
  const n={...source,ip_address:null,user_agent:null,device_info:null,equality_hex:null};const nc=svc.testOnly.encode(n,keys);
  expect(nc.device_bidx).toBeNull();expect(svc.testOnly.authenticate({...n,...nc},keys).value).toEqual({ip_address:null,user_agent:null,device_info:null});
});
test('legacy debt retained; existing AML dedupe and no session token schema mutation',()=>{
  const r=require('../security/dataClassificationRegistry.json');
  for(const f of ['ip_address','user_agent','device_info'])expect(r.tables['public.sessions'][f][1]).toBe('plaintext-debt');
  expect(r.tables['public.session_device_context_private'].context_encrypted[1]).toBe('encrypted');
  expect(r.tables['public.session_device_context_private'].device_bidx[1]).toBe('hashed');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(x=>x.table==='public.session_device_context_private')).toBe(false);
  expect(read('services/creditCompliance/amlRules.js')).toContain("md5(COALESCE(s.ip_address, '') || '|' || COALESCE(s.user_agent, s.device_info, ''))");
  expect(read('services/creditCompliance/amlRules.js')).toContain('aml:device:${d.fingerprint}:${userId}');
});
(mod?test:test.skip)('actual canonical PG context writes, ownerless/duplicate rollback, exact concat/null/empty, bounded owner proof and CAS',async()=>{
  const {PGlite}=require(mod),pg=new PGlite(),saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
    await pg.exec(read('migrations/025_merge_legacy_unique_fields.sql').match(/CREATE TABLE IF NOT EXISTS sessions\s*\([\s\S]*?;/)[0]);
    await pg.exec('ALTER TABLE sessions ADD COLUMN is_revoked boolean DEFAULT false');
    await pg.exec(read('migrations/777_session_context.sql'));
    const ddl=read('migrations/20261227045200_session_device_context_encryption.sql');await pg.exec(ddl);await pg.exec(ddl);
    await pg.query('INSERT INTO users VALUES($1),($2)',[A,B]);
    const insert=async(id,owner,hash,ip,ua,device)=>pg.query(`INSERT INTO sessions(id,user_id,refresh_token,ip_address,user_agent,device_info,created_at,last_used_at,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,'2020-01-01 00:00:00.123456+00','2020-01-01 00:00:00.123457+00','2099-01-01')`,[id,owner,hash,ip,ua,device]);
    await insert(0,A,token(1),null,null,null);
    await insert(1,A,token(2),'a|b','c',null);
    await insert(2,B,token(3),'a','b|c','ignored');
    await insert(3,A,token(4),'',null,'');
    await insert(4,A,token(5),'fixture',null,'fallback');
    await insert(5,B,token(6),'fixture','','fallback');
    await insert(6,null,token(7),null,null,null);
    await insert(7,A,token(8),null,'x'.repeat(65537),null);
    await insert(8,A,token(9),'old','old',null);
    await insert(9,B,token(9),'foreign','foreign',null);
    await insert(10,A,token(10),null,null,null);
    let failStage=false;
    const client={query:async(sql,args=[])=>{
      if(failStage&&sql.startsWith('INSERT INTO public.session_device_context_private'))throw Error('synthetic sidecar failure');
      const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
    },release:()=>{}};
    const db={query:client.query,connect:async()=>client};
    const rawRows=async()=>(await pg.query('SELECT id,ip_address,user_agent,device_info,last_used_at::text FROM sessions ORDER BY id')).rows;
    await recordSessionContext(db,token(1),{ip:'legacy',headers:{'user-agent':'legacy ua'}});
    expect((await pg.query('SELECT count(*)::int n FROM session_device_context_private')).rows[0].n).toBe(0);
    const before=await rawRows();
    const missing=await svc.testOnly.verify(client,{env,batchSize:3});
    expect(missing).toMatchObject({complete:true,ready:false,checked:11,missing:9,ownerless:1,oversized:1,ambiguousRefreshGroups:1,allNullSource:2});
    expect(await svc.testOnly.repair(client,{env,limit:25})).toMatchObject({changed:9,invalid:2});
    expect(await rawRows()).toEqual(before);
    expect(await svc.testOnly.verify(client,{env,maxRows:5})).toMatchObject({complete:false,ready:false,checked:5});
    const get=async(id)=>(await pg.query(`SELECT s.id::text id,s.user_id::text user_id,s.ip_address,s.user_agent,s.device_info,s.last_used_at::text,
      CASE WHEN s.ip_address IS NOT NULL THEN encode(convert_to(COALESCE(s.ip_address,'') || '|' || COALESCE(s.user_agent,s.device_info,''),'UTF8'),'hex') END equality_hex,
      p.session_id::text sidecar_id,p.context_encrypted,p.device_bidx,p.device_index_key_id
      FROM sessions s LEFT JOIN session_device_context_private p ON p.session_id=s.id WHERE s.id=$1`,[id])).rows[0];
    const keys=svc.testOnly.prepareKeys(env);
    expect((await get(1)).device_bidx).toBe((await get(2)).device_bidx); // exact delimiter collision retained
    expect((await get(3)).device_bidx).not.toBeNull(); // non-null empty IP eligible
    expect((await get(10)).device_bidx).toBeNull();
    expect(svc.testOnly.authenticate(await get(10),keys).value).toEqual({ip_address:null,user_agent:null,device_info:null});
    expect((await get(4)).device_bidx).not.toBe((await get(5)).device_bidx); // NULL UA fallback differs from empty UA
    Object.assign(process.env,env);activation.dualWrite=true;
    await recordSessionContext(db,token(2),{ip:'fixture',headers:{'user-agent':'é'}});
    await recordSessionContext(db,token(3),{ip:'fixture',headers:{'user-agent':'é'}});
    expect((await get(1)).device_bidx).not.toBe((await get(2)).device_bidx); // exact bytes, no Unicode normalization
    await recordSessionContext(db,token(5),{headers:{'user-agent':''}});
    const updated=await get(4);expect(updated).toMatchObject({ip_address:'fixture',user_agent:'',device_info:'fallback'});
    expect(updated.device_bidx).toBe((await get(5)).device_bidx);
    expect(updated.last_used_at).not.toBe(before.find(x=>x.id===4).last_used_at);
    expect(svc.testOnly.authenticate(updated,keys).value).toEqual({ip_address:'fixture',user_agent:'',device_info:'fallback'});
    // COALESCE null inputs retain exact prior values, no normalization.
    await recordSessionContext(db,token(5),{});
    expect((await get(4)).device_bidx).toBe(updated.device_bidx);
    const old=await rawRows();failStage=true;
    await expect(recordSessionContext(db,token(5),{ip:'new fixture'})).resolves.toBeUndefined();
    failStage=false;expect(await rawRows()).toEqual(old);
    await recordSessionContext(db,token(5),{ip:'x'.repeat(50)}); // actual old VARCHAR45 error stays nonfatal
    expect(await rawRows()).toEqual(old);
    await recordSessionContext(db,token(9),{ip:'ambiguous fixture',headers:{'user-agent':'ambiguous'}});
    expect(await rawRows()).toEqual(old); // both rows untouched
    await recordSessionContext(db,token(7),{ip:'ownerless fixture'});
    expect(await rawRows()).toEqual(old);
    // Delete synthetic blockers, then prove all remaining rows current.
    await pg.query('DELETE FROM sessions WHERE id=ANY($1::int[])',[[6,7,9]]);
    expect(await svc.testOnly.verify(client,{env})).toMatchObject({complete:true,ready:true,ambiguousRefreshGroups:0});
    const old4=await get(4),retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('address',keys.ring.keys.get('address-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'session-device-context:v1:'+JSON.stringify(svc.testOnly.sourceValue(old4)),
      {purpose:'address',table:'session_device_context_private',column:'context_encrypted',rowId:JSON.stringify(['4',A])});
    await pg.query('UPDATE session_device_context_private SET context_encrypted=$1 WHERE session_id=4',[retired]);
    expect((await svc.testOnly.verify(client,{env})).authenticatedRetired).toBe(1);
    expect((await svc.testOnly.repair(client,{env,mode:'rotate'})).changed).toBe(1);
    await pg.query("UPDATE session_device_context_private SET device_index_key_id='old-key' WHERE session_id=4");
    expect((await svc.testOnly.verify(client,{env})).staleIndexGeneration).toBe(1);
    await pg.query('UPDATE session_device_context_private SET device_index_key_id=$1,device_bidx=$2 WHERE session_id=4',[keys.indexId,'0'.repeat(64)]);
    expect((await svc.testOnly.verify(client,{env})).indexMismatch).toBe(1);
    expect((await svc.testOnly.repair(client,{env})).changed).toBe(0);
    await pg.query('UPDATE session_device_context_private SET context_encrypted=$1 WHERE session_id=4',[(await get(5)).context_encrypted]);
    expect((await svc.testOnly.verify(client,{env})).invalid).toBe(1);
    // Trigger invalidates derived metadata only; actual guarded CAS skip when
    // a synthetic same-transaction source change is injected before INSERT.
    await pg.query("UPDATE sessions SET device_info='fixture changed' WHERE id=4");
    expect((await svc.testOnly.verify(client,{env})).missing).toBe(1);
    let raced=false;
    const race={query:async(sql,args)=>{
      if(!raced&&sql.startsWith('INSERT INTO public.session_device_context_private')){
        raced=true;await pg.query("UPDATE sessions SET device_info='fixture raced' WHERE id=4");
      }
      return client.query(sql,args);
    }};
    expect(await svc.testOnly.repair(race,{env})).toMatchObject({changed:0,skipped:1});expect(raced).toBe(true);
    expect((await svc.testOnly.repair(client,{env})).changed).toBe(1);
    expect((await svc.testOnly.verify(client,{env})).ready).toBe(true);
    let readOnly=false;
    const probe={query:async(sql,args)=>{
      const r=await pg.query(sql,args);
      if(sql.startsWith('BEGIN')){try{await pg.query('DELETE FROM session_device_context_private');}catch(err){readOnly=/read-only/i.test(err.message);}await pg.query('ROLLBACK');throw Error('fixture probe');}
      return r;
    }};
    await expect(svc.testOnly.verify(probe,{env})).rejects.toThrow();expect(readOnly).toBe(true);
    await pg.query('DELETE FROM users WHERE id=$1',[B]);
    expect((await pg.query('SELECT count(*)::int n FROM session_device_context_private WHERE session_id IN (2,5)')).rows[0].n).toBe(0);
  }finally{
    activation.dualWrite=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},60000);

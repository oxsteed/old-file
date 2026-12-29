'use strict';
const fs=require('node:fs'),path=require('node:path');
jest.mock('../security/loginAgreementIpActivation',()=>({dualWrite:false,ownerMaintenance:false}));
const activation=require('../security/loginAgreementIpActivation');
const stage=require('../security/loginAgreementIpEncryption');
const {recordLoginAgreement,assertLoginAgreement}=require('../services/loginAgreementService');
const keyring=require('../utils/encryptionKeyring');
const {hashIP}=require('../utils/encryption');
const {TERMS_CONFIG}=require('../constants/termsConfig');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const fake={id:'9007199254740993',user_id:owner,full_name:'  Synthetic Signer 🧪 ',agreed_at:'1767225600.123456',user_agent:null,ip_address:'2001:db8::7'};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const PGLITE_MODULE=process.env.LOGIN_AGREEMENT_PGLITE_MODULE;
const migration='20261227053800_login_agreements_ip_evidence.sql';
test('literal gates frozen off, exact old INSERTs and no connection',async()=>{
  const actual=jest.requireActual('../security/loginAgreementIpActivation');
  expect(actual).toEqual({dualWrite:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
  const db={query:jest.fn(),connect:jest.fn()},params=[owner,'Synthetic Signer',null,null];
  await stage.insertLoginAgreement(db,'password',params);await stage.insertLoginAgreement(db,'shared',params);
  expect(db.query.mock.calls).toEqual([
    ['INSERT INTO login_agreements (user_id, full_name, ip_address, user_agent)\n         VALUES ($1, $2, $3, $4)',params],
    ['INSERT INTO login_agreements (user_id, full_name, ip_address, user_agent) VALUES ($1, $2, $3, $4)',params]
  ]);
  expect(db.connect).not.toHaveBeenCalled();
  await expect(stage.runOwnerMaintenance({pool:db})).rejects.toThrow();expect(db.connect).not.toHaveBeenCalled();
  const reg=require('../security/dataClassificationRegistry.json');
  expect(reg.tables['public.login_agreements'].ip_address[1]).toBe('plaintext-debt');
  expect(reg.tables['public.login_agreement_ip_private'].ip_address_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.login_agreement_ip_private')).toBe(false);
});
test.each([null,'','  ','192.0.2.5','2001:db8::7','a'.repeat(64),'opaque\n🧪'])('exact nullable opaque evidence: %j',ip_address=>{
  const keys=stage.prepareKeys(env),row={...fake,ip_address};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:ip_address,current:true});
  for(const change of [{id:'9007199254740992'},{user_id:other},{full_name:'Synthetic Other'},{agreed_at:'1767225600.123457'},{user_agent:''}]){
    expect(()=>stage.testOnly.read({...row,...change},cipher,keys)).toThrow();
  }
});
test('invalid keyring and historical unknown/oversize evidence refuse',()=>{
  const keys=stage.prepareKeys(env);
  for(const change of [{ip_address:undefined},{ip_address:'x'.repeat(65537)},{user_id:null},{agreed_at:'Infinity'},{full_name:null},{user_agent:'x'.repeat(65537)}]){
    expect(()=>stage.testOnly.encode({...fake,...change},keys)).toThrow();
  }
  expect(()=>stage.prepareKeys({OXSTEED_KEK:kek})).toThrow();
});
test('sole writer helper gate; no new affirmation on invalid auth or missing name',()=>{
  const user={id:owner,first_name:'Synthetic',last_name:'Signer'};
  expect(()=>assertLoginAgreement({termsAgreed:false,agreementName:'Synthetic Signer'},user)).toThrow();
  expect(()=>assertLoginAgreement({termsAgreed:true,agreementName:'Wrong Name'},user)).toThrow();
  const base=path.join(__dirname,'..'),writers=[];
  function walk(folder){if(!fs.existsSync(folder))return;for(const e of fs.readdirSync(folder,{withFileTypes:true})){
    const file=path.join(folder,e.name);
    if(e.isDirectory())walk(file);
    else if(/\.(js|cjs|mjs|ts)$/.test(file)&&/INSERT\s+INTO\s+(?:public\.)?login_agreements\b/i.test(fs.readFileSync(file,'utf8')))writers.push(path.relative(base,file));
  }}
  ['controllers','services','security','jobs','routes','models','workers'].forEach(dir=>walk(path.join(base,dir)));
  expect(writers).toEqual(['security/loginAgreementIpEncryption.js']);
  expect(fs.readFileSync(path.join(base,'controllers/authController.js'),'utf8')).toMatch(/insertLoginAgreement\(pool, 'password'/);
  expect(fs.readFileSync(path.join(base,'services/loginAgreementService.js'),'utf8')).toMatch(/insertLoginAgreement\(db, 'shared'/);
});
(PGLITE_MODULE?test:test.skip)('actual login agreement canonical DDL: both write forms, original signer/IP and consent hashes, rollback, invalidation, retired proof',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  let inject=false;
  const client={query:async(sql,args)=>{
    if(inject&&sql.startsWith('INSERT INTO public.login_agreement_ip_private'))throw Error('synthetic shadow error');
    return pg.query(sql,args);
  },release:jest.fn()};
  const db={query:client.query,connect:jest.fn().mockResolvedValue(client)};
  const user={id:owner,first_name:'Synthetic',last_name:'Signer'};
  const req={headers:{'x-forwarded-for':'::ffff:192.0.2.5, 192.0.2.8','user-agent':'fixture'},ip:'192.0.2.9'};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
    await pg.exec(load('153_login_agreements.sql'));await pg.exec(load('020_add_consent_indexes.sql'));
    await pg.exec(load(migration));await pg.exec(load(migration));
    await pg.query('INSERT INTO users VALUES($1,NULL),($2,NULL)',[owner,other]);
    // Historical raw IPv6 evidence, exact signed timestamp, nullable UA.
    await pg.query(`INSERT INTO login_agreements(id,user_id,full_name,ip_address,user_agent,agreed_at)
      VALUES('9007199254740993',$1,'  Synthetic historical  ','2001:db8::7',NULL,'2026-01-01 12:00:00.123456+00')`,[owner]);
    const legacyRow=(await pg.query('SELECT *,id::text AS id FROM login_agreements WHERE id=9007199254740993')).rows[0];
    await stage.insertLoginAgreement(db,'password',[other,'Synthetic Password',null,null]);
    await recordLoginAgreement(req,user,'Synthetic Signer',db);
    expect(await count('login_agreements')).toBe(3);expect(await count('login_agreement_ip_private')).toBe(0);expect(db.connect).not.toHaveBeenCalled();
    const consents=(await pg.query('SELECT consent_type,version,ip_hash FROM user_consents ORDER BY consent_type')).rows;
    expect(consents).toEqual(['privacy_policy','terms_of_service'].map(type=>({consent_type:type,version:TERMS_CONFIG[type].version,ip_hash:hashIP('::ffff:192.0.2.5')})));
    const original=(await pg.query('SELECT *,id::text AS id FROM login_agreements ORDER BY login_agreements.id')).rows;
    activation.dualWrite=true;Object.assign(process.env,env);inject=true;
    await expect(stage.insertLoginAgreement(db,'password',[other,'Synthetic Password','192.0.2.7',null])).rejects.toThrow('Login agreement IP encryption unavailable');
    expect(await count('login_agreements')).toBe(3);expect(await count('login_agreement_ip_private')).toBe(0);
    // Shared login audit stays nonfatal; independent consent behavior retained.
    await expect(recordLoginAgreement(req,user,'Synthetic Signer',db)).resolves.toBeUndefined();
    expect(await count('login_agreements')).toBe(3);expect(await count('user_consents')).toBe(4);
    inject=false;
    await stage.insertLoginAgreement(db,'password',[other,'Synthetic Password',null,null]);
    await recordLoginAgreement(req,user,'Synthetic Signer',db);
    expect(await count('login_agreements')).toBe(5);expect(await count('login_agreement_ip_private')).toBe(2);
    expect(await count('user_consents')).toBe(6);
    // FK rejects unknown owner, no partial parent.
    await expect(stage.insertLoginAgreement(db,'password',['00000000-0000-4000-8000-000000009999','Unknown User','192.0.2.7',null])).rejects.toThrow();
    expect(await count('login_agreements')).toBe(5);
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,ready:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:3,authenticatedCurrent:2,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:3});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true,authenticatedCurrent:5});
    expect((await pg.query('SELECT *,id::text AS id FROM login_agreements WHERE id=9007199254740993')).rows[0]).toEqual(legacyRow);
    expect((await pg.query('SELECT *,id::text AS id FROM login_agreements WHERE id IN (1,2) ORDER BY login_agreements.id')).rows).toEqual(original.slice(0,2));
    const get=async id=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.full_name,w.user_agent,w.ip_address,
      extract(epoch FROM w.agreed_at)::text AS agreed_at,p.ip_address_encrypted FROM login_agreements w
      LEFT JOIN login_agreement_ip_private p ON p.agreement_id=w.id WHERE w.id=$1`,[id])).rows[0];
    const old=await get(fake.id),keys=stage.prepareKeys(env);
    expect(stage.testOnly.read(old,old.ip_address_encrypted,keys).value).toBe('2001:db8::7');
    const nullable=await get('1');expect(stage.testOnly.read(nullable,nullable.ip_address_encrypted,keys).value).toBeNull();
    const shared=await get('2');expect(stage.testOnly.read(shared,shared.ip_address_encrypted,keys).value).toBe('::ffff:192.0.2.5');
    await pg.exec("SET TIME ZONE 'Asia/Tokyo'");expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true});
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    ring.activeByPurpose.set('identity',keys.ring.keys.get('identity-bootstrap-1'));
    const cipher=keyring._internals.encryptWithKeyring(ring,'login-agreement-ip:v1:'+JSON.stringify(old.ip_address),
      {purpose:'identity',table:'login_agreement_ip_private',column:'ip_address_encrypted',
        rowId:JSON.stringify(['login-agreement-ip-proof-v1',old.id,old.user_id,old.full_name,old.agreed_at,old.user_agent])});
    await pg.query('UPDATE login_agreement_ip_private SET ip_address_encrypted=$1 WHERE agreement_id=$2',[cipher,old.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true});
    await pg.query("UPDATE login_agreements SET agreed_at=agreed_at+interval '1 microsecond' WHERE id=$1",[old.id]);
    expect((await get(old.id)).ip_address_encrypted).toBeNull();
    await pg.query("UPDATE login_agreements SET full_name='Changed evidence' WHERE id=$1",[old.id]);
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    const changed=await get(old.id);expect(stage.testOnly.read(changed,changed.ip_address_encrypted,keys).value).toBe('2001:db8::7');
    await pg.query('UPDATE login_agreement_ip_private SET ip_address_encrypted=$1 WHERE agreement_id=$2',[cipher,nullable.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({invalid:1,changed:0});
    await pg.query('DELETE FROM login_agreements WHERE id=$1',[nullable.id]);expect(await count('login_agreement_ip_private')).toBe(4);
    await pg.query('UPDATE login_agreements SET user_agent=$1 WHERE id=$2',['x'.repeat(65537),old.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({oversized:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    await pg.exec('ALTER TABLE login_agreements DISABLE TRIGGER trg_login_agreement_ip_private_invalidate');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow();
  }finally{activation.dualWrite=false;for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pg.close();}
},30000);

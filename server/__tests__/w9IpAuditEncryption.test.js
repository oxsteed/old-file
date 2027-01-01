'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
jest.mock('../security/w9IpAuditActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../security/w9AddressActivation',()=>({dualWrite:false,ownerMaintenance:false}));
const activation=require('../security/w9IpAuditActivation');
const addressActivation=require('../security/w9AddressActivation');
const stage=require('../security/w9IpAuditEncryption');
const addressStage=require('../security/w9AddressEncryption');
const keyring=require('../utils/encryptionKeyring');
const controller=require('../controllers/helperRegistrationController');
const coordinator=require('../security/w9PrivateFields');
const {hashIP}=require('../utils/encryption');
const PGLITE_MODULE=process.env.W9_IP_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222',owner3='00000000-0000-4000-8000-000000000333';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const row={id:'1',user_id:owner,ip_address:'192.0.2.9',signed_at:'1790000000.123456',year_applicable:2026,created_at:null};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227052600_w9_ip_audit_evidence.sql';
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
function req(user=owner){
  return {user:{id:user},body:{legalName:'Synthetic fixture',taxClassification:'individual',tin:'000000000',
    address:'  Synthetic address 🧪 ',signatureData:'SYNTHETIC-OPAQUE-TEST',certify:true},
    ip:'192.0.2.9',headers:{'user-agent':'synthetic-fixture'}};
}
test('literal gates are frozen OFF and maintenance refuses before connection',async()=>{
  expect(jest.requireActual('../security/w9IpAuditActivation')).toEqual({dualWrite:false,ownerMaintenance:false});
  expect(Object.isFrozen(jest.requireActual('../security/w9IpAuditActivation'))).toBe(true);
  const pool={connect:jest.fn()};
  await expect(stage.runOwnerMaintenance({pool,mode:'verify'})).rejects.toThrow('W9 IP audit encryption unavailable');
  expect(pool.connect).not.toHaveBeenCalled();
  expect(coordinator.insertSql('original SQL',coordinator.prepare())).toBe('original SQL');
  expect(coordinator.insertSql('original SQL',{addressKeys:{},ipKeys:null})).toBe('original SQL RETURNING id::text AS id, user_id::text AS user_id, address');
});
test.each([['empty',''],['spaces','  '],['IPv6','2001:db8::7'],['hash','a'.repeat(64)],['opaque',' opaque\n🧪 '],['control bound','\u0001'.repeat(65536)]])('opaque exact source round trip: %s',(_label,value)=>{
  const keys=stage.prepareKeys(env),r={...row,ip_address:value};
  const cipher=stage.testOnly.encode(r,keys);
  expect(stage.testOnly.read(r,cipher,keys)).toMatchObject({value,current:true});
  for(const changed of [{id:'2'},{user_id:other},{signed_at:'1790000000.123457'},{year_applicable:2027},{created_at:'1790000000.000000'}]){
    expect(()=>stage.testOnly.read({...r,...changed},cipher,keys)).toThrow();
  }
});
test('reject invalid evidence, wrong purpose, unknown key and noncanonical/wrong keyring',()=>{
  const keys=stage.prepareKeys(env),cipher=stage.testOnly.encode(row,keys);
  for(const changed of [{user_id:null},{ip_address:null},{ip_address:'x'.repeat(65537)},{signed_at:'Infinity'},{year_applicable:null},{created_at:undefined}]){
    expect(()=>stage.testOnly.encode({...row,...changed},keys)).toThrow();
  }
  expect(()=>stage.testOnly.read(row,cipher.replace(/^v2\.[^.]+/,'v2.unknown-key'),keys)).toThrow();
  expect(stage.testOnly.inspect({...row,ip_address:'different',ip_address_encrypted:cipher},keys).mismatch).toBe(1);
  expect(()=>stage.prepareKeys({OXSTEED_KEK:kek})).toThrow();
  expect(()=>stage.prepareKeys({...env,OXSTEED_DEK_KEYRING:JSON.stringify(fixture.map((e,i)=>i?e:{...e,wrapped:e.wrapped+'='}))})).toThrow();
  const registry=require('../security/dataClassificationRegistry.json');
  expect(registry.tables['public.w9_records'].ip_address[1]).toBe('plaintext-debt');
  expect(registry.tables['public.w9_ip_audit_private'].ip_address_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.w9_ip_audit_private')).toBe(false);
});
test('canonical W9 references require explicit review of newly added runtime consumers',()=>{
  const roots=['controllers','routes','services','models','utils','middleware','workers','jobs','security'];
  const base=path.join(__dirname,'..'),observed=[];
  function walk(dir){
    if(!fs.existsSync(dir))return;
    for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
      const f=path.join(dir,entry.name);
      if(entry.isDirectory())walk(f);
      else if(/\.(?:js|cjs|mjs|ts)$/.test(entry.name)&&/\bw9_records\b/i.test(fs.readFileSync(f,'utf8')))observed.push(path.relative(base,f));
    }
  }
  for(const folder of roots)walk(path.join(base,folder));
  expect(observed.sort()).toEqual([
    'controllers/helperRegistrationController.js','security/encryptedColumns.js',
    'security/privateRecords.js','security/w9PrivateFields.js',
    'security/phase2IdentityFields.js','security/w9AddressEncryption.js',
    'security/w9IpAuditEncryption.js','security/w9SignatureCoverage.js',
    'security/w9TinIntegrity.js', // exact scoped ciphertext/last-four reselect, no IP access
    'services/encryptionRotationSweeper.js','security/dataClassification.js',
  ].sort());
  const tinProof=fs.readFileSync(path.join(base,'security/w9TinIntegrity.js'),'utf8');
  expect(tinProof).toContain('const ACTIVE=false;');
  expect(tinProof).toContain('if(!ACTIVE)return null;');
  expect(tinProof).toContain("ctx={purpose:'tax',table:'w9_records',column:'tin_encrypted',rowId:userId}");
  expect(tinProof).toMatch(/SELECT id::text,user_id::text,tin_encrypted,ssn_last4,[\s\S]*?FROM public\.w9_records WHERE id=\$1 AND user_id=\$2/);
  expect(tinProof).not.toMatch(/\b(?:ip_address|ip_address_encrypted)\b|\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?w9_records\b/i);
  const canonical=fs.readFileSync(path.join(base,'controllers/helperRegistrationController.js'),'utf8');
  expect(canonical).toMatch(/await w9PrivateFields\.finish\(client, inserted, userId, privateFields\);\s*if\(tinIntegrity\)await tinIntegrity\.verify\(inserted\);\s*const completion=await client\.query\(/);
  const route=fs.readFileSync(path.join(base,'routes/helperRegistration.js'),'utf8');
  expect(route).toMatch(/router\.post\('\/w9',\s*authenticate,\s*saveW9\)/);
});
(PGLITE_MODULE?test:test.skip)('canonical W9 DDL: actual sole writer, source-off/independent gates, both sidecars atomic, exact legacy proof and rotation',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    await pg.exec(`CREATE TABLE users(id UUID PRIMARY KEY,w9_completed BOOLEAN DEFAULT FALSE,w9_on_file BOOLEAN DEFAULT FALSE,
      tax_id_last4 VARCHAR(4),w9_submitted_at TIMESTAMPTZ,updated_at TIMESTAMPTZ);
      CREATE TABLE markets(id int PRIMARY KEY);CREATE TABLE reviews(id int PRIMARY KEY);
      CREATE TABLE push_subscriptions(id int PRIMARY KEY,user_id uuid);CREATE TABLE disputes(id int PRIMARY KEY);
      CREATE FUNCTION update_updated_at() RETURNS trigger AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;
      CREATE TABLE delivery_vehicles(id bigint,plate text);
      CREATE TABLE work_agreement_signatures(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_change_orders(id bigint);CREATE TABLE verify_identities(id bigint,birth_year int);`);
    for(const name of ['025_merge_legacy_unique_fields.sql','20261222201146_encryption_remainder_identity_fields.sql','20261227042200_w9_ip_hash_length.sql','20261227043000_w9_address_encryption.sql',migration,migration])await pg.exec(load(name));
    await pg.query('INSERT INTO users(id) VALUES($1),($2),($3)',[owner,other,owner3]);
    await pg.query(`INSERT INTO w9_records(user_id,legal_name,tax_classification,tin_encrypted,address,signature_data,signed_at,ip_address,year_applicable,created_at)
      VALUES($1,'synthetic','synthetic','fixture','synthetic address','fixture','2026-01-01 12:00:00.123456+00','2001:db8::7',2026,NULL)`,[owner]);
    const original=(await pg.query('SELECT * FROM w9_records ORDER BY id')).rows[0];
    let injectFailure=false;
    mockQuery.mockImplementation(async(sql,args)=>{
      if(injectFailure&&sql.startsWith('INSERT INTO public.w9_ip_audit_private'))throw Error('fixture sidecar failure');
      const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
    const flags=async user=>(await pg.query('SELECT w9_completed,w9_on_file FROM users WHERE id=$1',[user])).rows[0];
    const save=async user=>{const res=response();await controller.saveW9(req(user),res);return res;};
    const noConsent=response();await controller.saveW9({...req(),body:{...req().body,certify:false}},noConsent);
    expect(noConsent.status).toHaveBeenCalledWith(400);expect(await count('w9_records')).toBe(1);
    const unauth=response();await controller.saveW9({...req(),user:undefined},unauth);
    expect(unauth.status).toHaveBeenCalledWith(500);expect(await count('w9_records')).toBe(1);
    const off=await save(owner);expect(off.json).toHaveBeenCalledWith({message:'W9 saved successfully'});
    expect(await count('w9_ip_audit_private')).toBe(0);expect(await count('w9_address_private')).toBe(0);
    activation.dualWrite=true;
    delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
    expect((await save(other)).status).toHaveBeenCalledWith(500);
    expect(await count('w9_records')).toBe(2);expect(await flags(other)).toEqual({w9_completed:false,w9_on_file:false});
    Object.assign(process.env,env);
    expect((await save(other)).json).toHaveBeenCalledWith({message:'W9 saved successfully'});
    expect(await count('w9_ip_audit_private')).toBe(1);expect(await count('w9_address_private')).toBe(0);
    addressActivation.dualWrite=true;injectFailure=true;
    expect((await save(owner3)).status).toHaveBeenCalledWith(500);
    expect(await count('w9_records')).toBe(3);expect(await count('w9_address_private')).toBe(0);expect(await count('w9_ip_audit_private')).toBe(1);
    expect(await flags(owner3)).toEqual({w9_completed:false,w9_on_file:false});
    injectFailure=false;expect((await save(owner3)).json).toHaveBeenCalledWith({message:'W9 saved successfully'});
    expect(await count('w9_ip_audit_private')).toBe(2);expect(await count('w9_address_private')).toBe(1);
    expect(await flags(owner3)).toEqual({w9_completed:true,w9_on_file:true});
    const getRow=async id=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.ip_address,w.address,
      extract(epoch FROM w.signed_at)::text AS signed_at,w.year_applicable,extract(epoch FROM w.created_at)::text AS created_at,
      p.ip_address_encrypted,a.address_encrypted FROM w9_records w LEFT JOIN w9_ip_audit_private p ON p.w9_record_id=w.id
      LEFT JOIN w9_address_private a ON a.w9_record_id=w.id WHERE w.id=$1`,[id])).rows[0];
    const current=await getRow((await pg.query('SELECT MAX(id) AS id FROM w9_records')).rows[0].id);
    const keys=stage.prepareKeys(env);expect(current.ip_address).toBe(hashIP(req().ip));
    expect(stage.testOnly.read(current,current.ip_address_encrypted,keys).value).toBe(current.ip_address);
    expect(addressStage.testOnly.read(current,current.address_encrypted,addressStage.prepareKeys(env)).value).toBe(req().body.address);
    const client={query:(sql,args)=>pg.query(sql,args)};
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,ready:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({complete:true,missing:2,authenticatedCurrent:2,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true,authenticatedCurrent:4});
    expect((await pg.query('SELECT * FROM w9_records ORDER BY id')).rows[0]).toEqual(original);
    const old=await getRow(original.id);
    expect(stage.testOnly.read(old,old.ip_address_encrypted,keys).value).toBe('2001:db8::7');
    await pg.exec("SET TIME ZONE 'Asia/Tokyo'");
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true});
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    ring.activeByPurpose.set('tax',keys.ring.keys.get('tax-bootstrap-1'));
    const oldCipher=keyring._internals.encryptWithKeyring(ring,'w9-ip-audit:v1:'+JSON.stringify(old.ip_address),
      {purpose:'tax',table:'w9_ip_audit_private',column:'ip_address_encrypted',rowId:JSON.stringify(['w9-ip-proof-v1',old.id,old.user_id,String(old.year_applicable),old.signed_at,old.created_at])});
    await pg.query('UPDATE w9_ip_audit_private SET ip_address_encrypted=$1 WHERE w9_record_id=$2',[oldCipher,old.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true});
    // Owner/evidence replacement invalidates the derived row without changing any other W9 data.
    await pg.query("UPDATE w9_records SET signed_at=signed_at+interval '1 microsecond' WHERE id=$1",[old.id]);
    expect((await getRow(old.id)).ip_address_encrypted).toBeNull();
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    await pg.query('UPDATE w9_records SET user_id=NULL WHERE id=$1',[old.id]);
    expect((await getRow(old.id)).ip_address_encrypted).toBeNull();
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ownerless:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    await pg.query('UPDATE w9_ip_audit_private SET ip_address_encrypted=$1 WHERE w9_record_id=$2',[oldCipher,current.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({invalid:1,changed:0});
    await pg.query('DELETE FROM w9_records WHERE id=$1',[current.id]);expect((await getRow(current.id))).toBeUndefined();
    expect(await count('w9_address_private')).toBe(0);
    // An existing site may already have widened the original column to TEXT.
    // Oversize source remains exact and is a visible proof blocker, not clipped.
    await pg.exec('ALTER TABLE w9_records ALTER COLUMN ip_address TYPE TEXT');
    await pg.exec(load(migration));
    const huge='x'.repeat(65537);
    await pg.query('UPDATE w9_records SET ip_address=$1 WHERE id=$2',[huge,old.id]);
    await pg.query('UPDATE w9_records SET user_id=$1 WHERE id=$2',[owner,old.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({oversized:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:0,invalid:1});
    expect((await getRow(old.id)).ip_address).toBe(huge);
    await pg.query('UPDATE w9_records SET ip_address=$1 WHERE id=$2',['',old.id]);
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    const empty=await getRow(old.id);expect(stage.testOnly.read(empty,empty.ip_address_encrypted,keys).value).toBe('');
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true});
    await pg.exec('ALTER TABLE w9_records DISABLE TRIGGER trg_w9_ip_audit_private_invalidate');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow('W9 IP audit encryption unavailable');
  }finally{
    activation.dualWrite=false;addressActivation.dualWrite=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},30000);

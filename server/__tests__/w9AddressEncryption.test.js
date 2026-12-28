'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
jest.mock('../security/w9AddressActivation',()=>({dualWrite:false,ownerMaintenance:false}));
const activation=require('../security/w9AddressActivation');
const stage=require('../security/w9AddressEncryption');
const controller=require('../controllers/helperRegistrationController');
const keyring=require('../utils/encryptionKeyring');
const PGLITE_MODULE=process.env.W9_ADDRESS_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222',owner3='00000000-0000-4000-8000-000000000333';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const address='  Synthetic opaque address fixture — \n  ';
const row={id:'-2147483648',user_id:owner,address};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227043000_w9_address_encryption.sql';
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
function req(user=owner,value=address){
  return {user:{id:user},body:{legalName:'Synthetic fixture',taxClassification:'individual',tin:'000000000',
    address:value,signatureData:'SYNTHETIC-OPAQUE-TEST',certify:true},
    ip:'192.0.2.9',headers:{'user-agent':'synthetic-fixture'}};
}
test('literal source gates are hard OFF and owner maintenance refuses before connection',async()=>{
  const actual=jest.requireActual('../security/w9AddressActivation');
  expect(actual).toEqual({dualWrite:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
  const pool={connect:jest.fn()};
  await expect(stage.runOwnerMaintenance({pool,mode:'verify'})).rejects.toThrow('W9 address encryption unavailable');
  expect(pool.connect).not.toHaveBeenCalled();
});
test.each(['','  ','Synthetic exact text','a\n\t🧪'])('exact typed text %j, row plus owner binding',value=>{
  const keys=stage.prepareKeys(env),r={...row,address:value};
  const cipher=stage.testOnly.encode(r,keys);
  expect(stage.testOnly.read(r,cipher,keys)).toMatchObject({value,current:true});
  expect(()=>stage.testOnly.read({...r,id:'1'},cipher,keys)).toThrow();
  expect(()=>stage.testOnly.read({...r,user_id:other},cipher,keys)).toThrow();
});
test.each([
  {OXSTEED_KEK:kek},{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:'{}'},
  {...env,ENCRYPTION_KEY:'invalid'},
  {...env,OXSTEED_DEK_KEYRING:JSON.stringify(fixture.map((e,i)=>i?e:{...e,wrapped:e.wrapped+'='}))},
])('invalid explicit keys fail closed',bad=>{
  expect(()=>stage.prepareKeys(bad)).toThrow('W9 address encryption unavailable');
});
test('malformed marker, wrong owner, null or invalid text cannot be planned as valid',()=>{
  const keys=stage.prepareKeys(env);
  const cipher=stage.testOnly.encode(row,keys);
  const parts=cipher.split('.');parts[4]=Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url');
  expect(()=>stage.testOnly.read(row,parts.join('.'),keys)).toThrow();
  expect(()=>stage.testOnly.encode({...row,address:null},keys)).toThrow();
  expect(()=>stage.testOnly.encode({...row,address:'a\0b'},keys)).toThrow();
  expect(stage.testOnly.inspect({...row,address:'different',address_encrypted:cipher},keys).mismatch).toBe(1);
});
test('registry counts remain named debt and no generic single-binding rotator entry',()=>{
  const registry=require('../security/dataClassificationRegistry.json');
  expect(registry.tables['public.w9_records'].address[1]).toBe('plaintext-debt');
  expect(registry.tables['public.w9_address_private'].address_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.w9_address_private')).toBe(false);
});
(PGLITE_MODULE?test:test.skip)('actual canonical W9 staged writer, rollback, bounded maintenance, current proof and source invalidation',async()=>{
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
    for(const name of ['025_merge_legacy_unique_fields.sql','20261222201146_encryption_remainder_identity_fields.sql','20261227042200_w9_ip_hash_length.sql',migration,migration])await pg.exec(load(name));
    await pg.query('INSERT INTO users(id) VALUES($1),($2),($3)',[owner,other,owner3]);
    let failSidecar=false;
    mockQuery.mockImplementation(async(sql,args)=>{
      if(failSidecar&&sql.startsWith('INSERT INTO public.w9_address_private'))throw Error('synthetic sidecar failure');
      const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    const before=response();await controller.saveW9(req(),before);
    expect(before.json).toHaveBeenCalledWith({message:'W9 saved successfully'});
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM w9_address_private')).rows[0].n).toBe(0);
    const original=(await pg.query('SELECT * FROM w9_records ORDER BY id')).rows[0];
    activation.dualWrite=true;
    delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
    const badKey=response();await controller.saveW9(req(other),badKey);
    expect(badKey.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM w9_records')).rows[0].n).toBe(1);
    expect((await pg.query('SELECT w9_completed FROM users WHERE id=$1',[other])).rows[0].w9_completed).toBe(false);
    Object.assign(process.env,env);failSidecar=true;
    const badWrite=response();await controller.saveW9(req(other),badWrite);
    expect(badWrite.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM w9_records')).rows[0].n).toBe(1);
    expect((await pg.query('SELECT w9_completed FROM users WHERE id=$1',[other])).rows[0].w9_completed).toBe(false);
    failSidecar=false;
    const staged=response();await controller.saveW9(req(other),staged);
    expect(staged.json).toHaveBeenCalledWith({message:'W9 saved successfully'});
    expect((await pg.query('SELECT * FROM w9_records ORDER BY id')).rows[0]).toEqual(original);
    const getRow=async user=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.address,p.address_encrypted
      FROM w9_records w LEFT JOIN w9_address_private p ON p.w9_record_id=w.id WHERE w.user_id=$1`,[user])).rows[0];
    const persisted=await getRow(other),keys=stage.prepareKeys(env);
    expect(persisted.address).toBe(address);
    expect(stage.testOnly.read(persisted,persisted.address_encrypted,keys).value).toBe(address);
    expect((await pg.query('SELECT w9_completed FROM users WHERE id=$1',[other])).rows[0].w9_completed).toBe(true);
    const rawClient={query:(sql,args)=>pg.query(sql,args)};
    const incomplete=await stage.testOnly.verify(rawClient,{env,maxRows:1,batchSize:1});
    expect(incomplete.complete).toBe(false);expect(incomplete.ready).toBe(false);
    const missing=await stage.testOnly.verify(rawClient,{env,batchSize:1});
    expect(missing).toMatchObject({complete:true,missing:1,authenticatedCurrent:1,ready:false});
    const backfill=await stage.testOnly.repairBatch(rawClient,{env,mode:'apply',limit:5});
    expect(backfill.changed).toBe(1);
    expect((await pg.query('SELECT * FROM w9_records ORDER BY id')).rows[0]).toEqual(original);
    const complete=await stage.testOnly.verify(rawClient,{env,batchSize:1,maxRows:2});
    expect(complete).toMatchObject({complete:true,ready:true,authenticatedCurrent:2});
    let readOnlyRejected=false;
    const probe={query:async(sql,args)=>{
      const result=await pg.query(sql,args);
      if(sql.startsWith('BEGIN')){
        try{await pg.query('DELETE FROM w9_address_private');}catch(err){readOnlyRejected=/read-only/i.test(err.message);}
        await pg.query('ROLLBACK');throw Error('synthetic read-only probe');
      }
      return result;
    }};
    await expect(stage.testOnly.verify(probe,{env})).rejects.toThrow('W9 address encryption unavailable');
    expect(readOnlyRejected).toBe(true);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM w9_address_private')).rows[0].n).toBe(2);
    // Simulate an old canonical writer: only derived copy invalidates.
    await pg.query('UPDATE w9_records SET address=$1 WHERE id=$2',['',original.id]);
    expect((await getRow(owner)).address_encrypted).toBeNull();
    expect((await stage.testOnly.verify(rawClient,{env})).missing).toBe(1);
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'apply'})).changed).toBe(1);
    const empty=await getRow(owner);
    expect(stage.testOnly.read(empty,empty.address_encrypted,keys).value).toBe('');
    // Authenticated retired generation exact match can rotate only the
    // private derived copy through the parent row lock/CAS.
    const retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('address',keys.ring.keys.get('address-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'w9-address:v1:'+JSON.stringify(empty.address),
      {purpose:'address',table:'w9_address_private',column:'address_encrypted',rowId:JSON.stringify([empty.id,empty.user_id])});
    await pg.query('UPDATE w9_address_private SET address_encrypted=$1 WHERE w9_record_id=$2',[retired,empty.id]);
    expect((await stage.testOnly.verify(rawClient,{env})).authenticatedRetired).toBe(1);
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'rotate'})).changed).toBe(1);
    expect((await stage.testOnly.verify(rawClient,{env})).ready).toBe(true);
    // Present mismatched ciphertext is not overwritten by missing backfill.
    await pg.query('UPDATE w9_address_private SET address_encrypted=$1 WHERE w9_record_id=$2',[persisted.address_encrypted,empty.id]);
    const invalid=await stage.testOnly.verify(rawClient,{env});
    expect(invalid).toMatchObject({invalid:1,ready:false});
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'apply'})).changed).toBe(0);
    // Ownerless retained W9 is a manual blocker, never guessed.
    await pg.query("INSERT INTO w9_records(legal_name,tax_classification,tin_encrypted,address,signature_data,signed_at,ip_address,year_applicable) VALUES('synthetic','synthetic','fixture','synthetic address','fixture',NOW(),'fixture',2026)");
    expect((await stage.testOnly.verify(rawClient,{env})).ownerless).toBe(1);
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'apply'})).invalid).toBe(1);
    await pg.query('DELETE FROM w9_records WHERE id=$1',[persisted.id]);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM w9_address_private WHERE w9_record_id=$1',[persisted.id])).rows[0].n).toBe(0);
  }finally{
    activation.dualWrite=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},30000);

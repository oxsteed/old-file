'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../security/directSavedAddressActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
const activation=require('../security/directSavedAddressActivation');
const stage=require('../security/directSavedAddressEncryption');
const direct=require('../controllers/directController');
const keyring=require('../utils/encryptionKeyring');
const PGLITE_MODULE=process.env.DIRECT_ADDRESS_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const kek='81'.repeat(32),legacy='82'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const fields=['address_line1','address_line2','postal_code'];
const row={id:'9007199254740993',user_id:owner,address_line1:'  synthetic fixture  ',address_line2:null,postal_code:''};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227043600_direct_saved_address_encryption.sql';
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
const body={label:'Synthetic label',addressLine1:'Synthetic street',addressLine2:'Unit A',city:'Fixture city',region:'Fixture region',postalCode:'00001',countryCode:'HT',notes:'Synthetic notes',isDefault:true};
const request=(user=owner,params={},input=body)=>({user:{id:user},params,body:input});
test('source gates hard OFF and owner maintenance refuses before any connection',async()=>{
  const actual=jest.requireActual('../security/directSavedAddressActivation');
  expect(actual).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
  const pool={connect:jest.fn()};await expect(stage.runOwnerMaintenance({pool,mode:'verify'})).rejects.toThrow('Direct saved address encryption unavailable');
  expect(pool.connect).not.toHaveBeenCalled();
});
test('typed null/empty, field separation, exact bigint, owner binding, no storage metadata',()=>{
  const keys=stage.prepareKeys(env),encrypted=stage.testOnly.encode(row,keys);
  const decoded=stage.testOnly.hydrate({...row,...encrypted},owner,keys,{compareLegacy:true});
  expect(decoded.row).toEqual(row);expect(decoded.current).toBe(true);
  expect(()=>stage.testOnly.hydrate({...row,...encrypted,id:'9007199254740992'},owner,keys)).toThrow();
  expect(()=>stage.testOnly.hydrate({...row,...encrypted,user_id:other},other,keys)).toThrow();
  expect(()=>stage.testOnly.hydrate({...row,...encrypted,address_line2_encrypted:encrypted.postal_code_encrypted},owner,keys)).toThrow();
});
test('typed exact source proof rejects malformed/truncated, mismatch, invalid historical text, missing owner/foreign scope',()=>{
  const keys=stage.prepareKeys(env),encrypted=stage.testOnly.encode(row,keys);
  const p=encrypted.address_line1_encrypted.split('.');p[4]=Buffer.from(p[4],'base64url').subarray(0,12).toString('base64url');
  expect(stage.testOnly.inspect({...row,...encrypted,address_line1_encrypted:p.join('.')},keys).invalid).toBe(1);
  expect(stage.testOnly.inspect({...row,...encrypted,address_line1:'not exact'},keys).mismatch).toBe(1);
  expect(()=>stage.testOnly.encode({...row,address_line1:null},keys)).toThrow();
  expect(()=>stage.testOnly.encode({...row,postal_code:'x'.repeat(21)},keys)).toThrow();
  expect(()=>stage.testOnly.hydrate({...row,...encrypted},other,keys)).toThrow();
});
test.each([{OXSTEED_KEK:kek},{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:'{}'},{...env,ENCRYPTION_KEY:'invalid'}])('explicit dedicated key required',bad=>{
  expect(()=>stage.prepareKeys(bad)).toThrow('Direct saved address encryption unavailable');
});
test('existing owner and admin grant route contracts unchanged; registry marks only new sidecar fields',()=>{
  const routes=fs.readFileSync(path.join(__dirname,'../routes/direct.js'),'utf8');
  expect(routes).toContain("router.get('/account', authenticate, ctrl.getAccount);");
  expect(routes).toContain("router.get('/admin/customers/:userId', authenticate, requireAdmin, requirePermission('manage_operations'), ctrl.getAdminCustomer);");
  const registry=require('../security/dataClassificationRegistry.json');
  for(const f of fields){
    expect(registry.tables['public.direct_customer_locations'][f][1]).toBe('plaintext-debt');
    expect(registry.tables['public.direct_location_address_private'][f+'_encrypted'][1]).toBe('encrypted');
  }
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.direct_location_address_private')).toBe(false);
});
(PGLITE_MODULE?test:test.skip)('canonical Direct saved locations actual owner/admin CRUD, precise IDs, staged auth and owner maintenance',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    await pg.exec(`CREATE TABLE users(id UUID PRIMARY KEY);
      CREATE TABLE quote_requests(id BIGSERIAL PRIMARY KEY,user_id uuid,status text DEFAULT 'new',created_at timestamp DEFAULT NOW(),updated_at timestamp DEFAULT NOW());`);
    await pg.exec(load('375_direct_portal.sql'));
    await pg.exec(load('717_direct_timestamptz.sql').match(/ALTER TABLE direct_customer_locations\s+[\s\S]*?;/)[0]);
    await pg.exec(load(migration));await pg.exec(load(migration));
    await pg.query('INSERT INTO users VALUES($1),($2)',[owner,other]);
    let failStage=false;
    mockQuery.mockImplementation(async(sql,args)=>{
      if(failStage&&sql.startsWith('INSERT INTO public.direct_location_address_private'))throw Error('synthetic sidecar failure');
      const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    const initial=response();await direct.saveLocation(request(),initial);
    expect(initial.status).toHaveBeenCalledWith(201);
    const oldId=initial.json.mock.calls[0][0].location.id;
    const oldDefault=(await pg.query('SELECT * FROM direct_customer_locations WHERE id=$1',[oldId])).rows[0];
    // Real adjacent BIGSERIAL rows owned by the same account: exact ID
    // update/delete, never rounded to neighboring row.
    for(const id of ['9007199254740992','9007199254740993']){
      await pg.query("INSERT INTO direct_customer_locations(id,user_id,label,address_line1,city) VALUES($1::bigint,$2,$1::bigint::text,'fixture','fixture')",[id,owner]);
    }
    const precise=response();await direct.saveLocation(request(owner,{locationId:'9007199254740993'},{...body,isDefault:false,label:'Exact target'}),precise);
    expect(precise.status).toHaveBeenCalledWith(200);
    expect((await pg.query("SELECT id::text,label FROM direct_customer_locations WHERE id>=9007199254740992 ORDER BY id")).rows).toEqual([
      {id:'9007199254740992',label:'9007199254740992'},{id:'9007199254740993',label:'Exact target'}]);
    const del=response();await direct.deleteLocation(request(owner,{locationId:'9007199254740993'}),del);
    expect(del.json).toHaveBeenCalledWith({success:true});
    expect((await pg.query('SELECT id::text FROM direct_customer_locations WHERE id>=9007199254740992')).rows).toEqual([{id:'9007199254740992'}]);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM direct_location_address_private')).rows[0].n).toBe(0);
    activation.dualWrite=true;
    delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
    const badKey=response();await direct.saveLocation(request(),badKey);
    expect(badKey.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT * FROM direct_customer_locations WHERE id=$1',[oldId])).rows[0]).toEqual(oldDefault);
    Object.assign(process.env,env);failStage=true;
    const badWrite=response();await direct.saveLocation(request(),badWrite);
    expect(badWrite.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT * FROM direct_customer_locations WHERE id=$1',[oldId])).rows[0]).toEqual(oldDefault);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM direct_customer_locations')).rows[0].n).toBe(2);
    failStage=false;
    const staged=response();await direct.saveLocation(request(other,{},body),staged);
    expect(staged.status).toHaveBeenCalledWith(201);
    const stagedId=staged.json.mock.calls[0][0].location.id;
    const getRow=async id=>(await pg.query(`SELECT l.id::text AS id,l.user_id::text AS user_id,l.address_line1,l.address_line2,l.postal_code,l.updated_at,
      p.address_line1_encrypted,p.address_line2_encrypted,p.postal_code_encrypted FROM direct_customer_locations l LEFT JOIN direct_location_address_private p ON p.location_id=l.id WHERE l.id=$1`,[id])).rows[0];
    const persisted=await getRow(stagedId);
    expect(stage.testOnly.hydrate(persisted,other,stage.prepareKeys(env),{compareLegacy:true}).row.address_line1).toBe(body.addressLine1);
    const legacyAccount=response();await direct.getAccount(request(other),legacyAccount);
    const legacyAdmin=response();await direct.getAdminCustomer(request(owner,{userId:other}),legacyAdmin);
    activation.strictRead=true;
    mockQuery.mockClear();
    const strictAccount=response();await direct.getAccount(request(other),strictAccount);
    expect(strictAccount.json.mock.calls[0][0]).toEqual(legacyAccount.json.mock.calls[0][0]);
    const strictSql=mockQuery.mock.calls.find(([sql])=>sql.includes('FROM public.direct_customer_locations l'))[0];
    expect(strictSql).not.toMatch(/l\.(?:address_line1|address_line2|postal_code)\b/);
    const strictAdmin=response();await direct.getAdminCustomer(request(owner,{userId:other.toUpperCase()}),strictAdmin);
    expect(strictAdmin.json.mock.calls[0][0].customer.locations).toEqual(legacyAdmin.json.mock.calls[0][0].customer.locations);
    expect(JSON.stringify(strictAccount.json.mock.calls[0][0])).not.toContain('_encrypted');
    const foreign=response();await direct.saveLocation(request(other,{locationId:oldId},body),foreign);
    expect(foreign.status).toHaveBeenCalledWith(404);
    expect((await pg.query('SELECT is_default FROM direct_customer_locations WHERE id=$1',[stagedId])).rows[0].is_default).toBe(true);
    const strictMissing=response();await direct.getAccount(request(owner),strictMissing);
    expect(strictMissing.status).toHaveBeenCalledWith(500);
    const rawClient={query:(sql,args)=>pg.query(sql,args)};
    const missing=await stage.testOnly.verify(rawClient,{env,batchSize:1});
    expect(missing).toMatchObject({complete:true,missing:2,authenticatedCurrent:1,ready:false});
    expect((await stage.testOnly.verify(rawClient,{env,maxRows:1})).complete).toBe(false);
    const rawBefore=(await pg.query('SELECT id::text,updated_at::text,is_default,country_code,city FROM direct_customer_locations ORDER BY id')).rows;
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'apply',limit:10})).changed).toBe(2);
    expect((await stage.testOnly.verify(rawClient,{env,maxRows:3,batchSize:1})).ready).toBe(true);
    expect((await pg.query('SELECT id::text,updated_at::text,is_default,country_code,city FROM direct_customer_locations ORDER BY id')).rows).toEqual(rawBefore);
    let readOnlyRejected=false;
    const probe={query:async(sql,args)=>{
      const result=await pg.query(sql,args);
      if(sql.startsWith('BEGIN')){
        try{await pg.query('DELETE FROM direct_location_address_private');}catch(err){readOnlyRejected=/read-only/i.test(err.message);}
        await pg.query('ROLLBACK');throw Error('synthetic read-only probe');
      }
      return result;
    }};
    await expect(stage.testOnly.verify(probe,{env})).rejects.toThrow('Direct saved address encryption unavailable');
    expect(readOnlyRejected).toBe(true);
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM direct_location_address_private')).rows[0].n).toBe(3);
    // Staged exact edit invalidates old shadow and writes fresh one in
    // same transaction; no metadata leak or changed default semantics.
    const changed=response();await direct.saveLocation(request(owner,{locationId:oldId},{...body,addressLine1:'Edited fixture',addressLine2:'',postalCode:'',isDefault:true}),changed);
    expect(changed.status).toHaveBeenCalledWith(200);
    const edited=await getRow(oldId);
    expect(stage.testOnly.hydrate(edited,owner,stage.prepareKeys(env),{compareLegacy:true}).row).toMatchObject({address_line1:'Edited fixture',address_line2:null,postal_code:null});
    await pg.query("UPDATE direct_customer_locations SET address_line2='' WHERE id=$1",[oldId]);
    expect((await getRow(oldId)).address_line1_encrypted).toBeNull();
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'apply'})).changed).toBe(1);
    expect(stage.testOnly.hydrate(await getRow(oldId),owner,stage.prepareKeys(env),{compareLegacy:true}).row.address_line2).toBe('');
    // One retired authenticated field requires dedicated CAS rewrap.
    const old=await getRow(oldId),keys=stage.prepareKeys(env);
    const retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('address',keys.ring.keys.get('address-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'direct-saved-address:v1:'+JSON.stringify(old.address_line1),
      {purpose:'address',table:'direct_location_address_private',column:'address_line1_encrypted',rowId:JSON.stringify([old.id,old.user_id])});
    await pg.query('UPDATE direct_location_address_private SET address_line1_encrypted=$1 WHERE location_id=$2',[retired,oldId]);
    expect((await stage.testOnly.verify(rawClient,{env})).authenticatedRetired).toBe(1);
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'rotate'})).changed).toBe(1);
    expect((await stage.testOnly.verify(rawClient,{env})).ready).toBe(true);
    // Corrupt present field is never overwritten by staged mutation.
    await pg.query('UPDATE direct_location_address_private SET address_line1_encrypted=$1 WHERE location_id=$2',[persisted.address_line1_encrypted,oldId]);
    const corrupt=response();await direct.saveLocation(request(owner,{locationId:oldId},body),corrupt);
    expect(corrupt.status).toHaveBeenCalledWith(500);
    expect((await getRow(oldId)).address_line1_encrypted).toBe(persisted.address_line1_encrypted);
    expect((await stage.testOnly.verify(rawClient,{env})).invalid).toBe(1);
    expect((await stage.testOnly.repairBatch(rawClient,{env,mode:'apply'})).changed).toBe(0);
    const removed=response();await direct.deleteLocation(request(owner,{locationId:oldId}),removed);
    expect(removed.json).toHaveBeenCalledWith({success:true});
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM direct_location_address_private WHERE location_id=$1',[oldId])).rows[0].n).toBe(0);
  }finally{
    activation.dualWrite=false;activation.strictRead=false;
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},30000);

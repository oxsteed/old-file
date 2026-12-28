'use strict';
const fs=require('fs'),path=require('path');
const {mockQuery,resetMocks}=require('./setup');
const {Pool}=require('pg');
jest.unmock('../utils/transaction');
jest.mock('../security/userHomeAddressActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
const activation=require('../security/userHomeAddressActivation');
const stage=require('../security/userHomeAddressEncryption');
const house=require('../controllers/houseController');
const life=require('../controllers/lifeDashboardController');
const planned=require('../controllers/plannedNeedsController');
const keyring=require('../utils/encryptionKeyring');
const modulePath=process.env.HOME_ADDRESS_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const kek='81'.repeat(32),legacy='82'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const row={id:'9007199254740993',user_id:owner,address:'  synthetic fixture  ',zip:null};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227044000_user_home_address_encryption.sql';
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn()});
const request=(body={},id,userId=owner)=>({user:{id:userId},params:{id},body,query:{}});
const count=(v)=>Number(v);
test('source gates hard OFF and maintenance refuses before connecting',async()=>{
  const actual=jest.requireActual('../security/userHomeAddressActivation');
  expect(actual).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
  const pool={connect:jest.fn()};await expect(stage.runOwnerMaintenance({pool})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
});
test('typed null/empty and exact address, row/owner/field separation, no metadata',()=>{
  const keys=stage.prepareKeys(env),cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.hydrate({...row,...cipher},owner,keys,{compareLegacy:true})).toEqual({row,current:true});
  expect(stage.testOnly.hydrate({...row,zip:'',...stage.testOnly.encode({...row,zip:''},keys)},owner,keys).row.zip).toBe('');
  for(const invalid of [{...row,id:'9007199254740992'},{...row,user_id:other},{...row,...cipher,address_encrypted:cipher.zip_encrypted}]){
    expect(()=>stage.testOnly.hydrate({...cipher,...invalid},invalid.user_id,keys)).toThrow();
  }
  expect(stage.testOnly.inspect({...row,...cipher,address:'different'},keys).mismatch).toBe(1);
  const parts=cipher.address_encrypted.split('.');parts[4]=Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url');
  expect(stage.testOnly.inspect({...row,...cipher,address_encrypted:parts.join('.')},keys).invalid).toBe(1);
  expect(()=>stage.testOnly.encode({...row,address:null},keys)).toThrow();
  expect(()=>stage.testOnly.encode({...row,zip:'x'.repeat(21)},keys)).toThrow();
});
test.each([{OXSTEED_KEK:kek},{...env,OXSTEED_KEK:undefined},{...env,OXSTEED_DEK_KEYRING:'{}'},{...env,ENCRYPTION_KEY:'invalid'}])('dedicated explicit keys required',bad=>{
  expect(()=>stage.prepareKeys(bad)).toThrow();
});
test('legacy address and ZIP debt unchanged, new staged sidecars classified; no generic rotation misuse',()=>{
  const registry=require('../security/dataClassificationRegistry.json');
  for(const f of ['address','zip']){
    expect(registry.tables['public.user_homes'][f][1]).toBe('plaintext-debt');
    expect(registry.tables['public.user_home_address_private'][f+'_encrypted'][1]).toBe('encrypted');
  }
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.user_home_address_private')).toBe(false);
});
(modulePath?test:test.skip)('canonical PG actual CRUD, strict authorized join names and owner bounded proof',async()=>{
  const {PGlite}=require(modulePath),pg=new PGlite();
  const savedEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    resetMocks();
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY, first_name text,last_name text,display_name_preference text);
      CREATE TABLE jobs(id uuid PRIMARY KEY);
      CREATE TABLE businesses(user_id uuid,business_name text,is_primary boolean,is_active boolean);
      CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;`);
    for(const name of ['031_life_dashboard_tables.sql','041_planned_needs.sql','042_planned_needs_preferred_helper.sql','045_home_tasks_section.sql','047_recurring_frequency.sql','057_user_vehicles.sql','058_user_homes.sql','069_home_tasks_fks.sql','070_planned_needs_fks.sql','156_planned_needs_pause.sql',migration,migration])await pg.exec(load(name));
    await pg.query('INSERT INTO users(id) VALUES($1),($2)',[owner,other]);
    let failStage=false;
    mockQuery.mockImplementation(async(sql,args=[])=>{
      if(failStage&&sql.startsWith('INSERT INTO public.user_home_address_private'))throw Error('synthetic stage failure');
      const result=await pg.query(sql,args.map(v=>v===undefined?null:v),{parsers:{20:String}});return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    const old=response();await house.addHome(request({address:'  Legacy fixture  ',zip:'  ',city:'Fixture city',lat:'1.1234567',lng:'2.1234567'}),old);
    expect(old.status).toHaveBeenCalledWith(201);const oldId=old.json.mock.calls[0][0].id;
    expect(old.json.mock.calls[0][0]).toMatchObject({address:'Legacy fixture',zip:''});
    expect(count((await pg.query('SELECT count(*) FROM user_home_address_private')).rows[0].count)).toBe(0);
    const client={query:mockQuery};
    let report=await stage.testOnly.verify(client,{env,batchSize:1});
    expect(report).toMatchObject({complete:true,ready:false,missing:1,checked:1});
    expect((await stage.testOnly.repairBatch(client,{env,mode:'apply'})).changed).toBe(1);
    report=await stage.testOnly.verify(client,{env,batchSize:1});expect(report).toMatchObject({complete:true,ready:true,authenticatedCurrent:1});
    Object.assign(process.env,env);activation.dualWrite=true;
    failStage=true;const failure=response();await house.addHome(request({address:'rollback fixture'}),failure);expect(failure.status).toHaveBeenCalledWith(500);
    expect(count((await pg.query('SELECT count(*) FROM user_homes')).rows[0].count)).toBe(1);failStage=false;
    const newer=response();await house.addHome(request({address:'New fixture',zip:null,notes:'notes unchanged',nickname:'Nickname'}),newer);
    expect(newer.status).toHaveBeenCalledWith(201);const newId=newer.json.mock.calls[0][0].id;
    const foreign=response();await house.addHome(request({address:'Foreign fixture'},undefined,other),foreign);
    const foreignId=foreign.json.mock.calls[0][0].id;
    await pg.query("INSERT INTO home_tasks(user_id,title,home_id) VALUES($1,'fallback',$2),($1,'nickname',$3),($1,'foreign',$4)",[owner,oldId,newId,foreignId]);
    await pg.query("INSERT INTO planned_needs(user_id,title,due_date,home_id) VALUES($1,'fallback','2099-01-01',$2),($1,'nickname','2099-01-01',$3),($1,'foreign','2099-01-01',$4)",[owner,oldId,newId,foreignId]);
    const legacyList=response();await house.listMyHomes(request(),legacyList);
    activation.strictRead=true;
    mockQuery.mockClear();
    const strictList=response();await house.listMyHomes(request(),strictList);
    expect(strictList.json.mock.calls[0][0]).toEqual(legacyList.json.mock.calls[0][0]);
    expect(mockQuery.mock.calls[0][0]).not.toMatch(/l\.address\b|l\.zip\b/);
    const taskRes=response(),needRes=response(),next=jest.fn();
    await life.getHomeTasks(request(),taskRes);await planned.listPlannedNeeds(request(),needRes,next);
    expect(next).not.toHaveBeenCalled();
    for(const rows of [taskRes.json.mock.calls[0][0].home_tasks,needRes.json.mock.calls[0][0].planned_needs]){
      expect(rows.find(r=>r.title==='fallback').home_name).toBe('Legacy fixture');
      expect(rows.find(r=>r.title==='nickname').home_name).toBe('Nickname');
      expect(rows.find(r=>r.title==='foreign').home_name).toBeNull();
      expect(JSON.stringify(rows)).not.toContain('__home_address');
      expect(JSON.stringify(rows)).not.toContain('v2.');
    }
    const update=response();await house.updateHome(request({nickname:''},newId),update);
    expect(update.json.mock.calls[0][0]).toMatchObject({id:newId,address:'New fixture',zip:null,nickname:'',notes:'notes unchanged',user_id:owner});
    const empty=response();await life.getHomeTasks(request(),empty);expect(empty.json.mock.calls[0][0].home_tasks.find(r=>r.title==='nickname').home_name).toBe('');
    // Actual SQL read-only transaction rejects writes.
    let readOnlyRejected=false;
    const probe={query:async(sql,args)=>{
      const result=await pg.query(sql,args);
      if(sql.startsWith('BEGIN')){
        try{await pg.query('DELETE FROM user_home_address_private');}catch(err){readOnlyRejected=/read-only/i.test(err.message);}
        await pg.query('ROLLBACK');throw Error('synthetic read-only probe');
      }
      return result;
    }};
    await expect(stage.testOnly.verify(probe,{env})).rejects.toThrow();
    expect(readOnlyRejected).toBe(true);
    const keys=stage.prepareKeys(env),retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('address',keys.ring.keys.get('address-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'user-home-address:v1:'+JSON.stringify('Legacy fixture'),
      {purpose:'address',table:'user_home_address_private',column:'address_encrypted',rowId:JSON.stringify([String(oldId),owner])});
    await pg.query('UPDATE user_home_address_private SET address_encrypted=$1 WHERE home_id=$2',[retired,oldId]);
    expect((await stage.testOnly.verify(client,{env})).authenticatedRetired).toBe(1);
    const before=(await pg.query('SELECT id::text,updated_at::text,lat::text,lng::text FROM user_homes ORDER BY id')).rows;
    expect((await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).changed).toBe(1);
    expect((await pg.query('SELECT id::text,updated_at::text,lat::text,lng::text FROM user_homes ORDER BY id')).rows).toEqual(before);
    expect((await stage.testOnly.verify(client,{env})).ready).toBe(true);
    report=await stage.testOnly.verify(client,{env,maxRows:2});expect(report).toMatchObject({complete:false,ready:false,checked:2});
    await pg.query("UPDATE user_home_address_private SET address_encrypted='v2.bad' WHERE home_id=$1",[oldId]);
    const corrupt=response();await house.listMyHomes(request(),corrupt);expect(corrupt.status).toHaveBeenCalledWith(500);
    const failedUpdate=response();await house.updateHome(request({nickname:'should roll back'},oldId),failedUpdate);expect(failedUpdate.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT nickname FROM user_homes WHERE id=$1',[oldId])).rows[0].nickname).toBeNull();
    expect((await stage.testOnly.verify(client,{env})).invalid).toBe(1);
    expect((await stage.testOnly.repairBatch(client,{env,mode:'apply'})).changed).toBe(0);
    expect((await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).invalid).toBe(1);
    expect((await pg.query('SELECT address_encrypted FROM user_home_address_private WHERE home_id=$1',[oldId])).rows[0].address_encrypted).toBe('v2.bad');
    // Source invalidation deletes only derived metadata.
    await pg.query("UPDATE user_homes SET address='fixture changed' WHERE id=$1",[oldId]);
    expect((await stage.testOnly.verify(client,{env})).missing).toBe(1);
    expect((await stage.testOnly.repairBatch(client,{env})).changed).toBe(1);
    expect((await stage.testOnly.verify(client,{env})).ready).toBe(true);
    await house.deleteHome(request({},newId),response());
    expect(count((await pg.query('SELECT count(*) FROM user_home_address_private WHERE home_id=$1',[newId])).rows[0].count)).toBe(0);
    expect((await pg.query("SELECT home_id FROM home_tasks WHERE title='nickname'")).rows[0].home_id).toBeNull();
  }finally{
    Object.assign(activation,{dualWrite:false,strictRead:false,ownerMaintenance:false});
    for(const [k,v]of Object.entries(savedEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},30000);

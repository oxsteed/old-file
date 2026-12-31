'use strict';
const fs=require('fs'),path=require('path');
const {mockQuery,resetMocks}=require('./setup');
const {Pool}=require('pg');
jest.unmock('../utils/transaction');
jest.mock('axios',()=>({get:jest.fn(()=>{throw Error('external provider disabled');}),post:jest.fn(()=>{throw Error('external provider disabled');})}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn()}));
jest.mock('../controllers/lifePulseController',()=>({getLifePulse:jest.fn((_req,res)=>res.json(null))}));
jest.mock('../growth/emit',()=>({emitDomainEvent:jest.fn()}));
jest.mock('../services/plannedNeedCreditHoldService',()=>({placePlannedNeedCreditHold:jest.fn()}));
jest.mock('../security/userHomeAddressActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
const activation=require('../security/userHomeAddressActivation');
const stage=require('../security/userHomeAddressEncryption');
const house=require('../controllers/houseController');
const life=require('../controllers/lifeDashboardController');
const planned=require('../controllers/plannedNeedsController');
const keyring=require('../utils/encryptionKeyring');
const modulePath=process.env.HOME_ADDRESS_PGLITE_MODULE;
const bin=process.env.HOME_ADDRESS_NATIVE_PG_BIN;
async function testDB(){
 if(!bin){const {PGlite}=require(modulePath);return {pg:new PGlite()};}
 const os=require('node:os'),{execFileSync}=require('node:child_process'),{Client}=jest.requireActual('pg');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'user-home-pg16-')),dir=path.join(root,'db'),clients=[];
 fs.chmodSync(root,0o700);let started=false;
 const run=(file,args)=>execFileSync(path.join(bin,file),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root}});
 const close=async()=>{for(const c of clients.reverse())await c.end().catch(()=>{});if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});};
 const connect=async(user)=>{const c=new Client({host:root,port:55436,user,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000});await c.connect();clients.push(c);return c;};
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55436 -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);started=true;
  const owner=await connect('fixture_owner'),{rows:[proof]}=await owner.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  expect(proof.version).toBeGreaterThanOrEqual(160000);expect(proof.version).toBeLessThan(170000);
  expect(fs.realpathSync(proof.directory)).toBe(fs.realpathSync(dir));expect(proof.address).toBeNull();
  return {pg:{query:owner.query.bind(owner),exec:owner.query.bind(owner),close},connect};
 }catch(err){await close();throw err;}
}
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
test('scoped source gates ON; owner maintenance OFF and maintenance refuses before connecting',async()=>{
  const actual=jest.requireActual('../security/userHomeAddressActivation');
  expect(actual).toEqual({dualWrite:true,strictRead:true,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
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
((modulePath||bin)?test:test.skip)('canonical PG actual CRUD, strict authorized join names and owner bounded proof',async()=>{
  const {pg,connect}=await testDB();
  const savedEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    resetMocks();
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY, first_name text,last_name text,display_name_preference text);
      CREATE TABLE jobs(id uuid PRIMARY KEY,held_for_helper_id UUID,hold_expires_at TIMESTAMPTZ,status TEXT);
      CREATE TABLE businesses(user_id uuid,business_name text,is_primary boolean,is_active boolean);
      CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;`);
    for(const name of ['031_life_dashboard_tables.sql','041_planned_needs.sql','042_planned_needs_preferred_helper.sql','045_home_tasks_section.sql','047_recurring_frequency.sql','057_user_vehicles.sql','058_user_homes.sql','069_home_tasks_fks.sql','070_planned_needs_fks.sql','156_planned_needs_pause.sql',migration,migration])await pg.exec(load(name));
    await pg.query('INSERT INTO users(id) VALUES($1),($2)',[owner,other]);
    let app=pg,verify=pg,repair=pg;
    if(connect){
      await pg.exec(load('20261119210400_customer_saved_locations.sql'));await pg.exec(load('20261119224000_household_delegations.sql'));await pg.exec(load('20261227030800_saved_location_encryption.sql'));
      await pg.exec(`CREATE ROLE fixture_app LOGIN NOSUPERUSER;CREATE ROLE fixture_verify LOGIN NOSUPERUSER;CREATE ROLE fixture_repair LOGIN NOSUPERUSER;CREATE ROLE fixture_filtered LOGIN NOSUPERUSER;
        GRANT SELECT ON users,jobs,businesses,user_vehicles,home_tasks,planned_needs TO fixture_app;
        GRANT SELECT,INSERT,UPDATE,DELETE ON user_homes,user_home_address_private TO fixture_app;
        GRANT USAGE,SELECT ON SEQUENCE user_homes_id_seq TO fixture_app;
        GRANT SELECT,UPDATE ON household_delegations TO fixture_app;
        GRANT SELECT,INSERT,UPDATE ON customer_saved_locations TO fixture_app;GRANT UPDATE(id) ON users TO fixture_app;
        GRANT SELECT ON user_homes,user_home_address_private TO fixture_verify,fixture_repair,fixture_filtered;
        GRANT UPDATE(id) ON user_homes TO fixture_repair;GRANT INSERT,UPDATE ON user_home_address_private TO fixture_repair`);
      app=await connect('fixture_app');verify=await connect('fixture_verify');repair=await connect('fixture_repair');
      const {rows:[role]}=await app.query('SELECT current_user AS name,rolsuper FROM pg_roles WHERE rolname=current_user');expect(role).toEqual({name:'fixture_app',rolsuper:false});
    }
    let failStage=false;
    mockQuery.mockImplementation(async(sql,args=[])=>{
      if(failStage&&sql.startsWith('INSERT INTO public.user_home_address_private'))throw Error('synthetic stage failure');
      const result=connect?await app.query(sql,args.map(v=>v===undefined?null:v)):await app.query(sql,args.map(v=>v===undefined?null:v),{parsers:{20:String}});return {...result,rowCount:result.rowCount??result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    Object.assign(process.env,env);Object.assign(activation,jest.requireActual('../security/userHomeAddressActivation'));
    const emptyConfigured=response();await house.listMyHomes(request(),emptyConfigured);expect(emptyConfigured.json).toHaveBeenCalledWith([]);
    const configured=response();await house.addHome(request({address:'Configured fixture',zip:null}),configured);
    expect(configured.status).toHaveBeenCalledWith(201);const configuredId=configured.json.mock.calls[0][0].id;
    expect((await pg.query('SELECT count(*)::int n FROM user_home_address_private')).rows[0].n).toBe(1);
    const configuredRead=response();await house.listMyHomes(request(),configuredRead);
    expect(configuredRead.json.mock.calls[0][0][0]).toMatchObject({id:configuredId,address:'Configured fixture',zip:null});
    failStage=true;const configurationRollback=response();await house.addHome(request({address:'Denied fixture'}),configurationRollback);
    expect(configurationRollback.status).toHaveBeenCalledWith(500);
    expect((await pg.query('SELECT count(*)::int n FROM user_homes')).rows[0].n).toBe(1);failStage=false;
    await house.deleteHome(request({},configuredId),response());expect((await pg.query('SELECT count(*)::int n FROM user_home_address_private')).rows[0].n).toBe(0);
    Object.assign(activation,{dualWrite:false,strictRead:false,ownerMaintenance:false});
    const old=response();await house.addHome(request({address:'  Legacy fixture  ',zip:'  ',city:'Fixture city',lat:'1.1234567',lng:'2.1234567'}),old);
    expect(old.status).toHaveBeenCalledWith(201);const oldId=old.json.mock.calls[0][0].id;
    expect(old.json.mock.calls[0][0]).toMatchObject({address:'Legacy fixture',zip:''});
    expect(count((await pg.query('SELECT count(*) FROM user_home_address_private')).rows[0].count)).toBe(0);
    const client={query:(sql,args)=>repair.query(sql,args)};
    let report=await stage.testOnly.verify(client,{env,batchSize:1});
    expect(report).toMatchObject({complete:true,ready:false,missing:1,checked:1});
    expect((await stage.testOnly.repairBatch(client,{env,mode:'apply'})).changed).toBe(1);
    report=await stage.testOnly.verify(client,{env,batchSize:1});expect(report).toMatchObject({complete:true,ready:true,authenticatedCurrent:1});
    Object.assign(process.env,env);
    if(connect){
      activation.ownerMaintenance=true;
      const scopedPool={connect:jest.fn().mockResolvedValue({query:verify.query.bind(verify),release:jest.fn()})};
      await expect(stage.runOwnerMaintenance({pool:scopedPool,mode:'apply'})).rejects.toThrow();expect(scopedPool.connect).not.toHaveBeenCalled();
      expect(await stage.runOwnerMaintenance({pool:scopedPool,mode:'verify'})).toMatchObject({complete:true,ready:true,checked:1});
      activation.ownerMaintenance=false;
    }
    activation.dualWrite=true;
    delete process.env.OXSTEED_DEK_KEYRING;
    const missingKey=response();await house.addHome(request({address:'No key fixture'}),missingKey);expect(missingKey.status).toHaveBeenCalledWith(500);
    expect(count((await pg.query('SELECT count(*) FROM user_homes')).rows[0].count)).toBe(1);
    Object.assign(process.env,env);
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
    if(connect){
      // This actual accepted household delegate may read the separate
      // shared address book, not a foreign home profile or its private notes.
      await pg.query("INSERT INTO household_delegations(owner_id,delegate_user_id,delegate_email,scopes,status,invite_token,expires_at) VALUES($1,$2,'fixture@example.invalid','[\"manage_addresses\"]','accepted','fixture-grant',NOW()+INTERVAL '1 hour')",[owner,other]);
      const sharedCreated=response();await life.createSavedLocation(request({label:'Shared fixture',address:'Separate household fixture',shared_with_household:true,private_notes:'Owner-only notes'}),sharedCreated);expect(sharedCreated.status).toHaveBeenCalledWith(201);
      const household=require('../controllers/householdController'),shared=response();
      await household.listSharedAddresses({user:{id:other},query:{ownerId:owner}},shared);
      expect(shared.json.mock.calls[0][0].addresses).toMatchObject([{address:'Separate household fixture'}]);
      expect(shared.json.mock.calls[0][0].addresses[0]).not.toHaveProperty('private_notes');
      const deniedList=response();await house.listMyHomes(request({},undefined,other),deniedList);
      expect(deniedList.json.mock.calls[0][0].map(h=>h.id)).toEqual([foreignId]);
      const deniedWrite=response();await house.updateHome(request({nickname:'Denied'},oldId,other),deniedWrite);expect(deniedWrite.status).toHaveBeenCalledWith(404);
      const deniedDelete=response();await house.deleteHome(request({},oldId,other),deniedDelete);expect(deniedDelete.status).toHaveBeenCalledWith(404);
      const vClient={query:verify.query.bind(verify)};
      expect(await stage.testOnly.verify(vClient,{env,maxRows:3,batchSize:1})).toMatchObject({complete:true,ready:true,checked:3});
      await verify.query('CREATE TEMP TABLE user_homes(id BIGINT)');
      expect(await stage.testOnly.verify(vClient,{env})).toMatchObject({checked:3,ready:true});
      const filtered=await connect('fixture_filtered');
      await pg.exec('ALTER TABLE user_homes ENABLE ROW LEVEL SECURITY; CREATE POLICY fixture_filter ON user_homes FOR SELECT TO fixture_filtered USING (FALSE)');
      await expect(stage.testOnly.verify(filtered,{env})).rejects.toThrow();
      await pg.exec('ALTER TABLE user_homes DISABLE ROW LEVEL SECURITY');
      await pg.exec('ALTER TABLE user_homes DISABLE TRIGGER trg_user_home_address_private_invalidate');
      await expect(stage.testOnly.verify(vClient,{env})).rejects.toThrow();
      await pg.exec('ALTER TABLE user_homes ENABLE TRIGGER trg_user_home_address_private_invalidate');
      await pg.exec('ALTER TABLE user_home_address_private ALTER COLUMN zip_encrypted DROP NOT NULL');
      await expect(stage.testOnly.verify(vClient,{env})).rejects.toThrow();
      await pg.exec('ALTER TABLE user_home_address_private ALTER COLUMN zip_encrypted SET NOT NULL');
    }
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
    if(connect){
      // Other snapshot sections are intentionally replaced with empty
      // synthetic results. Homes + home tasks remain the real handlers.
      const unrelated=['getDashboardSummary','getCommunityStats','getExpenses','getBudgets','getGoals','getChecklist','getSavedHelpers'];
      const spies=unrelated.map(name=>jest.spyOn(life,name).mockImplementation((_req,r)=>r.json(null)));
      try{
        const snap=response();await life.getDashboardSnapshot(request(),snap);
        expect(snap.json.mock.calls[0][0].homes).toEqual(strictList.json.mock.calls[0][0]);
        expect(snap.json.mock.calls[0][0].homeTasks.home_tasks.find(r=>r.title==='foreign').home_name).toBeNull();
      }finally{for(const spy of spies)spy.mockRestore();}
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
    const retiredRead=response();await house.listMyHomes(request(),retiredRead);expect(retiredRead.status).toHaveBeenCalledWith(500);
    const retiredTask=response();await life.getHomeTasks(request(),retiredTask);expect(retiredTask.status).toHaveBeenCalledWith(500);
    const retiredNeed=response(),retiredNext=jest.fn();await planned.listPlannedNeeds(request(),retiredNeed,retiredNext);expect(retiredNext).toHaveBeenCalled();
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
    if(connect){
      for(const id of ['9007199254740992','9007199254740993'])await pg.query("INSERT INTO user_homes(id,user_id,address,zip) VALUES($1,$2,$1::bigint::text,NULL)",[id,owner]);
      expect((await stage.testOnly.repairBatch(client,{env})).changed).toBe(2);
      const exact=response();await house.updateHome(request({nickname:'Exact target'},'9007199254740993'),exact);
      expect(exact.json.mock.calls[0][0]).toMatchObject({id:'9007199254740993',nickname:'Exact target'});
      expect((await pg.query("SELECT nickname FROM user_homes WHERE id=9007199254740992")).rows[0].nickname).toBeNull();
      const bad=response();await house.deleteHome(request({},9007199254740992),bad);expect(bad.status).toHaveBeenCalledWith(404);
      await house.deleteHome(request({},'9007199254740993'),response());
      expect((await pg.query('SELECT id::text FROM user_homes WHERE id>=9007199254740992')).rows).toEqual([{id:'9007199254740992'}]);
      // Adjacent record's authenticated address/ZIP cannot be moved to the
      // other owner's sidecar, even if the other actor requests its own row.
      const {rows:[adjacent]}=await pg.query('SELECT address_encrypted FROM user_home_address_private WHERE home_id=$1',['9007199254740992']);
      const {rows:[prior]}=await pg.query('SELECT address_encrypted FROM user_home_address_private WHERE home_id=$1',[foreignId]);
      await pg.query('UPDATE user_home_address_private SET address_encrypted=$2 WHERE home_id=$1',[foreignId,adjacent.address_encrypted]);
      const wrongOwner=response();await house.listMyHomes(request({},undefined,other),wrongOwner);expect(wrongOwner.status).toHaveBeenCalledWith(500);
      await pg.query('UPDATE user_home_address_private SET address_encrypted=$2 WHERE home_id=$1',[foreignId,prior.address_encrypted]);
    }
    await house.deleteHome(request({},newId),response());
    expect(count((await pg.query('SELECT count(*) FROM user_home_address_private WHERE home_id=$1',[newId])).rows[0].count)).toBe(0);
    expect((await pg.query("SELECT home_id FROM home_tasks WHERE title='nickname'")).rows[0].home_id).toBeNull();
  }finally{
    Object.assign(activation,{dualWrite:false,strictRead:false,ownerMaintenance:false});
    for(const [k,v]of Object.entries(savedEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},30000);

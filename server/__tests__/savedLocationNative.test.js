'use strict';
// Explicitly require a private socket PG16 cluster in the protected CI step.
jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn()}));
jest.mock('../controllers/houseController',()=>({}));
jest.mock('../controllers/lifePulseController',()=>({}));
jest.mock('../security/savedLocationEncryption',()=>{
 const actual=jest.requireActual('../security/savedLocationEncryption');
 return {...actual,get READ_SAVED_LOCATIONS(){return mockMode.useActual?actual.READ_SAVED_LOCATIONS:mockMode.read;},
  projection:o=>mockMode.useActual?actual.projection(o):actual.projection({...o,read:mockMode.read}),
  present:(row,o)=>mockMode.useActual?actual.present(row,o):actual.present(row,{...o,read:mockMode.read,env:mockMode.env}),
  create:(db,id,input)=>mockMode.useActual?actual.create(db,id,input):actual.testOnly.create(db,id,input,mockMode),
  update:(db,id,owner,input)=>mockMode.useActual?actual.update(db,id,owner,input):actual.testOnly.update(db,id,owner,input,mockMode)};
});
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const {Client}=jest.requireActual('pg'),{Pool}=require('pg'),{mockQuery}=require('./setup');
const ring=require('../utils/encryptionKeyring'),actual=jest.requireActual('../security/savedLocationEncryption');
const kek='91'.repeat(32),old=ring.generateExplicitKeyring({newKekHex:kek,version:'locationnative1'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const newer={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(e=>({...e,status:'retired'})),...ring.generateExplicitKeyring({newKekHex:kek,version:'locationnative2'})])};
const mockMode={stage:false,read:false,env};
const life=require('../controllers/lifeDashboardController'),household=require('../controllers/householdController');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222',delegate='00000000-0000-4000-8000-000000000333',denied='00000000-0000-4000-8000-000000000444';
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const res=()=>({statusCode:200,body:null,status(n){this.statusCode=n;return this;},json(b){this.body=b;return this;}});
const req=(id,body={},params={},query={})=>({user:{id},body,params,query});
const call=async(method,request)=>{const r=res();await method(request,r);return r;};
const payload=(label,shared=false)=>({label,address:label+' fixture address',entry_instructions:'entry fixture',private_notes:'owner-only fixture',shared_with_household:shared,is_default:true});
const bin=process.env.SAVED_LOCATION_NATIVE_PG_BIN;
(bin?test:test.skip)('native PG16 actual owner/delegate handlers, exact key generations and complete archived cross-owner census',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'saved-location-pg16-')),dir=path.join(root,'db'),clients=[];
 fs.chmodSync(root,0o700);let started=false;
 const run=(file,args)=>execFileSync(path.join(bin,file),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root}});
 const connect=async(user)=>{const c=new Client({host:root,port:55435,user,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000});await c.connect();clients.push(c);return c;};
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55435 -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);started=true;
  const pg=await connect('fixture_owner'),{rows:[proof]}=await pg.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  expect(proof.version).toBeGreaterThanOrEqual(160000);expect(proof.version).toBeLessThan(170000);
  expect(fs.realpathSync(proof.directory)).toBe(fs.realpathSync(dir));expect(proof.address).toBeNull();
  await pg.query('CREATE TABLE users(id UUID PRIMARY KEY)');
  for(const id of [owner,other,delegate,denied])await pg.query('INSERT INTO users VALUES($1)',[id]);
  await pg.query(migration('20261119210400_customer_saved_locations.sql'));
  await pg.query(migration('20261119224000_household_delegations.sql'));
  await pg.query(migration('20261227030800_saved_location_encryption.sql'));
  await pg.query(migration('20261227030800_saved_location_encryption.sql'));
  await pg.query(`CREATE TABLE booking_requests(id UUID PRIMARY KEY,requested_date DATE);
   CREATE TABLE household_visit_preps(owner_id UUID,assigned_delegate_user_id UUID,booking_id UUID,updated_at TIMESTAMPTZ);
   CREATE ROLE fixture_app LOGIN NOSUPERUSER;CREATE ROLE fixture_verify LOGIN NOSUPERUSER;CREATE ROLE fixture_repair LOGIN NOSUPERUSER;CREATE ROLE fixture_filtered LOGIN NOSUPERUSER;
   GRANT SELECT,UPDATE(id) ON users TO fixture_app,fixture_repair;
   GRANT SELECT,INSERT,UPDATE,DELETE ON customer_saved_locations TO fixture_app;
   GRANT SELECT,UPDATE ON household_delegations,household_visit_preps TO fixture_app;
   GRANT SELECT ON booking_requests TO fixture_app;GRANT INSERT ON household_delegation_activity TO fixture_app;
   GRANT SELECT ON customer_saved_locations TO fixture_verify,fixture_repair,fixture_filtered;
   GRANT UPDATE(label_encrypted,address_encrypted,entry_instructions_encrypted,private_notes_encrypted,entry_instructions_present,private_notes_present,location_encryption_version) ON customer_saved_locations TO fixture_repair`);
  const app=await connect('fixture_app'),verify=await connect('fixture_verify'),repair=await connect('fixture_repair'),filtered=await connect('fixture_filtered');
  const queries=[];
  const query=(sql,params)=>{queries.push(sql);return app.query(sql,params);};
  mockQuery.mockImplementation(query);Pool.mockConnect.mockResolvedValue({query,release(){}});
  const poolFor=c=>({connect:async()=>({query:c.query.bind(c),release(){}})});
  const census=opts=>actual.testOnly.verifyAll(poolFor(verify),{env:mockMode.env,batchSize:1,...opts});
  const maintenance=(id,mode,opts={})=>actual.testOnly.sweepOwned(poolFor(repair),{ownerId:id,mode,env:mockMode.env,...opts});
  expect([actual.STAGE_SAVED_LOCATIONS,actual.READ_SAVED_LOCATIONS,actual.OWNER_SAVED_LOCATION_SWEEP]).toEqual([true,true,false]);
  const never={connect:jest.fn()};await expect(actual.ownerVerifyAll(never)).rejects.toThrow();await expect(actual.ownerSweep(never,{mode:'apply'})).rejects.toThrow();expect(never.connect).not.toHaveBeenCalled();
  const savedKeys=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    Object.assign(process.env,env);mockMode.useActual=true;
    expect((await call(life.getSavedLocations,req(owner))).body.saved_locations).toEqual([]);
    const configured=await call(life.createSavedLocation,req(owner,payload('Configured',true)));
    expect(configured.statusCode).toBe(201);const configuredId=configured.body.saved_location.id;
    expect((await pg.query('SELECT location_encryption_version FROM customer_saved_locations WHERE id=$1',[configuredId])).rows[0].location_encryption_version).toBe(2);
    expect((await call(life.getSavedLocations,req(owner))).body.saved_locations[0].address).toBe('Configured fixture address');
    delete process.env.OXSTEED_DEK_KEYRING;
    expect((await call(life.createSavedLocation,req(owner,payload('Denied')))).statusCode).toBe(500);
    expect((await pg.query('SELECT count(*)::int n FROM customer_saved_locations')).rows[0].n).toBe(1);
    Object.assign(process.env,env);
    expect((await call(life.deleteSavedLocation,req(owner,{}, {id:configuredId}))).statusCode).toBe(200);
  }finally{mockMode.useActual=false;for(const [k,v]of Object.entries(savedKeys)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
  const legacy=(await call(life.createSavedLocation,req(owner,payload('Legacy')))).body.saved_location;
  expect(legacy.address).toBe('Legacy fixture address');
  expect((await pg.query('SELECT location_encryption_version FROM customer_saved_locations WHERE id=$1',[legacy.id])).rows[0].location_encryption_version).toBeNull();
  expect((await call(life.updateSavedLocation,req(other,{address:'Denied'},{id:legacy.id}))).statusCode).toBe(404);
  mockMode.stage=true;
  const a=(await call(life.createSavedLocation,req(owner,payload('Shared',true)))).body.saved_location;
  const b=(await call(life.createSavedLocation,req(owner,payload('Archived',true)))).body.saved_location;
  await call(life.updateSavedLocation,req(owner,{is_archived:true},{id:b.id}));
  const x=(await call(life.createSavedLocation,req(other,{...payload('Other',true),entry_instructions:undefined,private_notes:undefined}))).body.saved_location;
  expect(x).toMatchObject({entry_instructions:null,private_notes:null});
  expect((await pg.query('SELECT count(*)::int n FROM customer_saved_locations WHERE user_id=$1 AND is_default',[owner])).rows[0].n).toBe(1);
  // Live accepted scope and wrong scope/household are checked by the real
  // delegation service, not a stub authorization result.
  await pg.query("INSERT INTO household_delegations(owner_id,delegate_user_id,delegate_email,scopes,status,invite_token,expires_at) VALUES($1,$2,'fixture@example.invalid','[\"manage_addresses\"]','accepted','fixture-active',NOW()+INTERVAL '1 hour'),($1,$3,'denied@example.invalid','[\"view_calendar\"]','accepted','fixture-denied',NOW()+INTERVAL '1 hour')",[owner,delegate,denied]);
  const legacyDelegate=await call(household.listSharedAddresses,req(delegate,{}, {},{ownerId:owner}));
  expect(legacyDelegate.body.addresses).toHaveLength(1);expect(legacyDelegate.body.addresses[0].id).toBe(a.id);
  expect(legacyDelegate.body.addresses[0]).not.toHaveProperty('private_notes');
  mockMode.read=true;
  expect((await call(life.getSavedLocations,req(owner))).statusCode).toBe(500); // no missing fallback
  expect(await maintenance(owner,'verify',{limit:3})).toMatchObject({checked:3,missing:1,complete:true,nextId:null});
  expect(await census({maxRows:2})).toMatchObject({checked:2,complete:false,ready:false});
  expect(await maintenance(owner,'apply')).toMatchObject({updated:1,missing:1});
  expect(await census({maxRows:4})).toMatchObject({checked:4,active:4,archived:1,complete:true,ready:true});
  await verify.query('CREATE TEMP TABLE customer_saved_locations(id UUID)');
  expect(await census()).toMatchObject({checked:4,active:4,ready:true});
  const strictOwner=await call(life.getSavedLocations,req(owner));
  expect(new Set(strictOwner.body.saved_locations.map(r=>r.id))).toEqual(new Set([legacy.id,a.id]));
  expect((await call(life.getSavedLocations,req(owner,{}, {},{includeArchived:'true'}))).body.saved_locations).toHaveLength(3);
  expect((await call(life.getSavedLocations,req(other))).body.saved_locations.map(r=>r.id)).toEqual([x.id]);
  const strictDelegate=await call(household.listSharedAddresses,req(delegate,{}, {},{ownerId:owner}));
  expect(strictDelegate.body).toEqual(legacyDelegate.body);expect(queries.findLast(s=>s.includes('shared_with_household = TRUE'))).not.toContain('private_notes');
  expect((await call(household.listSharedAddresses,req(denied,{}, {},{ownerId:owner}))).statusCode).toBe(403);
  expect((await call(household.listSharedAddresses,req(delegate,{}, {},{ownerId:other}))).statusCode).toBe(403);
  expect((await call(life.updateSavedLocation,req(delegate,{address:'Denied'},{id:a.id}))).statusCode).toBe(404);
  expect((await call(life.deleteSavedLocation,req(other,{}, {id:a.id}))).statusCode).toBe(404);
  // Revoke after the first actual SELECT of the scoped locations. The
  // second actual delegation lookup must withhold the captured result.
  mockQuery.mockImplementation(async(sql,params)=>{
   const result=await query(sql,params);
   if(sql.includes('shared_with_household = TRUE'))await pg.query("UPDATE household_delegations SET status='revoked' WHERE delegate_user_id=$1",[delegate]);
   return result;
  });
  expect((await call(household.listSharedAddresses,req(delegate,{}, {},{ownerId:owner}))).statusCode).toBe(403);
  mockQuery.mockImplementation(query);
  expect((await call(household.listSharedAddresses,req(delegate,{}, {},{ownerId:owner}))).statusCode).toBe(403);
  await pg.query("UPDATE household_delegations SET status='accepted',expires_at=NOW()-INTERVAL '1 second' WHERE delegate_user_id=$1",[delegate]);
  expect((await call(household.listSharedAddresses,req(delegate,{}, {},{ownerId:owner}))).statusCode).toBe(403);
  // A legacy writer can change required plaintext while leaving the old
  // ciphertext structurally valid. The strict bridge must not overwrite it.
  await pg.query("UPDATE customer_saved_locations SET address='Changed by old fixture writer' WHERE id=$1",[a.id]);
  expect((await call(life.updateSavedLocation,req(owner,{is_default:true},{id:a.id}))).statusCode).toBe(500);
  expect((await pg.query('SELECT address FROM customer_saved_locations WHERE id=$1',[a.id])).rows[0].address).toBe('Changed by old fixture writer');
  expect(await census()).toMatchObject({invalid:1,ready:false});
  await pg.query('UPDATE customer_saved_locations SET address=$2 WHERE id=$1',[a.id,a.address]);
  expect((await call(life.updateSavedLocation,req(owner,{private_notes:'',entry_instructions:''},{id:a.id}))).body.saved_location).toMatchObject({private_notes:'',entry_instructions:''});
  expect(JSON.stringify(strictOwner.body)).not.toContain('_encrypted');
  mockMode.env={OXSTEED_KEK:kek};
  expect((await call(life.getSavedLocations,req(owner))).statusCode).toBe(500);
  expect((await call(life.createSavedLocation,req(owner,payload('No key')))).statusCode).toBe(500);
  expect((await pg.query('SELECT count(*)::int n FROM customer_saved_locations')).rows[0].n).toBe(4);
  mockMode.env=newer;
  expect((await call(life.getSavedLocations,req(owner))).statusCode).toBe(500);
  expect(await census()).toMatchObject({retired:4,ready:false});
  expect(await maintenance(owner,'rotate')).toMatchObject({retired:3,updated:3});
  expect(await maintenance(other,'rotate')).toMatchObject({retired:1,updated:1});
  expect(await census()).toMatchObject({active:4,ready:true});
  const encrypted=(await pg.query('SELECT address_encrypted FROM customer_saved_locations WHERE id=$1',[x.id])).rows[0].address_encrypted;
  await pg.query('UPDATE customer_saved_locations SET address_encrypted=$2 WHERE id=$1',[a.id,encrypted]);
  expect((await call(life.updateSavedLocation,req(owner,{address:'Must not overwrite'},{id:a.id}))).statusCode).toBe(500);
  expect(await census()).toMatchObject({invalid:1,ready:false});
  expect(await maintenance(owner,'apply')).toMatchObject({invalid:1,updated:0});
  await pg.query('ALTER TABLE customer_saved_locations ENABLE ROW LEVEL SECURITY; CREATE POLICY filtr ON customer_saved_locations FOR SELECT TO fixture_filtered USING (FALSE)');
  await expect(actual.testOnly.verifyAll(poolFor(filtered),{env:newer})).rejects.toThrow('Saved location unavailable');
  await pg.query('ALTER TABLE customer_saved_locations DISABLE ROW LEVEL SECURITY');
  await pg.query('ALTER TABLE customer_saved_locations DROP CONSTRAINT saved_location_envelope_consistent');
  await expect(census()).rejects.toThrow('Saved location unavailable');
 }finally{mockMode.stage=false;mockMode.read=false;mockMode.env=env;for(const c of clients.reverse())await c.end().catch(()=>{});if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
},30000);

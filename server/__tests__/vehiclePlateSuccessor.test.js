'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {mockQuery,resetMocks}=require('./setup');
const activation=require('../security/vehiclePlateSuccessorActivation');
const {verifyVehiclePlateSuccessor,applyVehiclePlateSuccessor,testOnly}=require('../security/vehiclePlateSuccessor');
const {encryptPlate}=require('../security/phase2IdentityFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const controller=require('../controllers/localDeliveryController');
const old='a1'.repeat(32),kek='a2'.repeat(32),next='a3'.repeat(32);
const env=Object.freeze({ENCRYPTION_KEY:old,OXSTEED_KEK:kek,
 OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'platefixture'})),
 OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-plate-fixture-2'});
const expected=testOnly.createSyntheticProof(env);
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const plate='FIXTURE-PLATE-X1',plate2='FIXTURE-PLATE-Y2';
const large='9007199254740993';
const migration='20261227053000_vehicle_plate_successor_indexes.sql';
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
test('hard source-off owner proof/apply and writer/read coverage; key continuity before DB',async()=>{
 const pool={connect:jest.fn()};
 expect(activation).toEqual({ownerProofEnabled:false,ownerApplyEnabled:false,dualWriteEnabled:false,successorReadsEnabled:false,writerCoverageComplete:false});
 await expect(verifyVehiclePlateSuccessor(pool,{env,expectedKeyProof:expected})).rejects.toMatchObject({code:'plate_successor_proof_inactive'});
 expect(()=>applyVehiclePlateSuccessor()).toThrow(expect.objectContaining({code:'plate_successor_apply_inactive'}));
 expect(()=>testOnly.createSyntheticProof(process.env)).toThrow();
 expect(()=>testOnly.createSyntheticProof({ENCRYPTION_KEY:old,OXSTEED_BLIND_INDEX_NEXT_KEY:next,OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-plate-fixture-2'})).toThrow();
 await expect(testOnly.prove(pool,{env,expectedKeyProof:{...expected,candidateProbe:'0'.repeat(64)}})).rejects.toMatchObject({code:'plate_successor_key_continuity_required'});
 expect(pool.connect).not.toHaveBeenCalled();
});
test('only additive nonunique candidate sidecar; no vehicle, driver or source identity changes',()=>{
 const sql=read(migration);expect(sql).toContain('ON DELETE CASCADE');expect(sql).toContain('AFTER UPDATE ON public.delivery_vehicles');
 expect(sql).not.toMatch(/CREATE UNIQUE INDEX|ALTER TABLE public\.delivery_vehicles|DROP TABLE|DROP COLUMN/);
});

const pg=process.env.PGLITE_MODULE,socket=process.env.PLATE_SUCCESSOR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-plate-successor-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&
 fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw new Error('Explicit private plate fixture socket required');
(pg||native?describe:describe.skip)('actual isolated plate scope/proof, source-off owner and ops routes',()=>{
 let db,query,pool,prior;
 const row=async id=>(await query(`SELECT ${testOnly.selectColumns} FROM public.delivery_vehicles b
  LEFT JOIN public.vehicle_plate_successor_indexes s ON s.vehicle_id=b.id WHERE b.id=$1`,[id])).rows[0];
 const source=async()=> (await query('SELECT * FROM delivery_vehicles ORDER BY id')).rows;
 const side=async()=> (await query('SELECT * FROM vehicle_plate_successor_indexes ORDER BY vehicle_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,expectedKeyProof:expected,batchSize:2,...opts});
 const insert=r=>testOnly.insertMissing(pool,r,{env,expectedKeyProof:expected});
 const seed=async(id,user,value,{keys=env,plain=null,bind=user,active=true,label='Fixture vehicle',legacyOnly=false}={})=>{
  const cols=legacyOnly?{plate_encrypted:null,plate_blind_index:null,plate_last4:null}:encryptPlate(bind,value,keys);
  await query(`INSERT INTO delivery_vehicles(id,owner_user_id,label,plate,plate_encrypted,plate_blind_index,plate_last4,active,vehicle_type,max_payload_lbs)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'car',100)`,[id,user,label,plain,cols.plate_encrypted,cols.plate_blind_index,cols.plate_last4,active]);
 };
 const driverCall=async(method,uid,body={},params={})=>{
  const r=response(),next=jest.fn();
  await controller[method]({user:{id:uid,role:'helper'},body,params},r,next);return {r,next};
 };
 beforeEach(async()=>{
  resetMocks();
  prior=Object.fromEntries([...Object.keys(env),'OXSTEED_BLIND_INDEX_KEY'].map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);delete process.env.OXSTEED_BLIND_INDEX_KEY;
  if(native){
   const {Pool}=jest.requireActual('pg');
   const real=new Pool({host:socket,port:55488,user:'fixture',database:'plate_successor_fixture',max:4,statement_timeout:10000,lock_timeout:5000});
   pool=real;query=(q,args)=>real.query(q,args);db={exec:q=>real.query(q),close:()=>real.end()};
   await db.exec('DROP TABLE IF EXISTS public.vehicle_plate_successor_indexes,public.delivery_driver_profiles,public.delivery_vehicles,public.users CASCADE');
  }else{
   const {PGlite}=require(pg);db=new PGlite();query=async(q,args)=>{const r=await db.query(q,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
   pool={connect:async()=>({query,release(){}})};
  }
  await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
   CREATE TABLE delivery_vehicles(id BIGSERIAL PRIMARY KEY,owner_user_id uuid REFERENCES users(id) ON DELETE CASCADE,label text NOT NULL,
    plate text,plate_encrypted text,plate_blind_index text,plate_last4 text,active bool NOT NULL DEFAULT TRUE,
    vehicle_type text NOT NULL,max_payload_lbs numeric NOT NULL,cargo_length_in numeric,cargo_width_in numeric,cargo_height_in numeric,
    equipment jsonb DEFAULT '{}'::jsonb,max_pieces int DEFAULT 1,fragile_supported bool DEFAULT FALSE,perishable_supported bool DEFAULT FALSE,
    make text,model text,year int,created_by_user_id uuid,created_at timestamptz DEFAULT NOW(),updated_at timestamptz DEFAULT NOW());
   CREATE INDEX idx_delivery_vehicles_plate_blind_index ON delivery_vehicles(plate_blind_index) WHERE plate_blind_index IS NOT NULL;
   CREATE TABLE delivery_driver_profiles(user_id uuid PRIMARY KEY,active_vehicle_id bigint,updated_at timestamptz);`);
  await query('INSERT INTO users VALUES($1),($2)',[owner,other]);
  await query('INSERT INTO delivery_driver_profiles VALUES($1,NULL,NOW()),($2,NULL,NOW())',[owner,other]);
  await seed(-1,null,null);await seed(0,owner,null);
  await seed(1,owner,plate);await seed(2,other,plate,{active:false,plain:plate});
  await seed(large,owner,plate2);
  const before=await source();await db.exec(read(migration));await db.exec(read(migration));
  expect(await source()).toEqual(before);expect(await side()).toEqual([]);
  mockQuery.mockImplementation(query);
 });
 afterEach(async()=>{
  for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(db)await db.close();
 });
 test('exact signed BIGINT keyset, ownerless ops absence, shared nonunique HMAC and explicit owner-only AAD limitation',async()=>{
  const before=await source();
  let r=await proof();
  expect(r).toMatchObject({ready:false,guardReady:true,censusComplete:true,currentRootComplete:true,successorCoverageComplete:false,
   sourceAssurance:'owner-id-aad-plus-current-db-vehicle',sameOwnerTransplantDetectable:false,labelScan:'known-plate-only',arbitraryLabelCoverage:false,
   counts:{all:'5',absent:'2',ownerlessSeen:'1',inactiveSeen:'1',legacyPresent:'1',missingSuccessor:'3'}});
  expect(await insert(await row(-1))).toMatchObject({blocked:1});
  for(const id of [1,2,large])expect(await insert(await row(id))).toMatchObject({inserted:1});
  expect(await source()).toEqual(before);const rows=await side();
  expect(rows[0].plate_blind_index).toBe(rows[1].plate_blind_index);
  expect(String(rows[2].vehicle_id)).toBe(large);
  r=await proof();expect(r).toMatchObject({ready:false,currentRootComplete:true,successorCoverageComplete:true,counts:{successorVerified:'3'}});
  const json=JSON.stringify(r);for(const secret of [old,kek,next,owner,other,plate,plate2,large,before[2].plate_encrypted,before[2].plate_blind_index])expect(json).not.toContain(secret);
  expect(await proof({batchSize:1,maxBatches:1})).toMatchObject({censusComplete:false,currentRootComplete:false});
 });
 test('actual existing owner and fleet serializers and driver gates, source-off create/update/delete and scoped candidate invalidation',async()=>{
  for(const id of [1,2,large])await insert(await row(id));
  const listed=await driverCall('listDriverVehicles',owner);
  expect(listed.next).not.toHaveBeenCalled();
  const vehicles=listed.r.json.mock.calls[0][0].vehicles;
  expect(vehicles.map(v=>String(v.id)).sort()).toEqual(['0','1',large].sort());
  expect(vehicles.find(v=>String(v.id)==='1').plate).toBe(plate);
  expect(JSON.stringify(vehicles)).not.toMatch(/plate_encrypted|plate_blind_index|generation_id/);
  const foreign=await driverCall('listDriverVehicles',other);
  expect(foreign.r.json.mock.calls[0][0].vehicles).toEqual([]); // inactive owner vehicle excluded
  const ops=response(),next=jest.fn();await controller.internalVehicles({},ops,next);
  expect(next).not.toHaveBeenCalled();expect(ops.json.mock.calls[0][0].vehicles.every(v=>v.plate===null)).toBe(true);
  const denied=await driverCall('updateDriverVehicle',other,{plate:plate2},{vehicleId:'1'});
  expect(denied.next).toHaveBeenCalledWith(expect.objectContaining({code:'delivery_not_found'}));
  const updated=await driverCall('updateDriverVehicle',owner,{plate:plate2},{vehicleId:'1'});
  expect(updated.next).not.toHaveBeenCalled();expect(updated.r.json.mock.calls[0][0].vehicle.plate).toBe(plate2);
  expect((await side()).map(x=>String(x.vehicle_id))).not.toContain('1');
  await insert(await row(1));
  const deleted=await driverCall('deleteDriverVehicle',owner,{}, {vehicleId:'1'});
  expect(deleted.next).not.toHaveBeenCalled();expect((await side()).map(x=>String(x.vehicle_id))).not.toContain('1');
  // Existing serial explicit seed IDs include 1, so advance its fixture
  // sequence before exercising normal create.
  await query("SELECT setval(pg_get_serial_sequence('delivery_vehicles','id'),10,true)");
  const created=await driverCall('createDriverVehicle',owner,{label:'New fixture van',vehicleType:'car',maxPayloadLbs:100,plate:plate});
  expect(created.next).not.toHaveBeenCalled();expect(created.r.status).toHaveBeenCalledWith(201);
  const newId=String(created.r.json.mock.calls[0][0].vehicle.id);
  expect((await side()).map(x=>String(x.vehicle_id))).not.toContain(newId); // writer still source OFF
  expect(mockQuery.mock.calls.every(([q])=>!q.includes('vehicle_plate_successor_indexes'))).toBe(true);
 });
 test('ownerless real plate, label mirror, nonindexable, legacy-only, wrong owner AAD, retired DEK, stale old index and last4 block',async()=>{
  await seed(3,null,'LEGACY-OWNERLESS',{plain:'LEGACY-OWNERLESS',legacyOnly:true});
  await seed(4,owner,plate,{label:'Van fixture plate x1'});
  await seed(5,owner,'--');
  await seed(6,owner,plate,{plain:plate,legacyOnly:true});
  await seed(7,other,plate,{bind:owner});
  await seed(8,owner,plate,{plain:plate2});
  await seed(9,owner,plate);await query("UPDATE delivery_vehicles SET plate_last4='0000' WHERE id=9");
  await seed(10,owner,plate,{keys:{...env,OXSTEED_BLIND_INDEX_KEY:'a4'.repeat(32)}});
  const historic={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'plateoldfixture'}))};
  await seed(11,owner,plate,{keys:historic});
  const before=await source(),r=await proof();
  expect(r).toMatchObject({currentRootComplete:false,counts:{ownerlessPlateSource:'1',possibleLabelMirror:'1',nonIndexable:'1',
   legacyOnly:'1',ciphertextInvalid:'1',legacyMismatch:'1',last4Mismatch:'1',legacyRootMismatch:'1',nonCurrentCiphertext:'1'}});
  for(let id=3;id<=11;id++)expect(await insert(await row(id))).toMatchObject({blocked:1});
  expect(await source()).toEqual(before);expect(await side()).toEqual([]);
 });
 test('same-owner ciphertext transplant remains indistinguishable by existing AAD; no unique vehicle binding claim',async()=>{
  await seed(3,owner,plate);
  await query('UPDATE delivery_vehicles SET plate_encrypted=(SELECT plate_encrypted FROM delivery_vehicles WHERE id=1) WHERE id=3');
  expect(await proof()).toMatchObject({currentRootComplete:true,sameOwnerTransplantDetectable:false});
  await insert(await row(1));await insert(await row(3));
  expect((await side())[0].plate_blind_index).toBe((await side())[1].plate_blind_index);
 });
 test('exact stale label CAS and owner/active source invalidation, no key-dependent erasure',async()=>{
  const snap=await row(1);await query("UPDATE delivery_vehicles SET label='Different vehicle' WHERE id=1");
  expect(await insert(snap)).toEqual({inserted:0,concurrent:1,blocked:0});
  for(const id of [1,2,large])await insert(await row(id));
  await query('UPDATE delivery_vehicles SET owner_user_id=$1 WHERE id=1',[other]);
  expect((await side()).map(r=>String(r.vehicle_id))).not.toContain('1');
  expect((await proof()).counts.ciphertextInvalid).toBe('1');
  await query('DELETE FROM users WHERE id=$1',[owner]);expect((await side()).map(r=>String(r.vehicle_id))).not.toContain(large);
  // No canonical plate/identity reconstructed on owner transfer.
  expect((await source()).find(r=>String(r.id)==='1').owner_user_id).toBe(other);
 });
 test('unknown generation, scope guard, rollback and restricted legacy source writer invalidation',async()=>{
  await expect(query("INSERT INTO vehicle_plate_successor_indexes VALUES(1,$1,'bi-unknown-fixture',repeat('a',64))",[other])).rejects.toMatchObject({code:'23514'});
  await query("INSERT INTO vehicle_plate_successor_indexes VALUES(1,$1,'bi-unknown-fixture',repeat('a',64))",[owner]);
  const before=await source(),priorSide=await side();
  expect(await insert(await row(1))).toMatchObject({blocked:1});expect(await side()).toEqual(priorSide);
  await query('DELETE FROM vehicle_plate_successor_indexes');
  await db.exec('ALTER TABLE vehicle_plate_successor_indexes ADD CHECK(vehicle_id<>1)');
  expect(await insert(await row(1))).toMatchObject({blocked:1});expect(await side()).toEqual([]);expect(await source()).toEqual(before);
  await insert(await row(2));
  const role='fixture_plate_legacy_'+require('node:crypto').randomBytes(4).toString('hex');
  await db.exec(`CREATE ROLE ${role}; GRANT USAGE ON SCHEMA public TO ${role}; GRANT SELECT(id,label),UPDATE(label) ON delivery_vehicles TO ${role}`);
  const client=await pool.connect();
  try{
    await client.query(`SET ROLE ${role}`);
    await expect(client.query('SELECT * FROM vehicle_plate_successor_indexes')).rejects.toMatchObject({code:'42501'});
    await client.query("UPDATE delivery_vehicles SET label='Changed fixture' WHERE id=2");
    await expect(client.query('SELECT * FROM vehicle_plate_successor_indexes')).rejects.toMatchObject({code:'42501'});
  }finally{await client.query('RESET ROLE');client.release();}
  expect(await side()).toEqual([]);
  await db.exec('ALTER TABLE delivery_vehicles DISABLE TRIGGER trg_vehicle_plate_successor_invalidate');
  expect(await proof()).toMatchObject({guardReady:false,currentRootComplete:false});
 });
 (native?test:test.skip)('native separate-connection CAS vs owner/label mutation cannot leave stale candidate',async()=>{
  const first=await row(1),outcomes=await Promise.all([insert(first),insert(first)]);
  expect(outcomes.reduce((n,r)=>n+r.inserted,0)).toBe(1);expect(outcomes.reduce((n,r)=>n+r.concurrent,0)).toBe(1);
  const next=await row(large);
  await Promise.all([insert(next),query("UPDATE delivery_vehicles SET label='Changed fixture' WHERE id=$1",[large])]);
  expect((await side()).map(x=>String(x.vehicle_id))).not.toContain(large);
 });
});

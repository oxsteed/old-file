'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
jest.mock('../security/restaurantLocationRateActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../services/scopeModel',()=>({resolveRestaurantAccess:jest.fn(async()=>({id:1,business_id:1,effective_role:'owner'}))}));
jest.mock('../services/permissionsService',()=>({hasRestaurantPermission:jest.fn(async()=>true)}));
jest.mock('../services/businessAuditLog',()=>({logBusinessAction:jest.fn(async()=>{})}));
jest.mock('../services/access/accessService',()=>({...jest.requireActual('../services/access/accessService'),bumpProjection:jest.fn(async()=>{})}));
const activation=require('../security/restaurantLocationRateActivation');
const stage=require('../security/restaurantLocationRateEncryption');
const locationCtrl=require('../controllers/restaurantLocationAccessController');
const onboarding=require('../services/careers/onboardingRun').handlers;
const permissions=require('../services/permissionsService');
const keyring=require('../utils/encryptionKeyring');
const PGLITE_MODULE=process.env.LOCATION_RATE_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',member='00000000-0000-4000-8000-000000000222',other='00000000-0000-4000-8000-000000000333';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227055200_restaurant_location_rate_evidence.sql';
const base={id:'9007199254740993',restaurant_id:'10',location_id:'20',membership_id:'9007199254740992',business_id:1,member_id:member,scopeMatched:true,pay_rate_period:'hour',pay_rate_cents:0};
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
test('hard-off exact two INSERT forms, incomplete non-null writer coverage, no production maintenance or generic rotation',async()=>{
  const actual=jest.requireActual('../security/restaurantLocationRateActivation');
  expect(actual).toEqual({dualWrite:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);expect(stage.activationReady()).toBe(false);
  const db={query:jest.fn(),connect:jest.fn()},a=[1,1,1,null,owner],b=[1,2,1,owner];
  await stage.insertLocationAssignment(db,'replace',a);await stage.insertLocationAssignment(db,'onboarding',b);
  expect(db.query.mock.calls).toEqual([
    ["INSERT INTO restaurant_location_memberships\n             (restaurant_id, location_id, membership_id, role_override, status, created_by)\n           VALUES ($1, $2, $3, $4, 'active', $5)",a],
    ["INSERT INTO restaurant_location_memberships (restaurant_id, location_id, membership_id, status, created_by)\n       VALUES ($1, $2, $3, 'active', $4)\n       ON CONFLICT DO NOTHING",b]
  ]);
  for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool:db,mode})).rejects.toThrow();
  expect(db.connect).not.toHaveBeenCalled();
  const r=require('../security/dataClassificationRegistry.json');
  expect(r.tables['public.restaurant_location_memberships'].pay_rate_cents[1]).toBe('plaintext-debt');
  expect(r.tables['public.restaurant_location_rate_private'].pay_rate_cents_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.restaurant_location_rate_private')).toBe(false);
});
test.each([null,0,12345,2147483647])('exact nullable INTEGER wage %j',pay_rate_cents=>{
  const keys=stage.prepareKeys(env),row={...base,pay_rate_cents};
  const cipher=stage.testOnly.encode(row,keys);expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:pay_rate_cents,current:true});
  for(const changed of [{id:'9007199254740992'},{membership_id:'9007199254740991'},{business_id:2},{restaurant_id:'11'},
    {location_id:'21'},{member_id:other},{pay_rate_period:'week'},{scopeMatched:false}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
test('invalid numeric values, unknown period/owner and scope refuse',()=>{
  const keys=stage.prepareKeys(env);
  for(const value of [-1,-0,1.2,'1',2147483648,undefined])expect(()=>stage.testOnly.encode({...base,pay_rate_cents:value},keys)).toThrow();
  expect(()=>stage.testOnly.encode({...base,pay_rate_period:'day'},keys)).toThrow();
  expect(()=>stage.testOnly.encode({...base,member_id:null},keys)).toThrow();
});
test('source census: only two assignment producers via one helper, no real rate setter',()=>{
  const root=path.join(__dirname,'..'),writers=[];
  function walk(dir){if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const f=path.join(dir,e.name);if(e.isDirectory())walk(f);
    else if(/\.(js|cjs|mjs|ts)$/.test(f)&&/INSERT\s+INTO\s+(?:public\.)?restaurant_location_memberships\b/i.test(fs.readFileSync(f,'utf8')))writers.push(path.relative(root,f));
  }}
  for(const dir of ['controllers','services','security','routes','jobs','workers','growth','models'])walk(path.join(root,dir));
  expect(writers).toEqual(['security/restaurantLocationRateEncryption.js']);
  expect(fs.readFileSync(path.join(root,'controllers/restaurantLocationAccessController.js'),'utf8')).toMatch(/insertLocationAssignment\(client, 'replace'/);
  expect(fs.readFileSync(path.join(root,'services/careers/onboardingRun.js'),'utf8')).toMatch(/insertLocationAssignment\(db, 'onboarding'/);
});
(PGLITE_MODULE?test:test.skip)('canonical location assignments: real replace and career location handler, historical non-null retained, grant/tenant/rollback and exact proof',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  let inject=false;
  const client={query:async(sql,args)=>{
    if(inject&&sql.startsWith('INSERT INTO public.restaurant_location_rate_private'))throw Error('fixture shadow failure');
    const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
  },release:jest.fn()};
  const tx=async fn=>{await client.query('BEGIN');try{const r=await fn();await client.query('COMMIT');return r;}catch(e){await client.query('ROLLBACK');throw e;}};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  const replace=async(locations)=>{const r=response(),next=jest.fn();await locationCtrl.replace({user:{id:owner},params:{restaurantId:'1',membershipId:'1'},body:{locationIds:locations}},r,next);return {r,next};};
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id integer PRIMARY KEY);CREATE TABLE business_time_off_requests(id bigint PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE)');
    await pg.query('INSERT INTO users VALUES($1),($2),($3)',[owner,member,other]);await pg.exec('INSERT INTO businesses VALUES(1),(2)');
    await pg.exec(load('062_business_members.sql'));
    await pg.exec(load('305_oxsteed_food.sql').match(/CREATE TABLE IF NOT EXISTS food_restaurants[\s\S]*?;/)[0]);
    await pg.query("INSERT INTO food_restaurants(id,business_id,owner_user_id,display_name,currency_code) VALUES(1,1,$1,'Synthetic','USD'),(2,2,$1,'Other','HTG')",[owner]);
    await pg.exec(load('319_restaurant_locations.sql'));
    await pg.exec(load('963_restaurant_store_menu.sql').match(/CREATE UNIQUE INDEX IF NOT EXISTS restaurant_locations_restaurant_id_id[\s\S]*?;/)[0]);
    await pg.exec("INSERT INTO restaurant_locations(id,restaurant_id,name) VALUES(1,1,'Fixture A'),(2,1,'Fixture B'),(3,1,'Fixture C'),(4,2,'Other tenant')");
    await pg.query("INSERT INTO business_members(id,business_id,owner_id,member_id,role,invite_email,status) VALUES(1,1,$1,$2,'representative','fixture@example.invalid','active'),(2,2,$1,$3,'representative','other@example.invalid','active')",[owner,member,other]);
    await pg.exec(load('968_restaurant_location_memberships.sql'));await pg.exec(load('99912_staff_per_store_pay_rates.sql'));
    await pg.query("INSERT INTO restaurant_location_memberships(id,restaurant_id,location_id,membership_id,status,pay_rate_cents,pay_rate_period) VALUES(100,1,1,1,'active',2800,'hour'),(101,1,2,1,'revoked',0,'hour'),(102,1,3,1,'revoked',12345,'month')");
    const original=(await pg.query('SELECT * FROM restaurant_location_memberships ORDER BY id')).rows;
    await pg.exec(load(migration));await pg.exec(load(migration));mockQuery.mockImplementation(client.query);Pool.mockConnect.mockResolvedValue(client);
    const keys=stage.prepareKeys(env);expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:3,coverageComplete:false,knownWriterCoverageComplete:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:3});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false,knownWriterCoverageComplete:false});
    expect((await pg.query('SELECT * FROM restaurant_location_memberships ORDER BY id')).rows).toEqual(original);
    const get=async id=>(await pg.query(`SELECT w.id::text AS id,w.restaurant_id::text AS restaurant_id,w.location_id::text AS location_id,w.membership_id::text AS membership_id,
      bm.business_id,bm.member_id::text AS member_id,TRUE AS "scopeMatched",w.pay_rate_period,w.pay_rate_cents,p.pay_rate_cents_encrypted
      FROM restaurant_location_memberships w JOIN business_members bm ON bm.id=w.membership_id LEFT JOIN restaurant_location_rate_private p ON p.assignment_id=w.id WHERE w.id=$1`,[id])).rows[0];
    expect(stage.testOnly.read(await get(100),(await get(100)).pay_rate_cents_encrypted,keys).value).toBe(2800);
    expect(stage.testOnly.read(await get(101),(await get(101)).pay_rate_cents_encrypted,keys).value).toBe(0);
    expect(stage.testOnly.read(await get(102),(await get(102)).pay_rate_cents_encrypted,keys).value).toBe(12345);
    activation.dualWrite=true;Object.assign(process.env,env);
    permissions.hasRestaurantPermission.mockResolvedValue(false);
    const deny=await replace([2]);expect(deny.next.mock.calls[0][0]).toMatchObject({status:403});
    permissions.hasRestaurantPermission.mockResolvedValue(true);
    const foreign=await replace([4]);expect(foreign.next.mock.calls[0][0]).toMatchObject({code:'invalid_location_id'});
    inject=true;const failed=await replace([2]);expect(failed.next.mock.calls[0][0].message).toBe('Restaurant location rate encryption unavailable');
    expect(await count('restaurant_location_memberships')).toBe(3);expect((await pg.query('SELECT * FROM restaurant_location_memberships ORDER BY id')).rows).toEqual(original);
    inject=false;
    const success=await replace([2]);expect(success.next).not.toHaveBeenCalled();expect(success.r.json.mock.calls[0][0].assignments).toHaveLength(1);
    const assignment=success.r.json.mock.calls[0][0].assignments[0],newRow=await get(assignment.id);
    expect(newRow.pay_rate_cents).toBeNull();expect(newRow.pay_rate_period).toBeNull();
    expect(stage.testOnly.read(newRow,newRow.pay_rate_cents_encrypted,keys).value).toBeNull();
    expect(success.r.json.mock.calls[0][0].assignments[0]).not.toHaveProperty('pay_rate_cents_encrypted');
    expect((await get(100)).pay_rate_cents).toBe(2800);expect((await pg.query('SELECT status FROM restaurant_location_memberships WHERE id=100')).rows[0].status).toBe('revoked');
    const ctx={restaurant_id:1,location_id:3,member_id:1,offer_created_by:owner,location_name:'Fixture C'};
    inject=true;await expect(tx(()=>onboarding.location(client,ctx))).rejects.toThrow();expect(await count('restaurant_location_memberships')).toBe(4);
    inject=false;expect(await tx(()=>onboarding.location(client,ctx))).toMatchObject({status:'done'});
    expect(await tx(()=>onboarding.location(client,ctx))).toMatchObject({status:'done'});
    expect(await count('restaurant_location_memberships')).toBe(5);expect(await count('restaurant_location_rate_private')).toBe(5);
    const onboardingRow=(await pg.query("SELECT id FROM restaurant_location_memberships WHERE location_id=3 AND status='active'")).rows[0];
    expect(stage.testOnly.read(await get(onboardingRow.id),(await get(onboardingRow.id)).pay_rate_cents_encrypted,keys).value).toBeNull();
    // Actual original tenant trigger remains independently protective.
    await expect(pg.query("INSERT INTO restaurant_location_memberships(restaurant_id,location_id,membership_id,status) VALUES(1,1,2,'active')")).rejects.toThrow(/crosses/);
    const old=await get(100),ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    ring.activeByPurpose.set('payroll',keys.ring.keys.get('payroll-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(ring,'restaurant-location-rate:v1:'+JSON.stringify(old.pay_rate_cents),
      {purpose:'payroll',table:'restaurant_location_rate_private',column:'pay_rate_cents_encrypted',
        rowId:JSON.stringify(['restaurant-location-rate-proof-v1',old.id,String(old.business_id),old.restaurant_id,old.location_id,old.membership_id,old.member_id,old.pay_rate_period])});
    await pg.query('UPDATE restaurant_location_rate_private SET pay_rate_cents_encrypted=$1 WHERE assignment_id=100',[retired]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    // External wage edit remains legacy, invalidates derived copy; never claim setter coverage.
    await pg.query("UPDATE restaurant_location_memberships SET pay_rate_cents=3000,pay_rate_period='week' WHERE id=100");
    expect((await get(100)).pay_rate_cents_encrypted).toBeNull();expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    expect(stage.testOnly.read(await get(100),(await get(100)).pay_rate_cents_encrypted,keys).value).toBe(3000);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false,knownWriterCoverageComplete:false});
    await pg.query("UPDATE business_members SET member_id=NULL WHERE id=1");
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ownerless:5,coverageComplete:false});
    await pg.query('DELETE FROM business_members WHERE id=1');expect(await count('restaurant_location_rate_private')).toBe(0);
  }finally{activation.dualWrite=false;for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pg.close();}
},30000);

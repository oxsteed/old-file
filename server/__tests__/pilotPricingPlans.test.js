'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
jest.unmock('pg');
let mockDb;
jest.mock('../utils/transaction',()=>({withTransaction:(_pool,fn)=>mockDb.transaction(fn)}));
const plans=require('../pricing/pilotPlans');
const id=()=>crypto.randomUUID(),PGLITE=process.env.PGLITE_MODULE,NATIVE=process.env.STATEMENT_TEST_DATABASE_URL;
if(!PGLITE&&!NATIVE&&process.env.STATEMENT_REQUIRE_DB_TESTS==='true')throw Error('Pilot worksheet native fixture required');
test('invalid unsupported service, markup, range, amount and untyped body fail before accessing any storage',async()=>{
 for(const bad of [
  {serviceKey:'unknown'}, {serviceKey:'__proto__'}, {serviceKey:'labor_markup_bps',minValue:0,maxValue:1},
  {serviceKey:'packaging_markup_bps',minValue:0,maxValue:1},{serviceKey:'credit_print_markup_bps',minValue:0,maxValue:1},
  {serviceKey:'procurement_fee_bps',minValue:0,maxValue:201},{minValue:-1},{minValue:100,maxValue:99},{maxValue:1.1},{minValue:'0'},{active:true}
 ])await expect(plans.draft(null,id(),{requestId:id(),serviceKey:'dock_standalone',minValue:0,maxValue:10000,...bad})).rejects.toMatchObject({status:400});
});
(PGLITE||NATIVE?test:test.skip)('real migrated planning SQL, independent exact review, retry, stale protection and no operational price mutation',async()=>{
 mockDb=NATIVE?await require('../scripts/mailNativeFixture.cjs').openMailNativeFixture(NATIVE):new(require(PGLITE).PGlite)();
 try{
  await mockDb.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,is_active bool DEFAULT true,deleted_at timestamptz,is_banned bool DEFAULT false,is_restricted bool DEFAULT false,is_suspended bool DEFAULT false);
   CREATE TABLE logistics_parcel_config(key text PRIMARY KEY,value integer);
   INSERT INTO logistics_parcel_config VALUES('baseline',300)`);
  await mockDb.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101013040_haiti_pilot_pricing_plans.sql'),'utf8'));
  const maker=id(),checker=id(),customer=id(),banned=id();
  for(const [actor,role] of [[maker,'super_admin'],[checker,'super_admin'],[customer,'customer'],[banned,'super_admin']])await mockDb.query('INSERT INTO users(id,role) VALUES($1,$2)',[actor,role]);
  await mockDb.query('UPDATE users SET is_restricted=true WHERE id=$1',[banned]);
  const initial=await plans.list(null,maker);expect(initial).toMatchObject({country:'HT',mode:'planning_only',activationAllowed:false,records:[]});
  expect(initial.terms).toMatchObject({dock_standalone:{suggestedMin:10000,suggestedMax:10000},pick_pack_order:{suggestedMin:3000,suggestedMax:7500},powered_workstation_hour:{suggestedMin:20000,suggestedMax:40000},procurement_fee_bps:{suggestedMin:0,suggestedMax:200}});
  await expect(plans.list(null,customer)).rejects.toMatchObject({status:403});
  await expect(plans.list(null,banned)).rejects.toMatchObject({status:403});
  const body={requestId:id(),serviceKey:'dock_standalone',minValue:10000,maxValue:11000};
  const draft=await plans.draft(null,maker,body);
  expect(draft).toMatchObject({revision:1,stage:'draft',activationAllowed:false,replay:false});
  expect(await plans.draft(null,maker,body)).toMatchObject({id:draft.id,replay:true});
  await expect(plans.draft(null,checker,body)).rejects.toMatchObject({status:409});
  await expect(plans.draft(null,maker,{...body,maxValue:11001})).rejects.toMatchObject({status:409});
  await expect(plans.approve(null,maker,{requestId:id()},draft.id)).rejects.toMatchObject({status:403});
  await expect(plans.approve(null,customer,{requestId:id()},draft.id)).rejects.toMatchObject({status:403});
  await expect(mockDb.query('UPDATE haiti_pilot_pricing_plans SET max_value=2 WHERE id=$1',[draft.id])).rejects.toThrow();
  const second=await plans.draft(null,maker,{...body,requestId:id(),maxValue:12000});
  expect(second.revision).toBe(2);
  await expect(plans.approve(null,checker,{requestId:id()},draft.id)).rejects.toMatchObject({status:409});
  await expect(mockDb.query('UPDATE haiti_pilot_pricing_plans SET approved_by=$2,approved_at=clock_timestamp(),approval_request_id=$3 WHERE id=$1',[draft.id,checker,id()])).rejects.toThrow();
  const approval={requestId:id()};
  const reviewed=await plans.approve(null,checker,approval,second.id);
  expect(reviewed).toMatchObject({revision:2,stage:'reviewed_planning_only',activationAllowed:false,approvedBy:checker,replay:false});
  expect(await plans.approve(null,checker,approval,second.id)).toMatchObject({id:second.id,replay:true});
  await expect(plans.approve(null,checker,{requestId:id()},second.id)).rejects.toMatchObject({status:409});
  await expect(mockDb.query('UPDATE haiti_pilot_pricing_plans SET approved_by=NULL WHERE id=$1',[second.id])).rejects.toThrow();
  await expect(mockDb.query('DELETE FROM haiti_pilot_pricing_plans WHERE id=$1',[second.id])).rejects.toThrow();
  await expect(mockDb.exec('TRUNCATE haiti_pilot_pricing_plans')).rejects.toThrow();
  await expect(mockDb.query("INSERT INTO haiti_pilot_pricing_plans(service_key,revision,min_value,max_value,request_id,created_by,approved_by,approved_at,approval_request_id) VALUES('procurement_fee_bps',1,0,200,$1,$2,$3,clock_timestamp(),$4)",[id(),maker,checker,id()])).rejects.toThrow();
  const procurement=await plans.draft(null,maker,{requestId:id(),serviceKey:'procurement_fee_bps',minValue:0,maxValue:125});
  await expect(plans.approve(null,checker,approval,procurement.id)).rejects.toMatchObject({status:409});
  const zero=await plans.draft(null,maker,{requestId:id(),serviceKey:'credit_print_markup_bps',minValue:0,maxValue:0});
  expect((await plans.approve(null,checker,{requestId:id()},zero.id)).stage).toBe('reviewed_planning_only');
  expect((await plans.list(null,checker)).records).toEqual(expect.arrayContaining([
   expect.objectContaining({id:second.id,isLatest:true}),expect.objectContaining({id:draft.id,isLatest:false})
  ]));
  expect((await mockDb.query('SELECT value FROM logistics_parcel_config')).rows).toEqual([{value:300}]);
 }finally{await mockDb.close();}
},60000);

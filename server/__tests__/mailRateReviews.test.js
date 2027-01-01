'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
jest.unmock('pg');
let mockDb;
jest.mock('../utils/transaction',()=>({withTransaction:(_pool,fn)=>mockDb.transaction(fn)}));
// Separate mounted release-fence regression proves the actual route fence;
// these isolated transactions exercise the canonical table and review SQL.
jest.mock('../services/stationParcelReleaseFence',()=>({wrap:(name,fn)=>{if(!['parcelConfigWrite','parcelQuote','parcelCreate','cashbackConfigWrite','stationConfirm'].includes(name))throw Error('wrong fence');return fn;}}));
const rates=require('../pricing/mailRates');
const id=()=>crypto.randomUUID(), PGLITE=process.env.PGLITE_MODULE,NATIVE=process.env.STATEMENT_TEST_DATABASE_URL;
if(!PGLITE&&!NATIVE&&process.env.STATEMENT_REQUIRE_DB_TESTS==='true')throw Error('Mail rate native fixture required');
test('strict pilot and shared exact numeric terms; never a live HTG charge',()=>{
 expect(rates.validate('haiti_pilot',rates.PILOT_DEFAULTS)).toEqual(rates.PILOT_DEFAULTS);
 expect(()=>rates.validate('haiti_pilot',{...rates.PILOT_DEFAULTS,home_max_minor_htg:1})).toThrow();
 expect(()=>rates.validate('haiti_pilot',{...rates.PILOT_DEFAULTS,letter_minor_htg:'50'})).toThrow();
 expect(()=>rates.validate('haiti_pilot',{...rates.PILOT_DEFAULTS,forward_flat_minor_usd:100})).toThrow();
 expect(()=>rates.validate('haiti_pilot',{...rates.PILOT_DEFAULTS,forward_markup_min_bps:null})).toThrow();
 expect(rates.validate('haiti_pilot',{...rates.PILOT_DEFAULTS,forward_markup_min_bps:null,forward_markup_max_bps:null,forward_flat_minor_usd:0}).forward_flat_minor_usd).toBe(0);
 expect(()=>rates.validate('toString',{})).toThrow();
});
(PGLITE||NATIVE?test:test.skip)('migrated review SQL is maker-checker, pilot never charges, canonical USD version stale/replay/atomic',async()=>{
 mockDb=NATIVE?await require('../scripts/mailNativeFixture.cjs').openMailNativeFixture(NATIVE):new(require(PGLITE).PGlite)();
 try{
 await mockDb.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text NOT NULL,is_active bool DEFAULT true,deleted_at timestamptz,is_banned bool DEFAULT false);
 CREATE TABLE logistics_parcel_config(key text PRIMARY KEY,value jsonb NOT NULL,updated_by uuid,updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
 CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,status text NOT NULL,mail_box_id uuid,price_breakdown jsonb NOT NULL);
 CREATE TABLE oxsteed_mail_delivery_routes(id uuid,station_id uuid,mode text,fee_usd_minor int,starts_at timestamptz,ends_at timestamptz,status text);
 CREATE TABLE oxsteed_mail_forward_routes(id uuid,carrier_id uuid,origin_country text,base_minor int,per_kg_minor int,insurance_bps int,status text,created_at timestamptz);
 `);
 await mockDb.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101013010_mail_rate_reviews.sql'),'utf8'));
 const [maker,checker,mortal]=[id(),id(),id()];for(const [actor,role] of [[maker,'super_admin'],[checker,'super_admin'],[mortal,'customer']])await mockDb.query('INSERT INTO users(id,role) VALUES($1,$2)',[actor,role]);
 const original={base_minor_usd:300,per_km_minor_usd:12,per_kg_minor_usd:150,urgent_multiplier_bps:15000,handling_fee_minor_usd:75,insurance_rate_bps:300,storage_free_days:7,storage_fee_per_day_minor_usd:50,storage_hold_days:30};
 for(const [k,v] of Object.entries(original))await mockDb.query('INSERT INTO logistics_parcel_config(key,value) VALUES($1,$2::jsonb)',[k,JSON.stringify(v)]);
 const start=await rates.list(null,maker);expect(start.current).toEqual(original);
 const logistics=require('../services/oxsteedLogisticsService');
 const quoteOptions={distanceKm:5,weightGrams:1000,currency:'USD',serviceType:'station_station',declaredValueMinor:0,insurance:false};
 const oldQuote=logistics.computeQuote(logistics.sanitizeConfig(start.current),quoteOptions);
 expect(oldQuote).toMatchObject({weightMinor:150,storageFreeDays:7,storageFeePerDayMinor:50});

 await expect(rates.list(null,mortal)).rejects.toThrow();
 const pilotBody={requestId:id(),kind:'haiti_pilot',values:rates.PILOT_DEFAULTS,baseline:null},pilot=await rates.draft(null,maker,pilotBody);
 await expect(rates.approve(null,maker,{requestId:id()},pilot.id)).rejects.toThrow();
 const badPilot={...rates.PILOT_DEFAULTS,forward_flat_minor_usd:100};
 await expect(mockDb.query('INSERT INTO mail_haiti_pilot_drafts(request_id,created_by,'+Object.keys(badPilot).join(',')+') VALUES('+[id(),maker,...Object.values(badPilot)].map((_,i)=>'$'+(i+1)).join(',')+')',[id(),maker,...Object.values(badPilot)])).rejects.toThrow();
 await rates.approve(null,checker,{requestId:id()},pilot.id);expect((await rates.list(null,maker)).current).toEqual(original);
 expect((await rates.list(null,maker)).records.find(r=>r.id===pilot.id).stage).toBe('proposal_reviewed');
 const legacy=id();await mockDb.query("INSERT INTO logistics_shipments VALUES($1,'created',NULL,'{}')",[legacy]);
 const values={...original,per_kg_minor_usd:200},body={requestId:id(),kind:'shared_usd',values,baseline:start.baseline};
 const a=await rates.draft(null,maker,body),b=await rates.draft(null,maker,{...body,requestId:id(),values:{...values,base_minor_usd:325}});
 expect(await rates.draft(null,maker,body)).toEqual({id:a.id,replay:true});
 await expect(rates.approve(null,maker,{requestId:id()},a.id)).rejects.toThrow();
 await expect(rates.approve(null,mortal,{requestId:id()},a.id)).rejects.toThrow();
 expect((await rates.list(null,checker)).current).toEqual(original);
 await expect(mockDb.query('UPDATE mail_shared_rate_drafts SET per_kg_minor_usd=1 WHERE id=$1',[a.id])).rejects.toThrow();
 const approval={requestId:id()};expect(await rates.approve(null,checker,approval,a.id)).toMatchObject({version:1,replay:false});
 expect(await rates.approve(null,checker,approval,a.id)).toMatchObject({version:1,replay:true});
 await expect(rates.approve(null,checker,{requestId:id()},b.id)).rejects.toThrow();
 const current=await rates.list(null,checker);expect(current.current).toEqual(values);expect(current.latestApprovedVersion).toBe(1);
 expect(current.records.find(r=>r.id===a.id).stage).toBe('matches_current');expect(current.records.find(r=>r.id===b.id).stage).toBe('draft');
 const storage={...values,storage_free_days:8,storage_fee_per_day_minor_usd:60};
 const c=await rates.draft(null,maker,{requestId:id(),kind:'shared_usd',baseline:current.baseline,values:storage});
 await expect(rates.approve(null,checker,{requestId:id()},c.id)).rejects.toMatchObject({code:'mail_pricing_outstanding_storage'});
 expect((await rates.list(null,checker)).current).toEqual(values);
 await mockDb.query("UPDATE logistics_shipments SET status='delivered' WHERE id=$1",[legacy]);
 const newMail=id();await mockDb.query("INSERT INTO logistics_shipments VALUES($1,'created',$2,$3::jsonb)",[newMail,id(),JSON.stringify({storageFreeDays:7,storageHoldDays:30})]);
 await expect(rates.approve(null,checker,{requestId:id()},c.id)).rejects.toMatchObject({code:'mail_pricing_outstanding_storage'});
 await mockDb.query("UPDATE logistics_shipments SET price_breakdown=$2::jsonb WHERE id=$1",[newMail,JSON.stringify({storageFreeDays:7,storageHoldDays:30,storageFeePerDayMinor:50})]);
 expect(await rates.approve(null,checker,{requestId:id()},c.id)).toMatchObject({version:2,replay:false});
 const final=await rates.list(null,checker);expect(final.current).toEqual(storage);
 const freshQuote=logistics.computeQuote(logistics.sanitizeConfig(final.current),quoteOptions);
 expect(freshQuote).toMatchObject({weightMinor:200,storageFreeDays:8,storageFeePerDayMinor:60});
 expect(oldQuote).toMatchObject({weightMinor:150,storageFreeDays:7,storageFeePerDayMinor:50});


 }finally{await mockDb.close();}
},60000);

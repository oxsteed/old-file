'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{Client}=require('pg');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),digest='a'.repeat(64);
test('exact Station placement, display report+independent observation, independent reviewed miss (no money)',async()=>{
 const bin=process.env.PG16_BIN_DIR;a(bin&&path.isAbsolute(bin));a(!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|OXSTEED_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-placement-')),data=path.join(root,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(root,0o700);const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root},encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false;const conns=[];
 try{
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
  const opts={host:root,port,user:'fixture_owner',database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000};
  const boot=new Client(opts);await boot.connect();await boot.query('CREATE DATABASE station_placement_fixture');await boot.end();
  const connect=async user=>{const c=new Client({...opts,database:'station_placement_fixture',user});conns.push(c);await c.connect();return c;};
  const owner=await connect('fixture_owner'),{rows:[native]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() ip");
  a(native.v>=160000&&native.v<170000);a.equal(native.d,data);a.equal(native.ip,null);
  // Narrow canonical projections from device migrations 321/99922/99984
  // and staffed_station/evidence.sql; no actual production link or ad source.
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,country text DEFAULT 'HT',is_active boolean DEFAULT true,deleted_at timestamptz,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false,suspended_until timestamptz);
   CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active boolean DEFAULT true,deleted_at timestamptz);
   CREATE TABLE le_towns(id uuid PRIMARY KEY,country_code char(2),status text DEFAULT 'active');
   CREATE TABLE le_operators(id uuid PRIMARY KEY,town_id uuid,user_id uuid,status text DEFAULT 'active',credential_status text DEFAULT 'verified',credential_expires_at timestamptz DEFAULT now()+interval '1 hour');
   CREATE TABLE le_facilities(id uuid PRIMARY KEY,town_id uuid,operator_id uuid,kind text DEFAULT 'service_center',status text DEFAULT 'open',emergency_mode boolean DEFAULT false);
   CREATE TABLE credit_stations(id uuid PRIMARY KEY,country_code char(2),owner_user_id uuid,status text DEFAULT 'active');
   CREATE TABLE food_restaurants(id bigint PRIMARY KEY,business_id bigint,status text DEFAULT 'active');
   CREATE TABLE restaurant_locations(id bigint PRIMARY KEY,restaurant_id bigint,address_country text,status text DEFAULT 'active');
   CREATE TABLE restaurant_app_devices(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,app_key text DEFAULT 'display',status text DEFAULT 'paired',device_token_hash varchar(64),device_token_expires_at timestamptz DEFAULT now()+interval '1 hour',last_seen_at timestamptz DEFAULT now());
   CREATE TABLE restaurant_devices(id bigint PRIMARY KEY,restaurant_id bigint,location_id bigint,source_app_device_id bigint,source_key text,device_role text DEFAULT 'display',pairing_source text DEFAULT 'app_device',status text DEFAULT 'active',last_seen_at timestamptz DEFAULT now());
   CREATE SCHEMA staffed_station;
   CREATE TABLE staffed_station.links(id uuid PRIMARY KEY,facility_id uuid NOT NULL REFERENCES le_facilities,business_id int NOT NULL REFERENCES businesses,owner_id uuid NOT NULL REFERENCES users,station_id uuid NOT NULL REFERENCES credit_stations,location_id bigint REFERENCES restaurant_locations,effective tstzrange NOT NULL);
   CREATE ROLE placement_device LOGIN NOSUPERUSER;CREATE ROLE placement_wrong_device LOGIN NOSUPERUSER;CREATE ROLE placement_observer LOGIN NOSUPERUSER;CREATE ROLE placement_foreign_observer LOGIN NOSUPERUSER;CREATE ROLE placement_reviewer LOGIN NOSUPERUSER;CREATE ROLE placement_conflict_reviewer LOGIN NOSUPERUSER;`);
  await owner.query(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));
  const [siteOwner,sponsor,approver,devActor,otherDevActor,observer,reviewer,foreignObserver,otherOwner,link,otherLink,town,operator,facility,station,otherTown,otherOperator,otherFacility,otherStation,pos,negative,revoked]=Array.from({length:22},(_,i)=>id(i+1));
  for(const u of [siteOwner,sponsor,approver,devActor,otherDevActor,observer,reviewer,foreignObserver,otherOwner])await owner.query('INSERT INTO users(id) VALUES($1)',[u]);
  await owner.query('INSERT INTO businesses(id,user_id) VALUES(1,$1),(2,$2),(3,$3)',[siteOwner,sponsor,otherOwner]);
  for(const [t,o,f,s,u] of [[town,operator,facility,station,siteOwner],[otherTown,otherOperator,otherFacility,otherStation,otherOwner]]){
   await owner.query("INSERT INTO le_towns(id,country_code) VALUES($1,'HT')",[t]);
   await owner.query('INSERT INTO le_operators(id,town_id,user_id) VALUES($1,$2,$3)',[o,t,u]);
   await owner.query('INSERT INTO le_facilities(id,town_id,operator_id) VALUES($1,$2,$3)',[f,t,o]);
   await owner.query("INSERT INTO credit_stations(id,country_code,owner_user_id) VALUES($1,'HT',$2)",[s,u]);
  }
  await owner.query("INSERT INTO food_restaurants(id,business_id) VALUES(1,1),(2,3);INSERT INTO restaurant_locations(id,restaurant_id,address_country) VALUES(1,1,'HT'),(2,2,'HT')");
  await owner.query("INSERT INTO staffed_station.links VALUES($1,$2,1,$3,$4,1,tstzrange(now()-interval '1 hour',now()+interval '1 hour','[)')),($5,$6,3,$7,$8,2,tstzrange(now()-interval '1 hour',now()+interval '1 hour','[)'))",[link,facility,siteOwner,station,otherLink,otherFacility,otherOwner,otherStation]);
  const tokenHash='b'.repeat(64),generation=crypto.createHash('sha256').update(tokenHash).digest('hex');
  for(let n=1;n<=4;n++){
   await owner.query('INSERT INTO restaurant_app_devices(id,restaurant_id,location_id,device_token_hash) VALUES($1,1,1,$2)',[n,tokenHash]);
   await owner.query("INSERT INTO restaurant_devices(id,restaurant_id,location_id,source_app_device_id,source_key) VALUES($1,1,1,$1,'app_device:'||$1::bigint::text)",[n]);
  }
  for(const [name,actor,site,kind,device] of [['placement_device',devActor,link,'device',1],['placement_wrong_device',otherDevActor,link,'device',2],['placement_observer',observer,link,'observer',null],['placement_foreign_observer',foreignObserver,otherLink,'observer',null],['placement_reviewer',reviewer,link,'reviewer',null],['placement_conflict_reviewer',observer,link,'reviewer',null]])
   await owner.query('INSERT INTO station_placement_proof.principals VALUES($1,$2,$3,$4,$5)',[name,actor,site,kind,device]);
  const device=await connect('placement_device'),wrong=await connect('placement_wrong_device'),physical=await connect('placement_observer'),foreign=await connect('placement_foreign_observer'),review=await connect('placement_reviewer'),conflict=await connect('placement_conflict_reviewer');
  const create=async(placement,n,seconds)=>owner.query(`INSERT INTO station_placement_proof.placements
   (id,link_id,sponsor_business,sponsor_actor,approved_by,device_id,source_device_id,generation,content_digest,slot,sponsor_consent,site_consent)
   VALUES($1,$2,2,$3,$4,$5,$5,$6,$7,tstzrange(clock_timestamp()-interval '1 minute',clock_timestamp()+$8*interval '1 second','[)'),true,true)`,[placement,link,sponsor,approver,n,generation,digest,seconds]);
  await create(pos,1,60);await a.rejects(create(id(99),1,60),{code:'23P01'});
  await a.rejects(device.query('SELECT * FROM station_placement_proof.placements'),{code:'42501'});
  await a.rejects(device.query("UPDATE public.restaurant_app_devices SET status='paired'"),{code:'42501'});
  const call=async(c,fn,args)=>(await c.query('SELECT station_placement_proof.'+fn+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') ok',args)).rows[0].ok;
  const render=(c,placement,request,hash=digest)=>call(c,'record_render',[placement,request,hash]);
  const observe=(c,placement,request,kind,report=null)=>call(c,'observe',[placement,request,kind,report]);
  const judge=(c,placement,request,observation)=>call(c,'review_miss',[placement,request,observation,true]);
  a.equal(await observe(physical,pos,id(40),'display_observed',id(39)),false); // heartbeat alone
  a.equal(await render(wrong,pos,id(39)),false);a.equal(await render(device,pos,id(39),'c'.repeat(64)),false);
  await owner.query("UPDATE restaurant_app_devices SET device_token_hash=$1 WHERE id=1",['d'.repeat(64)]);a.equal(await render(device,pos,id(39)),false);
  await owner.query("UPDATE restaurant_app_devices SET device_token_hash=$1 WHERE id=1",[tokenHash]);
  await owner.query("UPDATE restaurant_app_devices SET last_seen_at=now()-interval '10 minutes' WHERE id=1");a.equal(await render(device,pos,id(39)),false);
  await owner.query("UPDATE restaurant_app_devices SET last_seen_at=now() WHERE id=1");
  await owner.query("UPDATE restaurant_app_devices SET device_token_expires_at=now()-interval '1 second' WHERE id=1");a.equal(await render(device,pos,id(39)),false);
  await owner.query("UPDATE restaurant_app_devices SET device_token_expires_at=now()+interval '1 hour' WHERE id=1");
  await owner.query("UPDATE restaurant_devices SET device_role='pos' WHERE id=1");a.equal(await render(device,pos,id(39)),false);
  await owner.query("UPDATE restaurant_devices SET device_role='display' WHERE id=1");
  await owner.query("UPDATE restaurant_devices SET location_id=2 WHERE id=1");a.equal(await render(device,pos,id(39)),false);
  await owner.query("UPDATE restaurant_devices SET location_id=1 WHERE id=1");
  await owner.query("UPDATE le_facilities SET emergency_mode=true WHERE id=$1",[facility]);await a.rejects(render(device,pos,id(39)),{code:'42501'});
  await owner.query("UPDATE le_facilities SET emergency_mode=false WHERE id=$1",[facility]);
  const device2=await connect('placement_device');const reports=await Promise.all([render(device,pos,id(39)),render(device2,pos,id(41))]);a.equal(reports.filter(Boolean).length,1);
  const report=reports[0]?id(39):id(41);
  a.equal((await owner.query('SELECT count(*)::int n FROM station_placement_proof.observations')).rows[0].n,0);
  await a.rejects(observe(foreign,pos,id(40),'display_observed',report),{code:'42501'});
  a.equal(await observe(physical,pos,id(40),'display_observed',id(999)),false);
  await owner.query("UPDATE users SET country='US' WHERE id=$1",[observer]);await a.rejects(observe(physical,pos,id(40),'display_observed',report),{code:'42501'});
  await owner.query("UPDATE users SET country='HT' WHERE id=$1",[observer]);
  a.equal(await observe(physical,pos,id(40),'display_observed',report),true);
  a.equal(await observe(physical,pos,id(42),'display_observed',report),false);
  await a.rejects(owner.query("UPDATE station_placement_proof.observations SET kind='display_missing_observed' WHERE id=$1",[id(40)]));
  await a.rejects(owner.query("UPDATE station_placement_proof.placements SET content_digest=$1 WHERE id=$2",['e'.repeat(64),pos]));
  // Independent negative sample inside its approved slot, not absence of
  // device telemetry. Wait actual DB clock for post-window review.
  await create(negative,3,1);
  a.equal(await observe(physical,negative,id(43),'display_missing_observed'),true);
  await a.rejects(judge(review,negative,id(44),id(43)),{code:'42501'});
  await new Promise(r=>setTimeout(r,1100));
  await a.rejects(observe(physical,negative,id(47),'display_missing_observed'),{code:'42501'});
  await owner.query('UPDATE users SET is_active=false WHERE id=$1',[reviewer]);await a.rejects(judge(review,negative,id(44),id(43)),{code:'42501'});
  await owner.query('UPDATE users SET is_active=true WHERE id=$1',[reviewer]);
  a.equal(await judge(conflict,negative,id(44),id(43)),false);
  a.equal(await judge(review,negative,id(44),id(40)),false);
  a.equal(await judge(review,negative,id(44),id(43)),true);
  a.equal(await judge(review,negative,id(45),id(43)),false);
  await create(revoked,4,60);await owner.query('UPDATE station_placement_proof.placements SET revoked=true WHERE id=$1',[revoked]);
  await a.rejects(observe(physical,revoked,id(46),'display_missing_observed'),{code:'42501'});
  a.deepEqual((await owner.query("SELECT kind,count(*)::int n FROM station_placement_proof.observations GROUP BY kind ORDER BY kind")).rows,[{kind:'display_missing_observed',n:1},{kind:'display_observed',n:1}]);
  a.deepEqual((await owner.query('SELECT decision FROM station_placement_proof.miss_reviews')).rows,[{decision:'miss_evidence_confirmed'}]);
 }finally{for(const c of conns)await c.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});

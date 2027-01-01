'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{Client}=require('pg');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
test('native printed Verify recipient proof, scoped one-use PIN, no release or identity disclosure',async()=>{
 const bin=process.env.PG16_BIN_DIR;a(bin&&path.isAbsolute(bin));
 a(!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|OXSTEED_|VERIFY_CREDENTIAL_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-printed-pickup-')),data=path.join(root,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(root,0o700);const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root},encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 const pair=crypto.generateKeyPairSync('ed25519');process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM=pair.privateKey.export({format:'pem',type:'pkcs8'});process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM=pair.publicKey.export({format:'pem',type:'spki'});
 const Module=require('node:module'),old=Module._load;
 // Actual credential crypto source, only the unrelated HTTP logger/error
 // plumbing mocked; all SQL uses native PostgreSQL on a private socket.
 Module._load=function(i,...rest){if(i==='../middleware/errorHandler')return {AppError:class extends Error{}};return old.call(this,i,...rest);};
 const v=require('../../services/verifyCrypto'),impl=require('./proof.cjs'),key=crypto.randomBytes(32);
 let started=false,owner;const clients=[];
 try{
  a.equal(impl.ENABLED,false);a.throws(()=>impl.create(),{code:'printed_pickup_proof_unavailable'});
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
  const opts={host:root,port,user:'fixture_owner',database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000};
  const boot=new Client(opts);await boot.connect();await boot.query('CREATE DATABASE station_printed_pickup_fixture');await boot.end();
  const connect=async user=>{const c=new Client({...opts,database:'station_printed_pickup_fixture',user});clients.push(c);await c.connect();return c;};
  owner=await connect('fixture_owner');
  const {rows:[native]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() ip");
  a(native.v>=160000&&native.v<170000);a.equal(native.d,data);a.equal(native.ip,null);
  // Synthetic projections of exact canonical column names/types from
  // migrations 20261217090000, 20261217110000, 20261222204500 and current
  // station/user definitions. Not a complete replay of application schema.
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false,suspended_until timestamptz);
   CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid NOT NULL REFERENCES users,status varchar(20) NOT NULL DEFAULT 'active',training_completed_at timestamptz DEFAULT now(),identity_verified_at timestamptz DEFAULT now());
   CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,sender_user_id uuid NOT NULL REFERENCES users,recipient_user_id uuid REFERENCES users,dest_station_id uuid REFERENCES credit_stations,status varchar(24) NOT NULL DEFAULT 'at_dest_station',pending_handoff varchar(40),pickup_code_hash varchar(128) NOT NULL DEFAULT 'legacy fixture unchanged',escrow_state varchar(24) NOT NULL DEFAULT 'held');
   CREATE TABLE verify_identities(id uuid PRIMARY KEY,user_id uuid NOT NULL UNIQUE REFERENCES users,oxsteed_id varchar(24) NOT NULL UNIQUE,entity_type varchar(20) NOT NULL DEFAULT 'person',tier smallint NOT NULL DEFAULT 1,status varchar(20) NOT NULL DEFAULT 'active',display_name varchar(160));
   CREATE TABLE verify_credentials(id uuid PRIMARY KEY,identity_id uuid NOT NULL REFERENCES verify_identities,kind varchar(20) NOT NULL DEFAULT 'printed_card',expires_at timestamptz NOT NULL,revoked_at timestamptz);
   CREATE TABLE verify_print_jobs(id uuid PRIMARY KEY,credential_id uuid NOT NULL UNIQUE REFERENCES verify_credentials,identity_id uuid NOT NULL REFERENCES verify_identities,status varchar(20) NOT NULL DEFAULT 'printed',payment_status varchar(20) NOT NULL DEFAULT 'free',printed_at timestamptz DEFAULT now(),cancelled_at timestamptz);
   CREATE ROLE pickup_recipient LOGIN NOSUPERUSER;CREATE ROLE pickup_sender LOGIN NOSUPERUSER;CREATE ROLE pickup_foreign LOGIN NOSUPERUSER;CREATE ROLE pickup_station LOGIN NOSUPERUSER;CREATE ROLE pickup_wrong_station LOGIN NOSUPERUSER;`);
  await owner.query(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));
  const [recipient,sender,foreign,station,wrongStation,site,otherSite,identity,otherIdentity,cred,otherCred,ship,otherShip]=Array.from({length:13},(_,i)=>uuid(i+1));
  const ox=v.generateOxsteedId(),foreignOx=v.generateOxsteedId(),expiry=new Date(Date.now()+3600000).toISOString();
  for(const user of [recipient,sender,foreign,station,wrongStation])await owner.query('INSERT INTO users(id) VALUES($1)',[user]);
  await owner.query('INSERT INTO credit_stations(id,owner_user_id) VALUES($1,$2),($3,$4)',[site,station,otherSite,wrongStation]);
  await owner.query('INSERT INTO verify_identities(id,user_id,oxsteed_id,display_name) VALUES($1,$2,$3,$4),($5,$6,$7,$8)',[identity,recipient,ox,'synthetic private name',otherIdentity,foreign,foreignOx,'other name']);
  await owner.query('INSERT INTO verify_credentials(id,identity_id,expires_at) VALUES($1,$2,$3),($4,$5,$3)',[cred,identity,expiry,otherCred,otherIdentity]);
  await owner.query('INSERT INTO verify_print_jobs(id,credential_id,identity_id) VALUES($1,$2,$3),($4,$5,$6)',[uuid(31),cred,identity,uuid(32),otherCred,otherIdentity]);
  await owner.query('INSERT INTO logistics_shipments(id,sender_user_id,recipient_user_id,dest_station_id) VALUES($1,$2,$3,$4),($5,$2,$3,$4)',[ship,sender,recipient,site,otherShip]);
  for(const [name,actor,kind,where] of [['pickup_recipient',recipient,'recipient',null],['pickup_sender',sender,'recipient',null],['pickup_foreign',foreign,'recipient',null],['pickup_station',station,'station',site],['pickup_wrong_station',wrongStation,'station',otherSite]])
   await owner.query('INSERT INTO station_printed_pickup_proof.principals VALUES($1,$2,$3,$4)',[name,actor,kind,where]);
  const rd=await connect('pickup_recipient'),sd=await connect('pickup_station'),sd2=await connect('pickup_station'),fd=await connect('pickup_foreign'),wd=await connect('pickup_wrong_station'),dd=await connect('pickup_sender');
  const r=impl.testOnly.createFixture(rd,key),s=impl.testOnly.createFixture(sd,key),s2=impl.testOnly.createFixture(sd2,key),f=impl.testOnly.createFixture(fd,key),badSite=impl.testOnly.createFixture(wd,key),depositor=impl.testOnly.createFixture(dd,key);
  const tokenFor=(jti,sub,extra={})=>v.signCredential({iss:'oxsteed-verify',kind:'printed_card',entity:'person',notGovernmentId:true,jti,sub,tier:1,exp:expiry,...extra});
  const token=tokenFor(cred,ox),foreignToken=tokenFor(otherCred,foreignOx),input={shipmentId:ship,credentialId:cred};
  const refuse=async(fn)=>a.rejects(fn,{code:'printed_pickup_proof_unavailable'});
  await refuse(f.issue(input));await refuse(depositor.issue(input));await refuse(r.issue({...input,credentialId:otherCred}));
  await a.rejects(sd.query('SELECT * FROM public.verify_identities'),{code:'42501'});
  await a.rejects(sd.query("UPDATE public.logistics_shipments SET status='delivered'"),{code:'42501'});
  await a.rejects(sd.query('SELECT * FROM station_printed_pickup_proof.challenges'),{code:'42501'});
  let paper=await r.issue(input);a.deepEqual(Object.keys(paper).sort(),['challengeId','pin']);a(/^[0-9]{6}$/.test(paper.pin));
  const attempt=(override={})=>({shipmentId:ship,...paper,token,...override});
  const no={verified:false,releaseAuthorized:false},yes={verified:true,releaseAuthorized:false};
  a.deepEqual(await badSite.consume(attempt()),no);
  a.deepEqual(await s.consume(attempt({token:foreignToken})),no);
  a.deepEqual(await s.consume(attempt({shipmentId:otherShip})),no);
  await refuse(s.consume(attempt({token:token.slice(0,-5)+'xxxxx'})));
  await refuse(s.consume(attempt({token:tokenFor(cred,ox,{kind:'qr'})})));
  await owner.query("UPDATE verify_print_jobs SET payment_status='due' WHERE credential_id=$1",[cred]);a.deepEqual(await s.consume(attempt()),no);
  await owner.query("UPDATE verify_print_jobs SET payment_status='free' WHERE credential_id=$1",[cred]);
  await owner.query('UPDATE verify_credentials SET revoked_at=now() WHERE id=$1',[cred]);a.deepEqual(await s.consume(attempt()),no);
  await owner.query('UPDATE verify_credentials SET revoked_at=NULL WHERE id=$1',[cred]);
  await owner.query('UPDATE verify_identities SET user_id=$1 WHERE id=$2',[sender,identity]);a.deepEqual(await s.consume(attempt()),no);
  await owner.query('UPDATE verify_identities SET user_id=$1 WHERE id=$2',[recipient,identity]);
  await owner.query('UPDATE verify_identities SET tier=0 WHERE id=$1',[identity]);a.deepEqual(await s.consume(attempt()),no);
  await owner.query('UPDATE verify_identities SET tier=1 WHERE id=$1',[identity]);
  await owner.query("UPDATE logistics_shipments SET pending_handoff='fixture' WHERE id=$1",[ship]);a.deepEqual(await s.consume(attempt()),no);
  await owner.query("UPDATE logistics_shipments SET pending_handoff=NULL WHERE id=$1",[ship]);
  await owner.query('UPDATE users SET is_active=false WHERE id=$1',[station]);a.deepEqual(await s.consume(attempt()),no);
  await owner.query('UPDATE users SET is_active=true WHERE id=$1',[station]);
  const old=paper;paper=await r.issue(input);a.deepEqual(await s.consume(attempt(old)),no);
  a.deepEqual(await f.revoke({shipmentId:ship,challengeId:paper.challengeId}),{revoked:false});
  a.deepEqual(await r.revoke({shipmentId:ship,challengeId:paper.challengeId}),{revoked:true});a.deepEqual(await s.consume(attempt()),no);
  paper=await r.issue(input);await owner.query("UPDATE station_printed_pickup_proof.challenges SET expires_at=now()-interval '1 second' WHERE shipment_id=$1",[ship]);a.deepEqual(await s.consume(attempt()),no);
  a.equal((await owner.query('SELECT pin_digest IS NULL AS erased FROM station_printed_pickup_proof.challenges WHERE shipment_id=$1',[ship])).rows[0].erased,true);
  paper=await r.issue(input);const badPin=paper.pin==='100000'?'100001':'100000';
  for(let i=0;i<5;i++)a.deepEqual(await s.consume(attempt({pin:badPin})),no);
  const {rows:[locked]}=await owner.query('SELECT state,attempts,pin_digest IS NULL AS erased FROM station_printed_pickup_proof.challenges WHERE shipment_id=$1',[ship]);a.deepEqual(locked,{state:'revoked',attempts:5,erased:true});
  a.deepEqual(await s.consume(attempt()),no);
  paper=await r.issue(input);
  const outcomes=await Promise.all([s.consume(attempt()),s2.consume(attempt())]);a.equal(outcomes.filter(x=>x.verified).length,1);a(outcomes.every(x=>x.releaseAuthorized===false));
  a.deepEqual(await s.consume(attempt()),no);await refuse(r.issue(input));
  const {rows:[terminal]}=await owner.query('SELECT state,pin_digest IS NULL AS erased FROM station_printed_pickup_proof.challenges WHERE shipment_id=$1',[ship]);a.deepEqual(terminal,{state:'consumed',erased:true});
  a.deepEqual((await owner.query('SELECT status,escrow_state,pickup_code_hash FROM logistics_shipments WHERE id=$1',[ship])).rows[0],{status:'at_dest_station',escrow_state:'held',pickup_code_hash:'legacy fixture unchanged'});
 }finally{Module._load=old;delete process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM;delete process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM;key.fill(0);for(const c of clients)await c.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});

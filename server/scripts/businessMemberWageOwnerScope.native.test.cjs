'use strict';
// Disposable local socket-only PG16; only synthetic membership/wages and keys.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto');
const keyring=require('../utils/encryptionKeyring');
const bin=process.env.BUSINESS_MEMBER_WAGE_NATIVE_PG_BIN;
const literal=require('../security/businessMemberWageMaintenanceActivation'),runtime=require('../security/businessMemberWageActivation');
const owner={...literal},writer={...runtime};
for(const [id,exports] of [['../security/businessMemberWageMaintenanceActivation',owner],['../security/businessMemberWageActivation',writer]]){
 const file=require.resolve(id);require.cache[file]={id:file,filename:file,loaded:true,exports};
}
const wage=require('../security/businessMemberWage'),maintenance=require('../security/businessMemberWageMaintenance');
const kek='b1'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'fixture'}))};
test('literal owner and runtime gates refuse before database; distinct dedicated payroll material required',async()=>{
 a.deepEqual(literal,{ownerMaintenance:false});a.deepEqual(runtime,{dualWrite:false,strictRead:false});
 let calls=0;const db={query(){calls++;throw Error('unexpected');},connect(){calls++;throw Error('unexpected');}};
 for(const mode of ['dry-run','apply','rotate'])await a.rejects(maintenance.maintain(db,{mode,env}),/disabled/);
 await a.rejects(maintenance.verify(db,{env}),/disabled/);
 owner.ownerMaintenance=true;
 await a.rejects(maintenance.maintain(db,{mode:'apply',env}),/disabled/);
 owner.ownerMaintenance=false;
 a.equal(calls,0);
 const entries=JSON.parse(env.OXSTEED_DEK_KEYRING),target=entries.find(e=>e.purpose==='payroll'),root=Buffer.from(kek,'hex');
 const withKey=dek=>({...env,OXSTEED_DEK_KEYRING:JSON.stringify(entries.map(r=>r===target?{...r,wrapped:keyring.wrapDek(root,r.keyId,r.purpose,dek)}:r))});
 for(const material of [root,keyring.deriveBootstrapDek(root,'identity'),keyring.loadKeyring(env).activeByPurpose.get('identity').dek]){
  a.throws(()=>wage.requireKeys(withKey(material)));
 }
 a(wage.requireKeys(env).activePayrollKeyId.startsWith('payroll-'));
});
test('exact staged DDL and real scoped LOGIN: missing-only repair, full census, RLS/trigger/ACL drift, tenant and ID authentication', {skip:!bin,timeout:120000},async()=>{
 const {Pool}=require(process.env.BUSINESS_MEMBER_WAGE_NATIVE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'member-wage-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,db,role;
 try{
   owner.ownerMaintenance=true;writer.dualWrite=true;writer.strictRead=true;
   a(path.isAbsolute(bin));run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
   run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=6`,'-w','start']);started=true;
   db=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:2});
   await db.query(`CREATE TABLE public.business_members(id bigint PRIMARY KEY,business_id integer NOT NULL,hourly_wage_cents integer,pay_rate_cents integer,unrelated_private text);
     CREATE ROLE fixture_wage LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT;
     GRANT SELECT(id,business_id,hourly_wage_cents,pay_rate_cents),UPDATE(id) ON public.business_members TO fixture_wage;`);
   await db.query(fs.readFileSync(path.resolve(__dirname,'../migrations/20261227040200_business_member_wage_encryption.sql'),'utf8'));
   await db.query('GRANT SELECT,INSERT,UPDATE ON public.business_member_wage_private TO fixture_wage');
   const first='9007199254740993',second='9007199254740994';
   await db.query("INSERT INTO public.business_members VALUES($1,7,NULL,0,'ungranted'),($2,8,1234,5678,'ungranted')",[first,second]);
   role=new Pool({host:socket,port,user:'fixture_wage',database:'postgres',max:1});
   a.equal((await maintenance.verify(role,{env,batchSize:1,maxBatches:1})).complete,false);
   a.equal((await maintenance.maintain(role,{mode:'apply',env})).converted,2);
   a.equal((await maintenance.maintain(role,{mode:'apply',env})).converted,0);
   let proof=await maintenance.verify(role,{env,batchSize:1,maxBatches:3});a.equal(proof.checked,2);a.equal(proof.zeroMemberWageCoverageDebt,true);a.equal(proof.ownerScopeReady,true);
   a.equal((await maintenance.verify(db,{env})).ownerScopeReady,false);
   await a.rejects(role.query('SELECT unrelated_private FROM public.business_members'),{code:'42501'});
   await a.rejects(role.query('CREATE TABLE public.not_allowed(i int)'),{code:'42501'});
   const c=await role.connect();
   try{
     await c.query('BEGIN');const row=await wage.lockedSource(c,first,7);
     a.deepEqual(wage.readStrict(row,env),{hourly_wage_cents:null,pay_rate_cents:0});
     a.throws(()=>wage.readStrict({...row,business_id:8},env));a.throws(()=>wage.readStrict({...row,id:second},env));
     await c.query('ROLLBACK');
   }finally{c.release();}
   await db.query('UPDATE business_members SET pay_rate_cents=444 WHERE id=$1',[first]);
   a.equal((await maintenance.verify(role,{env})).missing,1);
   a.equal((await maintenance.maintain(role,{mode:'apply',env})).converted,1);
   await db.query('ALTER TABLE business_members ENABLE ROW LEVEL SECURITY; CREATE POLICY hide_wage ON business_members FOR SELECT TO fixture_wage USING(false)');
   await a.rejects(maintenance.verify(role,{env}));
   await a.rejects(maintenance.maintain(role,{mode:'apply',env}));
   await db.query('ALTER TABLE business_members DISABLE ROW LEVEL SECURITY');
   await db.query('ALTER TABLE business_members DISABLE TRIGGER business_member_wage_private_invalidate');
   await a.rejects(maintenance.verify(role,{env}));
   await db.query('ALTER TABLE business_members ENABLE TRIGGER business_member_wage_private_invalidate');
   await db.query('GRANT SELECT(pay_rate_cents_encrypted) ON business_member_wage_private TO PUBLIC');
   await a.rejects(maintenance.verify(role,{env}));
   await db.query('REVOKE SELECT(pay_rate_cents_encrypted) ON business_member_wage_private FROM PUBLIC');
   const prior=(await db.query('SELECT pay_rate_cents_encrypted FROM business_member_wage_private WHERE membership_id=$1',[first])).rows[0].pay_rate_cents_encrypted;
   await db.query("UPDATE business_member_wage_private SET pay_rate_cents_encrypted='invalid' WHERE membership_id=$1",[first]);
   proof=await maintenance.verify(role,{env});a.equal(proof.invalid,1);a.equal(proof.zeroMemberWageCoverageDebt,false);
   a.equal((await maintenance.maintain(role,{mode:'apply',env})).converted,0);
   await db.query('UPDATE business_member_wage_private SET pay_rate_cents_encrypted=$2 WHERE membership_id=$1',[first,prior]);
   a.equal((await maintenance.verify(role,{env})).zeroMemberWageCoverageDebt,true);
 }finally{
   if(role)await role.end();if(db)await db.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}
   fs.rmSync(root,{recursive:true,force:true});Object.assign(owner,literal);Object.assign(writer,runtime);
 }
});

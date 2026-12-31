'use strict';
process.env.NODE_ENV='test';
// Disposable PostgreSQL-compatible actual controller + owner maintenance test.
// No actual user, DB, external/provider access. Source gate mocks test only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const pkg=process.env.BUSINESS_CLIENT_ADDRESS_PGLITE_MODULE;
if(!pkg||!path.isAbsolute(pkg))throw Error('Supply absolute local PGlite package');
const {PGlite}=require(pkg);
const {generateExplicitKeyring,wrapDek,unwrapDek}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'54'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'addressfixture'}));
const newEnv={OXSTEED_KEK:'65'.repeat(32)};
newEnv.OXSTEED_DEK_KEYRING=JSON.stringify([
 ...generateExplicitKeyring({newKekHex:newEnv.OXSTEED_KEK,version:'addressrotated'}),
 ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired',wrapped:wrapDek(Buffer.from(newEnv.OXSTEED_KEK,'hex'),x.keyId,x.purpose,unwrapDek(Buffer.from(env.OXSTEED_KEK,'hex'),x.keyId,x.purpose,x.wrapped))})),
]);
const {encodeAddress,decodeAddress}=require('../security/businessClientAddress');
// Explicit synthetic source gate substitution, not an environment bypass.
const maintenanceGatePath=require.resolve('../security/businessClientAddressActivation');
const realMaintenanceGate=require(maintenanceGatePath);
require.cache[maintenanceGatePath].exports={dualWrite:true,strictRead:false,ownerMaintenance:true};
const {runOwnerMaintenance}=require('../security/businessClientAddressMaintenance');
require.cache[maintenanceGatePath].exports=realMaintenanceGate;
const maintainBusinessClientAddress=(client,options={})=>runOwnerMaintenance({connect:async()=>({query:client.query.bind(client),release(){}})},{mode:'dry-run',...options});
const verifyBusinessClientAddress=(pool,options={})=>runOwnerMaintenance(pool,{mode:'verify',...options});
const MANAGER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',REP='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',OTHER='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
async function main(){
 const db=new PGlite(),queries=[];
 function convert(row){return Object.fromEntries(Object.entries(row).map(([k,v])=>{
   if(typeof v==='bigint')return[k,String(v)];
   if(k==='id'&&typeof v==='number'&&!Number.isSafeInteger(v))throw Error('Unsafe DB id');
   return[k,v];
 }));}
 const query=async(sql,params=[])=>{queries.push({sql,params});const r=await db.query(sql,params);return {...r,rows:r.rows.map(convert),rowCount:r.affectedRows??r.rows.length};};
 const connection={query,release(){}},pool={query,connect:async()=>connection};
 const originalLoad=Module._load,controllerPath=require.resolve('../controllers/businessClientsController'),gatePath=require.resolve('../security/businessClientAddressActivation'),helperPath=require.resolve('../security/businessClientAddress'),loggerPath=require.resolve('../utils/logger');
 const logger={error(){},info(){},debug(){},warn(){}},oldLogger=require.cache[loggerPath];
 require.cache[loggerPath]={id:loggerPath,filename:loggerPath,loaded:true,exports:logger};
 process.env={...env};
 const ownership={
   canAccessBusinessTeam:async(actor,biz)=>[MANAGER,REP,OTHER].includes(actor)&&['1','2'].includes(String(biz)),
   canManageBusinessFinance:async(actor,biz)=>actor===MANAGER&&['1','2'].includes(String(biz)),
 };
 function controller(dualWrite,strictRead){
   const oldGate=require.cache[gatePath],oldHelper=require.cache[helperPath];
   require.cache[gatePath]={...oldGate,exports:{dualWrite,strictRead}};
   delete require.cache[helperPath];delete require.cache[controllerPath];
   Module._load=function(request,parent,isMain){
    if(parent?.filename===controllerPath){
      if(request==='../db')return pool;
      if(request==='../utils/logger')return logger;
      if(request==='../utils/businessOwnership')return ownership;
    }
    return originalLoad.call(this,request,parent,isMain);
   };
   try{return require(controllerPath);}
   finally{Module._load=originalLoad;require.cache[gatePath]=oldGate;require.cache[helperPath]=oldHelper;}
 }
 function req(user,biz,body={},id=null,queryParams={}){
   return {user:{id:user},params:{id:String(biz),clientId:id},body,query:queryParams,permissions:new Set(user===MANAGER?['customers.view_all','customers.edit_notes']:['customers.view_assigned','customers.edit_notes'])};
 }
 async function call(ctrl,method,request){
   const res={statusCode:0,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
   await ctrl[method](request,res);return res;
 }
 const get=async id=>(await query('SELECT * FROM business_clients WHERE id=$1::bigint',[String(id)])).rows[0];
 const oldDate='2024-01-01T00:00:00.000Z';
 try{
   await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY,first_name TEXT,last_name TEXT,profile_photo_url TEXT);
     CREATE TABLE businesses(id INTEGER PRIMARY KEY);
     CREATE TABLE business_appointments(business_id INTEGER,staff_id UUID,customer_id UUID,customer_email TEXT);
     INSERT INTO users(id) VALUES('${MANAGER}'),('${REP}'),('${OTHER}');
     INSERT INTO businesses VALUES(1),(2);`);
   await db.exec(migration('215_business_clients.sql'));
   // Actual historical nullable/empty/whitespace retained records including
   // a soft-deleted record; no auto encryption or timestamp rewrite.
   await query("INSERT INTO business_clients(business_id,display_name,address_line,created_by,updated_at) VALUES(1,'Old empty','',$1,$2)",[MANAGER,oldDate]);
   await query("INSERT INTO business_clients(business_id,display_name,address_line,created_by,updated_at,deleted_at) VALUES(1,'Old deleted',NULL,$1,$2,NOW())",[MANAGER,oldDate]);
   const ddl=migration('20261227034200_business_client_address_encryption.sql');
   await db.exec(ddl);await db.exec(ddl);
   assert.equal((await query('SELECT count(*)::int AS n FROM business_clients WHERE address_line_encrypted IS NOT NULL')).rows[0].n,0);
   const legacy=controller(false,false);
   const old=await call(legacy,'createBusinessClient',req(MANAGER,1,{display_name:'Old legacy',address_line:'  Original exact  ',email:'old@example.invalid'}));
   assert.equal(old.statusCode,201);assert.equal(old.body.client.address_line,'  Original exact  ');assert(!Object.hasOwn(old.body.client,'address_line_encrypted'));
   const oldId=String(old.body.client.id);
   assert.equal((await get(oldId)).address_line_encrypted,null);
   // CAS drift: one exact source changes after selection and before copy.
   let raced=false;
   const beforeEmpty=(await get(1)).updated_at;
   const beforeDeleted=(await get(2)).updated_at;
   const raceDb={query:async(sql,params)=>{
      const r=await query(sql,params);
      if(!raced&&sql.startsWith('SELECT id::text AS id')&&sql.includes('address_line_encrypted IS NULL')){
        raced=true;await query('UPDATE business_clients SET address_line=$2 WHERE id=$1',[oldId,'  Changed legacy  ']);
      }
      return r;
   }};
   const race=await maintainBusinessClientAddress(raceDb,{mode:'apply',env,batchSize:10,maxBatches:1});
   assert.equal(race.converted,2);assert.equal(race.concurrent,1);assert.equal(race.remaining,1);
   assert.equal(decodeAddress(await get(1),env),'');assert.equal(decodeAddress(await get(2),env),null);
   assert.deepEqual((await get(1)).updated_at,beforeEmpty);assert.deepEqual((await get(2)).updated_at,beforeDeleted);
   assert.equal((await maintainBusinessClientAddress(connection,{mode:'apply',env})).converted,1);
   const addressBefore=(await get(oldId)).updated_at;
   // Legacy writer cannot leave ciphertext silently stale; business timestamp
   // still advances as before. Use a separate transaction tick.
   await new Promise(r=>setTimeout(r,15));
   const legacyEdit=await call(legacy,'updateBusinessClient',req(MANAGER,1,{address_line:'Later fixture'},oldId));
   assert.equal(legacyEdit.statusCode,200);assert.equal((await get(oldId)).address_line_encrypted,null);
   assert(new Date((await get(oldId)).updated_at)>new Date(addressBefore));
   assert.equal((await maintainBusinessClientAddress(connection,{mode:'apply',env})).converted,1);
   // Strong BIGSERIAL binding beyond JS safe integers.
   await query("SELECT setval(pg_get_serial_sequence('public.business_clients','id'),9007199254740991,true)");
   const stage=controller(true,false),strict=controller(true,true);
   const repCreate=await call(stage,'createBusinessClient',req(REP,1,{display_name:'Rep fixture',address_line:'  Road + A  ',email:'rep@example.invalid'}));
   assert.equal(repCreate.statusCode,201);
   const repId=String(repCreate.body.client.id);
   assert.equal(repId,'9007199254740992');
   assert.equal(repCreate.body.client.address_line,'  Road + A  ');
   assert(!Object.hasOwn(repCreate.body.client,'address_line_encrypted'));
   assert.equal(decodeAddress(await get(repId),env),'  Road + A  ');
   assert.throws(()=>decodeAddress({...repCreate.body.client,address_line_encrypted:encodeAddress(1,repId,'x',env),business_id:2},env));
   const mgrCreate=await call(strict,'createBusinessClient',req(MANAGER,1,{display_name:'Manager fixture',email:'assigned@example.invalid'}));
   assert.equal(mgrCreate.statusCode,201);assert.equal(mgrCreate.body.client.address_line,null);
   const mgrId=String(mgrCreate.body.client.id);
   const otherBiz=await call(strict,'createBusinessClient',req(MANAGER,2,{display_name:'Other tenant',address_line:'Private fixture'}));
   assert.equal(otherBiz.statusCode,201);const foreignId=String(otherBiz.body.client.id);
   assert.equal((await call(stage,'createBusinessClient',req(REP,1,{display_name:'Forbidden',status:'blocked'}))).statusCode,403);
   assert.equal((await call(stage,'updateBusinessClient',req(REP,1,{customer_id:OTHER},repId))).statusCode,403);
   assert.equal((await call(stage,'updateBusinessClient',req(REP,1,{address_line:'Not authorized'},mgrId))).statusCode,404);
   assert.equal((await call(strict,'updateBusinessClient',req(MANAGER,1,{address_line:'Wrong business'},foreignId))).statusCode,404);
   await query('INSERT INTO business_appointments VALUES(1,$1,NULL,$2)',[REP,'assigned@example.invalid']);
   const assigned=await call(strict,'updateBusinessClient',req(REP,1,{address_line:'Assigned exact'},mgrId));
   assert.equal(assigned.statusCode,200);assert.equal(assigned.body.client.address_line,'Assigned exact');
   assert.equal((await call(strict,'updateBusinessClient',req(REP,1,{},mgrId))).body.client.address_line,'Assigned exact');
   // Strict actual list projection is ciphertext-only; authorized own +
   // assigned order unchanged, other tenant never appears.
   const list=await call(strict,'listBusinessClients',req(REP,1));
   assert.equal(list.statusCode,200);assert.deepEqual(new Set(list.body.clients.map(r=>String(r.id))),new Set([repId,mgrId]));
   assert(list.body.clients.every(r=>!Object.hasOwn(r,'address_line_encrypted')));
   const listSql=queries.filter(q=>q.sql.includes('SELECT bc.id')).at(-1).sql;
   assert(!/\bbc\.address_line\b/.test(listSql));assert(listSql.includes('bc.address_line_encrypted'));
   // Ciphertext wrong tenant/row must fail before unrelated or explicit mutation.
   const valid=await get(repId),foreign=await get(foreignId);
   await query('UPDATE business_clients SET address_line_encrypted=$2 WHERE id=$1',[repId,foreign.address_line_encrypted]);
   const corrupt=await call(stage,'updateBusinessClient',req(REP,1,{internal_notes:'should not write'},repId));
   assert.equal(corrupt.statusCode,500);assert.equal((await get(repId)).internal_notes,valid.internal_notes);
   const invalidAddress=await call(stage,'updateBusinessClient',req(REP,1,{address_line:'repair without proof'},repId));
   assert.equal(invalidAddress.statusCode,500);assert.equal((await get(repId)).address_line,valid.address_line);
   await query('UPDATE business_clients SET address_line_encrypted=$2 WHERE id=$1',[repId,valid.address_line_encrypted]);
   await assert.rejects(query('UPDATE business_clients SET business_id=2 WHERE id=$1',[repId]));
   await assert.rejects(query('UPDATE business_clients SET id=id+10 WHERE id=$1',[repId]));
   // Strict owner list cannot silently read a legacy-only row.
   const stale=await call(legacy,'createBusinessClient',req(MANAGER,1,{display_name:'Later old writer',address_line:'old only'}));
   assert.equal(stale.statusCode,201);
   assert.equal((await call(strict,'listBusinessClients',req(MANAGER,1))).statusCode,500);
   const verifiedBefore=await verifyBusinessClientAddress(pool,{env,batchSize:50,maxBatches:1});
   assert.equal(verifiedBefore.missing,1);assert.equal(verifiedBefore.zeroAddressCoverageDebt,false);
   await maintainBusinessClientAddress(connection,{mode:'apply',env});
   assert.equal((await call(strict,'listBusinessClients',req(MANAGER,1))).statusCode,200);
   // Dedicated rotation authenticates exact old envelope and preserves old
   // business timestamps, including historical soft-deleted/null row.
   const frozen=await Promise.all([1,2,oldId,repId,mgrId,foreignId].map(get));
   const oldProof=await verifyBusinessClientAddress(pool,{env:newEnv,batchSize:50,maxBatches:1});
   assert.equal(oldProof.zeroAddressCoverageDebt,true);assert.equal(oldProof.zeroRetiredAddressCiphertexts,false);assert(oldProof.retiredCiphertexts>0);
   const rotated=await maintainBusinessClientAddress(connection,{mode:'rotate',env:newEnv,batchSize:50,maxBatches:2});
   assert.equal(rotated.errors,0);assert.equal(rotated.remaining,0);
   for(const oldRow of frozen){
     const newRow=await get(oldRow.id);
     assert.deepEqual(newRow.updated_at,oldRow.updated_at);
     assert.equal(newRow.address_line,oldRow.address_line);
     assert.equal(decodeAddress(newRow,newEnv),oldRow.address_line);
     assert(newRow.address_line_encrypted.startsWith('v2.address-addressrotated.'));
   }
   const proof=await verifyBusinessClientAddress(pool,{env:newEnv,batchSize:50,maxBatches:1});
   assert.equal(proof.zeroAddressCoverageDebt,true);assert.equal(proof.zeroRetiredAddressCiphertexts,true);assert.equal(proof.retiredCiphertexts,0);
   assert.equal(proof.retainedDeleted,1);assert.equal(proof.authenticatedNull,1);
   assert.equal((await verifyBusinessClientAddress(pool,{env:newEnv,batchSize:1,maxBatches:1})).zeroAddressCoverageDebt,false);
   // Strict stage and read key posture refused before mutation with missing
   // explicit keyring. Delete remains manager-only and key-independent.
   process.env={OXSTEED_KEK:env.OXSTEED_KEK};
   assert.equal((await call(stage,'createBusinessClient',req(MANAGER,1,{display_name:'No key'}))).statusCode,500);
   assert.equal((await call(strict,'listBusinessClients',req(MANAGER,1))).statusCode,500);
   assert.equal((await call(strict,'deleteBusinessClient',req(REP,1,{},repId))).statusCode,403);
   const t=(await get(repId)).updated_at;await new Promise(r=>setTimeout(r,15));
   assert.equal((await call(strict,'deleteBusinessClient',req(MANAGER,1,{},repId))).statusCode,200);
   assert(new Date((await get(repId)).updated_at)>new Date(t));assert((await get(repId)).address_line_encrypted);
   console.log('PASS: actual synthetic CRM controller legacy/stage/strict scope, exact BIGSERIAL, migration twice, CAS, typed null/empty, integrity/immutable binding, ciphertext-only timestamp preservation vs edits/delete, dedicated rotation, bounded owner proof.');
 }finally{Module._load=originalLoad;if(oldLogger)require.cache[loggerPath]=oldLogger;else delete require.cache[loggerPath];await db.close();}
}
main().catch(e=>{console.error(e instanceof assert.AssertionError?'Synthetic CRM assertion failed':'Synthetic CRM SQL fixture failed');process.exitCode=1;});

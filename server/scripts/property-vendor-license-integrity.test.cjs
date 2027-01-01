'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ring=require('../utils/encryptionKeyring'),off=require('../security/propertyVendorIdentity');
const crypto=require('node:crypto'),source=fs.readFileSync(path.join(__dirname,'../security/propertyVendorIdentity.js'),'utf8'),m={exports:{}};
assert.equal(require('../security/propertyVendorReadActivation').PROPERTY_VENDOR_STRICT_READ,false);
new Function('require','module','exports',source)(r=>r==='crypto'?crypto:r==='../utils/encryptionKeyring'?ring:{PROPERTY_VENDOR_STRICT_READ:true},m,m.exports);
const strict=m.exports;
const kek='22'.repeat(32),legacy='23'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy,version:'fixture1'}))};
const actor='cccccccc-cccc-4ccc-8ccc-cccccccccccc',id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',value='SYNTHETIC-LICENSE';
test('strict key admission denies renamed bootstrap, root and cross-purpose reuse; retained historic reads still work',()=>{
 assert.equal(strict.requireExplicitIdentityKeyring(env),'identity-fixture1');
 const entries=JSON.parse(env.OXSTEED_DEK_KEYRING),identity=entries.find(k=>k.purpose==='identity'&&k.status==='active');
 const actual=ring.loadKeyring(env).activeByPurpose.get('tax').dek;
 for(const material of [Buffer.from(kek,'hex'),Buffer.from(legacy,'hex'),ring.deriveBootstrapDek(Buffer.from(kek,'hex'),'identity'),ring.deriveBootstrapDek(Buffer.from(legacy,'hex'),'tax'),actual]){
  const altered={...env,OXSTEED_DEK_KEYRING:JSON.stringify(entries.map(k=>k===identity?{...k,wrapped:ring.wrapDek(Buffer.from(kek,'hex'),k.keyId,k.purpose,material)}:k))};
  assert.throws(()=>strict.requireExplicitIdentityKeyring(altered),/keyring required/);
 }
 const old={OXSTEED_KEK:legacy},wire=off.licenseColumns(id,value,old);
 assert.equal(strict.strictVendorLicense({id,...wire},env),value);
});
function fixture({drift=null,prior=null,active=true}={}){
 let row=prior&&{...prior},xid='123',queries=[],rollback=false;const original=row&&{...row};
 const db={async query(sql,params){
  queries.push(sql);
  if(sql==='SELECT pg_current_xact_id()::text AS transaction_id')return {rows:[{transaction_id:xid}]};
  if(sql.includes('SELECT id, license_number')&&sql.includes('FOR UPDATE'))return {rows:row&&String(row.business_id)===String(params[1])?[{...row,transaction_id:xid}]:[]};
  if(sql.includes('INSERT INTO property_vendors')){
   if(active)assert.match(sql,/pg_current_xact_id\(\)::text/);else assert(!sql.includes('pg_current_xact_id'));
   if(drift==='xid')return {rowCount:0,rows:[]};
   const [rowId,businessId,createdBy]=params;const cipher=params.find(x=>typeof x==='string'&&x.startsWith('v2.'));
   row={id:rowId,business_id:businessId,created_by:createdBy,license_number:value,license_number_encrypted:cipher,license_number_present:true};
   const returned={...row};if(drift==='after')row.license_number_encrypted='v2.invalid';if(drift==='tenant')row.business_id=8;if(drift==='provenance')row.created_by='foreign';
   return {rowCount:1,rows:[returned]};
  }
  if(sql.includes('UPDATE property_vendors')){
   if(active)assert.match(sql,/pg_current_xact_id\(\)::text/);
   if(drift==='xid')return {rowCount:0,rows:[]};
   const cipher=params.find(x=>typeof x==='string'&&x.startsWith('v2.'));
   if(cipher){row.license_number_encrypted=cipher;row.license_number=params[2];row.license_number_present=params[2]!==null;}
   const returned={...row};if(drift==='after')row.license_number_encrypted='v2.invalid';
   return {rowCount:1,rows:[returned]};
  }
  if(sql.includes('FROM public.property_vendors')&&sql.includes('FOR UPDATE')){
   assert.equal(params[0],row.id);return {rows:row.business_id===params[1]?[{...row,transaction_id:xid}]:[]};
  }
  throw Error('Unexpected synthetic SQL');
 }};
 return {db,queries,stored:()=>row,async transaction(fn){try{return await fn();}catch(e){row=original;rollback=true;throw e;}},rolledBack:()=>rollback};
}
test('legacy source OFF keeps original writer/query count and typed license',async()=>{
 const f=fixture({active:false}),row=await off.insertVendorRow(f.db,{businessId:7,actor,fields:{license_number:value}},env);
 assert.equal(off.decryptVendorLicense(row,env),value);assert.equal(f.queries.length,1);
});
test('strict create, transfer copy and partial update preserve tenant, typed identity and persisted parity',async()=>{
 const f=fixture(),row=await f.transaction(()=>strict.insertVendorRow(f.db,{businessId:7,actor,fields:{license_number:value}},env));
 assert.equal(strict.strictVendorLicense(row,env),value);assert.equal(f.queries.length,3);
 const copy=fixture(),copied=await copy.transaction(()=>strict.insertVendorRow(copy.db,{businessId:8,actor,fields:{license_number:strict.vendorLicenseForTransfer(row,env)}},env));
 assert.notEqual(copied.id,row.id);assert.notEqual(copied.license_number_encrypted,row.license_number_encrypted);
 assert.throws(()=>strict.strictVendorLicense({...copied,license_number_encrypted:row.license_number_encrypted},env));
 const updated=await strict.updateVendorRow(f.db,{businessId:7,vendorId:row.id,fields:{name:'Synthetic vendor'}},env);
 assert.equal(updated.license_number_encrypted,row.license_number_encrypted);
 assert.equal(await strict.updateVendorRow(f.db,{businessId:8,vendorId:row.id,fields:{name:'Wrong tenant'}},env),undefined);
});
test('strict exact persisted mismatch, foreign tenant/provenance and XID refuse before caller commit',async()=>{
 for(const drift of ['after','tenant','provenance','xid']){
  const f=fixture({drift});await assert.rejects(f.transaction(()=>strict.insertVendorRow(f.db,{businessId:7,actor,fields:{license_number:value}},env)),/integrity unavailable/);assert(f.rolledBack());assert.equal(f.stored(),null);
 }
 const original={id,business_id:7,created_by:actor,...strict.licenseColumns(id,value,env)};
 for(const drift of ['after','xid']){
  const f=fixture({drift,prior:original});
  await assert.rejects(f.transaction(()=>strict.updateVendorRow(f.db,{businessId:7,vendorId:id,fields:{license_number:null}},env)),/integrity unavailable/);
  assert.deepEqual(f.stored(),original);
 }
});

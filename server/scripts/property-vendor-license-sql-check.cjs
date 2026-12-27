'use strict';
// Disposable PostgreSQL-compatible execution. Uses an explicitly supplied
// local PGlite module, memory DB only. This script never loads server/db.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const { insertVendorRow, updateVendorRow, licenseColumns, decryptVendorLicense, strictVendorLicense, serializeVendor }=require('../security/propertyVendorIdentity');
const { runVendorLicenseBackfill, verifyVendorLicenseCoverage }=require('../security/propertyVendorLicenseBackfill');
// In this disposable process only, load the alternative source-gate branch
// without changing the real gate or introducing an environment switch.
const gatePath=require.resolve('../security/propertyVendorReadActivation');
const helperPath=require.resolve('../security/propertyVendorIdentity');
assert.equal(require(gatePath).PROPERTY_VENDOR_STRICT_READ,false);
const gateModule=require.cache[gatePath], helperModule=require.cache[helperPath];
require.cache[gatePath]={...gateModule,exports:{PROPERTY_VENDOR_STRICT_READ:true}};
delete require.cache[helperPath];
const strictHelper=require(helperPath);
require.cache[gatePath]=gateModule;require.cache[helperPath]=helperModule;

async function main() {
  const modulePath=process.env.PROPERTY_VENDOR_PGLITE_MODULE;
  if (!modulePath || !path.isAbsolute(modulePath)) throw Error('Supply absolute local PROPERTY_VENDOR_PGLITE_MODULE path for disposable verification');
  const {PGlite}=require(modulePath);
  const db=new PGlite();
  const query=async(sql,params=[])=>{const result=await db.query(sql,params);return{...result,rowCount:result.affectedRows??result.rows.length};};
  const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
  const kek='12'.repeat(32);
  const client={query},env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'}))};
  const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const C='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const actor='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  try {
    // Actual canonical table DDL; only referenced tables use synthetic
    // key-only fixtures. Exact additive migration applied twice.
    const source=fs.readFileSync(path.join(__dirname,'../migrations/20261123200000_property_manager_ops.sql'),'utf8');
    const ddl=source.match(/CREATE TABLE IF NOT EXISTS property_vendors \([\s\S]*?\n\);/)[0];
    await db.exec(`CREATE TABLE businesses(id INTEGER PRIMARY KEY); CREATE TABLE users(id UUID PRIMARY KEY);
      INSERT INTO businesses VALUES(7),(8); INSERT INTO users VALUES('${actor}'); ${ddl}`);
    await query('INSERT INTO property_vendors(id,business_id,name,license_number) VALUES($1,7,$2,$3)',[A,'Legacy vendor','FIXTURE-LEGACY-001']);
    await query('INSERT INTO property_vendors(id,business_id,name,license_number) VALUES($1,7,$2,$3)',[B,'Concurrent vendor','FIXTURE-LEGACY-002']);
    await query('INSERT INTO property_vendors(id,business_id,name) VALUES($1,7,$2)',[C,'Legacy null']);
    const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261227025502_property_vendor_license_encryption.sql'),'utf8');
    await db.exec(migration);await db.exec(migration);
    const initial=await query('SELECT * FROM property_vendors WHERE id=$1',[A]);
    assert.equal(initial.rows[0].license_number_encrypted,null);
    assert.equal(decryptVendorLicense(initial.rows[0],env),'FIXTURE-LEGACY-001');
    assert.throws(()=>strictVendorLicense(initial.rows[0],env));
    const inserted=await insertVendorRow(client,{businessId:7,actor,fields:{name:'Fixture Vendor',license_number:'FIXTURE-COPY',status:'pending'}},env);
    assert.equal(inserted.license_number,'FIXTURE-COPY');
    assert.equal(decryptVendorLicense(inserted,env),'FIXTURE-COPY');
    assert.match(inserted.license_number_encrypted,/^v2\./);
    assert(!Object.hasOwn(serializeVendor(inserted,env),'license_number_encrypted'));
    const copy=await insertVendorRow(client,{businessId:8,actor,fields:{name:inserted.name,status:inserted.status,license_number:decryptVendorLicense(inserted,env)}},env);
    assert.notEqual(copy.id,inserted.id);assert.notEqual(copy.license_number_encrypted,inserted.license_number_encrypted);
    assert.throws(()=>decryptVendorLicense({...copy,license_number_encrypted:inserted.license_number_encrypted},env));
    assert.equal(copy.business_id,8);assert.equal(copy.status,'pending');
    assert.equal(await updateVendorRow(client,{businessId:8,vendorId:inserted.id,fields:{license_number:'FOREIGN'}},env),undefined);
    const noChange=await updateVendorRow(client,{businessId:7,vendorId:inserted.id,fields:{name:'Fixture Updated'}},env);
    assert.equal(noChange.license_number_encrypted,inserted.license_number_encrypted);
    const cleared=await updateVendorRow(client,{businessId:7,vendorId:inserted.id,fields:{license_number:null}},env);
    assert.equal(cleared.license_number,null);assert.match(cleared.license_number_encrypted,/^v2\.identity-fixture1\./);assert.equal(strictVendorLicense(cleared,env),null);assert.equal(cleared.license_number_present,false);
    await query('UPDATE property_vendors SET license_number_present=NULL WHERE id=$1',[copy.id]);
    const dry=await runVendorLicenseBackfill(client,{env});assert.equal(dry.remaining,4);assert.equal(dry.converted,0);
    // Simulate a concurrent legitimate application writer between the
    // backfill's selection and CAS; actual SQL must not replace it.
    let raced=false;
    const racing={query:async(sql,params)=>{
      const result=await query(sql,params);
      if(!raced&&sql.includes('SELECT id, license_number, license_number_encrypted, license_number_present FROM property_vendors')){
        raced=true;await updateVendorRow(client,{businessId:7,vendorId:B,fields:{license_number:'FIXTURE-CURRENT'}},env);
      }
      return result;
    }};
    const applied=await runVendorLicenseBackfill(racing,{apply:true,batchSize:4,maxBatches:2,env});
    assert.equal(applied.converted,3);assert.equal(applied.concurrent,1);assert.equal(applied.remaining,0);assert.equal(applied.errors,0);
    const current=(await query('SELECT * FROM property_vendors WHERE id=$1',[B])).rows[0];
    assert.equal(strictVendorLicense(current,env),'FIXTURE-CURRENT');
    assert.equal((await runVendorLicenseBackfill(client,{apply:true,env})).converted,0);
    const strictRows=await query(`SELECT ${strictHelper.vendorReadProjection()} FROM property_vendors v WHERE v.business_id=$1 ORDER BY v.id`,[7]);
    assert(strictRows.rows.every(row=>!Object.hasOwn(row,'license_number')));
    const strictDTOs=strictRows.rows.map(row=>strictHelper.serializeVendor(row,env));
    assert(strictDTOs.every(row=>!Object.hasOwn(row,'license_number_present')&&!Object.hasOwn(row,'license_number_encrypted')));
    assert.equal(strictDTOs.find(row=>row.id===C).license_number,null);
    assert.equal(strictDTOs.find(row=>row.id===B).license_number,'FIXTURE-CURRENT');
    assert.notEqual((await query('SELECT license_number_encrypted FROM property_vendors WHERE id=$1',[copy.id])).rows[0].license_number_encrypted,copy.license_number_encrypted);
    await assert.rejects(query('UPDATE property_vendors SET license_number_present=false WHERE id=$1',[B]));
    const verified=await verifyVendorLicenseCoverage(client,{batchSize:2,maxBatches:4,env});
    assert.equal(verified.zeroCoverageDebt,true);assert.equal(verified.checked,5);assert.equal(verified.activeGeneration,5);assert.equal(verified.retiredGeneration,0);assert.equal(verified.nullLicenses,2);
    const incomplete=await verifyVendorLicenseCoverage(client,{batchSize:1,maxBatches:1,env});
    assert.equal(incomplete.zeroCoverageDebt,false);assert.equal(incomplete.complete,false);
    // A SQL-transplanted encrypted value is refused; no legacy fallback.
    await query('UPDATE property_vendors SET license_number_encrypted=$1 WHERE id=$2',[licenseColumns(A,'FIXTURE-CURRENT',env).license_number_encrypted,B]);
    const invalid=await verifyVendorLicenseCoverage(client,{batchSize:10,maxBatches:1,env});
    assert.equal(invalid.invalid,1);assert.equal(invalid.zeroCoverageDebt,false);
    console.log('PASS: actual canonical PostgreSQL DDL/additive migration, legacy+strict reads, same-row write/update/copy, wrong-row AAD/scope, CAS concurrency, bounded verification/zero proof; synthetic rows only.');
  } finally {await db.close();}
}
main().catch(error=>{console.error(error instanceof assert.AssertionError?'Synthetic assertion failed': 'Synthetic SQL fixture failed');process.exitCode=1;});

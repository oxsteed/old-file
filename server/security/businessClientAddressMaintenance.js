'use strict';
// Dedicated owner-only address maintenance. Composite AAD is not compatible
// with the old single-binding-column generic rotator. This module never
// participates in startup/worker/request flow.
const {encodeAddress,decodeAddress,validatePriorAddress,requireAddressKeys,classifyCiphertext}=require('./businessClientAddress');
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid address maintenance batch option');return n;}
const BASE='SELECT id::text AS id,business_id,address_line,address_line_encrypted FROM business_clients';
async function count(db,where,params=[]){const {rows:[row]}=await db.query(`SELECT COUNT(*)::int AS n FROM business_clients WHERE ${where}`,params);return row.n;}
async function maintainBusinessClientAddress(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid address maintenance mode');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
 const keyProof=mode==='dry-run'?null:requireAddressKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?"address_line_encrypted IS NOT NULL AND address_line_encrypted NOT LIKE 'v2.' || $1 || '.%'":"address_line_encrypted IS NULL";
 const filters=rotating?[keyProof.activeAddressKeyId]:[];
 const before=await count(db,where,filters);
 const report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||before===0)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(`${BASE} WHERE ${where} ORDER BY id LIMIT $${filters.length+1}`,[...filters,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const value=validatePriorAddress(row,{strict:rotating,env});
       const cipher=encodeAddress(row.business_id,row.id,value,env);
       // CAS the exact ID+tenant+source+old cipher even on rotation. Never
       // rewrite plaintext, timestamps, status or unrelated CRM columns.
       const result=await db.query(`UPDATE business_clients SET address_line_encrypted=$1
          WHERE id=$2::bigint AND business_id=$3 AND address_line IS NOT DISTINCT FROM $4
            AND address_line_encrypted IS NOT DISTINCT FROM $5`,
         [cipher,row.id,row.business_id,row.address_line,row.address_line_encrypted]);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,filters);
 return report;
}
async function verifyBusinessClientAddress(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
 const keyProof=requireAddressKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Address snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),verifiedCipherKeyIds:[],checked:0,active:0,retainedDeleted:0,authenticatedNull:0,authenticatedStrings:0,activeCiphertexts:0,retiredCiphertexts:0,missing:0,invalid:0,batches:0,complete:false,zeroAddressCoverageDebt:false,zeroRetiredAddressCiphertexts:false};
   const keys=new Set();
   let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(`SELECT id::text AS id,business_id,address_line,address_line_encrypted,deleted_at
       FROM business_clients WHERE ($1::bigint IS NULL OR id>$1::bigint) ORDER BY id LIMIT $2`,[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;
       if(row.deleted_at===null)report.active++;else report.retainedDeleted++;
       if(row.address_line_encrypted===null){report.missing++;continue;}
       try{
         const legacy=validatePriorAddress(row,{strict:true,env});
         if(decodeAddress(row,env)!==legacy)throw Error('Address verification mismatch');
         const keyId=classifyCiphertext(row.address_line_encrypted).keyId;
         keys.add(keyId);
         if(keyId===keyProof.activeAddressKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
         if(legacy===null)report.authenticatedNull++;else report.authenticatedStrings++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;
     if(rows.length<size){report.complete=true;break;}
   }
   report.verifiedCipherKeyIds=[...keys].sort();
   report.zeroAddressCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
   report.zeroRetiredAddressCiphertexts=report.zeroAddressCoverageDebt&&report.retiredCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}
 finally{if(acquired)client.release();}
}
module.exports={maintainBusinessClientAddress,verifyBusinessClientAddress};

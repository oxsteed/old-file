'use strict';
// Owner-only, never imported by app/worker startup. Explicit coverage proof.
const {FIELDS,STORAGE,encodeField,legacyIntegrity,strictValue,requireExplicitBackgroundKeys}=require('./backgroundCheckIdentity');
const {classifyCiphertext}=require('../utils/encryptionKeyring');
const ALL=Object.freeze([...FIELDS,...STORAGE]);
const missing=FIELDS.map(field=>field+'_present IS NULL').join(' OR ');
function bounded(value,def,max){const n=value===undefined?def:Number(value);if(!Number.isInteger(n)||n<1||n>max)throw Error('Invalid background batch option');return n;}
async function count(db){const {rows}=await db.query(`SELECT COUNT(*)::int AS missing FROM background_checks WHERE ${missing}`);return rows[0].missing;}
async function backfillBackgroundChecks(db,{apply=false,batchSize,maxBatches,env=process.env}={}){
  const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
  const proof=apply?requireExplicitBackgroundKeys(env):null;
  const before=await count(db);
  const report={mode:apply?'apply':'dry-run',before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(proof?{keyProof:proof}:{})};
  if(!apply||!before)return report;
  for(let batch=0;batch<batches;batch++){
    const {rows}=await db.query(`SELECT id,${ALL.join(',')} FROM background_checks WHERE ${missing} ORDER BY id LIMIT $1`,[size]);
    if(!rows.length)break;
    report.batches++;
    let progressed=0;
    for(const row of rows){
      try{
        const next={};
        for(const field of FIELDS){
          const value=legacyIntegrity(row,field,env);
          const encoded=encodeField(row.id,field,value,env);
          // Preserve already authenticated ciphertext, even when the old
          // row was not yet classified; no unnecessary key rotation here.
          if(row[field+'_encrypted']!=null)encoded[field+'_encrypted']=row[field+'_encrypted'];
          Object.assign(next,encoded);
        }
        const fields=STORAGE;
        const params=[...fields.map(k=>next[k]),row.id,...ALL.map(k=>row[k])];
        // Exact CAS across all original data + ciphertext/index/marker.
        const result=await db.query(`UPDATE background_checks SET ${fields.map((k,i)=>k+'=$'+(i+1)).join(',')}
          WHERE id=$${fields.length+1} AND ${ALL.map((k,i)=>k+' IS NOT DISTINCT FROM $'+(fields.length+i+2)).join(' AND ')}`,params);
        if(result.rowCount===1){report.converted++;progressed++;}else report.concurrent++;
      }catch{report.errors++;}
    }
    if(!progressed)break;
  }
  report.remaining=await count(db);return report;
}
async function verifyBackgroundChecks(db,{batchSize,maxBatches,env=process.env}={}){
  const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
  const keyProof=requireExplicitBackgroundKeys(env);
  const verifiedKeys=new Set();
  const report={mode:'verify',checked:0,missing:0,invalid:0,batches:0,complete:false,zeroCoverageDebt:false,keyProof,verifiedCipherKeyIds:[]};
  let after=null;
  for(let batch=0;batch<batches;batch++){
    const {rows}=await db.query(`SELECT id,${ALL.join(',')} FROM background_checks WHERE ($1::integer IS NULL OR id>$1::integer) ORDER BY id LIMIT $2`,[after,size]);
    if(!rows.length){report.complete=true;break;}
    report.batches++;
    for(const row of rows){
      report.checked++;
      if(FIELDS.some(field=>row[field+'_present']==null))report.missing++;
      else try{
        const rowKeys=[];
        for(const field of FIELDS){
          if(legacyIntegrity(row,field,env)!==strictValue(row,field,env))throw Error('Integrity mismatch');
          if(row[field+'_encrypted']!=null)rowKeys.push(classifyCiphertext(row[field+'_encrypted']).keyId);
        }
        for(const key of rowKeys)verifiedKeys.add(key);
      }catch{report.invalid++;}
    }
    after=rows.at(-1).id;
    if(rows.length<size){report.complete=true;break;}
  }
  report.verifiedCipherKeyIds=[...verifiedKeys].sort();
  report.zeroCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
  return report;
}
module.exports={backfillBackgroundChecks,verifyBackgroundChecks};

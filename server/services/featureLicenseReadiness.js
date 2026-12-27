'use strict';
// Explicit owner-only bounded current-row operation. No background job,
// historical audit rewrite, activation switch, or access policy changes.
const activation=require('../security/featureLicenseActivation');
const {auditMirrorProtected,canonicalNumber,explicitIdentityKey,encryptLicenseNumber,decryptLicenseNumber}=require('../security/featureLicenseFields');
const {classifyCiphertext}=require('../utils/encryptionKeyring');
const TABLE='public.platform_feature_licenses',CIPHER='license_number_encrypted';
function bound(value,min,max){if(!Number.isSafeInteger(value)||value<min||value>max)throw new Error('Invalid feature license sweep bound');return value;}
async function transaction(db,mode,operation){
  const client=await db.connect();
  try{await client.query(mode);const result=await operation(client);await client.query('COMMIT');return result;}
  catch(_){try{await client.query('ROLLBACK');}catch(_rollback){}throw new Error('Feature license readiness operation failed');}
  finally{client.release();}
}
// For isolated synthetic tests only; the production singleton below reads
// the immutable source gate and explicit, hard-coded audit mirror blocker.
function createFeatureLicenseReadiness({writerActive,mirrorProtected}){
  const applyAllowed=()=>writerActive&&mirrorProtected();
  async function backfillFeatureLicenses(db,{batchSize=100,maxBatches=1,env=process.env,apply=false}={}){
    bound(batchSize,1,250);bound(maxBatches,1,100);
    if(apply&&!applyAllowed())throw new Error('Feature license writer and audit mirror protection are not ready');
    const keyId=explicitIdentityKey(env);
    const report={apply,writerActive,auditMirrorProtected:mirrorProtected(),keyId,examined:0,converted:0,errors:0,skippedConcurrent:0,batches:0};
    if(apply){
      for(let batch=0;batch<maxBatches;batch+=1){
        const part=await transaction(db,'BEGIN',async client=>{
          const {rows}=await client.query(`SELECT feature_key,license_number FROM ${TABLE}
             WHERE ${CIPHER} IS NULL ORDER BY feature_key LIMIT $1 FOR UPDATE SKIP LOCKED`,[batchSize]);
          const result={examined:rows.length,converted:0,errors:0,skippedConcurrent:0};
          for(const row of rows){
            let ciphertext;
            try{ciphertext=encryptLicenseNumber(row.feature_key,canonicalNumber(row.license_number),env);}
            catch(_){result.errors+=1;continue;}
            const write=await client.query(`UPDATE ${TABLE} SET ${CIPHER}=$1
               WHERE feature_key=$2 AND ${CIPHER} IS NULL AND license_number=$3`,[ciphertext,row.feature_key,row.license_number]);
            if(write.rowCount===1)result.converted+=1;else result.skippedConcurrent+=1;
          }
          return result;
        });
        if(!part.examined)break;
        report.batches+=1;
        for(const k of ['examined','converted','errors','skippedConcurrent'])report[k]+=part[k];
        if(!part.converted||part.errors)break;
      }
    }
    const {rows:[count]}=await db.query(`SELECT COUNT(*)::text AS count FROM ${TABLE} WHERE ${CIPHER} IS NULL`);
    return {...report,missing:String(count.count)};
  }
  async function verifyFeatureLicenses(db,{batchSize=250,env=process.env}={}){
    bound(batchSize,1,1000);
    const keyId=explicitIdentityKey(env);
    return transaction(db,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',async client=>{
      const report={keyId,writerActive,auditMirrorProtected:mirrorProtected(),checked:0,matching:0,missing:0,invalid:0,mismatch:0,retired:0};
      let cursor=null;
      for(;;){
        const {rows}=await client.query(`SELECT feature_key,license_number,${CIPHER} FROM ${TABLE}
           WHERE ($1::text IS NULL OR feature_key>$1) ORDER BY feature_key LIMIT $2`,[cursor,batchSize]);
        if(!rows.length)break;
        for(const row of rows){
          cursor=row.feature_key;report.checked+=1;
          if(row[CIPHER]===null){report.missing+=1;continue;}
          try{
            const actual=canonicalNumber(row.license_number);
            const value=decryptLicenseNumber(row.feature_key,row[CIPHER],env);
            if(classifyCiphertext(row[CIPHER]).keyId!==keyId)report.retired+=1;
            if(value===actual)report.matching+=1;else report.mismatch+=1;
          }catch(_){report.invalid+=1;}
        }
      }
      const {rows:[count]}=await client.query(`SELECT COUNT(*)::text AS count FROM ${TABLE}`);
      report.snapshotTotal=String(count.count);report.computedAt=new Date().toISOString();
      report.coverageComplete=BigInt(report.snapshotTotal)===BigInt(report.checked)
        &&report.checked===report.matching&&report.retired===0&&report.missing===0&&report.invalid===0&&report.mismatch===0;
      // Historical immutable mirror debt remains separately tracked. This
      // result can never flip a source gate or attest deployment by itself.
      report.activationCandidate=report.coverageComplete&&applyAllowed();
      return report;
    });
  }
  return Object.freeze({backfillFeatureLicenses,verifyFeatureLicenses});
}
const readiness=createFeatureLicenseReadiness({writerActive:activation.dualWrite,mirrorProtected:auditMirrorProtected});
module.exports={...readiness,createFeatureLicenseReadiness};

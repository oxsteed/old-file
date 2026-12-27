'use strict';
// Owner-only bounded, row-locked missing shadow staging. No historic audit
// rewrite, revocation/consent/identity changes or source-gate activation.
const activation=require('../security/legalSignatureActivation');
const {FIELDS,SHADOWS,BINDINGS,explicitIdentityKey,canonicalName,encryptName,decryptName,auditMirrorProtected,freshAcceptanceSchemaReady}=require('../security/legalSignatureFields');
const {classifyCiphertext}=require('../utils/encryptionKeyring');
const TABLE='public.user_legal_acceptances';
const SELECT=[...BINDINGS,...FIELDS,...SHADOWS].join(',');
const MISSING=SHADOWS.map(shadow=>shadow+' IS NULL').join(' OR ');
function bound(value,min,max){if(!Number.isSafeInteger(value)||value<min||value>max)throw new Error('Invalid signature sweep bound');}
async function transaction(db,mode,operation){
  const client=await db.connect();
  try{await client.query(mode);const result=await operation(client);await client.query('COMMIT');return result;}
  catch(_){try{await client.query('ROLLBACK');}catch(_rollback){}throw new Error('Legal signature readiness operation failed');}
  finally{client.release();}
}
// Factory dependency injection for isolated synthetic tests. Owner CLI
// singleton below uses only immutable source code and blockers.
function createLegalSignatureReadiness({writerActive,mirrorProtected,schemaReady}){
  const allowed=()=>writerActive&&mirrorProtected()&&schemaReady();
  async function backfillLegalSignatures(db,{batchSize=100,maxBatches=1,env=process.env,apply=false}={}){
    bound(batchSize,1,250);bound(maxBatches,1,100);
    if(apply&&!allowed())throw new Error('Legal signature writer, audit and schema not ready');
    const keyId=explicitIdentityKey(env);
    const report={apply,writerActive,auditMirrorProtected:mirrorProtected(),freshAcceptanceSchemaReady:schemaReady(),keyId,examined:0,converted:0,errors:0,skippedConcurrent:0,batches:0};
    if(apply){
      for(let batch=0;batch<maxBatches;batch++){
        const part=await transaction(db,'BEGIN',async client=>{
          const {rows}=await client.query(`SELECT ${SELECT} FROM ${TABLE}
            WHERE (${MISSING}) ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,[batchSize]);
          const result={examined:rows.length,converted:0,errors:0,skippedConcurrent:0};
          for(const row of rows){
            let shadows;
            try{
              // Never overwrite present bad/mismatched evidence or use it
              // to invent its sibling. Authenticated null is a real value.
              shadows=FIELDS.map(field=>{
                const prior=row[field+'_encrypted'];
                if(prior===null)return encryptName(row,field,row[field],env);
                if(decryptName(row,field,prior,env)!==canonicalName(row[field],field))throw new Error('Signature mismatch');
                return prior;
              });
            }catch(_){result.errors++;continue;}
            const guards=[...BINDINGS,...FIELDS,...SHADOWS];
            const where=guards.map((column,i)=>column+' IS NOT DISTINCT FROM $'+(5+i)).join(' AND ');
            const set=SHADOWS.map((column,i)=>column+'=$'+(i+1)).join(',');
            const write=await client.query(`UPDATE ${TABLE} SET ${set} WHERE ${where} AND (${MISSING})`,
              [...shadows,...guards.map(column=>row[column])]);
            if(write.rowCount===1)result.converted++;else result.skippedConcurrent++;
          }
          return result;
        });
        if(!part.examined)break;
        report.batches++;
        for(const key of ['examined','converted','errors','skippedConcurrent'])report[key]+=part[key];
        if(!part.converted||part.errors)break;
      }
    }
    const {rows:[count]}=await db.query(`SELECT COUNT(*)::text AS count FROM ${TABLE} WHERE (${MISSING})`);
    return {...report,missingRows:String(count.count)};
  }
  async function verifyLegalSignatures(db,{batchSize=250,env=process.env}={}){
    bound(batchSize,1,1000);const keyId=explicitIdentityKey(env);
    return transaction(db,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',async client=>{
      const report={keyId,writerActive,auditMirrorProtected:mirrorProtected(),freshAcceptanceSchemaReady:schemaReady(),
        checked:0,matching:0,missing:0,invalid:0,mismatch:0,retired:0};
      let cursor=null;
      for(;;){
        const {rows}=await client.query(`SELECT ${SELECT} FROM ${TABLE} WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT $2`,[cursor,batchSize]);
        if(!rows.length)break;
        for(const row of rows){
          cursor=row.id;report.checked++;
          for(const field of FIELDS){
            const cipher=row[field+'_encrypted'];
            if(cipher===null){report.missing++;continue;}
            try{
              const plaintext=decryptName(row,field,cipher,env);
              if(classifyCiphertext(cipher).keyId!==keyId)report.retired++;
              if(plaintext===canonicalName(row[field],field))report.matching++;else report.mismatch++;
            }catch(_){report.invalid++;}
          }
        }
      }
      const {rows:[count]}=await client.query(`SELECT COUNT(*)::text AS count FROM ${TABLE}`);
      report.snapshotTotal=String(count.count);report.computedAt=new Date().toISOString();
      report.coverageComplete=BigInt(report.snapshotTotal)===BigInt(report.checked)
        &&report.matching===report.checked*FIELDS.length&&report.missing===0&&report.invalid===0&&report.mismatch===0&&report.retired===0;
      report.activationCandidate=report.coverageComplete&&allowed();
      return report;
    });
  }
  return Object.freeze({backfillLegalSignatures,verifyLegalSignatures});
}
const readiness=createLegalSignatureReadiness({writerActive:activation.dualWrite,mirrorProtected:auditMirrorProtected,schemaReady:freshAcceptanceSchemaReady});
module.exports={...readiness,createLegalSignatureReadiness};

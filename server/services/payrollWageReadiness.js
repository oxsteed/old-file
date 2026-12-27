'use strict';
// Explicit operator-only code. Never imported by runtime schedulers. No
// automatic activation, repair of present corruption, or amount mutation.
const activation=require('../security/payrollWageActivation');
const { canonicalWage,explicitPayrollKey,encryptHourlyWage,decryptHourlyWage }=require('../security/payrollWageFields');
const { classifyCiphertext }=require('../utils/encryptionKeyring');
const TABLE='public.restaurant_pay_run_lines';
const CIPHER='hourly_wage_cents_encrypted';

function count(value,min,max){
  if(!Number.isSafeInteger(value)||value<min||value>max)throw new Error('Invalid payroll sweep bound');
  return value;
}
function countOnlyError(){return new Error('Payroll wage readiness operation failed');}
async function transaction(db,mode,fn){
  const client=await db.connect();
  try{
    await client.query(mode);
    const result=await fn(client);
    await client.query('COMMIT');
    return result;
  }catch(_){
    try{await client.query('ROLLBACK');}catch(_rollback){/* fail closed */}
    throw countOnlyError();
  }finally{client.release();}
}
async function backfillPayrollWages(db,{batchSize=100,maxBatches=1,env=process.env,apply=false,writerActive=activation.dualWrite}={}){
  count(batchSize,1,250);count(maxBatches,1,100);
  const keyId=explicitPayrollKey(env);
  // An older writer can otherwise reintroduce missing coverage indefinitely.
  // A reviewed source release and deployment verification precede application.
  if(apply&&!writerActive)throw new Error('Payroll dual-write source gate is disabled');
  const report={apply,writerActive,keyId,examined:0,converted:0,errors:0,skippedConcurrent:0,batches:0};
  if(!apply){
    const {rows:[row]}=await db.query(`SELECT COUNT(*)::text AS count FROM ${TABLE} WHERE ${CIPHER} IS NULL`);
    report.missing=String(row.count);return report;
  }
  for(let batch=0;batch<maxBatches;batch+=1){
    // A single locked batch. Includes a NULL legacy value and a zero wage.
    // Never change the wage, parent run, timestamp, amount or any other column.
    const part=await transaction(db,'BEGIN',async client=>{
      const {rows}=await client.query(`SELECT id,hourly_wage_cents FROM ${TABLE}
        WHERE ${CIPHER} IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED`,[batchSize]);
      const result={examined:rows.length,converted:0,errors:0,skippedConcurrent:0};
      for(const row of rows){
        let ciphertext;
        try{ciphertext=encryptHourlyWage(row.id,canonicalWage(row.hourly_wage_cents),env);}
        catch(_){result.errors+=1;continue;}
        const write=await client.query(`UPDATE ${TABLE} SET ${CIPHER}=$1
          WHERE id=$2 AND ${CIPHER} IS NULL AND hourly_wage_cents IS NOT DISTINCT FROM $3::integer`,
          [ciphertext,row.id,row.hourly_wage_cents]);
        if(write.rowCount===1)result.converted+=1;else result.skippedConcurrent+=1;
      }
      return result;
    });
    if(!part.examined)break;
    report.batches+=1;
    for(const key of ['examined','converted','errors','skippedConcurrent'])report[key]+=part[key];
    if(!part.converted||part.errors)break;
  }
  // A missing count is NOT a readiness proof. Run separate full census.
  const {rows:[row]}=await db.query(`SELECT COUNT(*)::text AS count FROM ${TABLE} WHERE ${CIPHER} IS NULL`);
  report.missing=String(row.count);return report;
}

async function verifyPayrollWages(db,{batchSize=250,env=process.env,writerActive=activation.dualWrite}={}){
  count(batchSize,1,1000);
  const keyId=explicitPayrollKey(env);
  return transaction(db,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',async client=>{
    const report={keyId,writerActive,checked:0,matching:0,missing:0,invalid:0,mismatch:0,retired:0,strictReadReady:false};
    // No LIMIT on the census itself. Keyset pages cover the same consistent
    // snapshot, including finalized/voided/retained rows and signed IDs.
    let cursor=null;
    for(;;){
      const {rows}=await client.query(`SELECT id,hourly_wage_cents,${CIPHER} FROM ${TABLE}
        WHERE ($1::bigint IS NULL OR id>$1) ORDER BY id LIMIT $2`,[cursor,batchSize]);
      if(!rows.length)break;
      for(const row of rows){
        report.checked+=1;
        cursor=String(row.id);
        if(row[CIPHER]===null){report.missing+=1;continue;}
        try{
          const wage=canonicalWage(row.hourly_wage_cents);
          const value=decryptHourlyWage(row.id,row[CIPHER],env);
          if(classifyCiphertext(row[CIPHER]).keyId!==keyId)report.retired+=1;
          if(wage!==value)report.mismatch+=1;else report.matching+=1;
        }catch(_){report.invalid+=1;}
      }
    }
    const {rows:[total]}=await client.query(`SELECT COUNT(*)::text AS count FROM ${TABLE}`);
    report.snapshotTotal=String(total.count);
    report.computedAt=new Date().toISOString();
    report.strictReadReady=writerActive&&BigInt(report.snapshotTotal)===BigInt(report.checked)
      &&report.matching===report.checked&&report.missing===0&&report.invalid===0&&report.mismatch===0&&report.retired===0;
    return report;
  });
}
module.exports={backfillPayrollWages,verifyPayrollWages};

'use strict';
// Explicit operator only. No startup, cron, provider, or product invocation.
const bg=require('./careerOpeningBackground');
const JOIN='FROM public.career_openings o LEFT JOIN public.career_opening_background_private bg ON bg.opening_id=o.id';
const BASE='SELECT o.id::text AS id, o.background_check_package,o.background_check_reason, '+bg.cipherProjection+' '+JOIN;
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid opening background batch option');return n;}
async function countMissing(db){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n '+JOIN+' WHERE bg.opening_id IS NULL');return r.n;}
async function backfill(db,{apply=false,batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=apply?bg.requireKeys(env):null;
 const before=await countMissing(db);
 const report={mode:apply?'apply':'dry-run',before,copied:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(!apply||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE bg.opening_id IS NULL ORDER BY o.id LIMIT $1',[size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const vals=bg.FIELDS.map(f=>bg.value(row[f])),ciphers=bg.FIELDS.map((f,i)=>bg.encode(row.id,f,vals[i],env));
       const result=await db.query(`INSERT INTO public.career_opening_background_private (opening_id,background_check_package_encrypted,background_check_reason_encrypted)
         SELECT o.id,$2,$3 FROM public.career_openings o WHERE o.id=$1::bigint
         AND o.background_check_package IS NOT DISTINCT FROM $4 AND o.background_check_reason IS NOT DISTINCT FROM $5
         FOR UPDATE OF o ON CONFLICT (opening_id) DO NOTHING`,[row.id,...ciphers,...vals]);
       if(result.rowCount===1){report.copied++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await countMissing(db);return report;
}
async function verify(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=bg.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
  const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Opening background snapshot unavailable');
  const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),verifiedCipherKeyIds:[],checked:0,authenticatedRows:0,authenticatedNulls:0,authenticatedStrings:0,activeCiphertexts:0,retiredCiphertexts:0,missing:0,invalid:0,batches:0,complete:false,zeroOpeningBackgroundCoverageDebt:false,zeroRetiredBackgroundCiphertexts:false};
  const keys=new Set();let after=null;
  for(let n=0;n<batches;n++){
   const {rows}=await client.query(BASE+' WHERE ($1::bigint IS NULL OR o.id>$1::bigint) ORDER BY o.id LIMIT $2',[after,size]);
   if(!rows.length){report.complete=true;break;}
   report.batches++;
   for(const row of rows){
     report.checked++;
     if(row.bg_opening_id==null){report.missing++;continue;}
     try{
       bg.comparePrior(row,{strict:true,env});
       for(const field of bg.FIELDS){
         const keyId=bg.classifyCiphertext(row[field+'_encrypted']).keyId;keys.add(keyId);
         if(keyId===keyProof.activeBackgroundKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
         if(row[field]===null)report.authenticatedNulls++;else report.authenticatedStrings++;
       }
       report.authenticatedRows++;
     }catch{report.invalid++;}
   }
   after=rows.at(-1).id;if(rows.length<size){report.complete=true;break;}
  }
  report.verifiedCipherKeyIds=[...keys].sort();
  report.zeroOpeningBackgroundCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
  report.zeroRetiredBackgroundCiphertexts=report.zeroOpeningBackgroundCoverageDebt&&report.retiredCiphertexts===0;
  await client.query('COMMIT');return report;
 }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}
 finally{if(acquired)client.release();}
}
module.exports={backfill,verify};

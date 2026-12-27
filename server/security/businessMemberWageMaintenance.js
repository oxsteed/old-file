'use strict';
// Owner-only bounded backfill, complete proof and composite-binding rotation.
const wage=require('./businessMemberWage');
const JOIN='FROM public.business_members bm LEFT JOIN public.business_member_wage_private wp ON wp.membership_id=bm.id';
const BASE='SELECT bm.id::text AS id,bm.business_id,bm.hourly_wage_cents,bm.pay_rate_cents,'+wage.projection+' '+JOIN;
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid wage maintenance batch option');return n;}
async function count(db,where,params=[]){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n '+JOIN+' WHERE '+where,params);return r.n;}
async function maintain(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid wage maintenance mode');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=mode==='dry-run'?null:wage.requireKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?"wp.membership_id IS NOT NULL AND (wp.hourly_wage_cents_encrypted NOT LIKE 'v2.' || $1 || '.%' OR wp.pay_rate_cents_encrypted NOT LIKE 'v2.' || $1 || '.%')":"wp.membership_id IS NULL";
 const params=rotating?[keyProof.activePayrollKeyId]:[];
 const before=await count(db,where,params);
 const report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE '+where+' ORDER BY bm.id LIMIT $'+(params.length+1),[...params,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const values=wage.validatePrior(row,{strict:rotating,env}),ciphers=wage.FIELDS.map(f=>wage.encode(row,f,values[f],env));
       const args=[row.id,row.business_id,values.hourly_wage_cents,values.pay_rate_cents,...ciphers];
       // Parent row lock and exact source CAS. New sidecar never overwrites
       // an existing one; rotation also CASes both authenticated old ciphers.
       const locked=`SELECT bm.id FROM public.business_members bm WHERE bm.id=$1::bigint AND bm.business_id=$2::integer
           AND bm.hourly_wage_cents IS NOT DISTINCT FROM $3::integer AND bm.pay_rate_cents IS NOT DISTINCT FROM $4::integer FOR UPDATE OF bm`;
       const result=rotating
         ? await db.query(`WITH locked AS MATERIALIZED (${locked})
           UPDATE public.business_member_wage_private wp SET hourly_wage_cents_encrypted=$5,pay_rate_cents_encrypted=$6
           FROM locked WHERE wp.membership_id=locked.id AND wp.hourly_wage_cents_encrypted=$7 AND wp.pay_rate_cents_encrypted=$8`,
           [...args,row.hourly_wage_cents_encrypted,row.pay_rate_cents_encrypted])
         : await db.query(`INSERT INTO public.business_member_wage_private(membership_id,hourly_wage_cents_encrypted,pay_rate_cents_encrypted)
           SELECT locked.id,$5,$6 FROM (${locked}) locked ON CONFLICT (membership_id) DO NOTHING`,args);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,params);return report;
}
async function verify(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=wage.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Wage snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),checked:0,authenticatedRows:0,authenticatedNulls:0,authenticatedCents:0,
    activeCiphertexts:0,retiredCiphertexts:0,missing:0,invalid:0,verifiedCipherKeyIds:[],batches:0,complete:false,
    zeroMemberWageCoverageDebt:false,zeroRetiredMemberWageCiphertexts:false};
   const keys=new Set();let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(BASE+' WHERE ($1::bigint IS NULL OR bm.id>$1::bigint) ORDER BY bm.id LIMIT $2',[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;
       if(row.wage_membership_id==null){report.missing++;continue;}
       try{
         const values=wage.validatePrior(row,{strict:true,env});
         for(const field of wage.FIELDS){
           const keyId=wage.classifyCiphertext(row[field+'_encrypted']).keyId;keys.add(keyId);
           if(keyId===keyProof.activePayrollKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
           if(values[field]===null)report.authenticatedNulls++;else report.authenticatedCents++;
         }
         report.authenticatedRows++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;if(rows.length<size){report.complete=true;break;}
   }
   report.verifiedCipherKeyIds=[...keys].sort();
   report.zeroMemberWageCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
   report.zeroRetiredMemberWageCiphertexts=report.zeroMemberWageCoverageDebt&&report.retiredCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
 finally{if(acquired)client.release();}
}
module.exports={maintain,verify};

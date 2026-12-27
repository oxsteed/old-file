'use strict';
// Owner-only bounded exact-source CAS, verification and composite rotation.
const bank=require('./creditSavedMethodBank');
const JOIN='FROM public.credit_saved_payment_methods m LEFT JOIN public.credit_saved_method_bank_private bp ON bp.method_id=m.id';
const BASE='SELECT m.id::text AS id,m.user_id,m.bank_name,m.removed_at,'+bank.projection+' '+JOIN;
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid saved method display maintenance batch option');return n;}
async function count(db,where,params=[]){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n '+JOIN+' WHERE '+where,params);return r.n;}
async function maintain(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid saved method display maintenance mode');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=mode==='dry-run'?null:bank.requireKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?"bp.method_id IS NOT NULL AND bp.bank_name_encrypted NOT LIKE 'v2.' || $1 || '.%'":"bp.method_id IS NULL";
 const params=rotating?[keyProof.activePayoutKeyId]:[];
 const before=await count(db,where,params),report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE '+where+' ORDER BY m.id LIMIT $'+(params.length+1),[...params,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const value=bank.validatePrior(row,{strict:rotating,env}),cipher=bank.encode(row,value,env);
       const locked=`SELECT m.id FROM public.credit_saved_payment_methods m WHERE m.id=$1::bigint AND m.user_id=$2::uuid
           AND m.bank_name IS NOT DISTINCT FROM $3::text FOR UPDATE OF m`;
       const args=[row.id,row.user_id,value,cipher];
       const result=rotating
         ? await db.query(`WITH locked AS MATERIALIZED (${locked})
             UPDATE public.credit_saved_method_bank_private bp SET bank_name_encrypted=$4
             FROM locked WHERE bp.method_id=locked.id AND bp.bank_name_encrypted=$5`,[...args,row.bank_name_encrypted])
         : await db.query(`INSERT INTO public.credit_saved_method_bank_private(method_id,bank_name_encrypted)
             SELECT locked.id,$4 FROM (${locked}) locked ON CONFLICT (method_id) DO NOTHING`,args);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,params);return report;
}
async function verify(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=bank.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Saved method display snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),checked:0,active:0,retainedRemoved:0,
     authenticatedRows:0,authenticatedNulls:0,authenticatedStrings:0,activeCiphertexts:0,retiredCiphertexts:0,
     missing:0,invalid:0,verifiedCipherKeyIds:[],batches:0,complete:false,zeroSavedMethodBankCoverageDebt:false,zeroRetiredSavedMethodBankCiphertexts:false};
   const keys=new Set();let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(BASE+' WHERE ($1::bigint IS NULL OR m.id>$1::bigint) ORDER BY m.id LIMIT $2',[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;if(row.removed_at===null)report.active++;else report.retainedRemoved++;
       if(row.bank_method_id==null){report.missing++;continue;}
       try{
         const value=bank.validatePrior(row,{strict:true,env}),keyId=bank.classifyCiphertext(row.bank_name_encrypted).keyId;
         keys.add(keyId);if(keyId===keyProof.activePayoutKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
         if(value===null)report.authenticatedNulls++;else report.authenticatedStrings++;
         report.authenticatedRows++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;if(rows.length<size){report.complete=true;break;}
   }
   report.verifiedCipherKeyIds=[...keys].sort();
   report.zeroSavedMethodBankCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
   report.zeroRetiredSavedMethodBankCiphertexts=report.zeroSavedMethodBankCoverageDebt&&report.retiredCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
 finally{if(acquired)client.release();}
}
module.exports={maintain,verify};

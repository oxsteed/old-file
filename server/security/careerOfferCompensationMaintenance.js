'use strict';
// Owner-only, explicit bounded maintenance. Never imported by a startup job.
const offer=require('./careerOfferCompensation');
const JOIN='FROM public.career_offers of LEFT JOIN public.career_offer_compensation_private ocp ON ocp.offer_id=of.id';
const BASE='SELECT '+offer.legacyProjection('of')+' '+JOIN;
function bounded(input,fallback,max){const n=input===undefined?fallback:Number(input);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid offer compensation batch option');return n;}
async function count(db,where,params=[]){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n '+JOIN+' WHERE '+where,params);return r.n;}
async function maintain(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid offer compensation maintenance mode');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=mode==='dry-run'?null:offer.requireKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?`ocp.offer_id IS NOT NULL AND (${offer.CIPHERS.map(f=>"split_part(ocp."+f+",'.',2)<>$1").join(' OR ')})`:'ocp.offer_id IS NULL';
 const params=rotating?[keyProof.activePayrollKeyId]:[],before=await count(db,where,params);
 const report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE '+where+' ORDER BY of.id LIMIT $'+(params.length+1),[...params,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const values=offer.validatePrior(row,{strict:rotating,env}),ciphers=offer.FIELDS.map(f=>offer.encode(row,f,values[f],env));
       // Lock the original row and compare EVERY persisted source field,
       // including the whole canonical JSONB snapshot and currency/period
       // terms. NULL and explicit JSON null remain distinct.
       const args=[row.id,row.application_id,row.compensation,row.pay_cents,row.source_snapshot_raw,row.currency_code,row.pay_period,row.compensation_period,...ciphers];
       const locked=`SELECT of.id FROM public.career_offers of WHERE of.id=$1::bigint AND of.application_id=$2::bigint
          AND of.compensation IS NOT DISTINCT FROM $3::numeric AND of.pay_cents IS NOT DISTINCT FROM $4::bigint
          AND of.accepted_terms_snapshot IS NOT DISTINCT FROM $5::jsonb
          AND of.currency_code IS NOT DISTINCT FROM $6::char(3)
          AND of.pay_period IS NOT DISTINCT FROM $7::text AND of.compensation_period IS NOT DISTINCT FROM $8::text
          FOR UPDATE OF of`;
       const result=rotating
         ? await db.query(`WITH locked AS MATERIALIZED (${locked})
             UPDATE public.career_offer_compensation_private ocp SET compensation_encrypted=$9,pay_cents_encrypted=$10,snapshot_pay_encrypted=$11
             FROM locked WHERE ocp.offer_id=locked.id AND ocp.compensation_encrypted=$12 AND ocp.pay_cents_encrypted=$13 AND ocp.snapshot_pay_encrypted=$14`,
             [...args,...offer.CIPHERS.map(f=>row[f])])
         : await db.query(`INSERT INTO public.career_offer_compensation_private (offer_id,compensation_encrypted,pay_cents_encrypted,snapshot_pay_encrypted)
             SELECT locked.id,$9,$10,$11 FROM (${locked}) locked ON CONFLICT(offer_id) DO NOTHING`,args);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,params);return report;
}
async function verify(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=offer.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Offer snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),checked:0,authenticatedRows:0,
     authenticatedNulls:0,authenticatedAmounts:0,snapshotStates:{},activeCiphertexts:0,retiredCiphertexts:0,
     missing:0,invalid:0,unsafeJsonPayRows:0,verifiedCipherKeyIds:[],batches:0,complete:false,zeroOfferCompensationCoverageDebt:false,strictReadReady:false,zeroRetiredOfferCompensationCiphertexts:false};
   const keys=new Set();let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(BASE+' WHERE ($1::bigint IS NULL OR of.id>$1::bigint) ORDER BY of.id LIMIT $2',[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;
       if(row.compensation_offer_id==null){report.missing++;continue;}
       try{
         const values=offer.validatePrior(row,{strict:true,env});
         if(values.pay_cents!==null&&!Number.isSafeInteger(Number(values.pay_cents)))report.unsafeJsonPayRows++;
         for(const field of offer.FIELDS){
           const keyId=offer.classifyCiphertext(row[field+'_encrypted']).keyId;keys.add(keyId);
           if(keyId===keyProof.activePayrollKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
           if(field==='snapshot_pay')report.snapshotStates[values[field].kind]=(report.snapshotStates[values[field].kind]||0)+1;
           else if(values[field]===null)report.authenticatedNulls++;else report.authenticatedAmounts++;
         }
         report.authenticatedRows++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;if(rows.length<size){report.complete=true;break;}
   }
   report.verifiedCipherKeyIds=[...keys].sort();
   report.zeroOfferCompensationCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
   report.strictReadReady=report.zeroOfferCompensationCoverageDebt&&report.unsafeJsonPayRows===0;
   report.zeroRetiredOfferCompensationCiphertexts=report.zeroOfferCompensationCoverageDebt&&report.retiredCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
 finally{if(acquired)client.release();}
}
module.exports={maintain,verify};

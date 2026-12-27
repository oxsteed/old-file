'use strict';
// Owner-only bounded CAS/proof/rotation; no startup, cron or provider use.
const guide=require('./writingStyleGuideTerms');
const BASE='SELECT id::text AS id,user_id,business_id,terms,terms_strict_encrypted FROM public.writing_style_guides';
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid writing guide batch option');return n;}
async function count(db,where,params=[]){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n FROM public.writing_style_guides WHERE '+where,params);return r.n;}
async function maintain(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid writing guide maintenance mode');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=mode==='dry-run'?null:guide.requireKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?"terms_strict_encrypted IS NOT NULL AND NOT COALESCE(terms_strict_encrypted->'terms'->>'$encPath' LIKE 'v2.' || $1 || '.%',FALSE)":"terms_strict_encrypted IS NULL";
 const params=rotating?[keyProof.activeJsonbKeyId]:[];
 const before=await count(db,where,params),report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE '+where+' ORDER BY id LIMIT $'+(params.length+1),[...params,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const terms=guide.validatePrior(row,{strict:rotating,env});
       const encrypted=guide.encode(row,terms,env);
       const result=await db.query(`UPDATE public.writing_style_guides SET terms_strict_encrypted=$1::jsonb
         WHERE id=$2::bigint AND user_id=$3::uuid AND business_id IS NOT DISTINCT FROM $4::integer
           AND terms IS NOT DISTINCT FROM $5::jsonb AND terms_strict_encrypted IS NOT DISTINCT FROM $6::jsonb`,
         [JSON.stringify(encrypted),row.id,row.user_id,row.business_id,JSON.stringify(row.terms),row.terms_strict_encrypted==null?null:JSON.stringify(row.terms_strict_encrypted)]);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,params);return report;
}
async function verify(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=guide.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Writing guide snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),checked:0,personal:0,business:0,
    authenticatedRows:0,emptyGuides:0,legacyPlainArrays:0,legacyEncrypted:0,legacyInvalid:0,missing:0,invalid:0,
    activeStrictCiphertexts:0,retiredStrictCiphertexts:0,verifiedStrictKeyIds:[],
    activeLegacyCiphertexts:0,retiredLegacyCiphertexts:0,verifiedLegacyKeyIds:[],batches:0,complete:false,
    zeroWritingGuideCoverageDebt:false,zeroRetiredStrictCiphertexts:false,zeroRetiredAllGuideCiphertexts:false};
   const keys=new Set(),legacyKeys=new Set();let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(BASE+' WHERE ($1::bigint IS NULL OR id>$1::bigint) ORDER BY id LIMIT $2',[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;if(row.business_id==null)report.personal++;else report.business++;
       let legacy;
       try{
         legacy=guide.legacyTerms(row,env);
         if(Array.isArray(row.terms))report.legacyPlainArrays++;
         else {
           report.legacyEncrypted++;
           const keyId=guide.classifyCiphertext(row.terms.terms.$encJson).keyId;
           legacyKeys.add(keyId);
           if(keyId===keyProof.activeJsonbKeyId)report.activeLegacyCiphertexts++;else report.retiredLegacyCiphertexts++;
         }
       }
       catch{report.legacyInvalid++;}
       if(row.terms_strict_encrypted==null){report.missing++;continue;}
       try{
         if(!legacy||!guide.equalTerms(legacy,guide.decode(row,env)))throw Error('Writing guide mismatch');
         if(!legacy.length)report.emptyGuides++;
         const keyId=guide.classifyCiphertext(row.terms_strict_encrypted.terms[guide.MARKER]).keyId;
         keys.add(keyId);if(keyId===keyProof.activeJsonbKeyId)report.activeStrictCiphertexts++;else report.retiredStrictCiphertexts++;
         report.authenticatedRows++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;if(rows.length<size){report.complete=true;break;}
   }
   report.verifiedStrictKeyIds=[...keys].sort();report.verifiedLegacyKeyIds=[...legacyKeys].sort();
   report.zeroWritingGuideCoverageDebt=report.complete&&report.legacyInvalid===0&&report.missing===0&&report.invalid===0;
   report.zeroRetiredStrictCiphertexts=report.zeroWritingGuideCoverageDebt&&report.retiredStrictCiphertexts===0;
   report.zeroRetiredAllGuideCiphertexts=report.zeroRetiredStrictCiphertexts&&report.retiredLegacyCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
 finally{if(acquired)client.release();}
}
module.exports={maintain,verify};

'use strict';
const e=require('../../security/careerResumeEncryption');
const {lockResumeReservation}=require('./resumeReferences');
const {classifyCiphertext}=require('../../utils/encryptionKeyring');
// No raw locator cursor emitted. PostgreSQL SHA-256 of exact UTF-8 key
// matches local sourceIdentity; page all distinct retained pointers.
const SCOPE=`WITH sources AS (
  SELECT resume_storage_key AS source FROM career_profiles WHERE resume_storage_key IS NOT NULL
  UNION SELECT resume_storage_key FROM career_applications WHERE resume_storage_key IS NOT NULL
), fingerprints AS (SELECT source,encode(sha256(convert_to(source,'UTF8')),'hex') AS fingerprint FROM sources)`;
function assert(ok){if(!ok)throw new Error('Résumé readiness unavailable');}
function bounds(after,limit){assert(typeof after==='string'&&(after===''||/^[a-f0-9]{64}$/.test(after))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=10);}
async function page(db,after,limit){
  bounds(after,limit);return (await db.query(`${SCOPE} SELECT source,fingerprint FROM fingerprints WHERE fingerprint>$1 ORDER BY fingerprint LIMIT $2`,[after,limit])).rows;
}
async function backfillInternal({db,transaction,storage,queue,refresh,after='',limit=10,env=process.env}){
  bounds(after,limit);e.explicitKey(env);const rows=await page(db,after,limit);
  const result={scanned:rows.length,staged:0,existing:0,blocked:0,changed:0,failed:0,nextAfter:after};
  for(const {source,fingerprint} of rows){
    result.nextAfter=fingerprint;let key=null,reserved=false;
    try{
      if(!e.isCanonicalSource(source)){result.blocked++;continue;}
      const refs=await e.referenceOwners(db,source);
      if(!refs.exists||!refs.valid){result.blocked++;continue;}
      if(await e.getSidecar(db,source)){result.existing++;continue;}
      key=e.shadowKey();assert(await queue(key,e.REASON,{client:db,graceHours:24})===true);reserved=true;
      const row=await e.prepareShadow({source,key,storage,env});
      const created=await transaction(db,async client=>{
        await lockResumeReservation(client,key);await e.sourceLock(client,source);
        const current=await e.referenceOwners(client,source);
        if(!current.exists||!current.valid||await e.getSidecar(client,source))return false;
        return e.insertSidecar(client,row);
      },'career_resume_shadow_backfill');
      if(created)result.staged++;else result.changed++;
    }catch{result.failed++;if(reserved)await refresh(key,e.REASON,{client:db,graceHours:24});}
  }
  return result;
}
async function verifyInternal({db,storage,after='',limit=10,env=process.env}){
  bounds(after,limit);const activeKey=e.explicitKey(env),rows=await page(db,after,limit);
  const result={scanned:rows.length,verified:0,blocked:0,missing:0,invalid:0,mismatch:0,retired:0,changed:0,nextAfter:after,activeKey,activationApproved:false};
  for(const {source,fingerprint} of rows){
    result.nextAfter=fingerprint;
    try{
      if(!e.isCanonicalSource(source)){result.blocked++;continue;}
      const refs=await e.referenceOwners(db,source);
      if(!refs.exists||!refs.valid){result.blocked++;continue;}
      const row=await e.getSidecar(db,source);
      if(!row){result.missing++;continue;}
      const outcome=await e.limited(async()=>{
        const original=await e.readBounded(storage,source,e.MAX_BYTES);
        if(await e.identifyMime(original)!==row.content_type||original.length!==row.size_bytes)return 'mismatch';
        const ciphertext=await e.readBounded(storage,row.encrypted_storage_key,e.MAX_ENVELOPE);
        if(!e.open(ciphertext,source,row,env).equals(original))return 'mismatch';
        if(classifyCiphertext(ciphertext.toString('ascii')).keyId!==activeKey)return 'retired';
        const current=await e.referenceOwners(db,source);
        if(!current.exists||!current.valid||current.count!==refs.count||!e.sameSidecar(row,await e.getSidecar(db,source)))return 'changed';
        return 'verified';
      });
      result[outcome]++;
    }catch{result.invalid++;}
  }
  const {rows:[stats]}=await db.query(`${SCOPE}
    SELECT COUNT(*)::text AS total,
      COUNT(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM career_resume_objects r WHERE r.source_fingerprint=f.fingerprint))::text AS missing,
      (SELECT COUNT(*)::text FROM career_resume_objects r WHERE NOT EXISTS(SELECT 1 FROM fingerprints g WHERE g.fingerprint=r.source_fingerprint)) AS unreferenced_sidecars
      FROM fingerprints f`);
  result.totalSources=stats.total;result.totalMissing=stats.missing;result.unreferencedSidecars=stats.unreferenced_sidecars;
  return result;
}
function gate(){if(!e.STAGE_CAREER_RESUME_ENCRYPTION)throw new Error('Résumé encryption stage disabled');}
async function backfill(args){gate();return backfillInternal(args);}
async function verify(args){gate();return verifyInternal(args);}
// Explicit owner bounded scan of shadow namespace only. A present sidecar
// always owns its shadow; original source worker decides lawful paired removal.
async function sweepShadowPage({db,storage,queue,cursor=null,limit=10}){
  gate();assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=10);
  const result={scanned:0,queued:0,nextCursor:cursor,failed:false};
  try{
    const page=await storage.listEncryptedCareerResumeShadowPage({cursor,limit}),oldest=Date.now()-86400000;
    for(const item of page.objects){
      result.scanned++;
      if(!e.isShadowKey(item.key)||!Number.isFinite(item.lastModified?.getTime?.())||item.lastModified.getTime()>oldest)continue;
      const {rows}=await db.query(`SELECT 1 FROM career_resume_objects WHERE encrypted_storage_key=$1
        UNION ALL SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1 AND deleted_at IS NULL LIMIT 1`,[item.key]);
      if(rows.length)continue;
      assert(await queue(item.key,e.REASON,{client:db,graceHours:168})===true);result.queued++;
    }
    result.nextCursor=page.nextCursor;
  }catch{result.failed=true;}
  return result;
}
module.exports={backfill,verify,backfillInternal,verifyInternal,sweepShadowPage};

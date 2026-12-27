'use strict';

// Owner-only archival of dormant legacy provider IDs. No app/API reader or
// writer, no provider, no blind index, no runtime activation. The sidecar is
// intentionally separate from users.* and only the explicit operator tool
// imports this module. Each encrypted field authenticates exact string/null.
const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId,classifyCiphertext}=require('../utils/encryptionKeyring');
const FIELDS=Object.freeze(['background_check_id','background_check_report_id']);
const TABLE='user_legacy_background_identity';
const ENC_FIELDS=Object.freeze(FIELDS.map(field=>field+'_encrypted'));
const ELIGIBLE=(alias='u',time='clock_timestamp()')=>`public.user_legacy_background_archive_eligible(
  ${alias}.deleted_at,${alias}.deletion_type,${alias}.deletion_scheduled_at,${alias}.deletion_finalized_at,
  ${alias}.original_email_hash,${time})`;
function binding(userId,field){
 if(!FIELDS.includes(field)||typeof userId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId))throw Error('Invalid legacy archive binding');
 return {purpose:'background',table:TABLE,column:field+'_encrypted',rowId:userId.toLowerCase()};
}
function value(raw){
 if(raw===null)return null;
 if(typeof raw!=='string'||[...raw].length>255||raw.includes('\0')||Buffer.from(raw,'utf8').toString('utf8')!==raw)throw Error('Invalid legacy archive value');
 return raw;
}
function encode(userId,field,raw,env=process.env){
 return encryptValue(JSON.stringify(value(raw)),binding(userId,field),env);
}
function decode(userId,field,cipher,env=process.env){
 if(typeof cipher!=='string'||!cipher.startsWith('v2.'))throw Error('Invalid legacy archive envelope');
 const decrypted=decryptValue(cipher,binding(userId,field),env);
 const parsed=value(JSON.parse(decrypted));
 // Accept only the canonical typed JSON value, not a loose coercion.
 if(JSON.stringify(parsed)!==decrypted)throw Error('Invalid legacy archive envelope encoding');
 return parsed;
}
function requireExplicitKeys(env=process.env){
 const ring=loadKeyring(env),active=ring.activeByPurpose.get('background');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('background')){
   throw Error('Legacy background archive requires explicit wrapped background keys');
 }
 const probeId='00000000-0000-4000-8000-000000000001';
 for(const [field,plain] of [[FIELDS[0],null],[FIELDS[1],'legacy-background-public-probe']]){
   const probe=encode(probeId,field,plain,env);
   if(!probe.startsWith('v2.'+active.keyId+'.')||decode(probeId,field,probe,env)!==plain)throw Error('Legacy background archive key proof failed');
 }
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activeBackgroundKeyId:active.keyId,
   retiredBackgroundKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='background'&&k.status==='retired').map(k=>k.keyId).sort()};
}
function bounded(input,fallback,max){
 const n=input===undefined?fallback:Number(input);
 if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid legacy archive batch option');
 return n;
}
const sourceNonNull='(u.background_check_id IS NOT NULL OR u.background_check_report_id IS NOT NULL)';
const missingWhere=`${ELIGIBLE()} AND ${sourceNonNull} AND a.user_id IS NULL`;
const join='FROM public.users u LEFT JOIN public.user_legacy_background_identity a ON a.user_id=u.id';
async function countMissing(db){
 const {rows:[row]}=await db.query(`SELECT COUNT(*)::int AS missing ${join} WHERE ${missingWhere}`);
 return row.missing;
}
async function backfillLegacyUserBackground(db,{apply=false,batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
 const keyProof=apply?requireExplicitKeys(env):null;
 const before=await countMissing(db);
 const report={mode:apply?'apply':'dry-run',before,copied:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(!apply||!before)return report;
 for(let n=0;n<batches;n++){
  const {rows}=await db.query(`SELECT u.id,u.background_check_id,u.background_check_report_id ${join}
    WHERE ${missingWhere} ORDER BY u.id LIMIT $1`,[size]);
  if(!rows.length)break;
  report.batches++;let progress=0;
  for(const row of rows){
   try{
    const [candidate,providerReport]=FIELDS.map(field=>value(row[field]));
    const candidateCipher=encode(row.id,FIELDS[0],candidate,env);
    const reportCipher=encode(row.id,FIELDS[1],providerReport,env);
    // Lock exact source in the INSERT...SELECT statement. A concurrent
    // mutation before lock causes no copy; later change invalidates derived
    // archive via trigger. ON CONFLICT never replaces prior ciphertext.
    const result=await db.query(`INSERT INTO public.user_legacy_background_identity
       (user_id,background_check_id_encrypted,background_check_report_id_encrypted)
       SELECT u.id,$2,$3 FROM public.users u WHERE u.id=$1
       AND ${ELIGIBLE()} AND ${sourceNonNull}
       AND u.background_check_id IS NOT DISTINCT FROM $4
       AND u.background_check_report_id IS NOT DISTINCT FROM $5
       FOR UPDATE OF u
       ON CONFLICT (user_id) DO NOTHING`,
       [row.id,candidateCipher,reportCipher,candidate,providerReport]);
    if(result.rowCount===1){report.copied++;progress++;}else report.concurrent++;
   }catch{report.errors++;}
  }
  if(!progress)break;
 }
 report.remaining=await countMissing(db);
 return report;
}
async function verifyLegacyUserBackground(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=requireExplicitKeys(env);
 // One consistent read-only snapshot: a pool must use the same checked-out
 // client across pages. The supplied queryable path is for disposable fixtures
 // or an explicitly dedicated client, never a production pool.query loop.
 const acquired=typeof db.connect==='function';
 const client=acquired?await db.connect():db;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
  const checkedAt=new Date(snapshot.snapshot_as_of);
  if(!Number.isFinite(checkedAt.getTime()))throw Error('Archive verification snapshot unavailable');
  const report=await verifySnapshot(client,{size,batches,env,keyProof,snapshotAsOf:checkedAt.toISOString()});
  await client.query('COMMIT');
  return report;
 }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}
 finally{if(acquired)client.release();}
}
async function verifySnapshot(db,{size,batches,env,keyProof,snapshotAsOf}){

 const verifiedKeys=new Set();
 const report={mode:'verify',keyProof,snapshotAsOf,verifiedCipherKeyIds:[],checked:0,eligibleActive:0,eligibleRetainedDeleted:0,
   eligibleBothNull:0,authenticatedArchives:0,missingArchives:0,invalidArchives:0,
   unresolvedDeletedOrIneligibleWithValues:0,ineligibleDerivedArchives:0,unexpectedNullOnlyArchives:0,
   batches:0,complete:false,zeroArchiveCoverageDebt:false};
 let after=null;
 for(let n=0;n<batches;n++){
  const {rows}=await db.query(`SELECT u.id,u.deleted_at IS NULL AS active,${ELIGIBLE('u','transaction_timestamp()')} AS eligible,
      u.background_check_id,u.background_check_report_id,a.user_id AS archived_user_id,
      a.background_check_id_encrypted,a.background_check_report_id_encrypted ${join}
      WHERE ($1::uuid IS NULL OR u.id>$1::uuid) ORDER BY u.id LIMIT $2`,[after,size]);
  if(!rows.length){report.complete=true;break;}
  report.batches++;
  for(const row of rows){
   report.checked++;
   const hasValue=FIELDS.some(field=>row[field]!==null),archived=row.archived_user_id!==null;
   if(row.eligible!==true){
     if(hasValue)report.unresolvedDeletedOrIneligibleWithValues++;
     if(archived)report.ineligibleDerivedArchives++;
     continue;
   }
   if(row.active===true)report.eligibleActive++;else report.eligibleRetainedDeleted++;
   if(!hasValue){
     report.eligibleBothNull++;
     if(archived)report.unexpectedNullOnlyArchives++;
     continue;
   }
   if(!archived){report.missingArchives++;continue;}
   try{
     if(row.archived_user_id!==row.id)throw Error('Archive binding mismatch');
     const keys=[];
     for(const field of FIELDS){
       const cipher=row[field+'_encrypted'];
       if(decode(row.id,field,cipher,env)!==value(row[field]))throw Error('Archive coverage mismatch');
       keys.push(classifyCiphertext(cipher).keyId);
     }
     keys.forEach(key=>verifiedKeys.add(key));report.authenticatedArchives++;
   }catch{report.invalidArchives++;}
  }
  after=rows.at(-1).id;
  if(rows.length<size){report.complete=true;break;}
 }
 report.verifiedCipherKeyIds=[...verifiedKeys].sort();
 report.zeroArchiveCoverageDebt=report.complete&&report.missingArchives===0&&report.invalidArchives===0
   &&report.unresolvedDeletedOrIneligibleWithValues===0&&report.ineligibleDerivedArchives===0&&report.unexpectedNullOnlyArchives===0;
 return report;
}
module.exports={FIELDS,ENC_FIELDS,binding,encode,decode,requireExplicitKeys,backfillLegacyUserBackground,verifyLegacyUserBackground};

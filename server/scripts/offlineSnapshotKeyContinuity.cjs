'use strict';
// Offline-only memory proof. Inputs are explicit bytes/row samples, not
// process.env or database. CLI accepts raw app.env on stdin and optional
// JSON sample array on fd3. No files, SQL, provider or production access.
const fs=require('node:fs'),crypto=require('node:crypto');
const {TextDecoder}=require('node:util');
const keyring=require('../utils/encryptionKeyring'),blind=require('../utils/blindIndex');
const {normalizeEmail,normalizePhone}=require('../security/contactFields');
const {prepareBootstrapWrappingPatch}=require('./bootstrapKeyringContinuity');
const NAMES=new Set(['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_TIN_HMAC_KEY','OXSTEED_BLIND_INDEX_KEY']);
const MAX_ENV=2*1024*1024,MAX_SAMPLES=2*1024*1024,MAX_ROWS=64;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIELDS=['deleted_at','email','email_blind_index','email_encrypted','id','phone','phone_blind_index','phone_encrypted'];
function fail(code){const e=Error('Offline snapshot proof refused');e.code=code;throw e;}
function invalid(){fail('offline_snapshot_env_invalid');}
function decode(bytes){try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{invalid();}}
function parseAppEnv(bytes){
 if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>MAX_ENV||bytes.includes(0)||bytes.includes(13))invalid();
 const out=Object.create(null),seen=new Set();
 // No shell sourcing, quotes, interpolation, comments, duplicate keys or
 // permissive dotenv behavior. Docker runtime adapter uses raw KEY=value.
 // Unrelated values are only UTF8-validated and never retained or returned.
 for(let offset=0;offset<bytes.length;){
  let end=bytes.indexOf(10,offset);if(end<0)end=bytes.length;
  const line=bytes.subarray(offset,end);offset=end+1;
  const eq=line.indexOf(61);if(eq<=0)invalid();
  const name=decode(line.subarray(0,eq));
  if(!/^[A-Za-z_][A-Za-z_0-9]*$/.test(name)||seen.has(name))invalid();
  seen.add(name);
  const value=decode(line.subarray(eq+1));
  if(!NAMES.has(name))continue;
  // Keyring JSON may contain internal spaces, never wrapping shell quotes
  // or external spaces. Other selected values must be exact raw hex.
  if(value!==value.trim())invalid();
  if(name==='OXSTEED_DEK_KEYRING'){
   if(value&&(value[0]!=='['&&value[0]!=='{'))invalid();
   if(value){try{JSON.parse(value);}catch{invalid();}}
  }else if(name==='OXSTEED_BLIND_INDEX_KEY'){
   if(value&&(!/^[0-9a-fA-F]{64,}$/.test(value)||value.length%2!==0))invalid();
  }else if(name==='ENCRYPTION_KEY'||value){
   if(!/^[0-9a-fA-F]{64}$/.test(value))invalid();
  }
  out[name]=value;
 }
 if(!Object.hasOwn(out,'ENCRYPTION_KEY'))invalid();
 return out;
}
function readFdBounded(fd,max){
 const chunks=[];let total=0;const scratch=Buffer.alloc(8192);
 try{
  for(;;){
   const n=fs.readSync(fd,scratch,0,scratch.length,null);if(!n)break;
   total+=n;if(total>max)fail('offline_snapshot_input_too_large');
   chunks.push(Buffer.from(scratch.subarray(0,n)));
  }
  return Buffer.concat(chunks,total);
 }catch(e){if(e?.code?.startsWith('offline_snapshot_'))throw e;fail('offline_snapshot_input_failed');}
 finally{scratch.fill(0);for(const b of chunks)b.fill(0);}
}
function wipeRing(r){if(r)for(const x of r.keys.values())x.dek.fill(0);}
function cleanEnv(e){if(e)for(const k of Object.keys(e))delete e[k];}
function counts(){
 return {rows:0,validRows:0,invalidRows:0,duplicateRows:0,emailAuthenticated:0,phoneAuthenticated:0,nullPhones:0,
  missingPlaintextEmail:0,missingPairs:0,partialPairs:0,inconsistentNull:0,unknownGeneration:0,authenticationFailed:0,plaintextMismatch:0,indexMismatch:0};
}
function validRow(row){
 return row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).sort().join(',')===FIELDS.join(',')&&
  typeof row.id==='string'&&UUID.test(row.id)&&row.deleted_at===null&&
  ['email','phone'].every(k=>row[k]===null||typeof row[k]==='string'&&row[k].length<=1024)&&
  ['email_encrypted','phone_encrypted'].every(k=>row[k]===null||typeof row[k]==='string'&&row[k].length<=16384)&&
  ['email_blind_index','phone_blind_index'].every(k=>row[k]===null||typeof row[k]==='string'&&row[k].length<=128);
}
function checkRows(rows,oldEnv,nextEnv){
 if(!Array.isArray(rows)||rows.length>MAX_ROWS)fail('offline_snapshot_samples_invalid');
 let oldRing,nextRing;const tally=counts(),seen=new Set();
 try{
  oldRing=keyring.loadKeyring(oldEnv);nextRing=keyring.loadKeyring(nextEnv);
  const expected=oldRing.activeByPurpose.get('contact')?.keyId;
  if(expected!==keyring.bootstrapKeyId('contact')||nextRing.activeByPurpose.get('contact')?.keyId!==expected)fail('offline_snapshot_contact_generation_invalid');
  tally.rows=rows.length;
  for(const row of rows){
   if(!validRow(row)){tally.invalidRows++;continue;}
   if(seen.has(row.id)){tally.duplicateRows++;continue;}seen.add(row.id);tally.validRows++;
   for(const [field,normalize] of [['email',normalizeEmail],['phone',normalizePhone]]){
    const plain=normalize(row[field]),cipher=row[field+'_encrypted'],index=row[field+'_blind_index'];
    if(!plain){
     if(field==='email')tally.missingPlaintextEmail++;
     if(cipher!==null||index!==null)tally.inconsistentNull++;
     else if(field==='phone')tally.nullPhones++;
     continue;
    }
    if(cipher===null&&index===null){tally.missingPairs++;continue;}
    if(!cipher||!index){tally.partialPairs++;continue;}
    const classified=keyring.classifyCiphertext(cipher);
    if(classified.format!=='v2'||classified.keyId!==expected){tally.unknownGeneration++;continue;}
    if(classified.wellFormed!==true){tally.authenticationFailed++;continue;}
    let oldPlain,nextPlain;
    const ctx={purpose:'contact',table:'users',column:field+'_encrypted',rowId:row.id};
    try{
     oldPlain=keyring._internals.decryptWithKeyring(oldRing,cipher,ctx,oldEnv);
     nextPlain=keyring._internals.decryptWithKeyring(nextRing,cipher,ctx,nextEnv);
    }catch{tally.authenticationFailed++;continue;}
    if(oldPlain!==plain||nextPlain!==plain){tally.plaintextMismatch++;continue;}
    try{
     if(!/^[0-9a-f]{64}$/.test(index)||blind.blindIndex('contact-'+field,field,oldPlain,oldEnv)!==index||
       blind.blindIndex('contact-'+field,field,nextPlain,nextEnv)!==index){tally.indexMismatch++;continue;}
    }catch{tally.indexMismatch++;continue;}
    tally[field+'Authenticated']++;
   }
  }
  const failures=['invalidRows','duplicateRows','missingPlaintextEmail','missingPairs','partialPairs','inconsistentNull','unknownGeneration','authenticationFailed','plaintextMismatch','indexMismatch'].some(k=>tally[k]!==0);
  const verified=rows.length>0&&!failures&&tally.emailAuthenticated===rows.length&&tally.phoneAuthenticated+tally.nullPhones===rows.length;
  return {status:verified?'verified':rows.length?'failed':'empty',counts:tally,completeCensus:false};
 }finally{wipeRing(oldRing);wipeRing(nextRing);}
}
function rehearseSnapshot({envBytes,sampleRows}){
 let oldEnv,nextEnv,prepared,ephemeral;
 try{
  oldEnv=parseAppEnv(envBytes);
  // This is the bootstrap wrapping proof only, not explicit-key rotation.
  if(oldEnv.OXSTEED_DEK_KEYRING)fail('offline_snapshot_explicit_mode_requires_review');
  ephemeral=crypto.randomBytes(32);
  prepared=prepareBootstrapWrappingPatch({currentEnv:oldEnv,newKekHex:ephemeral.toString('hex')});
  nextEnv={...oldEnv,...prepared.patch};
  let sample={status:'not_requested',completeCensus:false};
  if(sampleRows!==undefined){try{sample=checkRows(sampleRows,oldEnv,nextEnv);}catch(e){sample={status:'invalid',reason:typeof e?.code==='string'&&e.code.startsWith('offline_snapshot_')?e.code:'offline_snapshot_samples_invalid',completeCensus:false};}}
  return {ok:sample.status==='verified'||sample.status==='not_requested',continuityVerified:true,mode:prepared.proof.mode,
   purposeCount:prepared.proof.purposeCount,activeKeyIdsPreserved:prepared.proof.activeKeyIdsPreserved,bidirectionalV2:prepared.proof.bidirectionalV2,
   legacyKeyPreserved:prepared.proof.legacyKeyPreserved,tinEquivalent:prepared.proof.tinEquivalent,blindIndexEquivalent:prepared.proof.blindIndexEquivalent,
   blindIndexSource:prepared.proof.blindIndexSource,sample,completeSweep:false,activationChanged:false,patchEmitted:false};
 }catch(e){
  const code=typeof e?.code==='string'&&(e.code.startsWith('offline_snapshot_')||e.code.startsWith('bootstrap_continuity_'))?e.code:'offline_snapshot_verification_failed';
  return {ok:false,continuityVerified:false,reason:code,completeSweep:false,activationChanged:false,patchEmitted:false};
 }finally{ephemeral?.fill(0);cleanEnv(oldEnv);cleanEnv(nextEnv);prepared=null;}
}
if(require.main===module){
 let envBytes,rowsBytes,result;
 try{
  const args=process.argv.slice(2);
  if(args.length>1||args.length===1&&args[0]!=='--samples-fd3')fail('offline_snapshot_usage');
  envBytes=readFdBounded(0,MAX_ENV);
  let rows;
  if(args.length){
   rowsBytes=readFdBounded(3,MAX_SAMPLES);
   try{rows=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(rowsBytes));}
   catch{fail('offline_snapshot_samples_invalid');}
  }
  result=rehearseSnapshot({envBytes,sampleRows:rows});
 }catch(e){
  result={ok:false,continuityVerified:false,reason:typeof e?.code==='string'&&e.code.startsWith('offline_snapshot_')?e.code:'offline_snapshot_input_failed',completeSweep:false,activationChanged:false,patchEmitted:false};
 }finally{envBytes?.fill(0);rowsBytes?.fill(0);}
 process.stdout.write(JSON.stringify(result)+'\n');
 if(!result.ok)process.exitCode=1;
}
module.exports={rehearseSnapshot,parseAppEnv};

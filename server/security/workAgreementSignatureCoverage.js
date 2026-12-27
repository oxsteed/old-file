'use strict';
/** Read-only, owner-operated storage proof. Never sign/decide/repair evidence. */
const {performance}=require('node:perf_hooks');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const {SIGNATURE_CONTEXTS}=require('./phase2IdentityFields');
const OWNER_PROOF_ACTIVE=false;
const READ_MIGRATION_ACTIVE=false;
const MUTATION_ACTIVE=false;
const MAX_VALUE_BYTES=2*1024*1024;
const MAX_CIPHER_BYTES=4*1024*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=()=>new Error('Work-agreement signature proof unavailable');
const counters=()=>({required:0,optionalAbsent:0,unexpectedEvidence:0,invalidMetadata:0,legacyNull:0,legacyPresent:0,missingBoth:0,missingCipher:0,oversized:0,malformed:0,legacyV1Unbound:0,unknownKey:0,wrongPurpose:0,authenticationFailed:0,invalidValue:0,legacyMismatch:0,activeGeneration:0,retiredGeneration:0,manualReview:0});
const uuid=v=>typeof v==='string'&&UUID.test(v);
const same=(a,b)=>uuid(a)&&uuid(b)&&a.toLowerCase()===b.toLowerCase();
const timestamp=v=>typeof v==='string'&&v.length<=80&&Number.isFinite(Date.parse(v));
function segment(s,len){if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(len===undefined||b.length===len);}
function keys(env){
 try{
  const pin=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  const ring=loadKeyring(pin),active=ring.activeByPurpose.get('identity');
  if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw fail();
  const kek=Buffer.from(pin.OXSTEED_KEK.trim(),'hex'),old=pin.ENCRYPTION_KEY?Buffer.from(pin.ENCRYPTION_KEY.trim(),'hex'):null;
  if(kek.length!==32||(old&&(old.length!==32||old.equals(kek)))||active.dek.equals(kek)||active.dek.equals(deriveBootstrapDek(kek,'identity'))||(old&&(active.dek.equals(old)||active.dek.equals(deriveBootstrapDek(old,'identity')))))throw fail();
  const distinct=new Set();
  for(const e of ring.keys.values()){const h=e.dek.toString('hex');if(distinct.has(h))throw fail();distinct.add(h);}
  const raw=JSON.parse(pin.OXSTEED_DEK_KEYRING);
  for(const e of Array.isArray(raw)?raw:raw.keys){const p=e.wrapped.split('.');if(p.length!==4||p[0]!=='w1'||!segment(p[1],12)||!segment(p[2],32)||!segment(p[3],16))throw fail();}
  return {ring,active:active.keyId,pin};
 }catch{throw fail();}
}
function validValue(v){
 // Current signature writer accepts base64/PNG wrapper; check storage shape,
 // not whether a signature is genuine. Never trim for comparison or rewrite.
 if(typeof v!=='string'||Buffer.byteLength(v,'utf8')>MAX_VALUE_BYTES||v.includes('\0')||Buffer.from(v,'utf8').toString('utf8')!==v)return false;
 const s=v.trim();return s.length>=100&&s.length<=2000000&&/^[A-Za-z0-9+/=]+$/.test(s.replace(/^data:image\/png;base64,/,''));
}
function metadata(row,kind){
 if(!uuid(row.id)||!uuid(row.agreement_id)||!uuid(row.version_id)||!same(row.version_agreement_id,row.agreement_id)||!uuid(row.helper_id)||!uuid(row.customer_id)||same(row.helper_id,row.customer_id)) return {valid:false};
 if(kind==='agreement'){
  const valid=timestamp(row.signed_at)&&((row.signer_role==='helper'&&same(row.signer_id,row.helper_id))||(row.signer_role==='customer'&&same(row.signer_id,row.customer_id)));
  return {valid,binding:row.signer_id,optional:false};
 }
 const proposerValid=same(row.proposed_by,row.helper_id)||same(row.proposed_by,row.customer_id);
 if(!proposerValid||!timestamp(row.created_at)||!['proposed','approved','rejected'].includes(row.status))return {valid:false};
 if(kind==='proposer')return {valid:true,binding:row.agreement_id,optional:false};
 if(row.status==='proposed')return {valid:row.decided_by===null&&row.decided_at===null,binding:row.agreement_id,optional:true};
 const other=same(row.proposed_by,row.helper_id)?row.customer_id:row.helper_id;
 return {valid:same(row.decided_by,other)&&timestamp(row.decided_at),binding:row.agreement_id,optional:false};
}
function inspect(row,kind,keyset){
 const out=counters(),m=metadata(row,kind),manual=()=>{out.manualReview++;return out;};
 if(!m.valid){out.invalidMetadata++;return manual();}
 const field=SIGNATURE_CONTEXTS[kind].column,legacyField=field.replace(/_encrypted$/,'');
 if(!Object.hasOwn(row,legacyField)||!Object.hasOwn(row,field)) {out.malformed++;return manual();}
 const legacy=row[legacyField],cipher=row[field];
 if(row[legacyField+'_oversized']||row[field+'_oversized']){out.oversized++;return manual();}
 if(m.optional){
  if(legacy===null&&cipher===null){out.optionalAbsent++;return out;}
  out.unexpectedEvidence++;return manual();
 }
 out.required++;
 if(legacy===null)out.legacyNull++;else if(validValue(legacy))out.legacyPresent++;else{out.invalidValue++;return manual();}
 if(cipher===null){out.missingCipher++;if(legacy===null){out.missingBoth++;return manual();}return out;}
 if(typeof cipher==='string'&&/^[a-f0-9]{32}:[a-f0-9]{32}:(?:[a-f0-9]{2})*$/i.test(cipher)){out.legacyV1Unbound++;return manual();}
 const p=typeof cipher==='string'?cipher.split('.'):[];
 if(p.length!==5||p[0]!=='v2'||!segment(p[2],12)||!segment(p[3])||!segment(p[4],16)){out.malformed++;return manual();}
 const key=keyset.ring.keys.get(p[1]);if(!key){out.unknownKey++;return manual();}
 if(key.purpose!=='identity'){out.wrongPurpose++;return manual();}
 let value;try{value=_internals.decryptWithKeyring(keyset.ring,cipher,{...SIGNATURE_CONTEXTS[kind],rowId:m.binding},keyset.pin);}catch{out.authenticationFailed++;return manual();}
 if(!validValue(value)){out.invalidValue++;return manual();}
 if(legacy!==null&&legacy!==value){out.legacyMismatch++;return manual();}
 if(key.keyId===keyset.active)out.activeGeneration++;else out.retiredGeneration++;
 return out;
}
const select=(field,cap)=>`CASE WHEN octet_length(r.${field})<=$${cap} THEN r.${field} END AS ${field},COALESCE(octet_length(r.${field})>$${cap},false) AS ${field}_oversized`;
const BASE=`r.id,r.agreement_id,r.version_id,v.agreement_id AS version_agreement_id,a.helper_id,a.customer_id`;
const SIGN_SQL=`SELECT ${BASE},r.signer_id,r.signer_role,r.signed_at::text AS signed_at,
 ${select('signature_data',3)},${select('signature_data_encrypted',4)}
 FROM public.work_agreement_signatures r LEFT JOIN public.work_agreements a ON a.id=r.agreement_id
 LEFT JOIN public.work_agreement_versions v ON v.id=r.version_id WHERE ($1::uuid IS NULL OR r.id>$1::uuid) ORDER BY r.id LIMIT $2`;
const CHANGE_SQL=`SELECT ${BASE},r.status,r.proposed_by,r.decided_by,r.decided_at::text AS decided_at,r.created_at::text AS created_at,
 ${select('proposer_signature_data',3)},${select('proposer_signature_data_encrypted',4)},
 ${select('decider_signature_data',3)},${select('decider_signature_data_encrypted',4)}
 FROM public.work_agreement_change_orders r LEFT JOIN public.work_agreements a ON a.id=r.agreement_id
 LEFT JOIN public.work_agreement_versions v ON v.id=r.version_id WHERE ($1::uuid IS NULL OR r.id>$1::uuid) ORDER BY r.id LIMIT $2`;
function bounds(o={}){
 const b={batchSize:o.batchSize??2,maxRowsPerTable:o.maxRowsPerTable??20000,maxDurationMs:o.maxDurationMs??120000};
 for(const[k,max]of Object.entries({batchSize:5,maxRowsPerTable:20000,maxDurationMs:120000}))if(!Number.isSafeInteger(b[k])||b[k]<1||b[k]>max)throw fail();
 return b;
}
async function verifyCoverage(client,{env,limits}={}){
 const k=keys(env),lim=bounds(limits),deadline=performance.now()+lim.maxDurationMs;
 const report={evidenceMode:'work-agreement-signature-storage-only',activeKeyId:k.active,keyringMode:'explicit-wrapped',
  binding:{agreement:'signer-not-row',proposer:'agreement-not-row',decider:'agreement-not-row'},sameBindingTransplantDetectable:false,legalValidityAssessed:false,pricesOrApprovalAssessed:false,
  signaturesChecked:0,changeOrdersChecked:0,signaturesComplete:false,changeOrdersComplete:false,agreement:counters(),proposer:counters(),decider:counters()};
 let began=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
  await client.query("SET LOCAL statement_timeout='5s'");
  await client.query('SET LOCAL row_security=off');
  const {rows:[p]}=await client.query("SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS iso,current_setting('row_security') AS rls,transaction_timestamp() AS snapshot");
  if(p.ro!=='on'||p.iso!=='repeatable read'||p.rls!=='off')throw fail();
  report.snapshotAsOf=new Date(p.snapshot).toISOString();
  for(const table of ['public.work_agreement_signatures','public.work_agreement_change_orders']){
   const {rows}=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,c.relkind,
    EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    JOIN pg_class c ON c.oid=i.indrelid WHERE i.indrelid=$1::regclass AND i.indisprimary`,[table]);
   if(rows.length!==1||rows[0].name!=='id'||rows[0].type!=='uuid'||rows[0].relkind!=='r'||rows[0].children!==false)throw fail();
  }
  for(const [sql,kinds,checked,complete]of [[SIGN_SQL,['agreement'],'signaturesChecked','signaturesComplete'],[CHANGE_SQL,['proposer','decider'],'changeOrdersChecked','changeOrdersComplete']]){
   let after=null;
   while(performance.now()<deadline&&report[checked]<lim.maxRowsPerTable){
    const take=Math.min(lim.batchSize,lim.maxRowsPerTable-report[checked]);
    const {rows}=await client.query(sql,[after,take+1,MAX_VALUE_BYTES,MAX_CIPHER_BYTES]);
    for(const row of rows.slice(0,take)){
     if(performance.now()>=deadline)break;
     if(!uuid(row.id))throw fail();
     for(const kind of kinds){const result=inspect(row,kind,k);for(const field of Object.keys(result))report[kind][field]+=result[field];}
     after=row.id;report[checked]++;
    }
    if(performance.now()>=deadline)break;
    if(rows.length<=take){report[complete]=true;break;}
   }
  }
  await client.query('COMMIT');began=false;
 }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw fail();}
 report.complete=report.signaturesComplete&&report.changeOrdersComplete;
 report.currentCiphertextCoverage=report.complete&&['agreement','proposer','decider'].every(kind=>{
  const c=report[kind];return c.manualReview===0&&c.required===c.activeGeneration&&c.legacyPresent===0;
 });
 // Legacy same-owner/agreement AAD cannot certify immutable per-row evidence.
 report.rowBindingProven=false;report.activationApproved=false;
 return report;
}
async function runOwnerWorkAgreementSignatureCoverage({pool,limits}={}){
 if(!OWNER_PROOF_ACTIVE)throw new Error('Owner work-agreement signature proof is source-disabled');
 keys(process.env);
 const client=await(pool||require('../db')).connect();try{return await verifyCoverage(client,{env:process.env,limits});}finally{client.release();}
}
module.exports={OWNER_PROOF_ACTIVE,READ_MIGRATION_ACTIVE,MUTATION_ACTIVE,runOwnerWorkAgreementSignatureCoverage,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verifyCoverage,inspect,keys})}:{})};

'use strict';

/** Code-only owner proof. Never imported by application readers/writers. */
const { performance } = require('node:perf_hooks');
const { loadKeyring, deriveBootstrapDek, _internals } = require('../utils/encryptionKeyring');
const { blindIndexKeySource, NORMALIZERS } = require('../utils/blindIndex');
const { PLATE_CONTEXT, normalizePlateInput, plateLast4, plateBlindIndex, encryptPlate } = require('./phase2IdentityFields');

const OWNER_PLATE_PROOF_ENABLED = false;
const PLATE_READ_MIGRATION_ACTIVE = false;
const PLATE_AUTOMATIC_MUTATION_ACTIVE = false;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIELDS = ['id','owner_user_id','active','label','plate','plate_encrypted','plate_blind_index','plate_last4'];
const COUNTS = [
  'legacyNull','legacyEmpty','legacyWhitespace','legacyNonempty','inactive','ownerless',
  'absent','missingCiphertext','orphanMetadata','missingOwner','malformed','invalidLegacy',
  'unknownGeneration','wrongPurpose','authenticationFailed','invalidCiphertextValue',
  'legacyMismatch','indexMissing','indexMismatch','last4Missing','last4Mismatch',
  'activeGeneration','retiredGeneration','nonIndexable','possibleLabelMirror','manualReview',
  'planRows','planLegacyOnly','planBlankOnly','planRetainedLegacy','planMetadataRepair','planGenerationRotation',
];
const counts=()=>Object.fromEntries(COUNTS.map(key=>[key,0]));
const safeError=()=>new Error('Vehicle plate proof unavailable; no usable proof');
function canonicalSegment(s,length) {
  if (typeof s!=='string'||!(/^[A-Za-z0-9_-]*$/).test(s)) return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function explicitPlateKeys(env) {
  try {
    const pinnedEnv=Object.freeze({
      OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,
      ENCRYPTION_KEY:env.ENCRYPTION_KEY,OXSTEED_BLIND_INDEX_KEY:env.OXSTEED_BLIND_INDEX_KEY,
    });
    const ring=loadKeyring(pinnedEnv), active=ring.activeByPurpose.get('background');
    if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||
       active.keyId.includes('bootstrap')||blindIndexKeySource(pinnedEnv)!=='dedicated')throw new Error();
    const kek=Buffer.from(pinnedEnv.OXSTEED_KEK.trim(),'hex');
    const blind=Buffer.from(pinnedEnv.OXSTEED_BLIND_INDEX_KEY.trim(),'hex');
    const legacy=pinnedEnv.ENCRYPTION_KEY
      ? (/^[0-9a-f]{64}$/i.test(pinnedEnv.ENCRYPTION_KEY.trim())?Buffer.from(pinnedEnv.ENCRYPTION_KEY.trim(),'hex'):null)
      : null;
    if(kek.equals(blind)||(pinnedEnv.ENCRYPTION_KEY&&!legacy)||(legacy&&(legacy.equals(kek)||legacy.equals(blind)))||
       active.dek.equals(kek)||active.dek.equals(blind)||active.dek.equals(deriveBootstrapDek(kek,'background'))||
       (legacy&&(active.dek.equals(legacy)||active.dek.equals(deriveBootstrapDek(legacy,'background')))))throw new Error();
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');if(distinct.has(hex))throw new Error();distinct.add(hex);
    }
    const raw=JSON.parse(pinnedEnv.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');
      if(p.length!==4||p[0]!=='w1'||!canonicalSegment(p[1],12)||!canonicalSegment(p[2],32)||!canonicalSegment(p[3],16))throw new Error();
    }
    return {ring,activeKeyId:active.keyId,env:pinnedEnv};
  }catch{throw new Error('Explicit vehicle plate proof keys required');}
}
function vehicleId(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value))throw safeError();
  const text=String(value);
  if(!/^(0|-?[1-9][0-9]{0,18})$/.test(text))throw safeError();
  const n=BigInt(text);
  if(n<-(1n<<63n)||n>(1n<<63n)-1n)throw safeError();
  return text;
}
function labelMatches(label,value){
  if(!value)return false;
  const normalized=NORMALIZERS.identifier(value);
  return label.includes(value)||Boolean(normalized&&NORMALIZERS.identifier(label).includes(normalized));
}
function validValue(value){
  return typeof value==='string'&&value.length>0&&normalizePlateInput(value)===value&&[...value].length<=32;
}
function inspectRow(row,keys){
  const out=counts(),actions={};
  const manual=()=>{out.manualReview=1;return {out,actions:{},value:null};};
  if(!row||FIELDS.some(k=>!Object.hasOwn(row,k))){out.malformed++;return manual();}
  try{vehicleId(row.id);}catch{out.malformed++;return manual();}
  if(typeof row.active!=='boolean'||typeof row.label!=='string'||(row.owner_user_id!==null&&
     (typeof row.owner_user_id!=='string'||!UUID.test(row.owner_user_id)))){out.malformed++;return manual();}
  if(!row.active)out.inactive++;
  if(row.owner_user_id===null)out.ownerless++;
  const legacy=row.plate;
  if(legacy===null)out.legacyNull++;
  else if(typeof legacy!=='string'||[...legacy].length>32){out.invalidLegacy++;return manual();}
  else if(legacy==='')out.legacyEmpty++;
  else if(!legacy.trim())out.legacyWhitespace++;
  else out.legacyNonempty++;
  const normalized=normalizePlateInput(legacy);
  if(labelMatches(row.label,normalized))out.possibleLabelMirror=1;
  if(row.cipherOversized===true){out.malformed++;return manual();}
  const cipher=row.plate_encrypted;
  if(cipher===null){
    if(row.plate_blind_index!==null||row.plate_last4!==null){out.orphanMetadata++;return manual();}
    if(legacy===null){out.absent++;return {out,actions,value:null};}
    if(normalized===null){out.planRows++;out.planBlankOnly++;actions.blankOnly=true;return {out,actions,value:null};}
    out.missingCiphertext++;
    if(!row.owner_user_id){out.missingOwner++;return manual();}
    if(!plateBlindIndex(normalized,keys.env))out.nonIndexable++;
    if(out.possibleLabelMirror)return manual();
    out.planRows++;out.planLegacyOnly++;actions.legacyOnly=true;
    return {out,actions,value:normalized};
  }
  if(!row.owner_user_id){out.missingOwner++;return manual();}
  const parts=typeof cipher==='string'?cipher.split('.'):[];
  if(parts.length!==5||parts[0]!=='v2'||!(/^[a-z][a-z0-9-]{1,63}$/).test(parts[1])||
     !canonicalSegment(parts[2],12)||!canonicalSegment(parts[3])||!canonicalSegment(parts[4],16)){
    out.malformed++;return manual();
  }
  const key=keys.ring.keys.get(parts[1]);
  if(!key){out.unknownGeneration++;return manual();}
  if(key.purpose!=='background'){out.wrongPurpose++;return manual();}
  let value;
  try{value=_internals.decryptWithKeyring(keys.ring,cipher,{...PLATE_CONTEXT,rowId:row.owner_user_id},keys.env);}
  catch{out.authenticationFailed++;return manual();}
  if(!validValue(value)){out.invalidCiphertextValue++;return manual();}
  if(key.keyId===keys.activeKeyId)out.activeGeneration++;else out.retiredGeneration++;
  if(labelMatches(row.label,value))out.possibleLabelMirror=1;
  if(legacy!==null&&normalized!==value)out.legacyMismatch++;
  const expectedIndex=plateBlindIndex(value,keys.env),expectedLast4=plateLast4(value);
  if(expectedIndex===null)out.nonIndexable++;
  if(row.plate_blind_index!==expectedIndex){
    if(row.plate_blind_index===null)out.indexMissing++;else out.indexMismatch++;
  }
  if(row.plate_last4!==expectedLast4){
    if(row.plate_last4===null)out.last4Missing++;else out.last4Mismatch++;
  }
  // Possible label copies remain manual: never automatically rewrite free
  // text or erase a legacy mirror when another plaintext copy may survive.
  if(out.possibleLabelMirror||out.legacyMismatch)return manual();
  if(legacy!==null){out.planRetainedLegacy++;actions.retainedLegacy=true;}
  if(out.indexMissing||out.indexMismatch||out.last4Missing||out.last4Mismatch){
    out.planMetadataRepair++;actions.metadataRepair=true;
  }
  if(out.retiredGeneration){out.planGenerationRotation++;actions.generationRotation=true;}
  if(Object.keys(actions).length)out.planRows++;
  return {out,actions,value};
}

// Inert synthetic test seam. No owner or production entrypoint can execute
// this CAS; the report never returns IDs, values, SQL, or plan parameters.
function buildPlateCasPlan(row,env){
  const keys=explicitPlateKeys(env);
  const {out,actions,value}=inspectRow(row,keys);
  if(out.manualReview||!out.planRows)return null;
  let cipher=row.plate_encrypted,index=row.plate_blind_index,last4=row.plate_last4;
  if(actions.legacyOnly||actions.generationRotation){
    const next=encryptPlate(row.owner_user_id,value,keys.env);
    cipher=next.plate_encrypted;index=next.plate_blind_index;last4=next.plate_last4;
    if(!cipher.startsWith('v2.'+keys.activeKeyId+'.'))throw safeError();
  }else if(actions.metadataRepair){
    index=plateBlindIndex(value,keys.env);last4=plateLast4(value);
  }
  return {
    sql:`UPDATE public.delivery_vehicles SET plate=NULL,plate_encrypted=$2,plate_blind_index=$3,plate_last4=$4
      WHERE id=$1::bigint AND owner_user_id IS NOT DISTINCT FROM $5::uuid
        AND plate IS NOT DISTINCT FROM $6 AND plate_encrypted IS NOT DISTINCT FROM $7
        AND plate_blind_index IS NOT DISTINCT FROM $8 AND plate_last4 IS NOT DISTINCT FROM $9
        AND label IS NOT DISTINCT FROM $10 AND active IS NOT DISTINCT FROM $11`,
    params:[vehicleId(row.id),cipher,index,last4,row.owner_user_id,row.plate,row.plate_encrypted,
      row.plate_blind_index,row.plate_last4,row.label,row.active],
  };
}
function bounds(options={}){
  const result={batchSize:100,maxRows:50000,maxDurationMs:120000,...options};
  for(const[k,cap]of Object.entries({batchSize:250,maxRows:50000,maxDurationMs:120000})){
    if(!Number.isSafeInteger(result[k])||result[k]<1||result[k]>cap)throw new Error('Invalid vehicle plate proof bounds');
  }
  return result;
}
async function verifyPlateCoverage(client,{env,mode='verify',limits:options}={}){
  if(!['verify','plan'].includes(mode))throw new Error('Invalid vehicle plate proof mode');
  const keys=explicitPlateKeys(env),limits=bounds(options);
  const report={evidenceMode:'vehicle-plate-mirrors-only',mode,activeKeyId:keys.activeKeyId,
    keyringMode:'explicit-wrapped',blindIndexSource:'dedicated',binding:'owner-not-unique-row',
    sameOwnerTransplantDetectable:false,labelScan:'known-plate-only',
    checked:0,complete:false,zeroCoverageDebt:false,allPresentValuesIndexable:false,...counts()};
  const deadline=performance.now()+limits.maxDurationMs;
  let began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    if(posture.rows.length!==1||posture.rows[0].isolation!=='repeatable read'||
       posture.rows[0].read_only!=='on'||posture.rows[0].row_security!=='off')throw safeError();
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.delivery_vehicles'::regclass AND i.indisprimary`);
    if(pk.rows.length!==1||pk.rows[0].name!=='id'||pk.rows[0].type!=='bigint')throw safeError();
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid='public.delivery_vehicles'::regclass`);
    if(relation.rows.length!==1||relation.rows[0].relkind!=='r'||relation.rows[0].children!==false)throw safeError();
    let after=null;
    while(performance.now()<deadline){
      const take=Math.min(limits.batchSize,limits.maxRows-report.checked);
      const{rows}=await client.query(`SELECT id::text AS id,owner_user_id::text AS owner_user_id,active,label,plate,
        CASE WHEN octet_length(plate_encrypted)<=4096 THEN plate_encrypted END AS plate_encrypted,
        COALESCE(octet_length(plate_encrypted)>4096,FALSE) AS "cipherOversized",plate_blind_index,plate_last4
        FROM public.delivery_vehicles WHERE ($1::bigint IS NULL OR id>$1::bigint)
        ORDER BY delivery_vehicles.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const{out}=inspectRow(row,keys);
        for(const key of COUNTS)report[key]+=out[key];
        report.checked++;after=vehicleId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=limits.maxRows)break;
    }
    await client.query('COMMIT');began=false;
  }catch{
    if(began){try{await client.query('ROLLBACK');}catch{}}
    throw safeError();
  }
  report.zeroCoverageDebt=report.complete&&report.legacyNull===report.checked&&report.manualReview===0&&
    report.planRows===0&&report.activeGeneration+report.absent===report.checked;
  report.allPresentValuesIndexable=report.zeroCoverageDebt&&report.nonIndexable===0;
  return report;
}

async function runOwnerPlateCoverage({pool,mode,limits}={}){
  if(!OWNER_PLATE_PROOF_ENABLED)throw new Error('Vehicle plate owner proof is disabled in this release');
  // Validate dedicated keys even for empty data before contacting DB.
  explicitPlateKeys(process.env);
  const client=await (pool||require('../db')).connect();
  try{return await verifyPlateCoverage(client,{env:process.env,mode,limits});}
  finally{client.release();}
}
function applyPlateMigration(){throw new Error('Vehicle plate migration is inactive');}
module.exports={OWNER_PLATE_PROOF_ENABLED,PLATE_READ_MIGRATION_ACTIVE,PLATE_AUTOMATIC_MUTATION_ACTIVE,
  runOwnerPlateCoverage,applyPlateMigration,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verifyPlateCoverage,buildPlateCasPlan})}:{})};

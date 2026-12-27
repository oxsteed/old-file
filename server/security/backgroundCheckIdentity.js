'use strict';

const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId}=require('../utils/encryptionKeyring');
const {blindIndex,blindIndexKeySource}=require('../utils/blindIndex');
const {BACKGROUND_CHECK_STRICT_READ}=require('./backgroundCheckReadActivation');
const FIELDS=Object.freeze(['checkr_candidate_id','checkr_invitation_id','checkr_report_id']);
const CANDIDATE=FIELDS[0];
const STORAGE=Object.freeze(FIELDS.flatMap(field=>[
  field+'_encrypted',field+'_present',...(field===CANDIDATE?[field+'_blind_index']:[]),
]));
const binding=(id,field)=>({purpose:'background',table:'background_checks',column:field+'_encrypted',rowId:String(id)});
const candidateIndex=(value,env=process.env)=>blindIndex('background','opaque_id',value,env);
function validateId(value) {
  if(value==null)return null;
  // Match prior varchar(255) SQL representation (opaque, no normalization).
  if(typeof value!=='string'||[...value].length>255||value.includes('\0')||Buffer.from(value,'utf8').toString('utf8')!==value)throw Error('Invalid background provider identifier');
  return value;
}
function encodeField(id,field,value,env=process.env){
  if(!FIELDS.includes(field)||id==null||!Number.isInteger(Number(id))||Number(id)<-2147483648||Number(id)>2147483647)throw Error('Invalid background identifier binding');
  const exact=validateId(value);
  return {
    [field+'_encrypted']:exact===null?null:encryptValue(exact,binding(id,field),env),
    [field+'_present']:exact!==null,
    ...(field===CANDIDATE?{[field+'_blind_index']:candidateIndex(exact,env)}:{}),
  };
}
// An owner proof is meaningful only under the actual explicit-wrapped KEK
// and dedicated blind-index key. Return identifiers/mode only, never DEKs,
// KEK, HMAC key, fingerprints or wrapped key material.
function requireExplicitBackgroundKeys(env=process.env) {
  const ring=loadKeyring(env);
  const active=ring.activeByPurpose.get('background');
  if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('background')||blindIndexKeySource(env)!=='dedicated'){
    throw Error('Background owner proof requires explicit-wrapped keys, OXSTEED_KEK, non-bootstrap active background key and dedicated blind-index key');
  }
  const probe=encodeField(1,CANDIDATE,'background-owner-key-proof',env);
  if(!probe[CANDIDATE+'_encrypted'].startsWith('v2.'+active.keyId+'.')||
     decryptValue(probe[CANDIDATE+'_encrypted'],binding(1,CANDIDATE),env)!=='background-owner-key-proof'||
     !/^[a-f0-9]{64}$/.test(probe[CANDIDATE+'_blind_index']))throw Error('Background owner key proof failed');
  return {
    keyringMode:ring.mode,kekSource:ring.kekSource,blindIndexKeySource:'dedicated',
    activeBackgroundKeyId:active.keyId,
    retiredBackgroundKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='background'&&k.status==='retired').map(k=>k.keyId).sort(),
  };
}
function preflightBackgroundIdentity(env=process.env){
  if(BACKGROUND_CHECK_STRICT_READ)requireExplicitBackgroundKeys(env);
  // Before external candidate creation, prove the keyring + candidate BI work.
  const probe=encodeField(1,CANDIDATE,'background-fixture-probe',env);
  if(decryptValue(probe[CANDIDATE+'_encrypted'],binding(1,CANDIDATE),env)!=='background-fixture-probe')throw Error('Background encryption unavailable');
}
function decryptField(row,field,env){
  const cipher=row[field+'_encrypted'];
  if(typeof cipher!=='string'||!cipher.startsWith('v2.'))throw Error('Invalid background identifier ciphertext');
  return validateId(decryptValue(cipher,binding(row.id,field),env));
}
function legacyIntegrity(row,field,env=process.env){
  const old=validateId(row[field]),cipher=row[field+'_encrypted'],marker=row[field+'_present'];
  if(marker!=null && (marker!==(old!==null)||marker!==(cipher!=null)))throw Error('Background identifier representations disagree');
  if(cipher!=null && decryptField(row,field,env)!==old)throw Error('Background identifier representations disagree');
  if(field===CANDIDATE){
    const index=row[field+'_blind_index'];
    if(marker!=null&&marker!==(index!=null))throw Error('Background identifier index presence disagrees');
    if(index!=null&&candidateIndex(old,env)!==index)throw Error('Background identifier index mismatch');
  }
  return old;
}
function strictValue(row,field,env=process.env){
  const marker=row[field+'_present'],cipher=row[field+'_encrypted'];
  if(!Object.hasOwn(row,field+'_encrypted')||!Object.hasOwn(row,field+'_present')||typeof marker!=='boolean'||marker!==(cipher!=null))throw Error('Background identifier coverage missing or inconsistent');
  const value=marker?decryptField(row,field,env):null;
  if(field===CANDIDATE){
    if(!Object.hasOwn(row,field+'_blind_index')||candidateIndex(value,env)!==row[field+'_blind_index'])throw Error('Background identifier index mismatch');
  }
  return value;
}
function lookupColumns(){
  return ['id','user_id',...(BACKGROUND_CHECK_STRICT_READ?[]:FIELDS),...STORAGE].join(', ');
}
async function insertBackgroundCheck(db,{userId,candidateId,invitationId},env=process.env){
  if(BACKGROUND_CHECK_STRICT_READ)requireExplicitBackgroundKeys(env);
  // Allocate the actual SERIAL id before generating AAD; the sequence retains
  // its existing semantics, including harmless gaps after failed inserts.
  const {rows:[allocated]}=await db.query("SELECT nextval(pg_get_serial_sequence('public.background_checks','id'))::integer AS id");
  const id=allocated?.id;
  const values=Object.fromEntries(FIELDS.map((field,i)=>[field,validateId([candidateId,invitationId,null][i])]));
  for(const field of FIELDS)Object.assign(values,encodeField(id,field,values[field],env));
  const keys=Object.keys(values);
  await db.query(`INSERT INTO background_checks(id,user_id,status,${keys.join(',')}) VALUES($1,$2,'invited',${keys.map((_,i)=>'$'+(i+3)).join(',')})`,[id,userId,...keys.map(k=>values[k])]);
}
async function completeBackgroundCheck(db,{candidateId,reportId,result,eventCreated},env=process.env){
  if(BACKGROUND_CHECK_STRICT_READ)requireExplicitBackgroundKeys(env);
  // Exact existing candidate lookup. NULL was never a match in SQL.
  const candidate=validateId(candidateId);
  if(candidate===null)return {rows:[]};
  const key=BACKGROUND_CHECK_STRICT_READ?candidateIndex(candidate,env):candidate;
  const column=BACKGROUND_CHECK_STRICT_READ?CANDIDATE+'_blind_index':CANDIDATE;
  const {rows:[row]}=await db.query(`SELECT ${lookupColumns()} FROM background_checks
    WHERE ${column}=$1 AND (last_report_event_created_at IS NULL OR last_report_event_created_at <= $2::timestamptz)
    FOR UPDATE`,[key,eventCreated]);
  if(!row)return {rows:[]};
  const inspect=BACKGROUND_CHECK_STRICT_READ?strictValue:legacyIntegrity;
  const prior=Object.fromEntries(FIELDS.map(field=>[field,inspect(row,field,env)]));
  if(prior[CANDIDATE]!==candidate)throw Error('Background identifier lookup mismatch');
  const report=validateId(reportId);
  const storage=encodeField(row.id,FIELDS[2],report,env);
  return db.query(`UPDATE background_checks
    SET checkr_report_id=$1, checkr_report_id_encrypted=$2, checkr_report_id_present=$3,
        status='complete', result=$4, completed_at=NOW(), expires_at=NOW()+INTERVAL '1 year',
        last_report_event_created_at=GREATEST(COALESCE(last_report_event_created_at,to_timestamp(0)),$6::timestamptz)
    WHERE id=$5 AND (last_report_event_created_at IS NULL OR last_report_event_created_at <= $6::timestamptz)
    RETURNING user_id`,[report,storage.checkr_report_id_encrypted,storage.checkr_report_id_present,result,row.id,eventCreated]);
}
module.exports={FIELDS,STORAGE,CANDIDATE,requireExplicitBackgroundKeys,binding,candidateIndex,encodeField,legacyIntegrity,strictValue,lookupColumns,preflightBackgroundIdentity,insertBackgroundCheck,completeBackgroundCheck};

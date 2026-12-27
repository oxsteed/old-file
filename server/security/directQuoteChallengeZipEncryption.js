'use strict';
// Challenge ZIP audit value only, not the current quote ZIP authorization
// factor. No environment flag can activate the staged writer or strict read.
const STAGE_DIRECT_QUOTE_CHALLENGE_ZIP=false;
const READ_DIRECT_QUOTE_CHALLENGE_ZIP=false;
const DIRECT_QUOTE_CHALLENGE_ZIP_CUTOVER_APPROVED=false;
if(READ_DIRECT_QUOTE_CHALLENGE_ZIP&&(!STAGE_DIRECT_QUOTE_CHALLENGE_ZIP||!DIRECT_QUOTE_CHALLENGE_ZIP_CUTOVER_APPROVED))
  throw new Error('direct_quote_challenge_zip_cutover_not_approved');
const ring=require('../utils/encryptionKeyring');
const AppError=require('../utils/appError');
const TABLE='direct_quote_lookup_challenges';
const VERSION=2,MAX_BYTES=80,MAX_ENVELOPE_BYTES=Math.ceil(MAX_BYTES/3)*4+512;
const MAX_ID=9223372036854775807n,ID=/^[1-9][0-9]{0,18}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SENTINEL='00000000-0000-0000-0000-000000000000';
const FIELDS='id,quote_request_id,challenge_token,code_hash,email_address,code_expires_at,verified_at,attempts,created_at,updated_at';
const LEGACY_FIELDS=FIELDS+',zip_code';
const EXACT_FIELDS=FIELDS.replace('id,quote_request_id,','id::text AS id,quote_request_id::text AS quote_request_id,');
function fail(code='direct_quote_challenge_zip_unavailable'){return new AppError('Quote verification unavailable',503,code);}
function assert(ok){if(!ok)throw fail();}
function exactId(value,allowZero=false){
  assert(typeof value==='string'||typeof value==='bigint'||(typeof value==='number'&&Number.isSafeInteger(value)));
  const id=String(value);if(allowZero&&id==='0')return id;
  assert(ID.test(id)&&BigInt(id)<=MAX_ID);return id;
}
function zip(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&[...value].length<=20);return value;}
function scopeValue(value,max){assert(typeof value==='string'&&value.length>0&&[...value].length<=max);return value;}
function context(row){
  return {purpose:'address',table:TABLE,column:'zip_code_encrypted',
    rowId:JSON.stringify([exactId(row.id),exactId(row.quote_request_id),scopeValue(row.challenge_token,120),scopeValue(row.code_hash,128)])};
}
function activeKey(env){
  const status=ring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
    &&status.activeKeyIds?.address&&!status.activeKeyIds.address.includes('bootstrap')
    &&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
  return status.activeKeyIds.address;
}
function canonical(segment,length,empty=false){
  assert(typeof segment==='string'&&segment.length<=MAX_ENVELOPE_BYTES&&(empty||segment.length>0));
  const bytes=Buffer.from(segment,'base64url');assert(bytes.toString('base64url')===segment&&(length===undefined||bytes.length===length));return bytes;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_BYTES);canonical(p[4],16);return p;
}
function seal(row,env=process.env){
  try{const active=activeKey(env),cipher=ring.encryptValue(zip(row.zip_code),context(row),env);
    assert(parts(cipher)[1]===active);return cipher;}catch{throw fail();}
}
function decrypt(row,env=process.env){
  try{activeKey(env);assert(Number(row.zip_code_encryption_version)===VERSION);parts(row.zip_code_encrypted);
    return zip(ring.decryptValue(row.zip_code_encrypted,context(row),env));}catch{throw fail();}
}
function sameIdentity(a,b){
  return exactId(a.id)===exactId(b.id)&&exactId(a.quote_request_id)===exactId(b.quote_request_id)
    &&a.challenge_token===b.challenge_token&&a.code_hash===b.code_hash;
}
function verifyRow(row,expected,env,active=false){
  assert(sameIdentity(row,expected)&&row.zip_code===expected.zip_code&&decrypt(row,env)===expected.zip_code);
  if(active)assert(parts(row.zip_code_encrypted)[1]===activeKey(env));
}
const SHADOW=`CASE WHEN octet_length(zip_code_encrypted)<=${MAX_ENVELOPE_BYTES} THEN zip_code_encrypted END AS zip_code_encrypted,zip_code_encryption_version`;
function projection(read=READ_DIRECT_QUOTE_CHALLENGE_ZIP){
  return read?EXACT_FIELDS+','+SHADOW:LEGACY_FIELDS;
}
async function insertChallenge(client,values,{stage=STAGE_DIRECT_QUOTE_CHALLENGE_ZIP,env=process.env}={}){
  if(!stage)return client.query(`INSERT INTO direct_quote_lookup_challenges
    (quote_request_id, challenge_token, code_hash, zip_code, email_address, code_expires_at)
    VALUES ($1, $2, $3, $4, $5, $6)
    RETURNING ${LEGACY_FIELDS}`,values);
  try{
    activeKey(env);
    const {rows:[allocation]}=await client.query("SELECT nextval(pg_get_serial_sequence('direct_quote_lookup_challenges','id'))::text AS id");
    const row={id:exactId(allocation?.id),quote_request_id:exactId(values[0]),challenge_token:values[1],code_hash:values[2],zip_code:values[3]};
    const cipher=seal(row,env);
    const result=await client.query(`INSERT INTO direct_quote_lookup_challenges
      (quote_request_id,challenge_token,code_hash,zip_code,email_address,code_expires_at,id,zip_code_encrypted,zip_code_encryption_version)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,2)
      RETURNING ${EXACT_FIELDS},zip_code,zip_code_encrypted,zip_code_encryption_version`,[...values,row.id,cipher]);
    assert(result.rows.length===1);verifyRow(result.rows[0],row,env,true);
    const output={...result.rows[0]};delete output.zip_code_encrypted;delete output.zip_code_encryption_version;
    return {...result,rows:[output]};
  }catch{throw fail();}
}
// Called only AFTER the controller's exact current-quote ZIP check and
// token->quote association. Challenge ZIP was not an authorization operand:
// authenticate its own stored audit value, but do not compare it against a
// later-edited quote ZIP or change expiry/attempt/code rules.
function authenticateChallengeZip(row,{read=READ_DIRECT_QUOTE_CHALLENGE_ZIP,stage=STAGE_DIRECT_QUOTE_CHALLENGE_ZIP,env=process.env}={}){
  if(!read)return;
  assert(stage);
  decrypt(row,env);
}
async function ownerRun({db,transaction,afterId='0',limit=50,mode='backfill',env=process.env}){
  const cursor=exactId(afterId,true);assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&['backfill','verify','rotate'].includes(mode));
  const active=activeKey(env);
  const {rows:[zero]}=await db.query('SELECT count(*)::text AS blocked FROM direct_quote_lookup_challenges WHERE id<=0');
  assert(typeof zero?.blocked==='string'&&/^\d+$/.test(zero.blocked));
  const {rows}=await db.query(`SELECT id::text AS id,quote_request_id::text AS quote_request_id FROM direct_quote_lookup_challenges
    WHERE id>$1${mode==='backfill'?' AND zip_code_encryption_version IS NULL':''} ORDER BY id LIMIT $2`,[cursor,limit]);
  const report={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    erasedBlocked:0,nonpositiveIdBlocked:zero.blocked,nextAfterId:cursor,activeKeyId:active};
  for(const candidate of rows){
    const id=exactId(candidate.id),parentId=exactId(candidate.quote_request_id);report.nextAfterId=id;
    try{
      const outcome=await transaction(db,async client=>{
        const {rows:[parent]}=await client.query('SELECT id::text AS id,user_id FROM quote_requests WHERE id=$1 FOR SHARE',[parentId]);
        if(!parent)return 'skipped';assert(exactId(parent.id)===parentId);
        // Ownerless quotes can be legitimate guests or formerly erased users.
        // Do not sweep historical ambiguous ownership before policy review.
        if(parent.user_id==null)return 'erasedBlocked';
        assert(typeof parent.user_id==='string'&&UUID.test(parent.user_id));
        const user=parent.user_id.toLowerCase();if(user===SENTINEL)return 'erasedBlocked';
        const {rows:[known]}=await client.query('SELECT id,pseudonymized_at FROM users WHERE id=$1 FOR SHARE',[user]);
        if(!known||known.pseudonymized_at!=null)return 'erasedBlocked';
        assert(known.id.toLowerCase()===user);
        const {rows:[row]}=await client.query(`SELECT id::text AS id,quote_request_id::text AS quote_request_id,
          challenge_token,code_hash,zip_code,${SHADOW},verified_at,attempts,code_expires_at,created_at,updated_at
          FROM direct_quote_lookup_challenges WHERE id=$1 AND quote_request_id=$2 ${mode==='verify'?'FOR SHARE':'FOR UPDATE'}`,[id,parentId]);
        if(!row)return 'skipped';assert(exactId(row.id)===id&&exactId(row.quote_request_id)===parentId);
        zip(row.zip_code);
        if(mode==='backfill'){
          if(row.zip_code_encryption_version!=null)return 'skipped';assert(row.zip_code_encrypted===null);
        }else{
          if(row.zip_code_encrypted===null&&row.zip_code_encryption_version===null)return 'missing';
          assert(decrypt(row,env)===row.zip_code);
          const current=parts(row.zip_code_encrypted)[1]===active;
          if(mode==='verify')return current?'verified':'activeKeyMismatch';
          if(current)return 'skipped';
        }
        const cipher=seal(row,env);
        const {rows:written}=await client.query(`UPDATE direct_quote_lookup_challenges SET zip_code_encrypted=$6,zip_code_encryption_version=2
          WHERE id=$1 AND quote_request_id=$2 AND challenge_token=$3 AND code_hash=$4 AND zip_code=$5
            AND zip_code_encrypted IS NOT DISTINCT FROM $7::text AND zip_code_encryption_version IS NOT DISTINCT FROM $8::smallint
          RETURNING id::text AS id,quote_request_id::text AS quote_request_id,challenge_token,code_hash,zip_code,
            zip_code_encrypted,zip_code_encryption_version,verified_at,attempts,code_expires_at,created_at,updated_at`,
          [id,parentId,row.challenge_token,row.code_hash,row.zip_code,cipher,row.zip_code_encrypted,row.zip_code_encryption_version]);
        assert(written.length===1);verifyRow(written[0],row,env,true);
        for(const c of ['verified_at','attempts','code_expires_at','created_at','updated_at'])assert(String(written[0][c])===String(row[c]));
        return mode==='backfill'?'staged':'rotated';
      },'direct_quote_challenge_zip_'+mode);
      report[outcome]++;
    }catch{report.failed++;}
  }
  return report;
}
async function ownerBatch(options){
  if(!STAGE_DIRECT_QUOTE_CHALLENGE_ZIP)throw fail('direct_quote_challenge_zip_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_DIRECT_QUOTE_CHALLENGE_ZIP,READ_DIRECT_QUOTE_CHALLENGE_ZIP,DIRECT_QUOTE_CHALLENGE_ZIP_CUTOVER_APPROVED,
  projection,insertChallenge,authenticateChallengeZip,seal,decrypt,ownerRun,ownerBatch};

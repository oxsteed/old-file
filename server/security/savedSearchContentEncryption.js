'use strict';
// All gates are source-hard-OFF. Legacy exact name uniqueness remains plaintext
// until separately reviewed exact per-user matching and cutover proof.
const STAGE_SAVED_SEARCHES=false;
const READ_SAVED_SEARCHES=false;
const SAVED_SEARCH_CUTOVER_APPROVED=false;
if(READ_SAVED_SEARCHES&&(!STAGE_SAVED_SEARCHES||!SAVED_SEARCH_CUTOVER_APPROVED))
  throw new Error('saved_search_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const VERSION=2;
const CONTEXT=['id','user_id'];
const FIELDS=['name','query'];

function failure(code='saved_search_encryption_unavailable'){return new AppError('Saved search content is unavailable',503,code);}
function assert(ok,code){if(!ok)throw failure(code);}
function sameId(a,b){return typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();}
function body(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES);return value;}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row,field){
  assert(FIELDS.includes(field)&&CONTEXT.every(k=>typeof row?.[k]==='string'&&UUID.test(row[k])));
  return {purpose:'messaging',table:'saved_search_content_envelopes',column:field+'_encrypted',
    rowId:JSON.stringify(CONTEXT.map(k=>row[k].toLowerCase()))};
}
function canonical(segment,length,allowEmpty=false){
  assert(typeof segment==='string'&&segment.length<=MAX_ENVELOPE_BYTES&&(allowEmpty||segment.length>0));
  const b=Buffer.from(segment,'base64url');
  assert(b.toString('base64url')===segment&&(length===undefined||b.length===length));
  return b;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_BODY_BYTES);canonical(p[4],16);
  return p;
}
function seal(row,field,env=process.env){
  keyId(env);
  const value=keyring.encryptValue(body(row[field]),context(row,field),env);
  parts(value);return value;
}
function decrypt(row,field,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);parts(row[field+'_encrypted']);
  try{return body(keyring.decryptValue(row[field+'_encrypted'],context(row,field),env));}catch{throw failure();}
}

const INSERT=`INSERT INTO msg_saved_searches (user_id, name, query, filters)
       VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (user_id, name) DO UPDATE
         SET query = EXCLUDED.query, filters = EXCLUDED.filters, updated_at = NOW()
       RETURNING id, name, query, filters, created_at`;
function dto(row){return {id:row.id,name:row.name,query:row.query,filters:row.filters,created_at:row.created_at};}
function projection(strict=READ_SAVED_SEARCHES){
  if(!strict)return 'id, name, query, filters, created_at';
  return `s.id,s.user_id,s.filters,s.created_at,
    (SELECT e.name_encrypted FROM saved_search_content_envelopes e WHERE e.saved_search_id=s.id) AS name_encrypted,
    (SELECT e.query_encrypted FROM saved_search_content_envelopes e WHERE e.saved_search_id=s.id) AS query_encrypted,
    (SELECT e.encryption_version FROM saved_search_content_envelopes e WHERE e.saved_search_id=s.id) AS encryption_version`;
}
function present(row,userId,strict=READ_SAVED_SEARCHES,env=process.env){
  if(!strict)return row;
  assert(row&&sameId(row.user_id,userId));
  return dto({...row,name:decrypt(row,'name',env),query:decrypt(row,'query',env)});
}
function verify(row,shadow,env,active=false){
  assert(shadow&&sameId(shadow.saved_search_id,row.id));
  for(const field of FIELDS){
    assert(decrypt({...row,...shadow},field,env)===row[field]);
    if(active)assert(parts(shadow[field+'_encrypted'])[1]===keyId(env));
  }
}
async function writeShadow(client,row,env){
  const name=seal(row,'name',env),query=seal(row,'query',env);
  const {rows}=await client.query(`INSERT INTO saved_search_content_envelopes
      (saved_search_id,name_encrypted,query_encrypted,encryption_version) VALUES($1,$2,$3,$4)
      RETURNING saved_search_id,name_encrypted,query_encrypted,encryption_version`,[row.id,name,query,VERSION]);
  assert(rows.length===1);verify(row,rows[0],env,true);
}
async function upsert(db,values,{stage=STAGE_SAVED_SEARCHES,env=process.env,transaction=require('../utils/transaction').withTransaction}={}){
  if(!stage)return db.query(INSERT,values);
  body(values[1]);body(values[2]);keyId(env);
  return transaction(db,async client=>{
    try{
      const result=await client.query(INSERT+', user_id',values);
      const row=result.rows[0];
      assert(result.rows.length===1&&sameId(row.user_id,values[0])
        &&row.name===values[1]&&row.query===values[2]);
      // Conflict UPDATE invalidates the old shadow under the same row lock.
      await writeShadow(client,row,env);
      return {...result,rows:[dto(row)]};
    }catch{throw failure();}
  },'upsert_saved_search_encrypted');
}
async function readList(db,userId,{strict=READ_SAVED_SEARCHES,env=process.env}={}){
  const {rows}=await db.query(`SELECT ${projection(strict)}
       FROM msg_saved_searches${strict?' s':''}
       WHERE user_id = $1
       ORDER BY created_at DESC`,[userId]);
  return rows.map(row=>present(row,userId,strict,env));
}
async function ownerRun({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM saved_search_content_envelopes e WHERE e.saved_search_id=s.id)':'';
  const {rows}=await db.query(`SELECT s.id FROM msg_saved_searches s WHERE ($1::uuid IS NULL OR s.id>$1)${filter}
      ORDER BY s.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    erasedBlocked:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const outcome=await transaction(db,async client=>{
        const {rows:[identity]}=await client.query(`SELECT s.id,s.user_id,u.pseudonymized_at
          FROM msg_saved_searches s JOIN users u ON u.id=s.user_id WHERE s.id=$1 FOR UPDATE OF s`,[id]);
        if(!identity)return 'skipped';
        assert(sameId(identity.id,id));
        // No new retention policy: unresolved historical subject erasure
        // blocks proof and does not stage/read old search terms.
        if(identity.pseudonymized_at!=null)return 'erasedBlocked';
        const {rows:[raw]}=await client.query('SELECT name,query FROM msg_saved_searches WHERE id=$1 AND user_id=$2',[id,identity.user_id]);
        assert(raw);const row={...identity,...raw};
        const {rows:[shadow]}=await client.query('SELECT saved_search_id,name_encrypted,query_encrypted,encryption_version FROM saved_search_content_envelopes WHERE saved_search_id=$1',[id]);
        if(mode==='backfill'){
          if(shadow)return 'skipped';
          await writeShadow(client,row,env);return 'staged';
        }
        if(!shadow)return 'missing';
        verify(row,shadow,env);
        if(FIELDS.every(f=>parts(shadow[f+'_encrypted'])[1]===activeKeyId))return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';
        const {rows:updated}=await client.query(`UPDATE saved_search_content_envelopes
          SET name_encrypted=$2,query_encrypted=$3,updated_at=NOW()
          WHERE saved_search_id=$1 AND encryption_version=2 AND name_encrypted=$4 AND query_encrypted=$5
          RETURNING saved_search_id,name_encrypted,query_encrypted,encryption_version`,
          [id,seal(row,'name',env),seal(row,'query',env),shadow.name_encrypted,shadow.query_encrypted]);
        assert(updated.length===1);verify(row,updated[0],env,true);return 'rotated';
      },'saved_search_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){
  assert(STAGE_SAVED_SEARCHES,'saved_search_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_SAVED_SEARCHES,READ_SAVED_SEARCHES,SAVED_SEARCH_CUTOVER_APPROVED,seal,decrypt,present,projection,upsert,readList,ownerRun,ownerBatch};

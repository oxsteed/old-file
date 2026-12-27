'use strict';
// Only standalone (email-only) queue snapshots. Linked notification
// bodies and external provider copies remain separate activation blockers.
const STAGE_EMAIL_DIGEST_SNAPSHOTS=false;
const READ_EMAIL_DIGEST_SNAPSHOTS=false;
const EMAIL_DIGEST_SNAPSHOT_CUTOVER_APPROVED=false;
if(READ_EMAIL_DIGEST_SNAPSHOTS&&(!STAGE_EMAIL_DIGEST_SNAPSHOTS||!EMAIL_DIGEST_SNAPSHOT_CUTOVER_APPROVED))
  throw new Error('email_digest_snapshot_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const notificationEncryption=require('./newMessageNotificationEncryption');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS=['title','body'],VERSION=2;
const MAX_VALUE_BYTES=256*1024,MAX_ENVELOPE_BYTES=Math.ceil(MAX_VALUE_BYTES/3)*4+512;
function failure(){return new AppError('Email digest snapshot is unavailable',503,'email_digest_snapshot_unavailable');}
function assert(ok){if(!ok)throw failure();}
function id(value){
  assert(typeof value==='string'||typeof value==='bigint'||(typeof value==='number'&&Number.isSafeInteger(value)));
  const s=String(value);assert(/^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n);return s;
}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row,field){
  assert(FIELDS.includes(field)&&row.notification_id===null&&typeof row.user_id==='string'&&UUID.test(row.user_id));
  assert((row.notification_type===null||typeof row.notification_type==='string')&&typeof row.delivery_key==='string'
    &&row.delivery_key.length>0&&Buffer.byteLength(row.delivery_key,'utf8')<=4096
    &&Buffer.byteLength(row.notification_type||'','utf8')<=4096);
  return {purpose:'messaging',table:'email_digest_snapshot_envelopes',column:field+'_encrypted',
    rowId:JSON.stringify([id(row.id),row.user_id.toLowerCase(),row.notification_type,row.delivery_key])};
}
function serialize(value,field){
  assert(typeof value==='string'||(field==='body'&&value===null));
  const encoded=JSON.stringify(value);
  assert(Buffer.byteLength(encoded,'utf8')<=MAX_VALUE_BYTES);return encoded;
}
function canonical(value,len){
  assert(typeof value==='string'&&value.length>0&&value.length<=MAX_ENVELOPE_BYTES);
  const decoded=Buffer.from(value,'base64url');assert(decoded.toString('base64url')===value&&(len===undefined||decoded.length===len));return decoded;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3]).length<=MAX_VALUE_BYTES);canonical(p[4],16);return p;
}
function seal(row,env=process.env){
  keyId(env);
  return Object.fromEntries(FIELDS.map(field=>{
    const encrypted=keyring.encryptValue(serialize(row[field],field),context(row,field),env);
    assert(parts(encrypted)[1]===keyId(env));return [field+'_encrypted',encrypted];
  }));
}
function decrypt(row,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);
  return Object.fromEntries(FIELDS.map(field=>{
    try{
      const encrypted=row[field+'_encrypted'];parts(encrypted);
      const raw=keyring.decryptValue(encrypted,context(row,field),env);
      const value=JSON.parse(raw);assert(serialize(value,field)===raw);
      return [field,value];
    }catch{throw failure();}
  }));
}
function parity(row,shadow,env){
  const result=decrypt({...row,...shadow},env);return FIELDS.every(k=>result[k]===row[k]);
}
function active(shadow,env){return FIELDS.every(k=>parts(shadow[k+'_encrypted'])[1]===keyId(env));}
const legacyInsert=`INSERT INTO email_digest_queue
           (user_id, notification_id, digest_type, notification_type, title, body, delivery_key)
         VALUES ($1, NULL, $2, $3, $4, $5, $6)
         ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING`;
async function insertSnapshot(client,values,{stage=STAGE_EMAIL_DIGEST_SNAPSHOTS,env=process.env}={}){
  if(!stage)return client.query(legacyInsert,values);
  const {rows:[identity]}=await client.query("SELECT nextval(pg_get_serial_sequence('email_digest_queue','id'))::text AS id");
  const row={id:id(identity?.id),user_id:values[0],notification_id:null,notification_type:values[2]??null,title:values[3],body:values[4],delivery_key:values[5]};
  const shadow=seal(row,env);assert(parity(row,{...shadow,encryption_version:VERSION},env));
  const {rows:[outcome]}=await client.query(`WITH candidate AS MATERIALIZED (
      SELECT u.id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL FOR SHARE OF u
    ), inserted AS (
      INSERT INTO email_digest_queue(id,user_id,notification_id,digest_type,notification_type,title,body,delivery_key)
      SELECT $7,id,NULL,$2,$3,$4,$5,$6 FROM candidate
      ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING RETURNING id
    ), shadow AS (
      INSERT INTO email_digest_snapshot_envelopes(queue_id,title_encrypted,body_encrypted,encryption_version)
      SELECT id,$8,$9,2 FROM inserted RETURNING queue_id
    ) SELECT EXISTS(SELECT 1 FROM candidate) AS eligible,(SELECT queue_id::text FROM shadow) AS inserted_id`,
  [...values,row.id,shadow.title_encrypted,shadow.body_encrypted]);
  assert(outcome?.eligible===true);
  if(outcome.inserted_id!==null){assert(id(outcome.inserted_id)===row.id);return {rowCount:1};}
  // Idempotent original snapshot remains immutable. Check exact same
  // standalone recipient/type only; never load prior title/body or
  // adopt another recipient's global delivery key.
  const {rows:[existing]}=await client.query(`SELECT id FROM email_digest_queue
    WHERE delivery_key=$1 AND user_id=$2 AND notification_id IS NULL
      AND notification_type IS NOT DISTINCT FROM $3`,[row.delivery_key,row.user_id,row.notification_type]);
  assert(existing);return {rowCount:0};
}
function contentProjection(strict=READ_EMAIL_DIGEST_SNAPSHOTS){
  const linkedStrict=notificationEncryption.READ_NEW_MESSAGE_NOTIFICATIONS;
  if(!strict&&!linkedStrict)return `CASE WHEN edq.notification_id IS NULL THEN edq.title ELSE n.title END AS title,
             CASE WHEN edq.notification_id IS NULL THEN edq.body ELSE n.body END AS body`;
  const linkedTitle=linkedStrict?"CASE WHEN n.type<>'new_message' THEN n.title END":'n.title';
  const linkedBody=linkedStrict?"CASE WHEN n.type<>'new_message' THEN n.body END":'n.body';
  return `CASE WHEN edq.notification_id IS NULL THEN ${strict?'NULL':'edq.title'} ELSE ${linkedTitle} END AS title,
      CASE WHEN edq.notification_id IS NULL THEN ${strict?'NULL':'edq.body'} ELSE ${linkedBody} END AS body,
      edq.notification_id${strict?`,edq.user_id,edq.notification_type,edq.delivery_key,
      (SELECT e.title_encrypted FROM email_digest_snapshot_envelopes e WHERE e.queue_id=edq.id) AS _digest_title_encrypted,
      (SELECT e.body_encrypted FROM email_digest_snapshot_envelopes e WHERE e.queue_id=edq.id) AS _digest_body_encrypted,
      (SELECT e.encryption_version FROM email_digest_snapshot_envelopes e WHERE e.queue_id=edq.id) AS _digest_version`:''}
      ${linkedStrict?', '+notificationEncryption.metadataProjection('n'):''}`;
}
function present(row,userId,strict=READ_EMAIL_DIGEST_SNAPSHOTS,env=process.env){
  if(!strict)return row;
  assert(typeof row.user_id==='string'&&typeof userId==='string'&&row.user_id.toLowerCase()===userId.toLowerCase());
  const {notification_id,user_id,notification_type,delivery_key,_digest_title_encrypted,_digest_body_encrypted,_digest_version,...visible}=row;
  if(notification_id!==null){
    // Linked content belongs to the separately authorized notification
    // reader; no fallback to queue body or unrelated encrypted row.
    assert(notification_id!==undefined&&_digest_title_encrypted===null&&_digest_body_encrypted===null&&_digest_version===null);
    return visible;
  }
  assert(row.title===null&&row.body===null);
  return {...visible,...decrypt({...row,title_encrypted:_digest_title_encrypted,body_encrypted:_digest_body_encrypted,encryption_version:_digest_version},env)};
}
async function ownerRun({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert(afterId===null||id(afterId));assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&['backfill','verify','rotate','redact-erased'].includes(mode));
  const activeKeyId=keyId(env);
  const {rows}=await db.query(`SELECT q.id FROM email_digest_queue q WHERE q.notification_id IS NULL AND ($1::bigint IS NULL OR q.id>$1)
      ${mode==='backfill'?'AND NOT EXISTS(SELECT 1 FROM email_digest_snapshot_envelopes e WHERE e.queue_id=q.id)':''}
      ORDER BY q.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,erasedRedacted:0,erasedBlocked:0,ambiguousErasure:0,redacted:0,nextAfterId:afterId,activeKeyId};
  for(const candidate of rows){
    const rowId=id(candidate.id);result.nextAfterId=rowId;
    try{
      const outcome=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(`SELECT q.id,q.user_id,q.notification_id,q.notification_type,q.delivery_key,
          (q.title='[erased]' AND q.body IS NULL) AS erased_marker,
          EXISTS(SELECT 1 FROM email_digest_snapshot_envelopes e WHERE e.queue_id=q.id) AS has_shadow,
          u.pseudonymized_at,u.deleted_at
          FROM email_digest_queue q JOIN users u ON u.id=q.user_id
          WHERE q.id=$1 AND q.notification_id IS NULL FOR UPDATE OF q`,[rowId]);
        if(!row)return 'skipped';assert(id(row.id)===rowId);context(row,'title');
        if(row.pseudonymized_at!=null){
          if(row.deleted_at==null)return 'ambiguousErasure';
          if(row.erased_marker===true&&row.has_shadow===false)return 'erasedRedacted';
          if(mode!=='redact-erased')return 'erasedBlocked';
          const {rows:changed}=await client.query(`UPDATE email_digest_queue q SET title='[erased]',body=NULL
             WHERE q.id=$1 AND q.user_id=$2 AND q.notification_id IS NULL
              AND EXISTS(SELECT 1 FROM users u WHERE u.id=q.user_id AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL)
             RETURNING q.id`,[rowId,row.user_id]);
          assert(changed.length===1&&id(changed[0].id)===rowId);return 'redacted';
        }
        if(mode==='redact-erased')return 'skipped';
        const {rows:[original]}=await client.query(`SELECT title,body FROM email_digest_queue WHERE id=$1 AND user_id=$2 AND notification_id IS NULL
          AND notification_type IS NOT DISTINCT FROM $3 AND delivery_key=$4`,[rowId,row.user_id,row.notification_type,row.delivery_key]);
        assert(original);Object.assign(row,original);
        const {rows:[shadow]}=await client.query('SELECT queue_id,title_encrypted,body_encrypted,encryption_version FROM email_digest_snapshot_envelopes WHERE queue_id=$1',[rowId]);
        if(mode==='backfill'){
          if(shadow)return 'skipped';
          const encrypted=seal(row,env);
          const {rows:[saved]}=await client.query(`INSERT INTO email_digest_snapshot_envelopes(queue_id,title_encrypted,body_encrypted,encryption_version)
             VALUES($1,$2,$3,2) RETURNING queue_id,title_encrypted,body_encrypted,encryption_version`,[rowId,encrypted.title_encrypted,encrypted.body_encrypted]);
          assert(saved&&id(saved.queue_id)===rowId&&parity(row,saved,env)&&active(saved,env));return 'staged';
        }
        if(!shadow)return 'missing';assert(id(shadow.queue_id)===rowId&&parity(row,shadow,env));
        if(active(shadow,env))return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';
        const encrypted=seal(row,env);
        const {rows:[saved]}=await client.query(`UPDATE email_digest_snapshot_envelopes SET title_encrypted=$2,body_encrypted=$3,updated_at=NOW()
          WHERE queue_id=$1 AND encryption_version=2 AND title_encrypted=$4 AND body_encrypted=$5
          RETURNING queue_id,title_encrypted,body_encrypted,encryption_version`,[rowId,encrypted.title_encrypted,encrypted.body_encrypted,shadow.title_encrypted,shadow.body_encrypted]);
        assert(saved&&id(saved.queue_id)===rowId&&parity(row,saved,env)&&active(saved,env));return 'rotated';
      },'email_digest_snapshot_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){assert(STAGE_EMAIL_DIGEST_SNAPSHOTS);return ownerRun(options);}
module.exports={STAGE_EMAIL_DIGEST_SNAPSHOTS,READ_EMAIL_DIGEST_SNAPSHOTS,EMAIL_DIGEST_SNAPSHOT_CUTOVER_APPROVED,MAX_VALUE_BYTES,
  insertSnapshot,contentProjection,present,seal,decrypt,ownerRun,ownerBatch};

'use strict';

// Staged storage only. Downstream notification/digest/provider copies and
// owner proof must be completed before strict activation.
const STAGE_MESSAGE_NOTIFICATION_OUTBOX=false;
const READ_MESSAGE_NOTIFICATION_OUTBOX=false;
const MESSAGE_NOTIFICATION_OUTBOX_CUTOVER_APPROVED=false;
if(READ_MESSAGE_NOTIFICATION_OUTBOX&&(!STAGE_MESSAGE_NOTIFICATION_OUTBOX||!MESSAGE_NOTIFICATION_OUTBOX_CUTOVER_APPROVED))
  throw new Error('message_notification_outbox_cutover_not_approved');

const ownerGates=require('./messageOwnerMaintenanceGates');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEYS=['body','senderName'];
const VERSION=2;
const MAX_VALUE_BYTES=64*1024,MAX_ENVELOPE_BYTES=Math.ceil(MAX_VALUE_BYTES/3)*4+512;
function failure(){return new AppError('Message notification snapshot is unavailable',503,'message_notification_snapshot_unavailable');}
function assert(ok){if(!ok)throw failure();}
function id(value){
  assert(typeof value==='string'||typeof value==='bigint'||(typeof value==='number'&&Number.isSafeInteger(value)));
  const s=String(value);
  assert(/^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n);
  return s;
}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row,path){
  assert(KEYS.includes(path)&&['message_id','conversation_id','recipient_id'].every(k=>typeof row?.[k]==='string'&&UUID.test(row[k])));
  return {purpose:'messaging',table:'message_notification_outbox_envelopes',column:'payload_encrypted.'+path,
    rowId:JSON.stringify([id(row.id),row.message_id.toLowerCase(),row.conversation_id.toLowerCase(),row.recipient_id.toLowerCase()])};
}
function object(value){
  let result;
  try{result=typeof value==='string'?JSON.parse(value):value;}catch{throw failure();}
  assert(result&&typeof result==='object'&&!Array.isArray(result));return result;
}
function snapshot(payload,key){
  if(!Object.hasOwn(payload,key))return {present:false};
  const value=payload[key];assert(value===null||typeof value==='string');
  const entry={present:true,value};
  assert(Buffer.byteLength(JSON.stringify(entry),'utf8')<=MAX_VALUE_BYTES);
  return entry;
}
function canonical(value,len,allowEmpty=false){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES&&(allowEmpty||value.length>0));
  const decoded=Buffer.from(value,'base64url');assert(decoded.toString('base64url')===value&&(len===undefined||decoded.length===len));
  return decoded;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_VALUE_BYTES);canonical(p[4],16);return p;
}
function seal(row,env=process.env){
  keyId(env); const payload=object(row.payload);
  return Object.fromEntries(KEYS.map(key=>{
    const encrypted=keyring.encryptValue(JSON.stringify(snapshot(payload,key)),context(row,key),env);
    assert(parts(encrypted)[1]===keyId(env));return [key,encrypted];
  }));
}
function decrypt(row,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);
  const encrypted=object(row.payload_encrypted);assert(Object.keys(encrypted).length===KEYS.length&&KEYS.every(k=>Object.hasOwn(encrypted,k)));
  const values={};
  for(const key of KEYS){
    try{
      parts(encrypted[key]);
      const raw=keyring.decryptValue(encrypted[key],context(row,key),env);
      assert(typeof raw==='string'&&Buffer.byteLength(raw,'utf8')<=MAX_VALUE_BYTES);
      const parsed=object(raw);
      assert(parsed.present===true||parsed.present===false);
      if(parsed.present){assert(Object.keys(parsed).length===2&&Object.hasOwn(parsed,'value')&&(parsed.value===null||typeof parsed.value==='string'));values[key]=parsed.value;}
      else assert(Object.keys(parsed).length===1);
      assert(JSON.stringify(snapshot(values,key))===raw);
    }catch{throw failure();}
  }
  return values;
}
function exactParity(row,encrypted,env){
  const actual=decrypt({...row,...encrypted},env),expected=object(row.payload);
  return KEYS.every(k=>JSON.stringify(snapshot(expected,k))===JSON.stringify(snapshot(actual,k)));
}
function active(encrypted,env){return KEYS.every(k=>parts(encrypted[k])[1]===keyId(env));}
function payloadProjection(strict=READ_MESSAGE_NOTIFICATION_OUTBOX){
  if(!strict)return 'outbox.payload';
  return `(outbox.payload-'body'-'senderName') AS payload,
    (SELECT e.payload_encrypted FROM message_notification_outbox_envelopes e WHERE e.outbox_id=outbox.id) AS payload_encrypted,
    (SELECT e.encryption_version FROM message_notification_outbox_envelopes e WHERE e.outbox_id=outbox.id) AS encryption_version`;
}
function present(row,current,strict=READ_MESSAGE_NOTIFICATION_OUTBOX,env=process.env){
  if(!strict)return current.payload;
  const visible=object(current.payload);
  assert(KEYS.every(k=>!Object.hasOwn(visible,k)));
  return {...visible,...decrypt({...row,payload_encrypted:current.payload_encrypted,encryption_version:current.encryption_version},env)};
}
async function insertIntent(client,values,{stage=STAGE_MESSAGE_NOTIFICATION_OUTBOX,env=process.env}={}){
  // Resolve the runtime ACL only on the actual notification writer path.
  // Owner-only backfill/proof import must not initialize the application DB
  // pool through chatThreadAccess. Keep the exact existing SQL predicate.
  const {eligibleRecipientSql}=require('../services/messageNotificationAccess');
  if(!stage)return client.query(`INSERT INTO message_notification_outbox
       (message_id, conversation_id, recipient_id, payload, next_attempt_at)
     SELECT $1, $2, $3, $4::jsonb, NOW() + ($5::integer * INTERVAL '1 minute')
      WHERE ${eligibleRecipientSql('$1','$2','$3','$6',{lockSubject:true})}
     ON CONFLICT (message_id, recipient_id) DO NOTHING`,values);
  // Reserve immutable BIGSERIAL id before encryption. No new row is
  // written until the atomic data-modifying CTE inserts both original
  // and verified per-key envelopes; duplicate/muted/denied intents
  // create neither row nor sidecar. Works on Pool or caller transaction.
  const {rows:[identity]}=await client.query("SELECT nextval(pg_get_serial_sequence('message_notification_outbox','id'))::text AS id");
  const row={id:id(identity?.id),message_id:values[0],conversation_id:values[1],recipient_id:values[2],payload:values[3]};
  const payload_encrypted=seal(row,env);
  assert(exactParity(row,{payload_encrypted,encryption_version:VERSION},env));
  return client.query(
    `WITH inserted AS (
       INSERT INTO message_notification_outbox(id,message_id,conversation_id,recipient_id,payload,next_attempt_at)
       SELECT $7,$1,$2,$3,$4::jsonb,NOW()+($5::integer*INTERVAL '1 minute')
       WHERE ${eligibleRecipientSql('$1','$2','$3','$6',{lockSubject:true})}
       ON CONFLICT (message_id,recipient_id) DO NOTHING RETURNING id
     ) INSERT INTO message_notification_outbox_envelopes(outbox_id,payload_encrypted,encryption_version)
       SELECT id,$8::jsonb,2 FROM inserted`,[...values,row.id,JSON.stringify(payload_encrypted)]);
}
async function eraseForUser(client,userId){
  // Same exact proof and mutation as rollback-safe migration trigger.
  return client.query(`UPDATE message_notification_outbox o
    SET payload=o.payload-'body'-'senderName',
        status=CASE WHEN o.status IN ('pending','sending') THEN 'sent' ELSE o.status END,
        sent_at=CASE WHEN o.status IN ('pending','sending') THEN COALESCE(o.sent_at,NOW()) ELSE o.sent_at END,
        locked_at=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.locked_at END,
        lease_token=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.lease_token END,
        updated_at=NOW()
    WHERE EXISTS(SELECT 1 FROM users u WHERE u.id=$1 AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL)
      AND (o.recipient_id=$1 OR EXISTS(SELECT 1 FROM messages m WHERE m.id=o.message_id AND m.conversation_id=o.conversation_id AND m.sender_id=$1))`,[userId]);
}
async function ownerRunCore({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert(afterId===null||id(afterId));assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&['backfill','verify','rotate','redact-erased'].includes(mode));
  const activeKeyId=keyId(env);
  const {rows}=await db.query(
    `SELECT o.id FROM message_notification_outbox o WHERE ($1::bigint IS NULL OR o.id>$1)
      ${mode==='backfill'?'AND NOT EXISTS(SELECT 1 FROM message_notification_outbox_envelopes e WHERE e.outbox_id=o.id)':''}
      ORDER BY o.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,erasedRedacted:0,erasedBlocked:0,ambiguousErasure:0,redacted:0,nextAfterId:afterId,activeKeyId};
  for(const item of rows){
    const rowId=id(item.id);result.nextAfterId=rowId;
    try{
      const outcome=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(
          `SELECT o.id,o.message_id,o.conversation_id,o.recipient_id,o.status,
                  (o.payload?'body' OR o.payload?'senderName') AS has_snapshot,
                  EXISTS(SELECT 1 FROM message_notification_outbox_envelopes e WHERE e.outbox_id=o.id) AS has_shadow,
                  s.pseudonymized_at AS sender_pseudo,s.deleted_at AS sender_deleted,
                  r.pseudonymized_at AS recipient_pseudo,r.deleted_at AS recipient_deleted
             FROM message_notification_outbox o JOIN messages m ON m.id=o.message_id AND m.conversation_id=o.conversation_id
             JOIN users s ON s.id=m.sender_id JOIN users r ON r.id=o.recipient_id
             WHERE o.id=$1 FOR UPDATE OF o`,[rowId]);
        if(!row){
          const {rows:exist}=await client.query('SELECT id FROM message_notification_outbox WHERE id=$1',[rowId]);
          return exist.length?'failed':'skipped';
        }
        assert(id(row.id)===rowId);context(row,'body');
        const erased=(row.sender_pseudo!=null&&row.sender_deleted!=null)||(row.recipient_pseudo!=null&&row.recipient_deleted!=null);
        const ambiguous=(row.sender_pseudo!=null&&row.sender_deleted==null)||(row.recipient_pseudo!=null&&row.recipient_deleted==null);
        if(erased){
          if(row.has_snapshot===false&&row.has_shadow===false&&!['pending','sending'].includes(row.status))return 'erasedRedacted';
          if(mode!=='redact-erased')return 'erasedBlocked';
          // No snapshot read. Recheck the exact current subject proof in
          // the single row update. Never redact an unrelated recipient.
          const {rows:changed}=await client.query(`UPDATE message_notification_outbox o SET payload=o.payload-'body'-'senderName',
             status=CASE WHEN o.status IN ('pending','sending') THEN 'sent' ELSE o.status END,
             sent_at=CASE WHEN o.status IN ('pending','sending') THEN COALESCE(o.sent_at,NOW()) ELSE o.sent_at END,
             locked_at=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.locked_at END,
             lease_token=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.lease_token END, updated_at=NOW()
             WHERE o.id=$1 AND o.message_id=$2 AND o.conversation_id=$3 AND o.recipient_id=$4
               AND EXISTS(SELECT 1 FROM messages m JOIN users s ON s.id=m.sender_id JOIN users r ON r.id=o.recipient_id
                 WHERE m.id=o.message_id AND m.conversation_id=o.conversation_id AND
                 ((s.pseudonymized_at IS NOT NULL AND s.deleted_at IS NOT NULL) OR (r.pseudonymized_at IS NOT NULL AND r.deleted_at IS NOT NULL)))
             RETURNING o.id`,[rowId,row.message_id,row.conversation_id,row.recipient_id]);
          assert(changed.length===1&&id(changed[0].id)===rowId);return 'redacted';
        }
        if(ambiguous)return 'ambiguousErasure';
        if(mode==='redact-erased')return 'skipped';
        const {rows:[original]}=await client.query('SELECT payload FROM message_notification_outbox WHERE id=$1 AND message_id=$2 AND conversation_id=$3 AND recipient_id=$4',[rowId,row.message_id,row.conversation_id,row.recipient_id]);
        assert(original);row.payload=original.payload;
        const {rows:[shadow]}=await client.query('SELECT outbox_id,payload_encrypted,encryption_version FROM message_notification_outbox_envelopes WHERE outbox_id=$1',[rowId]);
        if(mode==='backfill'){
          if(shadow)return 'skipped';
          const encrypted=seal(row,env);
          const {rows:[written]}=await client.query(`INSERT INTO message_notification_outbox_envelopes(outbox_id,payload_encrypted,encryption_version)
             VALUES($1,$2::jsonb,2) RETURNING outbox_id,payload_encrypted,encryption_version`,[rowId,JSON.stringify(encrypted)]);
          assert(written&&id(written.outbox_id)===rowId&&exactParity(row,written,env)&&active(written.payload_encrypted,env));return 'staged';
        }
        if(!shadow)return 'missing';
        assert(id(shadow.outbox_id)===rowId&&exactParity(row,shadow,env));
        if(active(shadow.payload_encrypted,env))return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';
        const encrypted=seal(row,env);
        const {rows:[updated]}=await client.query(`UPDATE message_notification_outbox_envelopes SET payload_encrypted=$2::jsonb,updated_at=NOW()
           WHERE outbox_id=$1 AND encryption_version=2 AND payload_encrypted=$3::jsonb
           RETURNING outbox_id,payload_encrypted,encryption_version`,[rowId,JSON.stringify(encrypted),JSON.stringify(shadow.payload_encrypted)]);
        assert(updated&&id(updated.outbox_id)===rowId&&exactParity(row,updated,env)&&active(updated.payload_encrypted,env));return 'rotated';
      },'message_notification_outbox_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
function requireOwnerMaintenance(){
  if(!ownerGates.notificationOutboxOwnerMaintenanceEnabled())
    throw new AppError('Message notification maintenance is unavailable',503,'message_notification_outbox_owner_maintenance_disabled');
}
async function ownerRun(options){
  requireOwnerMaintenance();
  return ownerRunCore(options);
}
async function ownerBatch(options){
  requireOwnerMaintenance();
  assert(STAGE_MESSAGE_NOTIFICATION_OUTBOX);
  return ownerRun(options);
}
module.exports={STAGE_MESSAGE_NOTIFICATION_OUTBOX,READ_MESSAGE_NOTIFICATION_OUTBOX,MESSAGE_NOTIFICATION_OUTBOX_CUTOVER_APPROVED,
  insertIntent,payloadProjection,present,seal,decrypt,ownerRun,ownerBatch,eraseForUser};

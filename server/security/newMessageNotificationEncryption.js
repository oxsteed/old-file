'use strict';
const STAGE_NEW_MESSAGE_NOTIFICATIONS=false;
const READ_NEW_MESSAGE_NOTIFICATIONS=false;
const NEW_MESSAGE_NOTIFICATION_CUTOVER_APPROVED=false;
if(READ_NEW_MESSAGE_NOTIFICATIONS&&(!STAGE_NEW_MESSAGE_NOTIFICATIONS||!NEW_MESSAGE_NOTIFICATION_CUTOVER_APPROVED))
  throw new Error('new_message_notification_cutover_not_approved');
const ownerGates=require('./messageOwnerMaintenanceGates');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE='new_message',FIELDS=['title','body'],VERSION=2;
const MAX_VALUE_BYTES=64*1024,MAX_ENVELOPE_BYTES=Math.ceil(MAX_VALUE_BYTES/3)*4+512;
const SEARCH_LIMITATION='new_message_notification_encrypted_search_not_available';
// Preserve exact UUID/key/data linkage while allowing the message primary
// key index to resolve a bounded query. Malformed historical data never
// reaches an unsafe UUID cast or fabricates a source association.
function primarySourceId(dataExpr){
  assert(['n.data','notifications.data','$5::jsonb','$3::jsonb'].includes(dataExpr));
  return `CASE WHEN (${dataExpr}->>'messageId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN (${dataExpr}->>'messageId')::uuid ELSE NULL END`;
}

function failure(){return new AppError('Message notification content is unavailable',503,'new_message_notification_unavailable');}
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
  assert(FIELDS.includes(field)&&row.type===TYPE&&typeof row.user_id==='string'&&UUID.test(row.user_id));
  assert(row.delivery_key===null||(typeof row.delivery_key==='string'&&Buffer.byteLength(row.delivery_key,'utf8')<=4096));
  return {purpose:'messaging',table:'new_message_notification_envelopes',column:field+'_encrypted',
    rowId:JSON.stringify([id(row.id),row.user_id.toLowerCase(),row.type,row.delivery_key])};
}
function content(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_VALUE_BYTES);return value;}
function canonical(value,len,allowEmpty=false){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES&&(allowEmpty||value.length>0));
  const decoded=Buffer.from(value,'base64url');assert(decoded.toString('base64url')===value&&(len===undefined||decoded.length===len));return decoded;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_VALUE_BYTES);canonical(p[4],16);return p;
}
function seal(row,env=process.env){
  keyId(env);return Object.fromEntries(FIELDS.map(field=>{
    const encrypted=keyring.encryptValue(content(row[field]),context(row,field),env);
    assert(parts(encrypted)[1]===keyId(env));return [field+'_encrypted',encrypted];
  }));
}
function decrypt(row,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);
  return Object.fromEntries(FIELDS.map(field=>{
    try{
      const encrypted=row[field+'_encrypted'];parts(encrypted);
      return [field,content(keyring.decryptValue(encrypted,context(row,field),env))];
    }catch{throw failure();}
  }));
}
function parity(row,shadow,env){const actual=decrypt({...row,...shadow},env);return FIELDS.every(k=>actual[k]===row[k]);}
function active(shadow,env){return FIELDS.every(k=>parts(shadow[k+'_encrypted'])[1]===keyId(env));}
const legacyInsert=`
        INSERT INTO notifications
          (user_id, type, title, body, data, action_url, delivery_key, is_promotional)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
        ON CONFLICT (delivery_key)
        WHERE delivery_key IS NOT NULL DO NOTHING
        RETURNING id, is_push_sent, is_email_sent
      `;
async function insertNotification(client,values,{stage=STAGE_NEW_MESSAGE_NOTIFICATIONS,env=process.env}={}){
  if(!stage||values[1]!==TYPE)return client.query(legacyInsert,values);
  try {
  const {rows:[identity]}=await client.query("SELECT nextval(pg_get_serial_sequence('notifications','id'))::text AS id");
  const row={id:id(identity?.id),user_id:values[0],type:values[1],title:values[2],body:values[3],delivery_key:values[6]??null};
  const shadow=seal(row,env);assert(parity(row,{...shadow,encryption_version:2},env));
  // The exact primary message delivery key belongs only to the durable
  // outbox. Serialize proven erasure for that sender and the recipient.
  const result=await client.query(`WITH candidate AS MATERIALIZED (
      SELECT u.id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL
        AND (NOT COALESCE($7 LIKE 'message:%',false) OR EXISTS (
          SELECT 1 FROM messages m JOIN users s ON s.id=m.sender_id
          WHERE m.id=${primarySourceId('$5::jsonb')} AND $7='message:'||m.id::text||':'||u.id::text
            AND $5::jsonb->>'messageId'=m.id::text AND $5::jsonb->>'conversationId'=m.conversation_id::text
            AND m.deleted_at IS NULL AND NOT (s.pseudonymized_at IS NOT NULL AND s.deleted_at IS NOT NULL)
          FOR SHARE OF s
        )) FOR SHARE OF u
    ), inserted AS (
      INSERT INTO notifications(id,user_id,type,title,body,data,action_url,delivery_key,is_promotional)
      SELECT $9,id,$2,$3,$4,$5::jsonb,$6,$7,$8 FROM candidate
      ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING
      RETURNING id,is_push_sent,is_email_sent
    ), shadow AS (
      INSERT INTO new_message_notification_envelopes(notification_id,title_encrypted,body_encrypted,encryption_version)
      SELECT id,$10,$11,2 FROM inserted RETURNING notification_id
    ) SELECT i.id,i.is_push_sent,i.is_email_sent FROM inserted i JOIN shadow s ON s.notification_id=i.id`,
  [...values,row.id,shadow.title_encrypted,shadow.body_encrypted]);
  if(result.rows.length)assert(result.rows.length===1&&id(result.rows[0].id)===row.id);
  else {
    // A conflict is still resolved by the central exact recipient/type
    // check. A missing/erased source may not independently resume a prior
    // notification merely because its old delivery key exists.
    const {rows:[eligible]}=await client.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL
      AND (NOT COALESCE($2 LIKE 'message:%',false) OR EXISTS (
       SELECT 1 FROM messages m JOIN users s ON s.id=m.sender_id
        WHERE m.id=${primarySourceId('$3::jsonb')} AND $2='message:'||m.id::text||':'||u.id::text
          AND $3::jsonb->>'messageId'=m.id::text AND $3::jsonb->>'conversationId'=m.conversation_id::text
          AND m.deleted_at IS NULL AND NOT (s.pseudonymized_at IS NOT NULL AND s.deleted_at IS NOT NULL)))`,
    [row.user_id,row.delivery_key,values[4]]);
    assert(eligible);
  }
  return result;
  } catch { throw failure(); }
}
function metadataProjection(alias){
  assert(alias==='n'||alias==='');const a=alias||'notifications';
  return `${a}.id AS _notification_id,${a}.user_id AS _notification_owner_id,${a}.type AS _notification_type,${a}.delivery_key AS _notification_delivery_key,
    (SELECT e.title_encrypted FROM new_message_notification_envelopes e WHERE e.notification_id=${a}.id) AS _notification_title_encrypted,
    (SELECT e.body_encrypted FROM new_message_notification_envelopes e WHERE e.notification_id=${a}.id) AS _notification_body_encrypted,
    (SELECT e.encryption_version FROM new_message_notification_envelopes e WHERE e.notification_id=${a}.id) AS _notification_version,
    (${a}.type='new_message' AND ${a}.title='[erased]' AND ${a}.body='[erased]' AND (
      EXISTS(SELECT 1 FROM users u WHERE u.id=${a}.user_id AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL)
      OR EXISTS(SELECT 1 FROM messages m JOIN users s ON s.id=m.sender_id WHERE
        m.id=${primarySourceId(a+'.data')} AND ${a}.delivery_key='message:'||m.id::text||':'||${a}.user_id::text
        AND ${a}.data->>'messageId'=m.id::text AND ${a}.data->>'conversationId'=m.conversation_id::text
        AND s.pseudonymized_at IS NOT NULL AND s.deleted_at IS NOT NULL)
    )) AS _notification_erased`;
}
function contentProjection(alias='',strict=READ_NEW_MESSAGE_NOTIFICATIONS){
  assert(alias==='n'||alias==='');
  if(!strict)return alias?`${alias}.title, ${alias}.body`:'title, body';
  const a=alias||'notifications';
  return `CASE WHEN ${a}.type='new_message' THEN NULL ELSE ${a}.title END AS title,
    CASE WHEN ${a}.type='new_message' THEN NULL ELSE ${a}.body END AS body,${metadataProjection(alias)}`;
}
function strip(row){return Object.fromEntries(Object.entries(row).filter(([k])=>!k.startsWith('_notification_')));}
function bound(row,userId,expectedId,env){
  assert(typeof row._notification_owner_id==='string'&&typeof userId==='string'
    &&row._notification_owner_id.toLowerCase()===userId.toLowerCase()&&id(row._notification_id)===id(expectedId)
    &&row._notification_type===row.type);
  const visible=strip(row);
  if(row.type!==TYPE){
    assert(row._notification_title_encrypted===null&&row._notification_body_encrypted===null&&row._notification_version===null);
    return visible;
  }
  assert(row.title===null&&row.body===null);
  if(row._notification_erased===true){
    assert(row._notification_title_encrypted===null&&row._notification_body_encrypted===null&&row._notification_version===null);
    return {...visible,title:'[erased]',body:'[erased]'};
  }
  return {...visible,...decrypt({id:row._notification_id,user_id:row._notification_owner_id,type:row._notification_type,delivery_key:row._notification_delivery_key,
    title_encrypted:row._notification_title_encrypted,body_encrypted:row._notification_body_encrypted,encryption_version:row._notification_version},env)};
}
function present(row,userId,strict=READ_NEW_MESSAGE_NOTIFICATIONS,env=process.env){
  return strict?bound(row,userId,row.id,env):row;
}
function presentLinkedDigest(visible,raw,userId,strict=READ_NEW_MESSAGE_NOTIFICATIONS,env=process.env){
  if(!strict)return visible;
  const clean=strip(visible);
  if(raw.notification_id===null){assert(raw._notification_id===null);delete clean.notification_id;return clean;}
  // edq.id remains the queue identity, never treated as notification id.
  const checked=bound({...raw,title:visible.title,body:visible.body},userId,raw.notification_id,env);
  delete clean.notification_id;
  return {...clean,title:checked.title,body:checked.body};
}
async function ownerRunCore({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert(afterId===null||id(afterId));assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&['backfill','verify','rotate','redact-erased'].includes(mode));
  const activeKeyId=keyId(env);
  const {rows}=await db.query(`SELECT n.id FROM notifications n WHERE n.type='new_message' AND ($1::bigint IS NULL OR n.id>$1)
    ${mode==='backfill'?'AND NOT EXISTS(SELECT 1 FROM new_message_notification_envelopes e WHERE e.notification_id=n.id)':''}
    ORDER BY n.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,erasedRedacted:0,erasedBlocked:0,ambiguousErasure:0,redacted:0,nextAfterId:afterId,activeKeyId};
  for(const candidate of rows){
    const rowId=id(candidate.id);result.nextAfterId=rowId;
    try{
      const outcome=await transaction(db,async client=>{
        // Exact primary-source association: no content, names or current
        // profile fields queried before recipient/source erasure proof.
        const {rows:[row]}=await client.query(`SELECT n.id,n.type,n.user_id,n.delivery_key,
          (n.title='[erased]' AND n.body='[erased]') AS erased_marker,
          EXISTS(SELECT 1 FROM new_message_notification_envelopes e WHERE e.notification_id=n.id) AS has_shadow,
          u.pseudonymized_at AS recipient_pseudo,u.deleted_at AS recipient_deleted,
          m.id AS primary_message_id,s.pseudonymized_at AS sender_pseudo,s.deleted_at AS sender_deleted
          FROM notifications n JOIN users u ON u.id=n.user_id
          LEFT JOIN messages m ON m.id=${primarySourceId('n.data')} AND n.delivery_key='message:'||m.id::text||':'||n.user_id::text
            AND n.data->>'messageId'=m.id::text AND n.data->>'conversationId'=m.conversation_id::text
          LEFT JOIN users s ON s.id=m.sender_id
          WHERE n.id=$1 AND n.type='new_message' FOR UPDATE OF n`,[rowId]);
        if(!row)return 'skipped';assert(id(row.id)===rowId);context(row,'title');
        const erased=(row.recipient_pseudo!=null&&row.recipient_deleted!=null)||(row.sender_pseudo!=null&&row.sender_deleted!=null);
        const ambiguous=(row.recipient_pseudo!=null&&row.recipient_deleted==null)||(row.sender_pseudo!=null&&row.sender_deleted==null)
          ||(row.delivery_key?.startsWith('message:')&&!row.primary_message_id);
        if(erased){
          if(row.erased_marker===true&&row.has_shadow===false)return 'erasedRedacted';
          if(mode!=='redact-erased')return 'erasedBlocked';
          const {rows:changed}=await client.query(`UPDATE notifications n SET title='[erased]',body='[erased]'
            WHERE n.id=$1 AND n.user_id=$2 AND n.type='new_message'
              AND (EXISTS(SELECT 1 FROM users u WHERE u.id=n.user_id AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL)
                OR EXISTS(SELECT 1 FROM messages m JOIN users s ON s.id=m.sender_id WHERE
                  m.id=${primarySourceId('n.data')} AND n.delivery_key='message:'||m.id::text||':'||n.user_id::text AND n.data->>'messageId'=m.id::text
                    AND n.data->>'conversationId'=m.conversation_id::text AND s.pseudonymized_at IS NOT NULL AND s.deleted_at IS NOT NULL))
            RETURNING id`,[rowId,row.user_id]);
          assert(changed.length===1&&id(changed[0].id)===rowId);return 'redacted';
        }
        if(ambiguous)return 'ambiguousErasure';
        if(mode==='redact-erased')return 'skipped';
        const {rows:[original]}=await client.query(`SELECT title,body FROM notifications WHERE id=$1 AND user_id=$2 AND type='new_message'
          AND delivery_key IS NOT DISTINCT FROM $3`,[rowId,row.user_id,row.delivery_key]);
        assert(original);Object.assign(row,original);
        const {rows:[shadow]}=await client.query('SELECT notification_id,title_encrypted,body_encrypted,encryption_version FROM new_message_notification_envelopes WHERE notification_id=$1',[rowId]);
        if(mode==='backfill'){
          if(shadow)return 'skipped';const encrypted=seal(row,env);
          const {rows:[saved]}=await client.query(`INSERT INTO new_message_notification_envelopes(notification_id,title_encrypted,body_encrypted,encryption_version)
            VALUES($1,$2,$3,2) RETURNING notification_id,title_encrypted,body_encrypted,encryption_version`,[rowId,encrypted.title_encrypted,encrypted.body_encrypted]);
          assert(saved&&id(saved.notification_id)===rowId&&parity(row,saved,env)&&active(saved,env));return 'staged';
        }
        if(!shadow)return 'missing';assert(id(shadow.notification_id)===rowId&&parity(row,shadow,env));
        if(active(shadow,env))return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';const encrypted=seal(row,env);
        const {rows:[saved]}=await client.query(`UPDATE new_message_notification_envelopes SET title_encrypted=$2,body_encrypted=$3,updated_at=NOW()
          WHERE notification_id=$1 AND encryption_version=2 AND title_encrypted=$4 AND body_encrypted=$5
          RETURNING notification_id,title_encrypted,body_encrypted,encryption_version`,[rowId,encrypted.title_encrypted,encrypted.body_encrypted,shadow.title_encrypted,shadow.body_encrypted]);
        assert(saved&&id(saved.notification_id)===rowId&&parity(row,saved,env)&&active(saved,env));return 'rotated';
      },'new_message_notification_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
function requireOwnerMaintenance(){
  if(!ownerGates.newMessageNotificationOwnerMaintenanceEnabled())
    throw new AppError('Message notification maintenance is unavailable',503,'new_message_notification_owner_maintenance_disabled');
}
async function ownerRun(options){
  requireOwnerMaintenance();
  return ownerRunCore(options);
}
async function ownerBatch(options){
  requireOwnerMaintenance();
  assert(STAGE_NEW_MESSAGE_NOTIFICATIONS);
  return ownerRun(options);
}
module.exports={STAGE_NEW_MESSAGE_NOTIFICATIONS,READ_NEW_MESSAGE_NOTIFICATIONS,NEW_MESSAGE_NOTIFICATION_CUTOVER_APPROVED,SEARCH_LIMITATION,
  contentProjection,metadataProjection,present,presentLinkedDigest,insertNotification,seal,decrypt,ownerRun,ownerBatch};

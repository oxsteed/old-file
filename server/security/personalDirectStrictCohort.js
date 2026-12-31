'use strict';
// Whole-conversation immutable scope rehearsal only. Staged SQL is not a
// migration; no runtime flag/env/request can turn this candidate on.
const STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;
const PERSONAL_DIRECT_STRICT_COHORT_APPROVED=false;
if(STAGE_PERSONAL_DIRECT_STRICT_COHORT&&!PERSONAL_DIRECT_STRICT_COHORT_APPROVED)throw Error('personal_direct_strict_not_approved');
const {AppError}=require('../utils/apiError');
const primary=require('./primaryMessageContentEncryption');
const keyring=require('../utils/encryptionKeyring');
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const unavailable=()=>new AppError('Private conversation temporarily unavailable',503,'personal_direct_strict_unavailable');
const denied=()=>new AppError('Access denied',403,'access_denied');
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a===b;
const enabled=()=>module.exports.STAGE_PERSONAL_DIRECT_STRICT_COHORT;
function activeMessagingKey(){
  const k=keyring.keyringStatus(process.env);
  if(!k.configured||k.mode!=='explicit-wrapped'||k.kekSource!=='OXSTEED_KEK'||!k.activeKeyIds?.messaging)throw unavailable();
  return k.activeKeyIds.messaging;
}
async function lockScope(client,conversationId,req){
  if(!enabled())return null;
  try{return await lockedScope(client,conversationId,req);}
  catch(error){if(error?.code==='55P03')throw unavailable();throw error;}
}
async function lockedScope(client,conversationId,req){
  const actor=req.user?.id;
  if(!uuid.test(conversationId)||!uuid.test(String(actor||'')))throw denied();
  // Always lock the parent before marker lookup: owner enrollment uses
  // that same lock, so one invocation cannot switch scope midway.
  const {rows:[p]}=await client.query(`SELECT id,customer_id,helper_id,business_id,job_id,status,archived_at
    FROM conversations WHERE id=$1 FOR NO KEY UPDATE NOWAIT`,[conversationId]);
  if(!p)return null;
  const {rows:[m]}=await client.query('SELECT conversation_id,customer_id,helper_id,generation,messaging_key_id FROM personal_direct_strict_cohorts WHERE conversation_id=$1',[conversationId]);
  if(!m)return null;
  if(req.isImpersonated||req.impersonatedBy||(!same(actor,m.customer_id)&&!same(actor,m.helper_id)))throw denied();
  // A structurally protected cohort cannot be served by the legacy
  // database owner/superuser, a bypass role, or any owner-capable session.
  const {rows:[authority]}=await client.query(`SELECT current_user=session_user AS exact_login,
    NOT r.rolsuper AND NOT r.rolbypassrls AND NOT r.rolcreaterole AND NOT r.rolcreatedb AND NOT r.rolreplication
    AND NOT has_schema_privilege(current_user,'public','CREATE') AS restricted,
    (SELECT count(*)::int=9 AND bool_and(c.relkind='r' AND NOT pg_has_role(current_user,c.relowner,'MEMBER')
      AND NOT has_table_privilege(current_user,c.oid,'TRUNCATE'))
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
      AND c.relname=ANY(ARRAY['personal_direct_strict_cohorts','users','conversations','messages','message_content_envelopes','message_notification_outbox','scheduled_messages','business_conversations','msg_conversation_leaves'])) AS nonowner,
    NOT has_table_privilege(current_user,'public.personal_direct_strict_cohorts','INSERT,UPDATE,DELETE,TRUNCATE')
    AND NOT has_any_column_privilege(current_user,'public.personal_direct_strict_cohorts','INSERT,UPDATE') AS marker_read_only
    FROM pg_roles r WHERE r.rolname=current_user`);
  if(!authority?.exact_login||!authority.restricted||!authority.nonowner||!authority.marker_read_only)throw unavailable();
  if(!same(p.id,m.conversation_id)||!same(p.customer_id,m.customer_id)||!same(p.helper_id,m.helper_id)
   ||p.business_id!=null||p.job_id!=null||!uuid.test(m.generation)||m.messaging_key_id!==activeMessagingKey())throw unavailable();
  const {rows}=await client.query(`SELECT id FROM users WHERE id=ANY($1::uuid[])
    AND is_active IS TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
    ORDER BY id FOR SHARE NOWAIT`,[[m.customer_id,m.helper_id].sort()]);
  if(rows.length!==2)throw unavailable();
  // Personal conversations cannot legitimately be left (team-only route).
  // A historical/stray leave row makes this marked scope unavailable.
  const {rows:[leave]}=await client.query('SELECT EXISTS(SELECT 1 FROM msg_conversation_leaves WHERE conversation_id=$1) AS departed',[conversationId]);
  if(leave?.departed!==false)throw unavailable();
  return m;
}
function requirePlainText({content,attachments,metadata,clientMessageId,replyToMessageId}){
  if(typeof content!=='string'||!content||content==='[erased]'||/\[[a-z_]+:/i.test(content)||!Array.isArray(attachments)||attachments.length
   ||metadata==null||typeof metadata!=='object'||Array.isArray(metadata)||Object.keys(metadata).length||!uuid.test(String(clientMessageId||''))||replyToMessageId!=null)throw unavailable();
}
function strictPresent(row,scope){
  if(!same(row.conversation_id,scope.conversation_id)||(!same(row.sender_id,scope.customer_id)&&!same(row.sender_id,scope.helper_id))
   ||row.message_type!=='text'||row.deleted_at!=null||row.edited_at!=null||row.reply_to_message_id!=null
   ||row._body_content_encrypted?.split('.')[1]!==scope.messaging_key_id)throw unavailable();
  let visible;
  try{visible=primary.present(row,scope.conversation_id,true);}catch{throw unavailable();}
  requirePlainText({content:visible.content,attachments:visible.attachments,metadata:visible.metadata,clientMessageId:visible.client_message_id,replyToMessageId:visible.reply_to_message_id});
  return visible;
}
async function readPage(client,{scope,req,limit,offset,before,orderDesc,shouldMarkRead}){
  const cid=scope.conversation_id,user=req.user.id;
  const p=before?[cid,user,limit,offset,before]:[cid,user,limit,offset];
  const cursor=before?'AND (m.created_at,m.id)<(SELECT anchor.created_at,anchor.id FROM messages anchor WHERE anchor.id=$5 AND anchor.conversation_id=$1)':'';
  const order=orderDesc?'DESC':'ASC';
  const {rows:[first]}=await client.query('SELECT id FROM messages WHERE conversation_id=$1 AND sender_id<>$2 AND is_read=FALSE AND deleted_at IS NULL ORDER BY created_at,id LIMIT 1',[cid,user]);
  // Exact visible metadata retained; no original plaintext/reply body
  // projection, no attachment signing or due-schedule side effects.
  const {rows}=await client.query(`SELECT ${primary.fullProjection('m',true)}, u.first_name || ' ' || u.last_name AS sender_name,
    EXISTS(SELECT 1 FROM message_stars s WHERE s.message_id=m.id AND s.user_id=$2) AS starred_by_me,
    COALESCE((SELECT json_agg(r ORDER BY r.reaction) FROM (
      SELECT mr.reaction,count(*)::int AS count,
        array_agg(json_build_object('user_id',reactor.id,'name',reactor.first_name || ' ' || reactor.last_name)) FILTER(WHERE reactor.id IS NOT NULL) AS users,
        bool_or(mr.user_id=$2) AS user_reacted
      FROM message_reactions mr LEFT JOIN users reactor ON reactor.id=mr.user_id
      WHERE mr.message_id=m.id GROUP BY mr.reaction) r),'[]'::json) AS reactions
    FROM messages m LEFT JOIN users u ON u.id=m.sender_id
    WHERE m.conversation_id=$1 AND m.deleted_at IS NULL ${cursor}
    ORDER BY m.created_at ${order},m.id ${order} LIMIT $3 OFFSET $4 FOR SHARE OF m NOWAIT`,p);
  const visible=rows.map(row=>({...strictPresent(row,scope),reply_to:null,is_first_unread:first?.id===row.id}));
  // All selected AEAD bodies authenticated before any receipt mutation.
  // Same parent/participant transaction; receipts only exact current page.
  const ids=visible.map(r=>r.id);
  if(ids.length){
    if(shouldMarkRead){
      const {rows:r}=await client.query(`UPDATE messages SET is_read=TRUE,read_at=NOW()
        WHERE conversation_id=$1 AND sender_id<>$2 AND id=ANY($3::uuid[]) AND is_read=FALSE AND deleted_at IS NULL RETURNING id,read_at`,[cid,user,ids]);
      for(const receipt of r){const item=visible.find(x=>x.id===receipt.id);if(!item)throw unavailable();item.is_read=true;item.read_at=receipt.read_at;}
    }
    const {rows:r}=await client.query(`UPDATE messages SET delivered_at=NOW()
      WHERE conversation_id=$1 AND sender_id<>$2 AND id=ANY($3::uuid[]) AND delivered_at IS NULL AND deleted_at IS NULL RETURNING id,delivered_at`,[cid,user,ids]);
    for(const receipt of r){const item=visible.find(x=>x.id===receipt.id);if(!item)throw unavailable();item.delivered_at=receipt.delivered_at;}
  }
  return visible;
}
// Body-free enrolled inbox previews preserve discoverability without reading
// or decrypting an enrolled message via a broader legacy conversation list.
// SQL aliases and $1 actor binding are fixed; never accept request SQL.
function inboxPreviewContentSql(){
  if(!enabled())return 'content';
  return 'CASE WHEN EXISTS(SELECT 1 FROM personal_direct_strict_cohorts pcm WHERE pcm.conversation_id=c.id) THEN NULL::text ELSE content END AS content';
}
function inboxScopeFilter(alias,req){
  if(!enabled())return '';
  if(!['c','conversations'].includes(alias))throw unavailable();
  const marker='personal_direct_strict_cohorts pc';
  const byId=`pc.conversation_id=${alias}.id`;
  const unmarked=`NOT EXISTS(SELECT 1 FROM ${marker} WHERE ${byId})`;
  if(req?.isImpersonated||req?.impersonatedBy)return ` AND (${unmarked})`;
  // Correlate the current retained canonical parties. No body, FTS,
  // content-derived counts, or sidecar material in this admission query.
  return ` AND (${unmarked} OR EXISTS(SELECT 1 FROM ${marker} WHERE ${byId}
    AND pc.customer_id=${alias}.customer_id AND pc.helper_id=${alias}.helper_id
    AND ${alias}.business_id IS NULL AND ${alias}.job_id IS NULL
    AND $1 IN(pc.customer_id,pc.helper_id)
    AND (SELECT count(*) FROM users pu WHERE pu.id IN(pc.customer_id,pc.helper_id)
      AND pu.is_active IS TRUE AND pu.deleted_at IS NULL AND pu.pseudonymized_at IS NULL AND pu.deletion_finalized_at IS NULL)=2
    AND NOT EXISTS(SELECT 1 FROM msg_conversation_leaves pl WHERE pl.conversation_id=pc.conversation_id)))`;
}
// Temporary stage-only per-thread route denial. The exact marker is owner
// immutable, not inferred from a shadow. DB fences independently deny raw
// mutations. Global consumer/admission and role separation remain blockers.
async function refuseUnsupported(client,conversationId,req){
  if(!enabled())return;
  const {rows:[m]}=await client.query('SELECT customer_id,helper_id FROM personal_direct_strict_cohorts WHERE conversation_id=$1',[conversationId]);
  if(!m)return;
  if(req?.isImpersonated||req?.impersonatedBy||(!same(req?.user?.id,m.customer_id)&&!same(req?.user?.id,m.helper_id)))throw denied();
  throw unavailable();
}
module.exports={STAGE_PERSONAL_DIRECT_STRICT_COHORT,enabled,lockScope,requirePlainText,strictPresent,readPage,inboxPreviewContentSql,inboxScopeFilter,refuseUnsupported,unavailable};

'use strict';
// Whole-conversation immutable scope rehearsal only. Staged SQL is not a
// migration; no runtime flag/env/request can turn this candidate on.
const STAGE_PERSONAL_DIRECT_STRICT_COHORT=false;
const PERSONAL_DIRECT_STRICT_COHORT_APPROVED=false;
if(STAGE_PERSONAL_DIRECT_STRICT_COHORT&&!PERSONAL_DIRECT_STRICT_COHORT_APPROVED)throw Error('personal_direct_strict_not_approved');
const {AppError}=require('../utils/apiError');
const {randomBytes,createHash,timingSafeEqual}=require('node:crypto');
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
    (SELECT count(*)::int=10 AND bool_and(c.relkind='r' AND NOT pg_has_role(current_user,c.relowner,'MEMBER')
      AND NOT has_table_privilege(current_user,c.oid,'TRUNCATE'))
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
      AND c.relname=ANY(ARRAY['personal_direct_strict_cohorts','users','conversations','messages','message_content_envelopes','message_notification_outbox','scheduled_messages','business_conversations','msg_conversation_leaves','message_stars'])) AS nonowner,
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
  // Pre-retirement equality proof only. The random challenge is per call,
  // never persisted or exposed; PostgreSQL returns only a transient digest
  // of the retained original, not its plaintext or FTS representation.
  // This is not an encrypted-only reader after authorized retirement.
  const challenge=randomBytes(32);
  const p=before?[cid,user,limit,offset,before,challenge]:[cid,user,limit,offset,challenge];
  const cursor=before?'AND (m.created_at,m.id)<(SELECT anchor.created_at,anchor.id FROM messages anchor WHERE anchor.id=$5 AND anchor.conversation_id=$1)':'';
  const order=orderDesc?'DESC':'ASC';
  const {rows:[first]}=await client.query('SELECT id FROM messages WHERE conversation_id=$1 AND sender_id<>$2 AND is_read=FALSE AND deleted_at IS NULL ORDER BY created_at,id LIMIT 1',[cid,user]);
  // Exact visible metadata retained; no original plaintext/reply body
  // projection, no attachment signing or due-schedule side effects.
  const {rows}=await client.query(`SELECT ${primary.fullProjection('m',true)},
    pg_catalog.sha256($${p.length}::bytea || pg_catalog.convert_to(m.content,'UTF8')) AS _body_pre_retirement_digest, u.first_name || ' ' || u.last_name AS sender_name,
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
  const visible=rows.map(row=>{
    const message=strictPresent(row,scope);
    const digest=row._body_pre_retirement_digest;
    const expected=createHash('sha256').update(challenge).update(message.content,'utf8').digest();
    // AEAD with the right AAD/key can still encode a different body.
    // Refuse the entire page before any receipt update. stripInternal
    // already removes the private digest from the visible DTO.
    if(!Buffer.isBuffer(digest)||digest.length!==expected.length||!timingSafeEqual(digest,expected))throw unavailable();
    return {...message,reply_to:null,is_first_unread:first?.id===row.id};
  });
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
// The original thread search is literal case-insensitive ILIKE, not
// global stemming/FTS. Decrypt only a fully bounded authorized candidate
// corpus in memory; never send the plaintext query or body back to SQL.
const MAX_PRIVATE_SEARCH_ROWS=250;
async function searchThread(client,{scope,req,q,sender,limit,offset,dateFrom,dateTo,hasAttachment}){
  if(typeof q!=='string'||q.length>200||!Number.isInteger(limit)||limit<1||limit>100||
     !Number.isSafeInteger(offset)||offset<0)throw new AppError('Invalid private search filters',400,'personal_direct_strict_search_invalid');
  const params=[scope.conversation_id];
  const terms=['m.conversation_id=$1','m.deleted_at IS NULL'];
  if(sender==='me'||sender==='helper'){
    const other=same(req.user.id,scope.customer_id)?scope.helper_id:scope.customer_id;
    params.push(sender==='me'?req.user.id:other);terms.push('m.sender_id=$'+params.length);
  }
  if(dateFrom){params.push(dateFrom);terms.push('m.created_at >= $'+params.length+'::timestamptz');}
  if(dateTo){params.push(dateTo);terms.push("m.created_at < ($"+params.length+"::date + INTERVAL '1 day')");}
  if(hasAttachment)terms.push("(COALESCE(jsonb_array_length(m.attachments),0)>0 OR m.message_type='attachment')");
  params.push(MAX_PRIVATE_SEARCH_ROWS+1);
  const {rows}=await client.query(`SELECT ${primary.fullProjection('m',true)},
        u.first_name || ' ' || u.last_name AS sender_name
      FROM messages m LEFT JOIN users u ON u.id=m.sender_id
      WHERE ${terms.join(' AND ')}
      ORDER BY m.created_at DESC,m.id DESC LIMIT $${params.length} FOR SHARE OF m NOWAIT`,params);
  // Never return a partial result/false total, even if the first 250
  // happen to have no matches. Ask the authorized caller to narrow dates.
  if(rows.length>MAX_PRIVATE_SEARCH_ROWS)throw new AppError('Narrow the search with a date or sender filter',503,'personal_direct_strict_search_scope_too_large');
  // All candidate bodies must authenticate, including nonmatches; a corrupt
  // row cannot silently disappear from the search result.
  const visible=rows.map(row=>strictPresent(row,scope));
  // Explicit Unicode default lowercase, literal substring (%, _ and \
  // are characters, not wildcards). Locale-specific SQL ILIKE equivalence
  // is a separately reviewed activation prerequisite.
  const literal=q.toLowerCase();
  const matches=literal?visible.filter(row=>row.content.toLowerCase().includes(literal)):visible;
  const total=matches.length;
  return {results:matches.slice(offset,offset+limit).map(row=>({...row,total:String(total)})),total,limit,offset,hasMore:offset+limit<total};
}
// Marked-star paths share the exact enrolled parent/retained-party lock.
// Star metadata can never grant access to a different conversation.
async function mutateStar(client,{scope,req,messageId,starred}){
  if(!uuid.test(String(messageId||'')))throw denied();
  if(starred){
    const {rows:[row]}=await client.query(`SELECT ${primary.fullProjection('m',true)}
       FROM messages m WHERE m.id=$1 AND m.conversation_id=$2 AND m.deleted_at IS NULL FOR SHARE OF m NOWAIT`,
      [messageId,scope.conversation_id]);
    if(!row)return false;
    strictPresent(row,scope);
    await client.query('INSERT INTO message_stars(message_id,user_id) VALUES($1,$2) ON CONFLICT(message_id,user_id) DO NOTHING',[messageId,req.user.id]);
  }else{
    // Body-free unstar may remove an inaccessible/corrupt/deleted exact
    // message's own star; never use an unscoped message id to delete it.
    const {rows:[row]}=await client.query('SELECT id FROM messages WHERE id=$1 AND conversation_id=$2 FOR SHARE NOWAIT',[messageId,scope.conversation_id]);
    if(!row)return false;
    await client.query('DELETE FROM message_stars WHERE message_id=$1 AND user_id=$2',[messageId,req.user.id]);
  }
  return true;
}
async function readStars(client,{scope,req,ids=null}){
  if(ids!==null&&(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length||ids.some(id=>!uuid.test(id))))throw unavailable();
  const {rows}=await client.query(`SELECT ${primary.fullProjection('m',true)},u.first_name || ' ' || u.last_name AS sender_name,
       s.created_at AS starred_at FROM message_stars s
       JOIN messages m ON m.id=s.message_id AND m.deleted_at IS NULL
       LEFT JOIN users u ON u.id=m.sender_id
       WHERE s.user_id=$1 AND m.conversation_id=$2 ${ids?'AND m.id=ANY($3::uuid[])':''}
       ORDER BY s.created_at DESC,s.id DESC LIMIT 100 FOR SHARE OF m NOWAIT`,
    ids?[req.user.id,scope.conversation_id,ids]:[req.user.id,scope.conversation_id]);
  const presented=rows.map(row=>({...strictPresent(row,scope),starred_by_me:true}));
  if(ids&&(presented.length!==ids.length||presented.some(row=>!ids.includes(row.id))))throw unavailable();
  return presented;
}
function globalStarProjection(){
  // The broad query never returns an enrolled original. Marker-aware
  // authorization and exact current scope are rechecked before any body
  // is authenticated and returned by the narrow readStars query.
  return `CASE WHEN EXISTS(SELECT 1 FROM personal_direct_strict_cohorts pcm WHERE pcm.conversation_id=c.id)
    THEN NULL::text ELSE m.content END AS content,
    EXISTS(SELECT 1 FROM personal_direct_strict_cohorts pcm WHERE pcm.conversation_id=c.id) AS _personal_strict_enrolled`;
}
async function presentGlobalStars(client,rows,req){
  const marked=rows.filter(row=>row._personal_strict_enrolled===true);
  const groups=new Map();
  for(const row of marked){
    if(row.content!==null||!uuid.test(row.conversation_id)||!uuid.test(row.id))throw unavailable();
    if(!groups.has(row.conversation_id))groups.set(row.conversation_id,[]);
    groups.get(row.conversation_id).push(row.id);
  }
  const authenticated=new Map();
  // Deterministic parent lock ordering prevents lock cycles. No content
  // from any marked result is returned until the complete page verifies.
  for(const cid of [...groups.keys()].sort()){
    const scope=await lockScope(client,cid,req);
    if(!scope)throw unavailable();
    for(const row of await readStars(client,{scope,req,ids:groups.get(cid)}))authenticated.set(row.id,row);
  }
  return rows.map(row=>{
    const {_personal_strict_enrolled,...rest}=row;
    if(_personal_strict_enrolled===false)return {...rest,starred_by_me:true};
    const current=authenticated.get(row.id);
    if(_personal_strict_enrolled!==true||!current||!same(current.conversation_id,row.conversation_id)||
       new Date(current.starred_at).getTime()!==new Date(row.starred_at).getTime())throw unavailable();
    // Maintain original global list DTO shape, no internal body metadata.
    return Object.fromEntries(['id','conversation_id','content','created_at','sender_id','sender_name','starred_at','starred_by_me'].map(key=>[key,current[key]]));
  });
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
module.exports={STAGE_PERSONAL_DIRECT_STRICT_COHORT,enabled,lockScope,requirePlainText,strictPresent,readPage,searchThread,mutateStar,readStars,globalStarProjection,presentGlobalStars,inboxPreviewContentSql,inboxScopeFilter,refuseUnsupported,unavailable};

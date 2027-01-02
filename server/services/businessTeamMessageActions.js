'use strict';
const crypto=require('node:crypto');
const {AppError}=require('../utils/apiError');
const {getEffectivePermissions}=require('./permissionsService');
const bodyEncryption=require('../security/businessMessageBodyEncryption');
const {createSupportCase}=require('./supportCaseService');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const fail=(code='business_permission_required',status=403)=>new AppError('Business message action unavailable',status,code);
const reactions=['thumbs_up','heart','laugh','sad','angry','wow'];
const reasons=new Set(['spam','harassment','fraud','scam','inappropriate','other']);
async function scope(client,{businessId,conversationId,actorId,write=true}){
 if(!uuid(conversationId)||!uuid(actorId)||!/^\d+$/.test(String(businessId)))throw fail('not_found',404);
 const {rows:[b]}=await client.query('SELECT id,user_id FROM businesses WHERE id=$1 AND is_active AND deleted_at IS NULL FOR SHARE',[businessId]);
 if(!b)throw fail('not_found',404);
 const {rows:[actor]}=await client.query('SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL FOR SHARE',[actorId]);
 if(!actor)throw fail();
 let role='owner',membershipId=null;
 if(!same(b.user_id,actorId)){
  const {rows:[m]}=await client.query(`SELECT id,role FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
   AND (access_valid_until IS NULL OR access_valid_until>clock_timestamp()) AND (expires_at IS NULL OR expires_at>clock_timestamp()) FOR UPDATE`,[businessId,actorId]);
  if(!m)throw fail('not_found',404);role=m.role;membershipId=m.id;
 }
 const {permissions}=await getEffectivePermissions({businessId,userId:actorId,role,membershipId},{client,fresh:true});
 if(!permissions.has('business.view')||!(permissions.has('messages.view_all')||permissions.has('messages.view_assigned'))||(write&&!permissions.has('messages.reply')))throw fail();
 const {rows:[thread]}=await client.query(`SELECT id,status FROM business_conversations WHERE id=$1 AND business_id=$2
  AND conversation_type='team' AND customer_id IS NULL AND legacy_conversation_id IS NULL FOR UPDATE`,[conversationId,businessId]);
 if(!thread)throw fail('not_found',404);
 if(write&&thread.status!=='active')throw fail('conversation_archived',409);
 return {canWrite:permissions.has('messages.reply')&&thread.status==='active'};
}
async function message(client,ctx){
 if(!uuid(ctx.messageId))throw fail('not_found',404);
 const {rows:[row]}=await client.query(`SELECT m.id,m.sender_id,m.sender_type,m.message_type,m.edited_at,
  EXISTS(SELECT 1 FROM business_message_attachments a WHERE a.message_id=m.id) AS has_attachments
  FROM business_messages m WHERE m.id=$1 AND m.conversation_id=$2 AND m.deleted_at IS NULL AND m.legacy_message_id IS NULL FOR UPDATE`,[ctx.messageId,ctx.conversationId]);
 if(!row||row.sender_type!=='team_member'||row.message_type!=='text'||!row.sender_id)throw fail('not_found',404);
 const {rows:blocked}=await client.query('SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1',[ctx.actorId,row.sender_id]);
 if(blocked.length&&ctx.action!=='report')throw fail('message_not_allowed',409);
 return row;
}
async function reactionRows(client,messageIds,actorId){
 if(!messageIds.length)return [];
 return (await client.query(`SELECT message_id,reaction,count(*)::int AS count,bool_or(user_id=$2) AS user_reacted
 FROM business_message_reactions WHERE message_id=ANY($1::uuid[]) GROUP BY message_id,reaction ORDER BY reaction`,[messageIds,actorId])).rows.map(row=>({...row,reaction:reactions[Number(row.reaction)-1]}));
}
async function readActions(client,ctx,messageIds){
 const current=await scope(client,{...ctx,write:false});
 const {rows:allowed}=await client.query(`SELECT m.id, NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=$3 AND b.blocked_id=m.sender_id) OR (b.blocker_id=m.sender_id AND b.blocked_id=$3)) AS action_allowed FROM business_messages m WHERE m.conversation_id=$1 AND m.id=ANY($2::uuid[]) AND m.deleted_at IS NULL
 AND m.legacy_message_id IS NULL AND m.sender_type='team_member' AND m.message_type='text' AND m.sender_id IS NOT NULL`,[ctx.conversationId,messageIds,ctx.actorId]);
 const safe=allowed.filter(m=>m.action_allowed).map(m=>m.id);
 return {canWrite:current.canWrite,reportable:allowed.map(m=>m.id),allowed:safe,rows:await reactionRows(client,safe,ctx.actorId)};
}
const plain=s=>typeof s==='string'&&s.trim()&&s.length<=4000&&!/^\s*\[/.test(s)&&!s.includes('[[OXS_');
function reportKey(ctx){const d=crypto.createHash('sha256').update(JSON.stringify(['business-team-message-report-v1',String(ctx.businessId),ctx.conversationId,ctx.messageId,ctx.actorId])).digest('hex');return d.slice(0,8)+'-'+d.slice(8,12)+'-4'+d.slice(13,16)+'-8'+d.slice(17,20)+'-'+d.slice(20,32);}
async function mutate(client,ctx,body){
 await scope(client,ctx);const row=await message(client,ctx);
 if(ctx.action==='edit'){
  if(!same(row.sender_id,ctx.actorId)||row.has_attachments||!plain(body.content))throw fail('message_not_allowed',409);
  // No history plaintext or extra body copy. Staged encryption must
  // authenticate the previous envelope before changing the source.
  const previous=await bodyEncryption.authenticateEditableTeamMessage(client,ctx);
  if(!plain(previous))throw fail('message_not_allowed',409);
  const content=body.content.trim();
  if(content===previous)return {id:row.id,content:previous,edited_at:row.edited_at};
  const expected=body.expectedEditedAt??null;
  if(expected!==(row.edited_at?new Date(row.edited_at).toISOString():null))throw fail('message_edit_conflict',409);
  const {rows:[saved]}=await client.query(`UPDATE business_messages SET content=$3,is_edited=TRUE,edited_by_id=$4,
    edited_at=GREATEST(clock_timestamp(),COALESCE(edited_at+interval '1 millisecond',clock_timestamp())),updated_at=NOW()
    WHERE id=$1 AND conversation_id=$2 RETURNING id,content,edited_at`,[ctx.messageId,ctx.conversationId,content,ctx.actorId]);
  await bodyEncryption.captureIfStaged(client,{id:ctx.messageId,conversationId:ctx.conversationId,businessId:ctx.businessId});
  return saved;
 }
 if(ctx.action==='report'){
  if(same(row.sender_id,ctx.actorId)||!reasons.has(body.reason)||body.description)throw fail('validation_failed',400);
  const requestId=reportKey(ctx);
  const {rows:[prior]}=await client.query('SELECT id,customer_id,linked_type,linked_id,metadata FROM support_conversations WHERE client_request_id=$1',[requestId]);
  if(prior&&(!same(prior.customer_id,ctx.actorId)||prior.linked_type!=='business_team_message'||!same(prior.linked_id,ctx.messageId)||prior.metadata?.reason!==body.reason))throw fail('message_report_conflict',409);
  if(prior)return {success:true,reportId:prior.id};
  const result=await createSupportCase(client,{userId:ctx.actorId,subject:'Business team message report',message:'Business team message reported for review.',area:'safety',category:'business_message_report',linkedType:'business_team_message',linkedId:ctx.messageId,metadata:{businessId:String(ctx.businessId),conversationId:ctx.conversationId,reason:body.reason},clientRequestId:requestId});
  return {success:true,reportId:result.id};
 }
 const reactionCode=reactions.indexOf(body.reaction)+1;
 if(!reactionCode)throw fail('validation_failed',400);
 if(ctx.action==='add')await client.query('INSERT INTO business_message_reactions(message_id,user_id,reaction) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[ctx.messageId,ctx.actorId,reactionCode]);
 else if(ctx.action==='remove')await client.query('DELETE FROM business_message_reactions WHERE message_id=$1 AND user_id=$2 AND reaction=$3',[ctx.messageId,ctx.actorId,reactionCode]);
 else throw fail();
 return {allReactions:(await reactionRows(client,[ctx.messageId],ctx.actorId)).map(({message_id,...r})=>r)};
}
module.exports={scope,readActions,mutate};

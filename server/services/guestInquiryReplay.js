'use strict';

const AppError=require('../utils/appError');
const guestMessageEncryption=require('../security/guestProfileMessageEncryption');
const inboundEncryption=require('../security/guestInboundBodyEncryption');

function conflict(){
  return new AppError('Guest inquiry retry could not be resolved',409,'idempotency_conflict');
}

// The public client key is a globally unique retry selector, not a guest
// bearer. A legacy session's original message and creation event establish
// its route, original body/name and key. Use only current matching target
// metadata; after support reassignment there is no immutable historical
// original target to prove, so reject rather than infer one.
async function resolveLegacyGuestReplay(client,{key,helperId,businessId,guestName,email,message,consentMonitoring}){
  const strict=guestMessageEncryption.READ_GUEST_PROFILE_MESSAGES;
  const fields=['id','message'];
  const result=await client.query(
    `SELECT g.id AS replay_session_id, ${strict?guestMessageEncryption.projection(fields,true,'gm'):'gm.id'}
       FROM guest_profile_chat_inbound g
       JOIN guest_profile_chat_messages gm ON gm.session_id=g.id AND gm.client_message_id=g.client_request_id
       WHERE g.client_request_id=$1
         AND g.helper_id IS NOT DISTINCT FROM $2::uuid
         AND g.business_id IS NOT DISTINCT FROM $3::integer
         AND gm.sender_name=$4 AND g.guest_email=$5
         AND g.guest_consent_monitoring IS NOT DISTINCT FROM $6::boolean
         AND g.helper_claimed_from_ai_at IS NULL
         AND gm.sender_type='guest'
         AND EXISTS(SELECT 1 FROM chat_monitoring_log l WHERE l.session_id=g.id AND l.event_type='session_created')
         ${strict?'':'AND gm.message=$7'}
       LIMIT 1 FOR UPDATE OF g,gm`,
    [key,helperId,businessId,guestName,email,consentMonitoring,...(strict?[]:[message])]
  );
  const row=result.rows[0];
  if(!row||!row.replay_session_id||row.id==null)throw conflict();
  if(strict){
    // No unauthenticated body fallback for the already staged guest table.
    try{
      if(guestMessageEncryption.present(row,fields,row.replay_session_id,true).message!==message)throw conflict();
    }catch{throw conflict();}
  }
  return {sessionId:row.replay_session_id,messageId:row.id};
}

// Leave-message creation stores the original sanitized nonempty value on the
// inbound row instead of an initial keyed guest message. Both route families
// share the key index, so reject evidence of the other creation route.
async function resolveLeaveMessageReplay(db,{key,helperId,businessId,guestName,email,message}){
  const strict=inboundEncryption.READ_GUEST_INBOUND_BODY;
  const {rows}=await db.query(
    `SELECT g.id,g.created_at${strict?', '+inboundEncryption.projection('g',true):''}
       FROM guest_profile_chat_inbound g
       WHERE g.client_request_id=$1
         AND g.helper_id IS NOT DISTINCT FROM $2::uuid
         AND g.business_id IS NOT DISTINCT FROM $3::integer
         AND g.guest_name=$4 AND g.guest_email=$5 ${strict?'':'AND g.message=$6'}
         AND g.helper_claimed_from_ai_at IS NULL
         AND NOT EXISTS(SELECT 1 FROM chat_monitoring_log l WHERE l.session_id=g.id AND l.event_type='session_created')
         AND NOT EXISTS(SELECT 1 FROM guest_profile_chat_messages gm
                        WHERE gm.session_id=g.id AND gm.client_message_id=g.client_request_id)
       LIMIT 1`,[key,helperId,businessId,guestName,email,...(strict?[]:[message])]
  );
  if(!rows[0])throw conflict();
  if(strict){
    try{if(inboundEncryption.present(rows[0],rows[0].id,true).message!==message)throw conflict();}
    catch{throw conflict();}
  }
  return {id:rows[0].id,created_at:rows[0].created_at};
}
module.exports={resolveLegacyGuestReplay,resolveLeaveMessageReplay};

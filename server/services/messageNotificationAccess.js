'use strict';

// An already-selected notification recipient is eligible only while they
// can read this exact message's conversation. Never enumerate new people
// here. Preserve direct/admin/support parties and existing site contacts.
const { conversationParticipantSql }=require('./chatThreadAccess');

function eligibleRecipientSql(messageParam,conversationParam,recipientParam,muteParam,{lockSubject=false}={}){
  for(const param of [messageParam,conversationParam,recipientParam,muteParam]){
    if(!/^\$\d+$/.test(param))throw new TypeError('Invalid notification scope parameter');
  }
  return `EXISTS (
    SELECT 1 FROM conversations c
      JOIN messages m ON m.conversation_id=c.id
      JOIN users sender ON sender.id=m.sender_id
      JOIN users recipient ON recipient.id=${recipientParam}
    WHERE c.id=${conversationParam} AND m.id=${messageParam}
      AND m.deleted_at IS NULL AND m.sender_id<>${recipientParam}
      AND recipient.deleted_at IS NULL
      AND NOT (sender.pseudonymized_at IS NOT NULL AND sender.deleted_at IS NOT NULL)
      AND ${conversationParticipantSql(recipientParam,{includeSiteContact:true})}
      ${lockSubject?'FOR SHARE OF sender,recipient':''}
  ) AND NOT EXISTS (
    SELECT 1 FROM conversation_mutes WHERE user_id=${recipientParam} AND conversation_key=${muteParam}
  )`;
}

module.exports={eligibleRecipientSql};

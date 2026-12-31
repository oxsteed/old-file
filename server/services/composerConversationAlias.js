'use strict';
const { conversationParticipantSql } = require('./chatThreadAccess');
const { businessMessageScopeSql } = require('./businessMemberScope');

// A workspace UUID is an alias, never independent authority over its
// canonical message/schedule UUID. When the caller owns a transaction,
// pin workspace parent before canonical parent (same order as Hub send).
async function resolveComposerConversationAlias(db, conversationId, userId, { action = 'view', lock = false } = {}) {
  if (![false,'share','update'].includes(lock)) throw new TypeError('Invalid composer alias lock');
  if (lock) {
    const parent=await db.query('SELECT id FROM business_conversations WHERE id=$1 FOR SHARE',[conversationId]);
    if (!parent.rows.length) return null;
  }
  const {rows}=await db.query(
    `SELECT c.customer_id,c.helper_id,c.business_id,c.status,c.archived_at,
            c.id AS legacy_conversation_id,bc.status AS business_status
       FROM business_conversations bc JOIN conversations c ON c.id=bc.legacy_conversation_id
       JOIN businesses b ON b.id=bc.business_id AND b.id=c.business_id AND b.is_active=TRUE
      WHERE bc.id=$1 AND bc.conversation_type='customer' AND bc.customer_id IS NOT NULL
        AND c.customer_id=bc.customer_id
        AND (bc.customer_id=$2 OR ${businessMessageScopeSql({businessExpr:'bc.business_id',helperExpr:'bc.assigned_to_user_id',userParam:'$2',action})})
        AND ${conversationParticipantSql('$2',{action})}${lock==='update'?' FOR UPDATE OF c FOR SHARE OF b':lock==='share'?' FOR SHARE OF c,b':''}`,
    [conversationId,userId]);
  return rows.length===1?{...rows[0],is_business:true}:null;
}
module.exports={resolveComposerConversationAlias};

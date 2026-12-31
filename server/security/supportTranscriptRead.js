'use strict';

const bodies = require('./supportConversationBodyEncryption');

// Authorization is owned by the existing authenticated/guest routes. The
// export never selects an audit original; expired or redacted content is
// masked by the database clock, independently of the retention worker.
async function readTranscriptAfterAuthorization(client, conversationId, {
  includeInternal = false, guestTokenHash = null,
  strict = bodies.READ_SUPPORT_CONVERSATION_BODIES, env = process.env,
} = {}) {
  if (guestTokenHash !== null && (includeInternal || !/^[a-f0-9]{64}$/.test(guestTokenHash))) {
    throw new Error('Support transcript scope unavailable');
  }
  const retained = 'm.redacted_at IS NULL AND m.expires_at > clock_timestamp()';
  const removed = "CASE WHEN m.redacted_at IS NOT NULL THEN '[Message redacted]' ELSE '[Message removed under retention policy]' END";
  const metadata = 'm.message_type,m.is_agent,m.created_at';
  const guestScope = guestTokenHash !== null
    ? 'AND EXISTS (SELECT 1 FROM support_conversations sc WHERE sc.id=m.conversation_id AND sc.guest_access_token_hash=$3 AND sc.guest_token_expires_at > clock_timestamp())'
    : '';
  const params = [conversationId, includeInternal];
  if (guestTokenHash !== null) params.push(guestTokenHash);
  // Use a single clock instant per statement. CASE prevents the export from
  // fetching raw body/attachment metadata once its retention has elapsed.
  const clocked = retained.replace('clock_timestamp()', 'statement_timestamp()');
  const { rows } = await client.query(
    `SELECT ${metadata},CASE WHEN ${clocked} THEN m.attachment_name ELSE NULL END AS attachment_name,
      ${strict ? `CASE WHEN ${clocked} THEN NULL::text ELSE ${removed} END AS content,
       m.id,m.conversation_id,m.sender_id,m.channel,m.is_ai,m.edit_count,m.redacted_at,
       EXTRACT(EPOCH FROM m.created_at)::numeric(24,6)::text AS created_epoch,
       EXTRACT(EPOCH FROM m.edited_at)::numeric(24,6)::text AS edited_epoch,
       EXTRACT(EPOCH FROM m.expires_at)::numeric(24,6)::text AS expiry_epoch,
       (${clocked}) AS retained,e.content_encrypted,e.original_content_encrypted,e.original_present,e.encryption_version`
      : `CASE WHEN ${clocked} THEN m.content ELSE ${removed} END AS content`}
      FROM support_conversation_messages m
      ${strict ? `LEFT JOIN support_conversation_body_envelopes e ON e.message_id=m.id AND ${clocked}` : ''}
      WHERE m.conversation_id=$1 AND ($2::boolean OR COALESCE(m.message_type,'text') <> 'internal_note')
      ${guestScope} ORDER BY m.created_at ASC`, params);
  if (!strict) return rows;
  return rows.map(row => {
    if (String(row.conversation_id).toLowerCase() !== String(conversationId).toLowerCase()) {
      throw new Error('Support transcript scope unavailable');
    }
    const content = row.retained === true ? bodies.decryptPair(row,{env}).content : row.content;
    return {content,attachment_name:row.attachment_name,message_type:row.message_type,is_agent:row.is_agent,created_at:row.created_at};
  });
}

module.exports = {readTranscriptAfterAuthorization};

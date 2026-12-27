const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const db = require('../db');

const MessageModel = {
  async createConversation({ customerId, helperId, jobId }) {
    const result = await db.query(
      'INSERT INTO conversations (customer_id, helper_id, job_id) VALUES ($1, $2, $3) RETURNING *',
      [customerId, helperId, jobId || null]
    );
    return result.rows[0];
  },

  async findConversationById(id, userId) {
    const result = await db.query(
      'SELECT * FROM conversations WHERE id = $1 AND (customer_id = $2 OR helper_id = $2)',
      [id, userId]
    );
    return result.rows[0];
  },

  async findConversationsByUserId(userId) {
    const result = await db.query(
      'SELECT * FROM conversations WHERE customer_id = $1 OR helper_id = $1 ORDER BY last_message_at DESC NULLS LAST',
      [userId]
    );
    return result.rows;
  },

  async createMessage({ conversationId, senderId, content, messageType }) {
    const result = await primaryMessageEncryption.insertMessage(db, 'modelFull', false,
      [conversationId, senderId, content, messageType || 'text']
    );
    await db.query('UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1', [conversationId]);
    return result.rows[0];
  },

  async findMessagesByConversation(conversationId, limit = 50, offset = 0) {
    const result = await db.query(
      `SELECT ${primaryMessageEncryption.fullProjection()} FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC LIMIT $2 OFFSET $3`,
      [conversationId, limit, offset]
    );
    return primaryMessageEncryption.presentRows(result.rows, conversationId);
  },

  async markAsRead(conversationId, userId) {
    const result = await db.query(
      `UPDATE messages SET is_read = TRUE, read_at = NOW() WHERE conversation_id = $1 AND sender_id != $2 AND is_read = FALSE RETURNING ${primaryMessageEncryption.fullProjection()}`,
      [conversationId, userId]
    );
    return primaryMessageEncryption.presentRows(result.rows, conversationId);
  },

  async getUnreadCount(userId) {
    const result = await db.query(
      `SELECT COUNT(*) FROM messages m
       JOIN conversations c ON m.conversation_id = c.id
       WHERE (c.customer_id = $1 OR c.helper_id = $1)
         AND m.sender_id != $1 AND m.is_read = FALSE`,
      [userId]
    );
    return parseInt(result.rows[0].count);
  }
};

module.exports = MessageModel;

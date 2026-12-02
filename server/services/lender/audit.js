'use strict';

const pool = require('../../db');

async function recordLenderAudit(client, { eventType, entityType, entityId, actorUserId, payload }) {
  const db = client || pool;
  await db.query(
    `INSERT INTO lender_audit_events (event_type, entity_type, entity_id, actor_user_id, payload)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [eventType, entityType, entityId || null, actorUserId || null, JSON.stringify(payload || {})],
  );
}

module.exports = { recordLenderAudit };
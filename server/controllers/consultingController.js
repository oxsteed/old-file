'use strict';

const logger = require('../utils/logger');

// Group 10 Slice E (G10-39 residual, D-1430): the legacy intake handlers
// are deleted. POST /consulting/submit (submitConsultingRequest), GET
// /consulting/areas, GET /consulting/tiers, and GET /consulting/:id had
// zero UI callers — the only importer of their client wrappers was the
// deleted client/src/api/consulting.js, and the live intake is POST
// /consulting/business-launch/submit. What remains is the live
// client-portal list, GET /consulting/my-sessions.
exports.getUserConsultingSessions = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const db = require('../db');
    const client = await db.connect();

    try {
      const result = await client.query(
        `SELECT id, email, first_name, last_name, business_name, service_tier, status, scheduled_at, created_at
         FROM consulting_sessions
         WHERE user_id = $1 AND status <> 'archived'
         ORDER BY created_at DESC
         LIMIT 50`,
        [req.user.id]
      );

      return res.json(result.rows);
    } finally {
      client.release();
    }
  } catch (err) {
    logger.error('Error fetching consulting sessions', { error: err.message, userId: req.user?.id });
    return res.status(500).json({ error: 'Failed to fetch consulting sessions' });
  }
};

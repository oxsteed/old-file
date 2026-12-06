'use strict';

/**
 * Read-only v1 business surface for API-key callers (Group 19 slice 4,
 * G19-A2; D-1374).
 *
 *   GET /api/v1/businesses/:businessId             business profile
 *   GET /api/v1/businesses/:businessId/integrations masked integration summary
 *   GET /api/v1/businesses/:businessId/webhooks    active webhook list
 *
 * This is auth for existing business-owner reads, not a new capability:
 * every field here is data the owner already reads through the
 * session-authenticated hub (getIntegrations / listWebhooks / the
 * business profile). The key holder sees only their own business: a
 * key used on another business's id is a plain 404 (WP-056), and a
 * valid key on a write is a 403 api_key_read_only. There is no
 * session fallback: without a valid key every route is a 401.
 */

const express = require('express');
const pool = require('../db');
const { authenticateApiKey } = require('../middleware/apiKeyAuth');

const router = express.Router();

router.use(authenticateApiKey);

function ownBusiness(req, res) {
  const businessId = Number(req.params.businessId);
  if (!Number.isInteger(businessId) || businessId !== req.apiKey.businessId) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }
  return businessId;
}

router.get('/:businessId', async (req, res, next) => {
  try {
    const businessId = ownBusiness(req, res);
    if (businessId == null) return;
    const { rows } = await pool.query(
      `SELECT id, business_name, business_type, is_active, created_at
         FROM businesses WHERE id = $1`,
      [businessId],
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    const row = rows[0];
    return res.json({
      id: row.id,
      name: row.business_name,
      type: row.business_type || null,
      active: !!row.is_active,
      createdAt: row.created_at || null,
    });
  } catch (e) {
    return next(e);
  }
});

router.get('/:businessId/integrations', async (req, res, next) => {
  try {
    const businessId = ownBusiness(req, res);
    if (businessId == null) return;
    // Group 19 slice 5 (D-1386): the v1 surface is the live surface, so
    // it reads the PRODUCTION rows only. A test row must never leak its
    // config into the masked summary, and with two rows per type the
    // byType map would otherwise pick whichever row the query returned
    // last.
    const { rows } = await pool.query(
      `SELECT integration_type, is_connected, is_enabled, config_json
         FROM business_integrations WHERE business_id = $1 AND environment = 'production'`,
      [businessId],
    );
    const { rows: webhookRows } = await pool.query(
      `SELECT COUNT(*) AS cnt FROM business_webhooks
        WHERE business_id = $1 AND is_active = TRUE AND environment = 'production'`,
      [businessId],
    );
    const byType = {};
    for (const row of rows) byType[row.integration_type] = row;
    const apiConfig = (byType.api_access && byType.api_access.config_json) || {};
    const apiKeyLast4 = apiConfig.api_key_last4 || null;
    const previousExpiresAt = apiConfig.previous_api_key_expires_at || null;
    const previousInGrace = previousExpiresAt
      && Number.isFinite(new Date(previousExpiresAt).getTime())
      && new Date(previousExpiresAt).getTime() > Date.now();
    return res.json({
      api_key_masked: apiKeyLast4 ? `••••••••${apiKeyLast4}` : null,
      previous_api_key_masked: previousInGrace && apiConfig.previous_api_key_last4
        ? `••••••••${apiConfig.previous_api_key_last4}` : null,
      previous_api_key_expires_at: previousInGrace ? previousExpiresAt : null,
      stripe_connected: !!((byType.stripe && byType.stripe.is_connected)),
      webhooks_enabled: (parseInt(webhookRows[0].cnt, 10) || 0) > 0,
      sms_enabled: !!((byType.sms_notifications && byType.sms_notifications.is_enabled)),
      calendar_sync_enabled: !!((byType.google_calendar
        && (byType.google_calendar.is_enabled || byType.google_calendar.is_connected))),
    });
  } catch (e) {
    if (e.code === '42P01') return res.status(503).json({ error: 'Business integration tables are not yet migrated.' });
    return next(e);
  }
});

router.get('/:businessId/webhooks', async (req, res, next) => {
  try {
    const businessId = ownBusiness(req, res);
    if (businessId == null) return;
    const { rows } = await pool.query(
      `SELECT id, webhook_url AS url, event_types AS events, is_active, created_at
         FROM business_webhooks
        WHERE business_id = $1 AND is_active = TRUE AND environment = 'production'
        ORDER BY created_at DESC`,
      [businessId],
    );
    return res.json(rows.map((row) => ({
      id: row.id,
      url: row.url,
      events: row.events,
      is_active: row.is_active,
      created_at: row.created_at,
    })));
  } catch (e) {
    if (e.code === '42P01') return res.json([]);
    return next(e);
  }
});

// A valid key outside its read-only scope is a 403, not a 404: the
// caller authenticated, but the key never grants a write. An unknown
// v1 path is a 404 like any other unknown route.
router.use((req, res) => {
  if (req.method === 'GET') return res.status(404).json({ error: 'Not found' });
  return res.status(403).json({
    error: 'API keys are read-only.',
    code: 'api_key_read_only',
  });
});

module.exports = router;

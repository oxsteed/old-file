'use strict';

/**
 * Service-account credential inventory routes (Group 19 slice 4,
 * items 961 / G19-A8; D-1371/D-1372).
 *   app.use('/api/me/service-account-credentials', meRouter)
 *   app.use('/api/admin/service-account-credentials', adminRouter)
 *
 * Thin HTTP layer: validation, flags and error mapping. The service
 * owns authority and scoping; an admin list is kind-scoped to the
 * reviewer's provisioning kinds, and an applicant sees only their own
 * rows. A revoke is audit-logged by the service and, for a business
 * API key, clears the live key at the same time.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const logger = require('../utils/logger');
const service = require('../services/serviceAccountCredentials');

function fail(res, e, ctx) {
  const status = e && (e.statusCode || e.status);
  if (status && status < 500 && e.code) {
    const body = { error: e.message, code: e.code };
    if (e.current) body.current = e.current;
    return res.status(status).json(body);
  }
  logger.error('service-account credentials request failed', { ctx, error: e && e.message, code: e && e.code });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal_error' });
}

const wrap = (ctx, fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { return fail(res, e, ctx); }
};

const meRouter = express.Router();

meRouter.get('/', authenticate, wrap('me.service-account-credentials.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.listForOwner({ userId: req.user.id }));
}));

const adminRouter = express.Router();
adminRouter.use(authenticate, requireAdmin);

adminRouter.get('/', wrap('admin.service-account-credentials.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.listForAdmin({
    reviewer: req.user,
    status: req.query.status || null,
    credentialType: req.query.credential_type || null,
    businessId: req.query.business_id || null,
  }));
}));

adminRouter.post('/:id/revoke', rejectImpersonated, wrap('admin.service-account-credentials.revoke', async (req, res) => {
  const result = await service.revoke({
    reviewerId: req.user.id, id: req.params.id, reason: req.body?.reason ?? null,
  });
  return res.json(result);
}));

module.exports = { meRouter, adminRouter };

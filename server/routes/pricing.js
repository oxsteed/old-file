'use strict';
const router = require('express').Router();
const db = require('../db');
const registry = require('../pricing/pricingRegistry');
const service = require('../pricing/pricingService');
const { authenticate } = require('../middleware/auth');
const { requireSuperAdmin } = require('../middleware/adminAuth');

function fail(res, err) {
  const status = err.code === 'pricing_two_admin_required' ? 403
    : /missing|not_draft|no_rollback/.test(err.code || '') ? 404 : 400;
  return res.status(status).json({ error: err.message, code: err.code || 'pricing_error' });
}

// Public registry: exact published rates (D-P1), invite-only price hidden.
router.get('/', async (req, res) => {
  const rules = await service.loadRules(db);
  res.json(registry.publicRegistry(rules));
});

// Public calculator quote. No snapshot: a preview is not a transaction.
router.post('/quote', async (req, res) => {
  try {
    const { channel, amountMinor, currency, country, paymentMethod } = req.body || {};
    res.json(await service.quoteWithDb(db, { channel, amountMinor, currency, country, paymentMethod }));
  } catch (err) { fail(res, err); }
});

// Checkout preview is the same quote engine, named for checkout callers so
// preview, receipt and payout preview cannot drift.
router.post('/checkout-preview', async (req, res) => {
  try {
    const { channel, amountMinor, currency, country, paymentMethod } = req.body || {};
    res.json(await service.quoteWithDb(db, { channel, amountMinor, currency, country, paymentMethod }));
  } catch (err) { fail(res, err); }
});

// Immutable snapshot for a real subject (booking, order, verification,
// station transaction). Authenticated; snapshots are never updated.
router.post('/quotes', authenticate, async (req, res) => {
  try {
    const { channel, amountMinor, currency, country, paymentMethod, subjectType, subjectId } = req.body || {};
    const quote = await service.quoteWithDb(db, { channel, amountMinor, currency, country, paymentMethod });
    const row = await service.snapshotQuote(db, {
      quote, subjectType, subjectId, createdBy: req.user && req.user.id,
    });
    res.status(201).json({ id: row.id, quote });
  } catch (err) { fail(res, err); }
});

// Admin registry: draft, two-admin approval, rollback draft, audit, impact.
router.get('/admin/rules', requireSuperAdmin, async (req, res) => {
  const status = ['active', 'draft', 'superseded'].includes(req.query.status)
    ? req.query.status : 'active';
  res.json({ rules: await service.loadRules(db, { status }) });
});
router.post('/admin/drafts', requireSuperAdmin, async (req, res) => {
  try {
    const { channel, changes, effectiveFrom } = req.body || {};
    const draft = await service.createDraft(db, {
      channel, changes, effectiveFrom, createdBy: req.user && req.user.id,
    });
    const impact = service.impactPreview({
      currentRules: await service.loadRules(db), draftRule: draft,
    });
    res.status(201).json({ draft, impact });
  } catch (err) { fail(res, err); }
});
router.post('/admin/drafts/:id/approve', requireSuperAdmin, async (req, res) => {
  try {
    res.json({ rule: await service.approveDraft(db, {
      ruleId: req.params.id, approvedBy: req.user && req.user.id,
    }) });
  } catch (err) { fail(res, err); }
});
router.post('/admin/rollback', requireSuperAdmin, async (req, res) => {
  try {
    res.status(201).json({ draft: await service.rollback(db, {
      channel: (req.body || {}).channel, actorId: req.user && req.user.id,
    }) });
  } catch (err) { fail(res, err); }
});
router.get('/admin/audit', requireSuperAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT * FROM pricing_rule_audit ORDER BY created_at DESC LIMIT 100');
    res.json({ audit: rows });
  } catch { res.json({ audit: [] }); }
});

module.exports = router;

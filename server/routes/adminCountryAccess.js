'use strict';

// Item 28 (Emile, 2026-12-13): admin country allowlist API.
// Mounted at /api/admin/country-access. Gate: requireAdmin plus the
// manage_operations grant (super-admins pass via requirePermission), the
// same grant as the markets and licenses admin pages. Impersonated
// sessions are rejected on writes. Two-admin approval is deliberately NOT
// required (Emile's call); every change is audited with actor and reason
// in country_access_audit, in the same transaction as the change.

const router = require('express').Router();
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const countryAccess = require('../services/countryAccessService');
const logger = require('../utils/logger');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.use(requireAdmin, requirePermission('manage_operations'));

router.get(
  '/',
  wrap(async (req, res) => {
    const [countries, audit] = await Promise.all([
      countryAccess.listCountries(),
      countryAccess.listAudit(req.query.limit),
    ]);
    res.json({ countries, audit });
  })
);

router.put(
  '/:code',
  rejectImpersonated,
  wrap(async (req, res) => {
    const { isOpen, reason } = req.body || {};
    if (typeof isOpen !== 'boolean') {
      return res.status(400).json({
        error: 'isOpen (boolean) is required.',
        code: 'is_open_required',
      });
    }
    try {
      const country = await countryAccess.setCountryAccess({
        code: req.params.code,
        isOpen,
        reason,
        actorId: req.user.id,
      });
      logger.info('countryAccess: country state changed', {
        code: country.code,
        isOpen: country.isOpen,
        previousIsOpen: country.previousIsOpen,
        actorId: req.user.id,
      });
      return res.json({ country });
    } catch (err) {
      if (err.status === 400) {
        return res.status(400).json({ error: err.message, code: err.code });
      }
      throw err;
    }
  })
);

module.exports = router;

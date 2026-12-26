'use strict';

// Statement Center router: personalized per-product statement readiness for
// the signed-in user. Self-contained Express router; it is NOT mounted here.
// Mount line (do not edit server/index.js from the workstream):
//   app.use('/api', require('./routes/statementCenter'));
// which yields GET /api/statements/center.
//
// Authenticated only: every query is scoped server-side to req.user.id, so a
// caller can only ever see their own statement surface.

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { getStatementCenter } = require('../services/statementCenterService');
const { getMonthlyOverview, renderMonthlyOverviewPdf } = require('../services/statementOverviewService');

const router = express.Router();

router.get('/statements/center/overview', authenticate, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.set('Pragma', 'no-cache');
    res.json(await getMonthlyOverview(req.user.id, {
      period: req.query.period,
      owner: req.query.owner,
    }));
  } catch (error) {
    next(error);
  }
});

router.get('/statements/center/overview.pdf', authenticate, async (req, res, next) => {
  try {
    const { overview, body } = await renderMonthlyOverviewPdf(req.user.id, {
      period: req.query.period,
      owner: req.query.owner,
    });
    res.set({
      'Cache-Control': 'private, no-store',
      'Pragma': 'no-cache',
      'Content-Type': 'application/pdf',
      'Content-Length': String(body.length),
      'Content-Disposition': `attachment; filename="monthly-overview-${overview.period}.pdf"`,
      'X-Content-Type-Options': 'nosniff',
    });
    res.send(body);
  } catch (error) {
    next(error);
  }
});

router.get('/statements/center', authenticate, async (req, res, next) => {
  try {
    // Personal financial surface: never cacheable, never shared.
    res.set('Cache-Control', 'private, no-store');
    res.set('Pragma', 'no-cache');
    res.json(await getStatementCenter(req.user.id));
  } catch (error) {
    next(error);
  }
});

module.exports = router;

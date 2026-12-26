'use strict';

/**
 * Writing Assistant API.
 *   User router  mounted at /api/writing-assistant
 *   Admin router mounted at /api/admin/writing-assistant
 *
 * Honesty rules enforced here, not just in the client:
 * - opt-in first: check/rewrite refuse (403 writing_opt_in_required)
 *   until the user enabled the assistant; no text is processed before.
 * - AI actions refuse with 503 ai_unavailable when Ollama is not
 *   verified healthy right now; the client hides them in that state.
 * - style guides are Pro/business only (403 style_guide_pro_required);
 *   basic checking is free for every signed-in user.
 * - an admin kill switch turns the whole surface off (404), so no
 *   client can present an option that cannot complete.
 * Text is processed in memory only and never stored or logged.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { chatLimiter } = require('../middleware/rateLimiter');
const logger = require('../utils/logger');
const {
  LOCALES, SURFACES, REWRITE_MODES, TONES, MAX_TEXT_LENGTH,
  normalizeLocale, checkWriting, rewriteWriting,
} = require('../services/writingAssistant');
const { getAiAvailability } = require('../services/aiAvailability');
const { store } = require('../services/writingAssistantStore');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function surfaceOf(req) {
  const surface = String(req.body?.surface || 'other');
  return SURFACES.includes(surface) ? surface : 'other';
}

function textOf(req, res) {
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  if (!text.trim()) {
    res.status(400).json({ success: false, code: 'empty_text' });
    return null;
  }
  if (text.length > MAX_TEXT_LENGTH) {
    res.status(400).json({ success: false, code: 'text_too_long', maxLength: MAX_TEXT_LENGTH });
    return null;
  }
  return text;
}

async function requireEnabledAndOptedIn(req, res) {
  const settings = await store.getSettings();
  if (!settings.enabled) {
    res.status(404).json({ success: false, code: 'writing_assistant_disabled' });
    return false;
  }
  const preference = await store.getPreference(req.user.id);
  if (!preference.optedIn) {
    res.status(403).json({ success: false, code: 'writing_opt_in_required' });
    return false;
  }
  return true;
}

async function resolveStyleGuide(req) {
  const entitlement = await store.styleGuideEntitlement(req.user);
  if (!entitlement.entitled) return { entitlement, guide: null };
  const businessId = Number(req.body?.businessId || req.query?.businessId) || null;
  if (businessId && entitlement.businessIds.includes(businessId)) {
    const guide = await store.getStyleGuide(req.user.id, businessId);
    if (guide) return { entitlement, guide };
  }
  return { entitlement, guide: await store.getStyleGuide(req.user.id, null) };
}

function recordUsage(req, action, locale, issueCount) {
  // Counts only; a usage-write failure never blocks the writing help.
  store.recordUsage({
    userId: req.user.id, surface: surfaceOf(req), action, locale, issueCount,
  }).catch((err) => logger.warn?.('[writingAssistant] usage record failed', { error: err.message }));
}

const router = express.Router();
router.use(authenticate);

router.get('/status', wrap(async (req, res) => {
  const [settings, preference, entitlement, ai] = await Promise.all([
    store.getSettings(),
    store.getPreference(req.user.id),
    store.styleGuideEntitlement(req.user),
    getAiAvailability(),
  ]);
  res.json({
    success: true,
    available: settings.enabled,
    optedIn: preference.optedIn,
    // AI is shown only while verified healthy (item 13 honesty rule).
    aiAvailable: settings.enabled && ai.available === true,
    styleGuideEntitled: entitlement.entitled,
    styleGuideVia: entitlement.via,
    businessIds: entitlement.businessIds,
    locales: LOCALES,
    tones: TONES,
    maxLength: MAX_TEXT_LENGTH,
  });
}));

router.put('/preferences', rejectImpersonated, wrap(async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({ success: false, code: 'enabled_required' });
  }
  const preference = await store.setPreference(req.user.id, req.body.enabled);
  return res.json({ success: true, ...preference });
}));

router.post('/check', rejectImpersonated, wrap(async (req, res) => {
  const text = textOf(req, res);
  if (text == null) return undefined;
  if (!(await requireEnabledAndOptedIn(req, res))) return undefined;
  const { guide } = await resolveStyleGuide(req);
  const result = checkWriting({
    text, locale: normalizeLocale(req.body?.locale), styleGuide: guide,
  });
  recordUsage(req, 'check', result.locale, result.issues.length);
  return res.json({ success: true, ...result });
}));

// Ollama calls are the expensive path: chatLimiter bounds them per IP
// on top of the global authenticated limiter.
router.post('/rewrite', rejectImpersonated, chatLimiter, wrap(async (req, res) => {
  const text = textOf(req, res);
  if (text == null) return undefined;
  const mode = String(req.body?.mode || 'rewrite');
  if (!REWRITE_MODES.includes(mode)) {
    return res.status(400).json({ success: false, code: 'invalid_mode' });
  }
  if (!(await requireEnabledAndOptedIn(req, res))) return undefined;
  const { guide } = await resolveStyleGuide(req);
  const result = await rewriteWriting({
    text,
    mode,
    tone: req.body?.tone,
    locale: normalizeLocale(req.body?.locale),
    targetLocale: normalizeLocale(req.body?.targetLocale || 'en'),
    styleGuide: guide,
  });
  if (!result.ok) {
    const status = result.code === 'ai_unavailable' ? 503 : 422;
    return res.status(status).json({ success: false, code: result.code });
  }
  recordUsage(req, mode, result.locale, 0);
  return res.json({ success: true, ...result });
}));

async function requireStyleGuideEntitlement(req, res) {
  const entitlement = await store.styleGuideEntitlement(req.user);
  if (!entitlement.entitled) {
    res.status(403).json({ success: false, code: 'style_guide_pro_required' });
    return null;
  }
  const businessId = Number(req.body?.businessId || req.query?.businessId) || null;
  if (businessId && !entitlement.businessIds.includes(businessId)) {
    res.status(403).json({ success: false, code: 'business_access_required' });
    return null;
  }
  return { entitlement, businessId };
}

router.get('/style-guide', wrap(async (req, res) => {
  const gate = await requireStyleGuideEntitlement(req, res);
  if (!gate) return undefined;
  const guide = await store.getStyleGuide(req.user.id, gate.businessId);
  return res.json({ success: true, guide });
}));

router.put('/style-guide', rejectImpersonated, wrap(async (req, res) => {
  const gate = await requireStyleGuideEntitlement(req, res);
  if (!gate) return undefined;
  const guide = await store.saveStyleGuide(req.user.id, {
    businessId: gate.businessId,
    terms: req.body?.terms,
    tone: req.body?.tone,
  });
  return res.json({ success: true, guide });
}));

router.delete('/style-guide', rejectImpersonated, wrap(async (req, res) => {
  const gate = await requireStyleGuideEntitlement(req, res);
  if (!gate) return undefined;
  await store.deleteStyleGuide(req.user.id, gate.businessId);
  return res.json({ success: true, deleted: true });
}));

// Admin: aggregate counts only. No endpoint returns user text because no
// text is stored. The kill switch is the one write.
const adminRouter = express.Router();
adminRouter.use(requireAdmin, requirePermission('manage_operations'));

adminRouter.get('/', wrap(async (req, res) => {
  const [settings, stats, ai] = await Promise.all([
    store.getSettings(), store.adminStats(), getAiAvailability(),
  ]);
  res.json({
    success: true,
    settings,
    aiAvailable: ai.available === true,
    aiReason: ai.reason || null,
    stats,
  });
}));

adminRouter.put('/settings', rejectImpersonated, wrap(async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') {
    return res.status(400).json({ success: false, code: 'enabled_required' });
  }
  const settings = await store.setSettings(req.body.enabled, req.user.id);
  logger.info?.('[writingAssistant] admin kill switch changed', {
    enabled: settings.enabled, actorId: req.user.id,
  });
  return res.json({ success: true, settings });
}));

module.exports = { router, adminRouter };

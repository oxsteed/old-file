'use strict';

// server/controllers/pageVisibilityController.js
// Admin control over public page visibility (D-1756..D-1764). The admin
// searches the generated route registry (server/pageVisibilityRoutes.json),
// hides a route (exact) or a whole section (/x/*) with a required reason,
// restores it, and reads the append-only audit log. Hiding is a single
// admin action (D-1757); the grant is manage_page_visibility (D-1758),
// held by super-admins via the requirePermission bypass in
// server/middleware/adminAuth.js.
//
// Search rows come from the registry left-joined to the rules table: a
// pattern with no rule is visible, and a pattern covered by a section rule
// is hidden by that section rule (the row reports the section rule's
// scope, reason, and actor so Restore targets the rule that hides it).

const db = require('../db');
const logger = require('../utils/logger');
const { logAdminAction } = require('../services/auditService');
const pageVisibility = require('../services/pageVisibility');
const { hasGlobalGrant } = require('../middleware/adminAuth');

const { REASONS } = pageVisibility;

// ─── GET /api/admin/page-visibility/search ───────────────────────────────────
// q matches the registry path or title (substring, case-insensitive); empty
// q means browse. section is a first-segment value or "all". visibility is
// all | visible | hidden.

exports.searchRoutes = async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().toLowerCase();
    const section = String(req.query.section || 'all');
    const visibility = String(req.query.visibility || 'all').toLowerCase();
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;

    if (!['all', 'visible', 'hidden'].includes(visibility)) {
      return res.status(400).json({ error: 'Invalid visibility filter.' });
    }
    const sections = pageVisibility.registrySections();
    if (section !== 'all' && !sections.has(section)) {
      return res.status(400).json({ error: 'Invalid section filter.' });
    }

    const routes = pageVisibility.listRoutes();
    const rules = await pageVisibility.listRules();
    const exactByPattern = new Map();
    const sectionRules = [];
    for (const rule of rules) {
      if (!rule.is_hidden) continue;
      if (rule.scope === 'section') sectionRules.push(rule);
      else exactByPattern.set(rule.pattern, rule);
    }
    const sectionRuleFor = (routePath) => sectionRules.find(
      (rule) => pageVisibility.ruleMatches(rule, routePath),
    );

    let results = routes.map((route) => {
      const exact = exactByPattern.get(route.path);
      const covering = exact ? null : sectionRuleFor(route.path);
      const rule = exact || covering || null;
      return {
        pattern: route.path,
        scope: rule ? rule.scope : 'exact',
        section: route.section,
        title: route.title,
        is_hidden: !!rule,
        hidden_reason: rule ? rule.hidden_reason : null,
        hidden_by: rule ? rule.hidden_by : null,
        hidden_by_name: rule ? rule.hidden_by_name : null,
        hidden_at: rule ? rule.hidden_at : null,
        hidden_note: rule ? rule.hidden_note : null,
      };
    });

    if (q) {
      results = results.filter(
        (row) => row.pattern.toLowerCase().includes(q) || row.title.toLowerCase().includes(q),
      );
    }
    if (section !== 'all') results = results.filter((row) => row.section === section);
    if (visibility === 'hidden') results = results.filter((row) => row.is_hidden);
    if (visibility === 'visible') results = results.filter((row) => !row.is_hidden);

    const total = results.length;
    const pageRows = results.slice(offset, offset + limit);
    return res.json({ results: pageRows, page, limit, total, hasMore: offset + pageRows.length < total });
  } catch (err) {
    logger.error('pageVisibility search error', { err, adminId: req.user?.id });
    return res.status(500).json({ error: 'Search failed.' });
  }
};

// ─── GET /api/admin/page-visibility/counts ───────────────────────────────────

exports.getCounts = async (req, res) => {
  try {
    const routes = pageVisibility.listRoutes();
    const rules = await pageVisibility.listRules();
    const hiddenRules = rules.filter((rule) => rule.is_hidden);
    const sectionRules = hiddenRules.filter((rule) => rule.scope === 'section');
    const exactHidden = new Set(
      hiddenRules.filter((rule) => rule.scope === 'exact').map((rule) => rule.pattern),
    );
    let hiddenNow = exactHidden.size;
    for (const route of routes) {
      if (exactHidden.has(route.path)) continue;
      if (sectionRules.some((rule) => pageVisibility.ruleMatches(rule, route.path))) hiddenNow += 1;
    }
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS count FROM page_visibility_audit
        WHERE created_at >= date_trunc('month', NOW())`,
    );
    return res.json({
      total_routes: routes.length,
      hidden_now: hiddenNow,
      sections_hidden: new Set(sectionRules.map((rule) => rule.pattern.split('/')[1])).size,
      actions_this_month: rows[0]?.count || 0,
    });
  } catch (err) {
    logger.error('pageVisibility counts error', { err, adminId: req.user?.id });
    return res.status(500).json({ error: 'Could not load counts.' });
  }
};

// ─── POST /api/admin/page-visibility/hide ────────────────────────────────────
// Body: { pattern, scope, reason, note? }. reason is required and must be
// in the D-1764 set. pattern must be a registry route (exact) or a valid
// section pattern; admin/auth/system patterns are rejected with 400.

exports.hideRoute = async (req, res) => {
  try {
    const { pattern, scope, reason, note } = req.body || {};
    if (!reason || !REASONS.includes(reason)) {
      return res.status(400).json({ error: `reason must be one of: ${REASONS.join(', ')}.` });
    }
    const validationError = pageVisibility.validateHideable(pattern, scope);
    if (validationError) return res.status(400).json({ error: validationError });

    const rule = await pageVisibility.hideRule({
      pattern,
      scope,
      reason,
      note: typeof note === 'string' ? note.trim() || null : null,
      adminId: req.user.id,
    });

    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'page_visibility_hidden',
        targetType: 'page_visibility_rule',
        targetKey: rule.pattern,
        description: [reason, note].filter(Boolean).join(' - ') || null,
        before: { is_hidden: false },
        after: { is_hidden: true, hidden_reason: reason, scope: rule.scope },
        req,
      });
    } catch (e) { /* audit logging must not block the hide */ }

    return res.json({ rule });
  } catch (err) {
    logger.error('pageVisibility hide error', { err, adminId: req.user?.id });
    return res.status(500).json({ error: 'Could not hide the page.' });
  }
};

// ─── POST /api/admin/page-visibility/restore ─────────────────────────────────
// Body: { pattern, scope }. Sets is_hidden = false and writes an audit row.
// A section restore may name a registry path; it resolves to the section
// rule covering that path.

exports.restoreRoute = async (req, res) => {
  try {
    const { pattern, scope } = req.body || {};
    if (!pattern || (scope !== 'exact' && scope !== 'section')) {
      return res.status(400).json({ error: 'pattern and a valid scope (exact or section) are required.' });
    }

    const rule = await pageVisibility.restoreRule({ pattern, scope, adminId: req.user.id });
    if (!rule) return res.status(404).json({ error: 'No hidden rule found for this pattern.' });

    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'page_visibility_restored',
        targetType: 'page_visibility_rule',
        targetKey: rule.pattern,
        description: `Restored ${rule.pattern}`,
        before: { is_hidden: true },
        after: { is_hidden: false, scope: rule.scope },
        req,
      });
    } catch (e) { /* audit logging must not block the restore */ }

    return res.json({ rule });
  } catch (err) {
    logger.error('pageVisibility restore error', { err, adminId: req.user?.id });
    return res.status(500).json({ error: 'Could not restore the page.' });
  }
};

// ─── GET /api/admin/page-visibility/audit ────────────────────────────────────
// Newest first, limit capped at 100.

exports.listAudit = async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const entries = await pageVisibility.listAudit(limit);
    return res.json({ entries });
  } catch (err) {
    logger.error('pageVisibility audit error', { err, adminId: req.user?.id });
    return res.status(500).json({ error: 'Could not load audit entries.' });
  }
};

// ─── GET /api/admin/page-visibility/banner?path= ─────────────────────────────
// Read-only banner resolution for ANY admin (requireAdmin only, no grant:
// ADMIN-A6/A7, D-1973). The banner renders for every admin on a hidden
// page, so who/when and whether Restore can complete must not sit behind
// manage_page_visibility, and the covering rule for a concrete path is
// resolved by pattern match server-side (dynamic and section rules
// included), never by substring search. The payload is deliberately
// narrow: hidden, pattern, scope, hidden_by_name, hidden_at, can_restore.
// Never the reason, note, or hider id; those stay behind the grant on the
// search endpoint. can_restore mirrors the restore route exactly
// (super-admin, or a global manage_page_visibility grant), so the banner
// never renders a Restore control that cannot complete.

exports.getBannerRule = async (req, res) => {
  try {
    const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (!rawPath.startsWith('/') || rawPath.length > 2048) {
      return res.status(400).json({ error: 'path must be an absolute path.' });
    }
    const canRestore = Boolean(req.isSuper || req.user?.role === 'super_admin')
      || await hasGlobalGrant(req.user.id, 'manage_page_visibility');
    const rule = await pageVisibility.findCoveringRule(rawPath);
    if (!rule) {
      return res.json({
        hidden: false,
        pattern: null,
        scope: null,
        hidden_by_name: null,
        hidden_at: null,
        can_restore: canRestore,
      });
    }
    return res.json({
      hidden: true,
      pattern: rule.pattern,
      scope: rule.scope,
      hidden_by_name: rule.hidden_by_name || null,
      hidden_at: rule.hidden_at || null,
      can_restore: canRestore,
    });
  } catch (err) {
    logger.error('pageVisibility banner error', { err, adminId: req.user?.id });
    return res.status(500).json({ error: 'Could not load the hidden-page banner.' });
  }
};

// ─── GET /api/page-visibility/hidden (public, no auth) ───────────────────────
// Hidden patterns only (D-1762): never reasons, notes, or actor names.

exports.getHiddenPatterns = async (_req, res) => {
  try {
    const rules = await pageVisibility.loadHiddenRules();
    return res.json({ hidden: rules.map((rule) => ({ pattern: rule.pattern, scope: rule.scope })) });
  } catch (err) {
    logger.error('pageVisibility hidden patterns error', { err: err.message });
    return res.status(500).json({ error: 'Could not load hidden pages.' });
  }
};

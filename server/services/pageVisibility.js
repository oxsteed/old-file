'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');

// server/services/pageVisibility.js
//
// ONE shared server check for page visibility (D-1760): every enforcement
// point (SPA fallback, prerender shell, sitemap, Discover, marketplace
// match-tools) calls isPageHidden(path) here; nothing re-implements
// matching.
//
// Matching semantics (D-1761): paths are normalized by stripping a single
// trailing slash (root "/" stays) and any query string or hash. An exact
// rule matches a concrete path segment-by-segment, where a ":param" segment
// in the rule matches any one segment. A section rule "/x/*" matches any
// path strictly under "/x" (at least one more segment); "/careers/*" hides
// "/careers/salaries" but NOT "/careers" itself.
//
// Hidden rules are loaded from page_visibility_rules and cached in memory
// for a short TTL (RULES_CACHE_TTL_MS, 30 seconds) so the hot paths
// (sitemap with ~23k entries, Discover) do not hit the database per page.
// The cache is invalidated immediately on hide/restore, so an admin action
// takes effect on the next request at the latest; the TTL only bounds how
// long a concurrent reader can see a stale snapshot. A database failure
// fails OPEN (all pages treated as visible) and logs a warning: a DB
// outage must not 404 the whole public site. The enforcement layers that
// matter for a hidden page (SPA fallback, prerender) fail the same way,
// which is the safe direction for availability; the rule is re-read on
// the next cache refresh.

const fs = require('fs');
const path = require('path');
const db = require('../db');
const logger = require('../utils/logger');

const RULES_CACHE_TTL_MS = 30 * 1000;

// Reason codes (D-1764): the profile set plus incomplete_content.
const REASONS = ['incomplete_profile', 'non_compliance', 'admin_decision', 'other', 'incomplete_content'];

// Routes that can never be hidden, even if a hand-edited registry contained
// one. Mirrors the generator exclusions in
// scripts/generatePageVisibilityRoutes.mjs; the registry is the primary
// gate and this is the defense-in-depth layer.
function isNeverHideable(routePath) {
  let p = normalizePath(routePath);
  // A section pattern "/x/*" is judged by its base segment: hiding
  // "/login/*" is hiding the sign-in section, so it is never hideable.
  if (p === '/*') return true;
  if (p.endsWith('/*')) p = p.slice(0, -2) || '/';
  // Root slug profile (D-2364, generalized D-3121): any single-segment
  // root pattern ('/:slug', '/:anything', '/*', and their section forms,
  // whose base is judged above) would match every top-level page and every
  // root-slug profile, so it can never be hidden as a pattern. A concrete
  // root slug is a profile, not a registry page: only the profile's own
  // visibility controls hide it.
  if (/^\/(?::[^/]+|\*)$/.test(p)) return true;
  if (p === '/admin' || p.startsWith('/admin/')) return true;
  if (p === '/internal' || p.startsWith('/internal/')) return true;
  if (p === '/status') return true;
  // Practice handoff and session/reset/inbox are private system routes, not
  // ordinary browsable pages. Explicit practice launch gates remain separate.
  if (p === '/practice' || p.startsWith('/practice/')) return true;
  if (p === '/access' || p.startsWith('/access/') || p.startsWith('/access-gate/')) return true;
  if (p === '/early-access' || p.startsWith('/early-access/')) return true;
  if (p === '/login' || p.endsWith('/login')) return true;
  if (
    p === '/impersonate'
    || p === '/register/:mode'
    || p === '/forgot-password'
    || p.startsWith('/reset-password/')
    || p === '/confirm-email-change'
    || p === '/verify-email'
    || p === '/verify-identity'
    || p === '/settings/2fa'
  ) return true;
  if (p === '/investor/invite' || p === '/lender/invite') return true;
  if (p.split('/').some((seg) => seg === ':token' || seg === ':code' || seg === ':shareToken')) return true;
  return false;
}

function normalizePath(raw) {
  if (typeof raw !== 'string' || raw === '') return '/';
  let out = raw.split('?')[0].split('#')[0];
  if (!out.startsWith('/')) out = `/${out}`;
  if (out.length > 1) out = out.replace(/\/+$/, '');
  return out || '/';
}

function segmentsOf(raw) {
  return normalizePath(raw).split('/').filter(Boolean);
}

// Pure matching: does one rule hide one concrete path?
function ruleMatches(rule, rawPath) {
  // D-3121 defense in depth: a hand-edited or legacy rule row for a
  // never-hideable pattern (above all a root pattern) matches nothing,
  // even though validateHideable already refuses to create one.
  if (isNeverHideable(rule.pattern)) return false;
  const pattern = normalizePath(rule.pattern);
  const target = normalizePath(rawPath);
  if (rule.scope === 'section') {
    // Section rules are stored as "/x/*": strictly under "/x".
    const base = pattern.endsWith('/*') ? pattern.slice(0, -2) : pattern;
    if (base === '') return false;
    return target.startsWith(`${base}/`) && segmentsOf(target).length > segmentsOf(base).length;
  }
  const ruleSegs = segmentsOf(pattern);
  const targetSegs = segmentsOf(target);
  if (ruleSegs.length !== targetSegs.length) return false;
  return ruleSegs.every((seg, i) => seg.startsWith(':') || seg === targetSegs[i]);
}

// ─── Registry ───────────────────────────────────────────────────────────────

const REGISTRY_PATH = path.join(__dirname, '..', 'pageVisibilityRoutes.json');
let registryCache = null;

function listRoutes() {
  if (!registryCache) {
    try {
      registryCache = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
    } catch (err) {
      logger.warn('pageVisibility registry unavailable', { error: err.message });
      registryCache = [];
    }
  }
  return registryCache;
}

function registryPaths() {
  return new Set(listRoutes().map((entry) => entry.path));
}

function registrySections() {
  return new Set(listRoutes().map((entry) => entry.section));
}

// ─── Hidden rules (cached) ──────────────────────────────────────────────────

let cachedRules = null; // { rules, loadedAt }
let loadPromise = null;

async function loadHiddenRules() {
  const now = Date.now();
  if (cachedRules && now - cachedRules.loadedAt < RULES_CACHE_TTL_MS) return cachedRules.rules;
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const result = await db.query(
        'SELECT pattern, scope FROM page_visibility_rules WHERE is_hidden = TRUE',
      );
      const rows = result && Array.isArray(result.rows) ? result.rows : [];
      const rules = rows.map((row) => ({ pattern: String(row.pattern), scope: String(row.scope) }));
      cachedRules = { rules, loadedAt: Date.now(), verified: true };
      return rules;
    } catch (err) {
      // Fail open: a DB outage must not 404 the public site. The error is
      // logged and the empty snapshot is cached for the TTL so a down
      // database is not hammered on every request.
      logger.warn('pageVisibility rules load failed; treating all pages as visible', { error: err.message });
      cachedRules = { rules: [], loadedAt: Date.now(), verified: false };
      return [];
    } finally {
      loadPromise = null;
    }
  })();
  return loadPromise;
}

function invalidateCache() {
  cachedRules = null;
}

// The existing enforcement still fails open on outages; an optional static
// preview can instead decline an unknown page-visibility snapshot.
async function getVerifiedHiddenRulesForPreview() {
  const rules=await loadHiddenRules();
  return cachedRules?.verified===true ? rules : null;
}

async function isPageHidden(rawPath) {
  const rules = await loadHiddenRules();
  return rules.some((rule) => ruleMatches(rule, rawPath));
}

// ─── Rule validation ────────────────────────────────────────────────────────
// Exact: the pattern must be a registry path. Section: the pattern must be
// "/<first-segment>/*" where the first segment appears in the registry.
// Either way the pattern must not be an admin/auth/system path.

function normalizeRuleInput(pattern, scope) {
  if (scope === 'section') {
    const first = segmentsOf(pattern)[0];
    if (!first) return null;
    return { pattern: `/${first}/*`, scope: 'section' };
  }
  return { pattern: normalizePath(pattern), scope: 'exact' };
}

function validateHideable(pattern, scope) {
  if (scope !== 'exact' && scope !== 'section') return 'scope must be exact or section.';
  if (typeof pattern !== 'string' || pattern.trim() === '') return 'pattern is required.';
  const normalized = normalizeRuleInput(pattern, scope);
  if (!normalized) return 'pattern is required.';
  if (isNeverHideable(normalized.pattern)) {
    return 'Admin, sign-in, and system routes can never be hidden.';
  }
  if (scope === 'exact') {
    if (!registryPaths().has(normalized.pattern)) return 'pattern must be a route in the page registry.';
  } else if (!registrySections().has(segmentsOf(normalized.pattern)[0])) {
    return 'section must be a section in the page registry.';
  }
  return null;
}

// ─── Mutations ──────────────────────────────────────────────────────────────

async function writeAudit({ action, pattern, scope, reason, note, adminId }) {
  await db.query(
    `INSERT INTO page_visibility_audit (action, pattern, scope, reason, note, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6::uuid)`,
    [action, pattern, scope, reason || null, note || null, adminId],
  );
}

async function hideRule({ pattern, scope, reason, note, adminId }) {
  const normalized = normalizeRuleInput(pattern, scope);
  const { rows } = await db.query(
    `INSERT INTO page_visibility_rules
       (pattern, scope, is_hidden, hidden_reason, hidden_note, hidden_by, hidden_at)
     VALUES ($1, $2, TRUE, $3, $4, $5::uuid, NOW())
     ON CONFLICT (pattern, scope) DO UPDATE
       SET is_hidden = TRUE,
           hidden_reason = EXCLUDED.hidden_reason,
           hidden_note = EXCLUDED.hidden_note,
           hidden_by = EXCLUDED.hidden_by,
           hidden_at = NOW(),
           updated_at = NOW()
     RETURNING id, pattern, scope, is_hidden, hidden_reason, hidden_note, hidden_by, hidden_at, created_at, updated_at`,
    [normalized.pattern, normalized.scope, reason, note || null, adminId],
  );
  await writeAudit({ action: 'hide', pattern: normalized.pattern, scope: normalized.scope, reason, note, adminId });
  invalidateCache();
  return rows[0];
}

// Restores the rule for (pattern, scope). A section restore may name a
// registry path (e.g. "/careers/salaries" with scope "section"): that
// resolves to the section rule covering it ("/careers/*"), because the
// section rule is what hides the page.
async function restoreRule({ pattern, scope, adminId }) {
  const normalized = normalizeRuleInput(pattern, scope);
  let rule = null;
  const { rows } = await db.query(
    `UPDATE page_visibility_rules
        SET is_hidden = FALSE,
            hidden_reason = NULL,
            hidden_note = NULL,
            hidden_by = NULL,
            hidden_at = NULL,
            updated_at = NOW()
      WHERE pattern = $1 AND scope = $2 AND is_hidden = TRUE
      RETURNING id, pattern, scope, is_hidden, hidden_reason, hidden_note, hidden_by, hidden_at, created_at, updated_at`,
    [normalized.pattern, normalized.scope],
  );
  rule = rows[0] || null;
  if (!rule) return null;
  await writeAudit({ action: 'restore', pattern: rule.pattern, scope: rule.scope, reason: null, note: null, adminId });
  invalidateCache();
  return rule;
}

async function listRules() {
  const { rows } = await db.query(
    `SELECT r.pattern, r.scope, r.is_hidden, r.hidden_reason, r.hidden_note,
            r.hidden_by, r.hidden_at,
            COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), ${contactRead.encrypted?"'Admin'":'u.email'}) AS hidden_by_name
       FROM page_visibility_rules r
       LEFT JOIN users u ON u.id = r.hidden_by
      ORDER BY r.pattern ASC, r.scope ASC`,
  );
  return rows;
}

// The hidden rule covering one concrete path, for the admin banner
// (ADMIN-A7/D-1973): pattern matching, not substring search, so a dynamic
// path (/helpers/abc123) resolves to its /helpers/:id rule and a path
// under a section rule resolves to that section rule. An exact rule takes
// precedence over a section rule (restoring the exact rule is the narrower
// action; if the section still covers the page the banner re-resolves and
// offers the section restore next), and a literal exact rule takes
// precedence over a :param exact rule. Returns pattern/scope/who/when
// only: never the reason, note, or hider id.
async function findCoveringRule(rawPath) {
  const { rows } = await db.query(
    `SELECT r.pattern, r.scope, r.hidden_at,
            COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), ${contactRead.encrypted?"'Admin'":'u.email'}) AS hidden_by_name
       FROM page_visibility_rules r
       LEFT JOIN users u ON u.id = r.hidden_by
      WHERE r.is_hidden = TRUE`,
  );
  const matching = rows.filter((rule) => ruleMatches(rule, rawPath));
  const exact = matching
    .filter((rule) => rule.scope !== 'section')
    .sort((a, b) => paramCount(a.pattern) - paramCount(b.pattern));
  return exact[0] || matching.find((rule) => rule.scope === 'section') || null;
}

function paramCount(pattern) {
  return segmentsOf(pattern).filter((seg) => seg.startsWith(':')).length;
}

async function listAudit(limit) {
  const { rows } = await db.query(
    `SELECT a.id, a.action, a.pattern, a.scope, a.reason, a.note, a.created_at,
            COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), ${contactRead.encrypted?'NULL':'u.email'}, 'Admin') AS actor_name
       FROM page_visibility_audit a
       LEFT JOIN users u ON u.id = a.actor_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT $1`,
    [limit],
  );
  return rows;
}

module.exports = {
  REASONS,
  RULES_CACHE_TTL_MS,
  normalizePath,
  ruleMatches,
  isNeverHideable,
  listRoutes,
  registryPaths,
  registrySections,
  loadHiddenRules,
  invalidateCache,
  isPageHidden,
  getVerifiedHiddenRulesForPreview,
  normalizeRuleInput,
  validateHideable,
  hideRule,
  restoreRule,
  listRules,
  findCoveringRule,
  listAudit,
};

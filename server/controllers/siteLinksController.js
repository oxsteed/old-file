'use strict';

// Footer site links (D-1797..D-1802): the social icons and app-store
// badges the footer renders, and the admin page that edits them.
//
// GET /api/site-links is public: it returns only the keys whose URL is
// set, so the footer (slice A) renders exactly the links an admin has
// configured and never a placeholder. The admin read/write live under
// /api/admin/site-links (see server/routes/admin.js) behind
// requireAdmin + the manage_site_links grant.

const db = require('../db');
const logger = require('../utils/logger');

const SITE_LINK_KEYS = ['facebook', 'instagram', 'linkedin', 'x', 'googlePlay', 'appStore'];

// Registry defaults (approved footer mockup, 2026-12-22): the real App
// Store listing is the one store destination that exists today, so it is
// served even before an admin row is seeded. Social profiles and Google
// Play have no verified public URL yet and are never invented here: they
// render only once an admin configures a real URL (orderable-only).
const DEFAULT_SITE_LINKS = Object.freeze({
  appStore: 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367',
});

// Placeholder/test hosts must never reach the public footer, whether they
// were saved by mistake or seeded by a fixture.
const PLACEHOLDER_HOSTS = new Set([
  'example.com', 'example.org', 'example.net', 'example.invalid',
  'localhost', '127.0.0.1',
]);

function isValidHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return !PLACEHOLDER_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

// Public projection: registry defaults under admin rows, invalid or
// placeholder rows dropped instead of rendered as dead footer links.
function publicLinks(rows) {
  const links = { ...DEFAULT_SITE_LINKS };
  for (const row of rows || []) {
    if (!SITE_LINK_KEYS.includes(row.key)) continue;
    if (isValidHttpUrl(row.url)) links[row.key] = row.url.trim();
  }
  return links;
}

// ─── GET /api/site-links (public) ────────────────────────────────────────────
exports.getPublicLinks = async (_req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT key, url FROM site_links WHERE url IS NOT NULL AND url <> \'\'',
    );
    return res.status(200).json({ links: publicLinks(rows) });
  } catch (err) {
    logger.error('Site links public read failed', { message: err.message });
    return res.status(500).json({ error: 'Could not load site links. Please try again later.' });
  }
};

// ─── GET /api/admin/site-links ───────────────────────────────────────────────
exports.getAdminLinks = async (_req, res) => {
  try {
    const { rows } = await db.query('SELECT key, url FROM site_links');
    const links = {};
    for (const key of SITE_LINK_KEYS) links[key] = null;
    for (const row of rows) {
      if (SITE_LINK_KEYS.includes(row.key)) links[row.key] = row.url || null;
    }
    return res.status(200).json({ links });
  } catch (err) {
    logger.error('Site links admin read failed', { message: err.message });
    return res.status(500).json({ error: 'Could not load site links. Please try again later.' });
  }
};

// ─── PUT /api/admin/site-links ───────────────────────────────────────────────
// Body { links: { facebook?, instagram?, linkedin?, x?, googlePlay?,
// appStore? } }. Each value is a well-formed http(s) URL, or empty
// (null/''/whitespace) to clear the link, which deletes the row so the
// public read omits the key entirely. Unknown keys are rejected.
exports.updateAdminLinks = async (req, res) => {
  const links = req.body && req.body.links;
  if (!links || typeof links !== 'object' || Array.isArray(links)) {
    return res.status(400).json({ error: 'links must be an object of link URLs.' });
  }
  const unknown = Object.keys(links).filter((key) => !SITE_LINK_KEYS.includes(key));
  if (unknown.length) {
    return res.status(400).json({ error: `Unknown site link key: ${unknown.join(', ')}` });
  }
  const invalid = Object.entries(links).filter(([, value]) => {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string' && value.trim() === '') return false;
    return !isValidHttpUrl(value);
  });
  if (invalid.length) {
    return res.status(400).json({
      error: `Invalid URL for: ${invalid.map(([key]) => key).join(', ')}. Use a full http(s) URL or leave the field empty to hide the link.`,
    });
  }

  const actorId = req.user && req.user.id ? req.user.id : null;
  try {
    await db.query('BEGIN');
    try {
      for (const [key, value] of Object.entries(links)) {
        const url = typeof value === 'string' ? value.trim() : null;
        if (!url) {
          await db.query('DELETE FROM site_links WHERE key = $1', [key]);
        } else {
          await db.query(
            `INSERT INTO site_links (key, url, updated_at, updated_by)
             VALUES ($1, $2, NOW(), $3)
             ON CONFLICT (key) DO UPDATE
               SET url = EXCLUDED.url, updated_at = NOW(), updated_by = EXCLUDED.updated_by`,
            [key, url, actorId],
          );
        }
      }
      await db.query('COMMIT');
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    }
    const { rows } = await db.query('SELECT key, url FROM site_links');
    const out = {};
    for (const key of SITE_LINK_KEYS) out[key] = null;
    for (const row of rows) {
      if (SITE_LINK_KEYS.includes(row.key)) out[row.key] = row.url || null;
    }
    return res.status(200).json({ links: out });
  } catch (err) {
    logger.error('Site links admin write failed', { message: err.message });
    return res.status(500).json({ error: 'Could not save site links. Please try again later.' });
  }
};

exports.SITE_LINK_KEYS = SITE_LINK_KEYS;
exports.DEFAULT_SITE_LINKS = DEFAULT_SITE_LINKS;
exports.publicLinks = publicLinks;
exports.isValidHttpUrl = isValidHttpUrl;

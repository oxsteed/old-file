'use strict';

/**
 * Writing Assistant persistence. Privacy by construction:
 * - preferences store only the opt-in flag;
 * - style guides store only terms the owner typed into the guide editor;
 * - usage events store counts and surface/action/locale keys, never text,
 *   never suggestions, never anything that can reconstruct private writing.
 * There is no training corpus and no text column to leak.
 */

const pool = require('../db');
const { hasProAccess } = require('../utils/trial');
const { TONES } = require('./writingAssistant');
const { encryptJsonbPayload, decryptJsonbPayload } = require('../security/jsonbEncryption');
const guideTerms = require('../security/writingStyleGuideTerms');

// D-2643: owner-typed style-guide terms are S3 personal content and
// encrypt per value (whole array) under the jsonb DEK, bound to the
// owning user or business. Legacy plaintext arrays dual-read.
function termsBinding(userId, businessId) {
  return businessId ? `business:${businessId}` : `user:${userId}`;
}
function encryptTerms(cleanTerms, userId, businessId) {
  return encryptJsonbPayload({ terms: cleanTerms }, {
    table: 'writing_style_guides', column: 'terms', rowId: termsBinding(userId, businessId),
  });
}
function decryptTerms(stored, userId, businessId) {
  if (Array.isArray(stored)) return stored; // legacy plaintext dual-read
  if (!stored || typeof stored !== 'object') return [];
  const plain = decryptJsonbPayload(stored, {
    table: 'writing_style_guides', column: 'terms', rowId: termsBinding(userId, businessId),
  });
  return Array.isArray(plain.terms) ? plain.terms : [];
}

function createStore(db = pool) {
  async function getSettings() {
    const { rows } = await db.query(
      'SELECT enabled, updated_at FROM writing_assistant_settings WHERE id = 1');
    return rows[0]
      ? { enabled: rows[0].enabled === true, updatedAt: rows[0].updated_at }
      : { enabled: true, updatedAt: null };
  }

  async function setSettings(enabled, actorId) {
    const { rows } = await db.query(
      `INSERT INTO writing_assistant_settings (id, enabled, updated_by, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE
         SET enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by,
             updated_at = NOW()
       RETURNING enabled, updated_at`,
      [enabled === true, actorId]);
    return { enabled: rows[0].enabled === true, updatedAt: rows[0].updated_at };
  }

  async function getPreference(userId) {
    const { rows } = await db.query(
      'SELECT enabled FROM writing_assistant_preferences WHERE user_id = $1',
      [userId]);
    return { optedIn: rows[0]?.enabled === true };
  }

  async function setPreference(userId, enabled) {
    const { rows } = await db.query(
      `INSERT INTO writing_assistant_preferences (user_id, enabled, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id) DO UPDATE
         SET enabled = EXCLUDED.enabled, updated_at = NOW()
       RETURNING enabled`,
      [userId, enabled === true]);
    return { optedIn: rows[0].enabled === true };
  }

  /**
   * Style-guide entitlement: Pro access, or an active business
   * affiliation (owner, or active manager/representative member).
   * Basic checking stays free for every signed-in user.
   */
  async function styleGuideEntitlement(user) {
    if (!user?.id) return { entitled: false, via: null, businessIds: [] };
    const { rows } = await db.query(
      `SELECT b.id FROM businesses b
        WHERE b.user_id = $1 AND COALESCE(b.is_active, TRUE) = TRUE
       UNION
       SELECT bm.business_id FROM business_members bm
        WHERE bm.member_id = $1 AND bm.status = 'active'`,
      [user.id]);
    const businessIds = rows.map((r) => Number(r.id));
    if (hasProAccess(user)) return { entitled: true, via: 'pro', businessIds };
    if (businessIds.length) return { entitled: true, via: 'business', businessIds };
    return { entitled: false, via: null, businessIds };
  }

  async function getStyleGuide(userId, businessId = null) {
    const { rows } = businessId
      ? await db.query(
        `SELECT id, user_id, business_id, ${guideTerms.mode.projection}, tone, updated_at
           FROM writing_style_guides WHERE business_id = $1`,
        [businessId])
      : await db.query(
        `SELECT id, user_id, business_id, ${guideTerms.mode.projection}, tone, updated_at
           FROM writing_style_guides
          WHERE user_id = $1 AND business_id IS NULL`,
        [userId]);
    if (!rows[0]) return null;
    return {
      id: rows[0].id,
      businessId: rows[0].business_id,
      terms: guideTerms.mode.strictRead ? guideTerms.decode(rows[0]) : decryptTerms(rows[0].terms, rows[0].user_id, rows[0].business_id),
      tone: rows[0].tone || null,
      updatedAt: rows[0].updated_at,
    };
  }

  async function saveStyleGuide(userId, { businessId = null, terms, tone }) {
    const cleanTerms = (Array.isArray(terms) ? terms : [])
      .map((t) => ({
        avoid: String(t?.avoid || '').trim().slice(0, 120),
        use: String(t?.use || '').trim().slice(0, 120),
      }))
      .filter((t) => t.avoid && t.use)
      .slice(0, 100);
    // Closed tone enum only: the stored value is interpolated into the
    // rewrite system prompt, so free text here would be prompt injection
    // persisted in the guide. Anything outside TONES stores as null.
    const cleanTone = TONES.includes(tone) ? tone : null;
    if (guideTerms.mode.dualWrite) return saveStagedStyleGuide(userId, businessId, cleanTerms, cleanTone);
    const { rows } = businessId
      ? await db.query(
        `INSERT INTO writing_style_guides (user_id, business_id, terms, tone, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, NOW())
         ON CONFLICT (business_id) WHERE business_id IS NOT NULL DO UPDATE
           SET user_id = EXCLUDED.user_id, terms = EXCLUDED.terms,
               tone = EXCLUDED.tone, updated_at = NOW()
         RETURNING id, business_id, terms, tone, updated_at`,
        [userId, businessId, JSON.stringify(encryptTerms(cleanTerms, userId, businessId)), cleanTone])
      : await db.query(
        `INSERT INTO writing_style_guides (user_id, business_id, terms, tone, updated_at)
         VALUES ($1, NULL, $2::jsonb, $3, NOW())
         ON CONFLICT (user_id) WHERE business_id IS NULL DO UPDATE
           SET terms = EXCLUDED.terms, tone = EXCLUDED.tone, updated_at = NOW()
         RETURNING id, business_id, terms, tone, updated_at`,
        [userId, JSON.stringify(encryptTerms(cleanTerms, userId, null)), cleanTone]);
    return {
      id: rows[0].id,
      businessId: rows[0].business_id,
      terms: cleanTerms,
      tone: rows[0].tone,
      updatedAt: rows[0].updated_at,
    };
  }

  // Source-guarded staged write. A conflict insert obtains the actual
  // persisted row, not a guessed sequence ID; lock existing scoped row and
  // prove both prior representations before replacing either one. All writes
  // and trigger invalidation are in this single checked-out transaction.
  async function saveStagedStyleGuide(userId,businessId,cleanTerms,cleanTone) {
    guideTerms.requireKeys();
    guideTerms.toTuples(cleanTerms);
    const canonicalUser=guideTerms.exactUser(userId);
    const canonicalBusiness=businessId?guideTerms.exactBusiness(businessId):null;
    const legacy=JSON.stringify(encryptTerms(cleanTerms,canonicalUser,canonicalBusiness));
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      const conflict=canonicalBusiness===null?'(user_id) WHERE business_id IS NULL':'(business_id) WHERE business_id IS NOT NULL';
      const {rows:[inserted]}=await client.query(
        `INSERT INTO writing_style_guides (user_id,business_id,terms,tone,updated_at)
         VALUES ($1,$2,$3::jsonb,$4,NOW()) ON CONFLICT ${conflict} DO NOTHING
         RETURNING id,user_id,business_id,tone,updated_at`,
        [canonicalUser,canonicalBusiness,legacy,cleanTone]);
      const where=canonicalBusiness===null?'user_id=$1 AND business_id IS NULL':'business_id=$1';
      const scopeId=canonicalBusiness===null?canonicalUser:canonicalBusiness;
      let row=inserted;
      if(!row){
        const {rows:[existing]}=await client.query(
          `SELECT id,user_id,business_id,terms,terms_strict_encrypted,tone,updated_at
           FROM writing_style_guides WHERE ${where} FOR UPDATE`,[scopeId]);
        if(!existing||guideTerms.scope(existing)!==guideTerms.scope({user_id:canonicalUser,business_id:canonicalBusiness}))throw Error('Writing style guide scope unavailable');
        guideTerms.validatePrior(existing,{strict:guideTerms.mode.strictRead});
        // A real source change invalidates old strict ciphertext by trigger.
        const {rows:[updated]}=await client.query(
          `UPDATE writing_style_guides SET user_id=$2,terms=$3::jsonb,tone=$4,updated_at=NOW()
           WHERE id=$1 AND ${canonicalBusiness===null?'user_id=$2 AND business_id IS NULL':'business_id=$5'}
           RETURNING id,user_id,business_id,tone,updated_at`,
          canonicalBusiness===null?[existing.id,canonicalUser,legacy,cleanTone]:[existing.id,canonicalUser,legacy,cleanTone,canonicalBusiness]);
        row=updated;
      }
      if(!row||guideTerms.scope(row)!==guideTerms.scope({user_id:canonicalUser,business_id:canonicalBusiness}))throw Error('Writing style guide scope unavailable');
      const strict=guideTerms.encode(row,cleanTerms);
      const {rows:[saved]}=await client.query(
        `UPDATE writing_style_guides SET terms_strict_encrypted=$2::jsonb
         WHERE id=$1 AND terms IS NOT DISTINCT FROM $3::jsonb
           AND ${canonicalBusiness===null?'user_id=$4 AND business_id IS NULL':'business_id=$4'}
         RETURNING id,business_id,tone,updated_at`,[row.id,JSON.stringify(strict),legacy,scopeId]);
      if(!saved)throw Error('Writing style guide scope unavailable');
      await client.query('COMMIT');
      return {id:saved.id,businessId:saved.business_id,terms:cleanTerms,tone:saved.tone,updatedAt:saved.updated_at};
    }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
    finally{client.release();}
  }

  async function deleteStyleGuide(userId, businessId = null) {
    if (businessId) {
      await db.query('DELETE FROM writing_style_guides WHERE business_id = $1', [businessId]);
    } else {
      await db.query(
        'DELETE FROM writing_style_guides WHERE user_id = $1 AND business_id IS NULL',
        [userId]);
    }
    return { deleted: true };
  }

  /** Counts only. Never pass text here. */
  async function recordUsage({ userId, surface, action, locale, issueCount = 0 }) {
    await db.query(
      `INSERT INTO writing_assistant_usage
         (user_id, surface, action, locale, issue_count)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, surface, action, locale, Math.max(0, Math.min(1000, issueCount | 0))]);
  }

  async function adminStats() {
    const [totals, bySurface, byAction, byLocale, optIns, guides] = await Promise.all([
      db.query(
        `SELECT COUNT(*)::int AS events,
                COUNT(DISTINCT user_id)::int AS users,
                COALESCE(SUM(issue_count), 0)::int AS issues
           FROM writing_assistant_usage
          WHERE created_at >= NOW() - INTERVAL '30 days'`),
      db.query(
        `SELECT surface, COUNT(*)::int AS events
           FROM writing_assistant_usage
          WHERE created_at >= NOW() - INTERVAL '30 days'
          GROUP BY surface ORDER BY events DESC`),
      db.query(
        `SELECT action, COUNT(*)::int AS events
           FROM writing_assistant_usage
          WHERE created_at >= NOW() - INTERVAL '30 days'
          GROUP BY action ORDER BY events DESC`),
      db.query(
        `SELECT locale, COUNT(*)::int AS events
           FROM writing_assistant_usage
          WHERE created_at >= NOW() - INTERVAL '30 days'
          GROUP BY locale ORDER BY events DESC`),
      db.query(
        `SELECT COUNT(*)::int AS opted_in
           FROM writing_assistant_preferences WHERE enabled = TRUE`),
      db.query('SELECT COUNT(*)::int AS guides FROM writing_style_guides'),
    ]);
    return {
      windowDays: 30,
      events: totals.rows[0]?.events || 0,
      users: totals.rows[0]?.users || 0,
      issues: totals.rows[0]?.issues || 0,
      optedInUsers: optIns.rows[0]?.opted_in || 0,
      styleGuides: guides.rows[0]?.guides || 0,
      bySurface: bySurface.rows,
      byAction: byAction.rows,
      byLocale: byLocale.rows,
    };
  }

  return {
    getSettings, setSettings, getPreference, setPreference,
    styleGuideEntitlement, getStyleGuide, saveStyleGuide, deleteStyleGuide,
    recordUsage, adminStats,
  };
}

module.exports = { createStore, store: createStore() };

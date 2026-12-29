'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { encrypt, decrypt } = require('../utils/encryption');
const { userContactColumns } = require('../security/contactFields');
const { finishUserContactSuccessorWrite } = require('../security/userContactSuccessor');
const { withPracticeSystemContext, withPracticeWorld } = require('../practice/worldContext');
const { seedPracticeWorld } = require('../practice/worldSeed');

const { PRACTICE_PERSONAS, currentPracticeContext, normalizeWorldId } = require('../practice/worldScope');
const { isPracticeMode } = require('../practice/runtime');
const { forgetPracticeWorldPaymentState } = require('../practice/stripeClient');
// The web sandbox ships all requested practice identities together so no
// persona card leads to an unseeded dashboard or requires live approval.
const FIRST_WAVE_PERSONAS = PRACTICE_PERSONAS;
const WORLD_IDLE_DAYS = 60;

function encryptWorldDisplayName(displayName, worldId) {
  return encrypt(displayName, {
    purpose: 'identity', table: 'practice_worlds', column: 'display_name', rowId: worldId,
  });
}

function decryptWorldDisplayName(ciphertext, worldId) {
  return decrypt(ciphertext, {
    purpose: 'identity', table: 'practice_worlds', column: 'display_name', rowId: worldId,
  });
}

function normalizeProfile(profile = {}) {
  const displayName = String(profile.displayName || '').trim().replace(/\s+/g, ' ').slice(0, 180)
    || 'Practice account';
  const languageCandidate = String(profile.language || 'en').split(/[-_]/)[0].toLowerCase();
  const language = ['en', 'fr', 'es', 'ht', 'ar'].includes(languageCandidate) ? languageCandidate : 'en';
  const countryCandidate = String(profile.country || 'US').toUpperCase();
  const country = /^[A-Z]{2}$/.test(countryCandidate) ? countryCandidate : 'US';
  const linkId = String(profile.linkId || '').toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(linkId)) {
    throw new TypeError('A valid practice account link is required');
  }
  return { linkId, displayName, language, country };
}

async function createOrResumeWorld(profileInput, { now = Date.now() } = {}) {
  if (!isPracticeMode()) throw new Error('Practice worlds cannot be created outside the practice deployment');
  const profile = normalizeProfile(profileInput);
  const world = await withPracticeSystemContext(async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [profile.linkId]);
      const { rows: lookupRows } = await client.query(
        `SELECT practice_world_id, last_used_at
           FROM practice_worlds
          WHERE link_id = $1 AND status = 'active'
          ORDER BY created_at DESC
          LIMIT 1`,
        [profile.linkId],
      );
      let activeWorld = lookupRows[0] || null;
      if (activeWorld) {
        // Link -> world -> row: same order as reset. Never acquire a world
        // lock after a row lock while another request may hold a world lease.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [activeWorld.practice_world_id]);
        const { rows } = await client.query(
          `SELECT practice_world_id, last_used_at FROM practice_worlds
            WHERE practice_world_id = $1 AND link_id = $2 AND status = 'active' FOR UPDATE`,
          [activeWorld.practice_world_id, profile.linkId],
        );
        activeWorld = rows[0] || null;
      }
      let worldId = activeWorld?.practice_world_id || null;
      let retiredWorldId = null;
      const lastUsedAt = activeWorld?.last_used_at ? new Date(activeWorld.last_used_at).getTime() : 0;
      if (worldId && (!Number.isFinite(lastUsedAt) || now - lastUsedAt >= WORLD_IDLE_DAYS * 24 * 60 * 60 * 1000)) {
        await client.query(
          `UPDATE practice_worlds
              SET status = 'retired', retired_at = COALESCE(retired_at, NOW())
            WHERE practice_world_id = $1 AND status = 'active'`,
          [worldId],
        );
        retiredWorldId = worldId;
        worldId = null;
      }
      if (worldId) {
        await client.query(
          `UPDATE practice_worlds
              SET display_name = $2, language = $3, country = $4, last_used_at = NOW()
            WHERE practice_world_id = $1 AND status = 'active'`,
          [worldId, encryptWorldDisplayName(profile.displayName, worldId), profile.language, profile.country],
        );
      } else {
        worldId = crypto.randomUUID();
        await client.query(
          `INSERT INTO practice_worlds
             (practice_world_id, link_id, display_name, language, country, created_at, last_used_at)
           VALUES ($1, $2, $3, $4, $5, NOW(), NOW())`,
          [worldId, profile.linkId, encryptWorldDisplayName(profile.displayName, worldId), profile.language, profile.country],
        );
      }
      await client.query('COMMIT');
      if (retiredWorldId) forgetPracticeWorldPaymentState(retiredWorldId);
      return worldId;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  });

  const personas = await ensurePracticePersonas(world, profile);
  return { worldId: world, personas };
}

async function ensurePracticePersonas(worldId, profileInput) {
  if (!isPracticeMode()) throw new Error('Practice identities cannot be seeded outside the practice deployment');
  const profile = normalizeProfile(profileInput);
  return withPracticeWorld(worldId, async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // The scoped client acquires the exclusive world lock on its first SQL
      // operation; do not upgrade a shared lock from two concurrent seeders.
      const { rows: existingRows } = await client.query(
        `SELECT p.persona, p.user_id, u.first_name, u.last_name, u.role
           FROM practice_world_personas p
           JOIN users u ON u.id = p.user_id
          WHERE p.practice_world_id = $1`,
        [worldId],
      );
      const byPersona = new Map(existingRows.map((row) => [row.persona, row]));
      const personas = [];
      for (const persona of FIRST_WAVE_PERSONAS) {
        let current = byPersona.get(persona);
        if (!current) {
          const user = await createPracticeUser(client, { worldId, persona, profile });
          current = user;
        }
        if (persona === 'helper') await ensureHelperPracticeSetup(client, current.user_id || current.id);
        personas.push({ persona, userId: current.user_id || current.id, role: current.role });
      }
      await client.query(
        `UPDATE users
            SET preferred_language = $2, country = $3, updated_at = NOW()
          WHERE id IN (SELECT user_id FROM practice_world_personas WHERE practice_world_id = $1)`,
        [worldId, profile.language, profile.country],
      );
      await seedPracticeWorld(client, worldId, personas);
      await client.query('COMMIT');
      return personas;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }, null, { exclusive: true });
}

async function resetPracticeWorld(worldId, { now = Date.now() } = {}) {
  const normalizedWorldId = normalizeWorldId(worldId);
  if (!isPracticeMode() || !normalizedWorldId || currentPracticeContext()?.worldId !== normalizedWorldId) {
    throw Object.assign(new Error('Cannot reset a different practice world'), { code: 'PRACTICE_WORLD_FORBIDDEN' });
  }
  return withPracticeSystemContext(async () => {
    const client = await pool.connect();
    let profile;
    try {
      await client.query('BEGIN');
      const { rows: lookupRows } = await client.query(
        `SELECT practice_world_id, link_id, display_name, language, country
           FROM practice_worlds
          WHERE practice_world_id = $1 AND status = 'active'
          LIMIT 1`,
        [normalizedWorldId],
      );
      if (!lookupRows[0]) {
        const error = new Error('Practice world is no longer active');
        error.code = 'PRACTICE_WORLD_RETIRED';
        throw error;
      }
      // Keep reset/create/cleanup lock order consistent: link, world, row.
      // This avoids a link-row/world-lock cycle with world creation or purge.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lookupRows[0].link_id]);
      // Wait for any in-flight world transaction before retirement. New
      // scoped transactions then observe the retired status in dbContext.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [normalizedWorldId]);
      const { rows } = await client.query(
        `SELECT practice_world_id, link_id, display_name, language, country
           FROM practice_worlds
          WHERE practice_world_id = $1 AND status = 'active'
          LIMIT 1
          FOR UPDATE`,
        [normalizedWorldId],
      );
      if (!rows[0]) {
        const error = new Error('Practice world is no longer active');
        error.code = 'PRACTICE_WORLD_RETIRED';
        throw error;
      }
      const { rows: recentResets } = await client.query(
        `SELECT 1
           FROM practice_worlds
          WHERE link_id = $1 AND reset_requested_at > NOW() - interval '5 minutes'
          LIMIT 1`,
        [rows[0].link_id],
      );
      if (recentResets.length) {
        const error = new Error('Practice reset is rate limited');
        error.code = 'PRACTICE_RESET_RATE_LIMIT';
        throw error;
      }
      await client.query(
        `UPDATE practice_worlds
            SET status = 'retired', retired_at = NOW(), reset_requested_at = to_timestamp($2 / 1000.0)
          WHERE practice_world_id = $1 AND status = 'active'`,
        [normalizedWorldId, now],
      );
      profile = {
        linkId: rows[0].link_id,
        displayName: decryptWorldDisplayName(rows[0].display_name, rows[0].practice_world_id),
        language: rows[0].language,
        country: rows[0].country,
      };
      await client.query('COMMIT');
      forgetPracticeWorldPaymentState(normalizedWorldId);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    return createOrResumeWorld(profile, { now });
  });
}

async function createPracticeUser(client, { worldId, persona, profile }) {
  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('base64url'), 12);
  const sampleNames = {
    customer: ['Practice', 'Customer'], helper: ['Practice', 'Helper'],
    business_owner: ['Practice', 'Business Owner'], restaurant_owner: ['Practice', 'Restaurant Owner'],
    restaurant_manager: ['Practice', 'Restaurant Manager'], restaurant_staff: ['Practice', 'Restaurant Staff'],
    consultant: ['Practice', 'Consultant'], tool_owner: ['Practice', 'Tool Owner'],
    logistics: ['Practice', 'Delivery Driver'], restaurant_runner: ['Practice', 'Restaurant Runner'],
    investor: ['Practice', 'Investor'], lender: ['Practice', 'Lender'],
  };
  const [firstName, lastName] = sampleNames[persona] || ['Practice', 'Account'];
  const mode = persona === 'lender' ? 'investor' : persona;
  const helperModes = new Set([
    'helper', 'business_owner', 'restaurant_owner', 'restaurant_manager',
    'restaurant_staff', 'consultant', 'tool_owner', 'restaurant_runner',
  ]);
  const role = helperModes.has(persona) ? 'helper' : 'customer';
  const contact = userContactColumns(id, { email: `practice-${worldId}-${persona}@users.invalid` });
  const { rows } = await client.query(
    `INSERT INTO users (
       id, email, email_encrypted, email_blind_index, password_hash, first_name, last_name, role, default_mode,
       email_verified, is_active, preferred_language, country, onboarding_completed,
       identity_verified, identity_verified_at, didit_status, didit_verified_at,
       background_check_status, background_check_passed_at, didit_enforcement_required
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9,
       TRUE, TRUE, $10, $11, TRUE,
       TRUE, NOW(), 'verified', NOW(), 'passed', NOW(), FALSE
     )
     RETURNING id AS user_id, first_name, last_name, role`,
    [contact.id, contact.email, contact.email_encrypted, contact.email_blind_index, passwordHash, firstName, lastName, role, mode, profile.language, profile.country],
  );
  const user = rows[0];
  if (!user) throw new Error('Practice identity could not be created');
  // The outer world transaction owns rollback for both canonical and staged
  // successor writes. The current source-off helper performs no sidecar write
  // and refuses if future activation occurs without reviewed completion.
  await finishUserContactSuccessorWrite(client, contact, user.user_id);
  await client.query(
    `INSERT INTO practice_world_personas (practice_world_id, persona, user_id)
     VALUES ($1, $2, $3)`,
    [worldId, persona, id],
  );
  return user;
}

async function ensureHelperPracticeSetup(client, userId) {
  await client.query(
    `INSERT INTO helper_profiles (
       user_id, tier, profile_headline, bio_short, service_city, service_state,
       service_zip, is_background_checked, is_identity_verified, is_available_now, is_listed
     ) VALUES ($1, 'free', 'Practice helper', 'Sample helper profile in your private practice world.',
               'Practice City', 'AZ', '85001', TRUE, TRUE, TRUE, TRUE)
     ON CONFLICT (user_id) DO UPDATE
       SET is_background_checked = TRUE,
           is_identity_verified = TRUE,
           is_available_now = TRUE,
           is_listed = TRUE,
           updated_at = NOW()`,
    [userId],
  );
  await client.query(
    `INSERT INTO access_grants (
       user_id, capability, subject_type, subject_key, status, provenance,
       provenance_reason, policy_version, granted_at, updated_at
     ) VALUES (
       $1, 'helper.offer_services', 'self', 'self', 'active', 'admin',
       'practice_seed', 'helper-policy-1', NOW(), NOW()
     )
     ON CONFLICT (user_id, capability, subject_key) DO UPDATE
       SET status = 'active', status_changed_at = NOW(), status_reason_code = 'practice_seed',
           updated_at = NOW()`,
    [userId],
  );
  await client.query(
    `INSERT INTO access_projection_versions (user_id, version, updated_at)
     VALUES ($1, 1, NOW())
     ON CONFLICT (user_id) DO NOTHING`,
    [userId],
  );
}

async function listWorldPersonas(worldId) {
  return withPracticeWorld(worldId, async () => {
    const { rows } = await pool.query(
      `SELECT p.persona, p.user_id, u.role, u.first_name, u.last_name
         FROM practice_world_personas p
         JOIN users u ON u.id = p.user_id
        WHERE p.practice_world_id = $1
        ORDER BY CASE p.persona WHEN 'customer' THEN 1 WHEN 'helper' THEN 2 ELSE 3 END, p.persona`,
      [worldId],
    );
    return rows.map((row) => ({
      persona: row.persona,
      userId: row.user_id,
      role: row.role,
      displayName: [row.first_name, row.last_name].filter(Boolean).join(' '),
      available: PRACTICE_PERSONAS.includes(row.persona),
    }));
  });
}

module.exports = {
  PRACTICE_PERSONAS,
  FIRST_WAVE_PERSONAS,
  WORLD_IDLE_DAYS,
  encryptWorldDisplayName,
  decryptWorldDisplayName,
  normalizeProfile,
  createOrResumeWorld,
  ensurePracticePersonas,
  resetPracticeWorld,
  listWorldPersonas,
};

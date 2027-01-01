'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

/**
 * Sentry OXSTEED-BACKEND-3R: `column "avatar_url" does not exist` on
 * GET /api/admin/settings/me (05:37 EST 2026-11-30, with matching frontend
 * 500 OXSTEED-FRONTEND-1G on /admin/dashboard the same second).
 *
 * The `users` table has no `avatar_url` column; the photo lives in
 * `profile_photo_url` (initial schema + migration 157). Several controllers
 * and one route selected `u.avatar_url` from `users`, so every call threw a
 * 500. The fix selects `profile_photo_url AS avatar_url`, preserving the
 * response shape the frontend already consumes.
 *
 * These tests run the fixed queries against minimal fixture tables that
 * mirror the real schema (profile_photo_url present, avatar_url absent) in
 * an isolated schema, so the old queries fail here exactly as they failed
 * in production. Covers: admin self settings (3R), agent onboarding list +
 * get, support conversation messages, support agent list + get, performance
 * leaderboard, profile restore checklist, helper photo update, and the
 * storage cleanup reference check.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const schema = `avt_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');
// Private upload cleanup must hold its real PostgreSQL reservation lock.
jest.unmock('../utils/transaction');
jest.mock('../utils/logger', () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../utils/redis', () => {
  const store = new Map();
  return {
    get: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    set: jest.fn(async (key, value) => { store.set(key, value); return 'OK'; }),
    del: jest.fn(async (...keys) => { let n = 0; for (const k of keys) if (store.delete(k)) n += 1; return n; }),
    exists: jest.fn(async (key) => (store.has(key) ? 1 : 0)),
  };
});
jest.mock('../services/supportEmployerService', () => ({
  isPlatformAdmin: jest.fn(() => true),
  userCanManageBusiness: jest.fn(async () => true),
  userCanAdministrateBusiness: jest.fn(async () => true),
  userIsActiveAssignedAgent: jest.fn(async () => true),
  userCanAccessBusinessConversations: jest.fn(async () => true),
  userCanManageEmployer: jest.fn(async () => true),
  ensureBusinessEmployer: jest.fn(async () => 7),
}));
jest.mock('../middleware/scopeGates', () => ({ supportScopeSatisfies: jest.fn(() => true) }));
jest.mock('../services/socketService', () => ({ broadcastToConversation: jest.fn() }));
jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(async () => 'support-conversations/attachment.png'),
  getSignedDownloadUrl: jest.fn(async () => '/signed/attachment'),
  deleteFile: jest.fn(async () => undefined),
  listKeysByPrefix: jest.fn(async () => []),
}));

const USER_ID = '11111111-2222-3333-4444-555555555555';
const PHOTO_USER_ID = '22222222-3333-4444-5555-666666666666';
const ADMIN_NO_PHOTO_ID = '33333333-4444-4555-8666-777777777777';
const PHOTO_URL = 'https://www.oxsteed.com/photos/p1.jpg';
const NEW_PHOTO_URL = 'https://www.oxsteed.com/photos/p2.jpg';
let mockAuthUserId = USER_ID;
jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: mockAuthUserId }; next(); },
}));
jest.mock('../middleware/requireRole', () => () => (_req, _res, next) => next());
jest.mock('../middleware/requireAccess', () => ({
  requireHelperCapability: (_req, _res, next) => next(),
  requireHelperSetupCapability: (_req, _res, next) => next(),
}));
jest.mock('../middleware/rateLimiter', () => ({ generalLimiter: (_req, _res, next) => next() }));

const db = require('../db');
const { getMyProfile } = require('../controllers/adminSelfSettingsController');
const { getApplications, getApplication } = require('../controllers/agentOnboardingController');
const { getMessages } = require('../controllers/conversationMessageController');
const { listAgents, getAgent } = require('../controllers/supportAgentsController');
const { getAgentLeaderboard } = require('../controllers/performanceAnalyticsController');
const { getRestoreChecklist } = require('../controllers/profileVisibilityController');
const { processStorageDeletionQueue } = require('../services/storageCleanupService');

const express = require('express');
const request = require('supertest');
const helperProfileRouter = require('../routes/helperProfile');

const describeDb = url ? describe : describe.skip;

function response() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

describeDb('avatar_url column references (Sentry 3R)', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE ${schema}.users (
      id UUID PRIMARY KEY, first_name TEXT, last_name TEXT, name TEXT,
      email TEXT, phone TEXT, role TEXT, preferred_language TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      phone_verified BOOLEAN, profile_photo_url TEXT,
      email_encrypted TEXT, email_blind_index TEXT, phone_encrypted TEXT, phone_blind_index TEXT,
      deleted_at TIMESTAMPTZ, is_active BOOLEAN NOT NULL DEFAULT TRUE,
      pseudonymized_at TIMESTAMPTZ, deletion_finalized_at TIMESTAMPTZ,
      totp_enabled BOOLEAN NOT NULL DEFAULT TRUE, is_restricted BOOLEAN NOT NULL DEFAULT FALSE,
      is_suspended BOOLEAN NOT NULL DEFAULT FALSE, suspended_until TIMESTAMPTZ)`);
    await db.query(`CREATE TABLE ${schema}.agent_applications (
      id TEXT PRIMARY KEY, employer_id BIGINT, business_id BIGINT, user_id UUID,
      job_title TEXT, experience_level TEXT, languages TEXT, availability TEXT,
      resume_url TEXT, cover_letter TEXT, status TEXT, reviewed_by UUID,
      review_notes TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), reviewed_at TIMESTAMPTZ)`);
    await db.query(`CREATE TABLE ${schema}.support_conversations (
      id TEXT PRIMARY KEY, business_id BIGINT, customer_id UUID,
      agent_id UUID, status TEXT,
      created_at timestamptz DEFAULT NOW(),reopened_at timestamptz,guest_verified_at timestamptz,first_response_at timestamptz,resolved_at timestamptz,sla_first_response_target timestamptz,sla_resolution_target timestamptz)`);
    await db.query(`CREATE TABLE ${schema}.support_conversation_messages (
      id UUID PRIMARY KEY, conversation_id TEXT, sender_id UUID,
      sender_name TEXT, message_type VARCHAR(20) DEFAULT 'text', channel VARCHAR(20) DEFAULT 'web_chat',
      content TEXT NOT NULL, attachment_url TEXT, attachment_name VARCHAR(255),
      is_agent BOOLEAN DEFAULT FALSE, is_ai BOOLEAN DEFAULT FALSE, ai_model VARCHAR(50),
      status VARCHAR(20) DEFAULT 'sent', read_by_recipient BOOLEAN DEFAULT FALSE, read_at TIMESTAMP,
      edited_at TIMESTAMPTZ, edit_count INTEGER DEFAULT 0, original_content TEXT, redacted_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '180 days'),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMP DEFAULT now())`);
    await db.query(`CREATE TABLE ${schema}.support_agents (
      id UUID PRIMARY KEY, employer_id BIGINT, business_id BIGINT, user_id UUID,
      hire_date DATE, status TEXT, role TEXT, department TEXT,
      max_concurrent_chats INT, is_available BOOLEAN,
      total_conversations_handled INT, total_resolved_count INT,
      avg_rating NUMERIC, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await db.query(`CREATE TABLE ${schema}.agent_skills (
      agent_id TEXT, skill_name TEXT, proficiency_level TEXT,
      years_of_experience INT, verified BOOLEAN)`);
    await db.query(`CREATE TABLE ${schema}.agent_daily_performance (
      agent_id UUID, business_id BIGINT, performance_date DATE, conversations_handled INT,
      conversations_resolved INT, avg_csat_score NUMERIC,
      avg_first_response_seconds NUMERIC, avg_resolution_seconds NUMERIC,
      sla_first_response_met_count INT, sla_first_response_violated_count INT)`);
    await db.query(`CREATE TABLE ${schema}.helper_profiles (
      user_id UUID PRIMARY KEY, bio_long TEXT, bio_short TEXT, hourly_rate_min NUMERIC,
      profile_photo_url TEXT, cover_photo_url TEXT, cover_image_url TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    await db.query(`CREATE TABLE ${schema}.helper_services (
      id UUID PRIMARY KEY, user_id UUID, sort_order INT)`);
    await db.query(`CREATE TABLE ${schema}.businesses (
      id UUID PRIMARY KEY, user_id UUID, is_primary BOOLEAN, is_active BOOLEAN,
      cover_image_url TEXT, cover_photo_url TEXT, logo_url TEXT)`);
    // Run the canonical queue migration in the disposable schema, including the
    // non-null reason and unique storage key used by reservation fencing.
    await db.query(fs.readFileSync(path.join(__dirname, '../migrations/779_storage_deletion_queue.sql'), 'utf8'));
    await db.query(`CREATE TABLE ${schema}.restaurant_staff_documents (
      id UUID PRIMARY KEY, storage_key TEXT, encrypted_storage_key TEXT, deleted_at TIMESTAMPTZ)`);
    await db.query(`CREATE TABLE ${schema}.restaurant_sop_acknowledgements (
      id UUID PRIMARY KEY, signature_storage_key TEXT)`);
    await db.query(`CREATE TABLE ${schema}.marketplace_products (
      id UUID PRIMARY KEY, product_image_url TEXT)`);
    await db.query(`CREATE TABLE ${schema}.qr_codes (
      id UUID PRIMARY KEY, logo_url TEXT)`);

    await db.query(
      `INSERT INTO users (id, first_name, last_name, name, email, phone, role, preferred_language, phone_verified, profile_photo_url,
                          email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, 'Ada', 'Admin', 'Ada Admin', 'ada@example.com', null, 'admin', 'en', true, $2, $4, $5, $6, $7),
              ($3, 'Pat', 'Photo', 'Pat Photo', 'pat@example.com', null, 'helper', 'en', false, null, $8, $9, $10, $11),
              ($12, 'No', 'Photo Admin', 'No Photo Admin', 'no-photo-admin@example.invalid', null, 'admin', 'en', false, null, $13, $14, $15, $16)`,
      [USER_ID, PHOTO_URL, PHOTO_USER_ID, ...fixtureContactParams(USER_ID, 'ada@example.com'),
        ...fixtureContactParams(PHOTO_USER_ID, 'pat@example.com'), ADMIN_NO_PHOTO_ID,
        ...fixtureContactParams(ADMIN_NO_PHOTO_ID, 'no-photo-admin@example.invalid')]);
    await db.query(
      `INSERT INTO agent_applications (id, employer_id, business_id, user_id, job_title, status)
       VALUES ('app-1', 7, 42, $1, 'Support agent', 'pending')`,
      [USER_ID]);
    await db.query(
      `INSERT INTO support_conversations (id, business_id, customer_id, agent_id, status)
       VALUES ('conv-1', 42, $1, $1, 'open')`,
      [USER_ID]);
    await db.query(
      `INSERT INTO support_conversation_messages (id, conversation_id, sender_id, content)
       VALUES (gen_random_uuid(), 'conv-1', $1, 'hello')`,
      [USER_ID]);
    await db.query(
      `INSERT INTO support_agents (id, employer_id, business_id, user_id, status, role)
       VALUES ('00000000-0000-4000-8000-000000000907', 7, 42, $1, 'active', 'agent')`,
      [USER_ID]);
    await db.query(
      `INSERT INTO agent_daily_performance (agent_id,business_id, performance_date, conversations_handled, conversations_resolved, avg_csat_score, avg_first_response_seconds, avg_resolution_seconds, sla_first_response_met_count, sla_first_response_violated_count)
       VALUES ('00000000-0000-4000-8000-000000000907',42,CURRENT_DATE, 5, 4, 4.5, 60, 3600, 5, 0)`);
    await db.query(
      `INSERT INTO helper_profiles (user_id, bio_long, hourly_rate_min, profile_photo_url)
       VALUES ($1, 'Experienced helper with more than twenty characters of bio.', 5000, $2),
              ($3, null, null, null)`,
      [USER_ID, PHOTO_URL, PHOTO_USER_ID]);
    await db.query(
      `INSERT INTO helper_services (id, user_id, sort_order) VALUES (gen_random_uuid(), $1, 0)`,
      [USER_ID]);
  });

  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
  });

  afterEach(() => { mockAuthUserId = USER_ID; });

  test('3R: admin self settings returns avatar_url from profile_photo_url', async () => {
    const res = response();
    const next = jest.fn();
    await getMyProfile({ user: { id: USER_ID, role: 'admin' }, isAdmin: true }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      id: USER_ID,
      avatar_url: PHOTO_URL,
    }));
  });

  test('3R: admin self settings returns null avatar_url when no photo is set', async () => {
    const res = response();
    const next = jest.fn();
    await getMyProfile({ user: { id: ADMIN_NO_PHOTO_ID, role: 'admin' }, isAdmin: true }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      id: ADMIN_NO_PHOTO_ID,
      avatar_url: null,
    }));
  });

  test('agent onboarding list and get return avatar_url', async () => {
    const listRes = response();
    await getApplications({ params: { businessId: '42' }, query: {}, user: { id: USER_ID } }, listRes);
    expect(listRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    const listRows = listRes.json.mock.calls[0][0].data;
    expect(listRows).toHaveLength(1);
    expect(listRows[0].avatar_url).toBe(PHOTO_URL);

    const getRes = response();
    await getApplication({ params: { applicationId: 'app-1' }, user: { id: USER_ID } }, getRes);
    expect(getRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(getRes.json.mock.calls[0][0].data.avatar_url).toBe(PHOTO_URL);
  });

  test('support conversation messages return avatar_url', async () => {
    const res = response();
    await getMessages(
      { params: { businessId: '42', conversationId: 'conv-1' }, query: {}, user: { id: USER_ID, role: 'admin' } },
      res,
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    const rows = res.json.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0].avatar_url).toBe(PHOTO_URL);
    expect(rows[0].content).toBe('hello');
    expect(rows[0]).not.toHaveProperty('original_content');
  });

  test('support agent list and get return avatar_url', async () => {
    const listRes = response();
    await listAgents({ params: { businessId: '42' }, query: {}, user: { id: USER_ID, role: 'admin' } }, listRes);
    expect(listRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    const rows = listRes.json.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0].avatar_url).toBe(PHOTO_URL);

    const getRes = response();
    await getAgent({ params: { businessId: '42', agentId: '00000000-0000-4000-8000-000000000907' }, user: { id: USER_ID, role: 'admin' } }, getRes);
    expect(getRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(getRes.json.mock.calls[0][0].data.avatar_url).toBe(PHOTO_URL);
  });

  test('performance leaderboard returns avatar_url', async () => {
    const res = response();
    await getAgentLeaderboard(
      { params: { businessId: '42' }, query: { days: '30' }, user: { id: USER_ID, role: 'admin' } },
      res,
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    const rows = res.json.mock.calls[0][0].data;
    expect(rows).toHaveLength(1);
    expect(rows[0].avatar_url).toBe(PHOTO_URL);
  });

  test('profile restore checklist reports the photo as present', async () => {
    const res = response();
    await getRestoreChecklist({ params: { type: 'helper', id: USER_ID }, user: { id: USER_ID } }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ all_clear: true }));
    const items = res.json.mock.calls[0][0].items;
    expect(items.find((item) => item.key === 'photo')).toEqual(
      expect.objectContaining({ present: true }),
    );
  });

  test('helper photo update writes profile_photo_url without touching avatar_url', async () => {
    mockAuthUserId = PHOTO_USER_ID;
    const app = express();
    app.use(express.json());
    app.use('/api/helper-profile', helperProfileRouter);
    const res = await request(app)
      .put('/api/helper-profile/photo')
      .send({ profile_photo_url: NEW_PHOTO_URL });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    const { rows } = await db.query('SELECT profile_photo_url FROM users WHERE id = $1', [PHOTO_USER_ID]);
    expect(rows[0].profile_photo_url).toBe(NEW_PHOTO_URL);
  });

  test('storage cleanup drain no longer throws on the users avatar reference', async () => {
    await db.query(
      `INSERT INTO storage_deletion_queue (storage_key, reason, attempts, not_before)
       VALUES ('avatars/orphan-1.jpg', 'helper_photo_replaced', 0, NOW())`);
    const result = await processStorageDeletionQueue({ limit: 10 });
    expect(result).toEqual(expect.objectContaining({ scanned: 1, deleted: 1, failed: 0 }));
  });

  test('storage cleanup retains both live staff document keys and deletes only unreferenced staged ciphertext', async () => {
    const source = 'restaurants/21/staff-documents/' + USER_ID + '/' + 'c'.repeat(32) + '.pdf';
    const encrypted = 'private/encrypted-staff-documents/' + 'a'.repeat(64) + '.enc';
    const orphan = 'private/encrypted-staff-documents/' + 'b'.repeat(64) + '.enc';
    const storage = require('../utils/storage');
    storage.deleteFile.mockClear();
    await db.query(
      `INSERT INTO restaurant_staff_documents (id,storage_key,encrypted_storage_key,deleted_at)
       VALUES (gen_random_uuid(),$1,$2,NULL)`, [source, encrypted]);
    await db.query(
      `INSERT INTO storage_deletion_queue (storage_key,reason,attempts,not_before)
       VALUES ($1,'restaurant-staff-document-staged',0,NOW()),
              ($2,'staff-document-encryption-staged',0,NOW()),
              ($3,'staff-document-encryption-staged',0,NOW())`,
      [source, encrypted, orphan]);
    const result = await processStorageDeletionQueue({ limit: 10 });
    expect(result).toEqual({ scanned: 3, deleted: 1, kept: 2, failed: 0 });
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
    expect(storage.deleteFile).toHaveBeenCalledWith(orphan);
  });

});

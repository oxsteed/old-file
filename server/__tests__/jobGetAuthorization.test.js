'use strict';

// P1-1 (Dec 6 Group 10 audit, slice F): GET /api/jobs/:id must not leak
// recipient/site-contact phones, names, access type, or job notes to a
// signed-in user who is not a party to the job.
//
//   party (owner / assigned helper / linked recipient or site contact /
//   admin)            -> full per-role shape, contact fields included
//   non-party, public job (published/matched) -> redacted public shape
//   non-party, non-public job                 -> 404
// The public shape is what the bidding flow reads: JobDetailPage is the
// bid surface and the public page sends signed-in users there.

const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../services/jobCrewMessaging', () => ({
  canCrewMessageJob: jest.fn().mockResolvedValue(false),
}));
const { canCrewMessageJob } = require('../services/jobCrewMessaging');

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const jobRoutes = require('../routes/jobs');
const { serializeJob, viewerRole } = require('../services/jobSerializer');

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const HELPER_ID = '44444444-4444-4444-8444-444444444444';
const RECIPIENT_ID = '55555555-5555-4555-8555-555555555555';
const STRANGER_ID = '22222222-2222-4222-8222-222222222222';
const JOB_ID = '33333333-3333-4333-8333-333333333333';

const tokenFor = (id, role = 'customer') => jwt.sign(
  { typ: 'access', sid: 'test-session', id, email: `${id}@test.com`, role },
  process.env.JWT_SECRET,
);

const userRow = (id, role = 'customer') => ({
  id, first_name: 'Test', last_name: 'User', email: `${id}@test.com`, role,
  email_verified: true, is_active: true, onboarding_status: 'active',
  onboarding_completed: true, contact_completed: true, profile_completed: true,
  tier_selected: true, terms_accepted: true, membership_tier: 'free',
  didit_status: 'verified', didit_verified_at: new Date(), didit_enforcement_required: false,
});

const BASE_JOB = Object.freeze({
  id: JOB_ID, client_id: OWNER_ID, status: 'published', version: 4, revision: 1,
  title: 'Replace the broken fence panel', description: 'd'.repeat(80), category_name: 'Fencing',
  budget_type: 'fixed', budget_min_cents: 20000, budget_max_cents: 20000,
  budget_min: '200.00', budget_max: '200.00', urgency: 'this_week',
  site_access: 'easy', recurrence: 'none',
  notes: 'Gate code 1234, dog on site', private_notes: 'Owner-only note',
  location_address: '1 Main St', location_city: 'Austin', location_state: 'TX',
  location_zip: '78701', location_country: 'US',
  location_approx_lat: '30.25', location_approx_lng: '-97.74',
  scheduled_start_at: null, scheduled_precision: null, requirements: [], required_skills: [],
  assigned_helper_id: HELPER_ID, preferred_helper_id: null, preferred_helper_name: null,
  recipient_user_id: RECIPIENT_ID, recipient_name: 'Rita Recipient', recipient_phone: '+1-555-0100',
  site_contact_user_id: null, site_contact_name: 'Sam Site', site_contact_phone: '+1-555-0200',
  created_at: new Date(), updated_at: new Date(), expires_at: null,
  started_at: null, completed_at: null, cancelled_at: null, cancellation_reason: null,
  escrow_status: 'none', accepted_at: null, completion_requested_at: null,
  attendance_confirmed_at: new Date(), completion_auto_confirm_at: null,
  payment_rail: 'stripe', settlement_currency: 'USD', location_country_code: 'US', timezone: 'America/Chicago',
  client_name: 'Olivia Owner', helper_name: 'Hank Helper',
  bid_count: 0, media_urls: [], version: 4,
});

function app() {
  const a = express();
  a.use(express.json());
  a.use('/api/jobs', jobRoutes);
  return a;
}

function wire({ job = BASE_JOB, userId = STRANGER_ID, role = 'customer' } = {}) {
  return routeQueries(mockQuery, [
    [/FROM users u/, { rows: [userRow(userId, role)] }],
    [/FROM jobs j/, { rows: job ? [job] : [] }],
  ]);
}

const getJob = ({ token, jobId = JOB_ID }) => request(app())
  .get(`/api/jobs/${jobId}`)
  .set('Authorization', `Bearer ${token}`);

beforeEach(() => { resetMocks(); canCrewMessageJob.mockReset(); canCrewMessageJob.mockResolvedValue(false); });

describe('jobSerializer party scoping (P1-1)', () => {
  test('owner sees recipient/site-contact phones, names, access type, and notes', () => {
    const out = serializeJob(BASE_JOB, { user: { id: OWNER_ID } });
    expect(out.recipient_phone).toBe('+1-555-0100');
    expect(out.site_contact_phone).toBe('+1-555-0200');
    expect(out.recipient_name).toBe('Rita Recipient');
    expect(out.site_contact_name).toBe('Sam Site');
    expect(out.site_access).toBe('easy');
    expect(out.notes).toBe('Gate code 1234, dog on site');
  });

  test('assigned helper sees the contact fields and notes', () => {
    const out = serializeJob(BASE_JOB, { user: { id: HELPER_ID } });
    expect(out.recipient_phone).toBe('+1-555-0100');
    expect(out.site_contact_phone).toBe('+1-555-0200');
    expect(out.notes).toBe('Gate code 1234, dog on site');
    expect(out.private_notes).toBeUndefined();
  });

  test('linked recipient sees the contact fields and access type, but not notes', () => {
    expect(viewerRole(BASE_JOB, { id: RECIPIENT_ID })).toBe('linked');
    const out = serializeJob(BASE_JOB, { user: { id: RECIPIENT_ID } });
    expect(out.recipient_phone).toBe('+1-555-0100');
    expect(out.site_contact_phone).toBe('+1-555-0200');
    expect(out.site_access).toBe('easy');
    expect(out.notes).toBeUndefined();
    expect(out.private_notes).toBeUndefined();
    expect(out.location_address).toBe('1 Main St');
  });

  test('public view strips all six fields plus client name and zip', () => {
    const out = serializeJob(BASE_JOB, { role: 'public' });
    for (const key of ['recipient_name', 'recipient_phone', 'site_contact_name',
      'site_contact_phone', 'site_access', 'notes', 'client_name', 'location_zip']) {
      expect(out[key]).toBeUndefined();
    }
    expect(out.title).toBe(BASE_JOB.title);
    expect(out.location_city).toBe('Austin');
  });
});

describe('GET /api/jobs/:id authorization (P1-1)', () => {
  test('planned hold summary is viewer-specific and never reveals the reserved helper', async () => {
    wire({job:{...BASE_JOB,status:'published',from_planned_need:true,is_preferred_helper:false,preferred_offer_id:null,preferred_offer_status:null,preferred_helper_id:'private-other-helper',preferred_helper_name:'Private Name',preferred_hold_until:new Date(Date.now()+3600000)}});
    const stranger=await getJob({token:tokenFor(STRANGER_ID)});
    expect(stranger.status).toBe(200);
    expect(stranger.body).toMatchObject({from_planned_need:true,is_preferred_helper:false});
    expect(stranger.body.preferred_offer_id).toBeUndefined();
    expect(stranger.body.preferred_helper_id).toBeUndefined();
    expect(stranger.body.preferred_helper_name).toBeUndefined();
    wire({job:{...BASE_JOB,status:'published',from_planned_need:true,is_preferred_helper:true,preferred_offer_id:'offer-id',preferred_offer_status:'pending',preferred_hold_until:new Date(Date.now()+3600000)}});
    const invited=await getJob({token:tokenFor(STRANGER_ID)});
    expect(invited.status).toBe(200);
    expect(invited.body).toMatchObject({is_preferred_helper:true,preferred_offer_id:'offer-id',preferred_offer_status:'pending'});
  });

  test('non-party gets 404 for a non-public job', async () => {
    wire({ job: { ...BASE_JOB, status: 'in_progress' } });
    const res = await getJob({ token: tokenFor(STRANGER_ID) });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('job_not_found');
  });

  test('a crewing business member can open a non-public job (redacted shape, can_message_job)', async () => {
    canCrewMessageJob.mockResolvedValue(true);
    wire({ job: { ...BASE_JOB, status: 'in_progress' } });
    const res = await getJob({ token: tokenFor(STRANGER_ID) });
    expect(res.status).toBe(200);
    expect(res.body.can_message_job).toBe(true);
    expect(res.body.recipient_phone).toBeUndefined();
    expect(res.body.notes).toBeUndefined();
  });

  test('non-party gets the redacted public shape for a published job', async () => {
    wire({ job: { ...BASE_JOB, status: 'published' } });
    const res = await getJob({ token: tokenFor(STRANGER_ID) });
    expect(res.status).toBe(200);
    for (const key of ['recipient_name', 'recipient_phone', 'site_contact_name',
      'site_contact_phone', 'site_access', 'notes', 'client_name', 'location_zip']) {
      expect(res.body[key]).toBeUndefined();
    }
    expect(res.body.title).toBe(BASE_JOB.title);
    expect(res.body.budget_max_cents).toBe(20000);
  });

  test('owner sees the full fields on a non-public job', async () => {
    wire({ job: { ...BASE_JOB, status: 'in_progress' }, userId: OWNER_ID });
    const res = await getJob({ token: tokenFor(OWNER_ID) });
    expect(res.status).toBe(200);
    expect(res.body.recipient_phone).toBe('+1-555-0100');
    expect(res.body.site_contact_phone).toBe('+1-555-0200');
    expect(res.body.notes).toBe('Gate code 1234, dog on site');
    expect(res.body.site_access).toBe('easy');
  });

  test('assigned helper sees the full contact fields on a non-public job', async () => {
    wire({ job: { ...BASE_JOB, status: 'in_progress' }, userId: HELPER_ID });
    const res = await getJob({ token: tokenFor(HELPER_ID) });
    expect(res.status).toBe(200);
    expect(res.body.recipient_phone).toBe('+1-555-0100');
    expect(res.body.notes).toBe('Gate code 1234, dog on site');
    expect(res.body.private_notes).toBeUndefined();
  });

  test('linked recipient sees contact fields but not notes on a non-public job', async () => {
    wire({ job: { ...BASE_JOB, status: 'in_progress' }, userId: RECIPIENT_ID });
    const res = await getJob({ token: tokenFor(RECIPIENT_ID) });
    expect(res.status).toBe(200);
    expect(res.body.recipient_phone).toBe('+1-555-0100');
    expect(res.body.site_contact_phone).toBe('+1-555-0200');
    expect(res.body.notes).toBeUndefined();
  });

  test('admin sees the full fields on a non-public job', async () => {
    wire({ job: { ...BASE_JOB, status: 'in_progress' }, userId: STRANGER_ID, role: 'admin' });
    const res = await getJob({ token: tokenFor(STRANGER_ID, 'admin') });
    expect(res.status).toBe(200);
    expect(res.body.recipient_phone).toBe('+1-555-0100');
    expect(res.body.notes).toBe('Gate code 1234, dog on site');
  });
});

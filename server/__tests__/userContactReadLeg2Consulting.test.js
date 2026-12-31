'use strict';

jest.mock('../security/userContactReadActivation', () => ({ encryptedReads: true }));
const { mockQuery, resetMocks } = require('./setup');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const allPhases = require('../controllers/allPhasesConsultingController');
const network = require('../controllers/consultantNetworkController');
const scheduling = require('../controllers/consultantSchedulingController');
const confidentiality = require('../controllers/consultantConfidentialityController');
const { checkConsultantEligibility } = require('../services/consultantEligibility');
const cut = require('../services/consultantCutService');
const payout = require('../services/consultantSessionPayoutService');
const { sendEmail } = require('../utils/email');
const email = 'consulting-fixture@example.test';
function owner(address = email) { return userContactColumns(generateUserId(), { email: address, phone: null }); }
function joined(user, deleted = null) {
  return { __uc_contact_id: user.id, __uc_contact_deleted_at: deleted, __uc_contact_email_encrypted: user.email_encrypted, __uc_contact_email_blind_index: user.email_blind_index };
}
function res() { const r = { statusCode: 200 }; r.status = jest.fn(c => { r.statusCode = c; return r; }); r.json = jest.fn(v => { r.body = v; return r; }); return r; }
function noMetadata(value) { expect(JSON.stringify(value)).not.toMatch(/__uc_|email_encrypted|email_blind_index/); }
beforeEach(() => { resetMocks(); sendEmail.mockClear(); });

test('portal returns scoped sessions, correct canonical consultant email and nullable history', async () => {
  const u = owner(), client = owner('client@example.test');
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, consultant_assigned_id: u.id, ...joined(u) }, { id: 8, ...joined(u, '2026-12-20') }] }).mockResolvedValueOnce({ rows: [] });
  const r = res(); await allPhases.getPortalDashboard({ user: { id: client.id } }, r);
  expect(r.body.sessions.map(x => x.consultant_email)).toEqual([email, null]);
  expect(mockQuery.mock.calls[0][1]).toEqual([client.id]);
  expect(mockQuery.mock.calls[0][0]).toContain('WHERE cs.user_id = $1');
  expect(mockQuery.mock.calls[0][0]).not.toContain('u.email AS'); noMetadata(r.body);
});

test('portal does not substitute stale contact from another owner', async () => {
  const u = owner(), other = owner('other@example.test');
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, ...joined(u), __uc_contact_email_encrypted: other.email_encrypted, consultant_email: 'stale@example.test' }] }).mockResolvedValueOnce({ rows: [] });
  const r = res(); await allPhases.getPortalDashboard({ user: { id: other.id } }, r);
  expect(r.statusCode).toBe(500); noMetadata(r.body); expect(JSON.stringify(r.body)).not.toContain('stale@example.test');
});

test('admin review returns names and correct encrypted-source email with filter preserved', async () => {
  const u = owner(); mockQuery.mockResolvedValueOnce({ rows: [{ user_id: u.id, first_name: 'Fixture', ...joined(u) }] });
  const r = res(); await network.listConsultantProfilesForReview({ query: { status: 'pending' } }, r);
  expect(r.body.profiles[0]).toEqual({ user_id: u.id, first_name: 'Fixture', email }); noMetadata(r.body);
  expect(mockQuery.mock.calls[0][1]).toEqual(['pending']); expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
});

test('assigned-consultant session list scopes before contact hydration, keeps proposal counts', async () => {
  const u = owner(), consultant = owner('consultant@example.test');
  mockQuery.mockResolvedValueOnce({ rows: [{ scheduled_id: 7, open_proposals: '2', ...joined(u) }] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
  const r = res(); await scheduling.listMyConsultantSessions({ user: { id: consultant.id } }, r);
  expect(r.body[0]).toMatchObject({ client_email: email, open_proposals: 2, proposals: [], attendance: [] }); noMetadata(r.body);
  expect(mockQuery.mock.calls[0][1]).toEqual([consultant.id]); expect(mockQuery.mock.calls[0][0]).toContain('WHERE css.consultant_assigned_id = $1');
});

test('eligibility keeps active approval, suspension and lock guard while hydrating identity', async () => {
  const u = owner(); mockQuery.mockResolvedValueOnce({ rows: [{ user_id: u.id, accepts_new_referrals: true, ...joined(u) }] });
  const result = await checkConsultantEligibility({ query: mockQuery }, u.id, { requireGrant: false, lockProfile: true });
  expect(result).toMatchObject({ eligible: true, profile: { user_id: u.id, email } }); noMetadata(result);
  const [sql, params] = mockQuery.mock.calls[0]; expect(params).toEqual([u.id]); expect(sql).toContain('FOR UPDATE OF p'); expect(sql).toContain('AND u.deleted_at IS NULL'); expect(sql).toContain("p.approval_status = 'approved'");
});

test('cut and payout lists preserve approved filters and native currency with no contact metadata', async () => {
  const u = owner(); mockQuery.mockResolvedValueOnce({ rows: [{ id: 'cut', consultant_id: u.id, status: 'pending', ...joined(u) }] });
  expect(await cut.getPendingCutRequest({ query: mockQuery }, u.id)).toMatchObject({ id: 'cut', email });
  expect(mockQuery.mock.calls[0][1]).toEqual([u.id]);
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 'pay', consultant_user_id: u.id, status: 'pending', consultant_share_cents: 12500, currency_code: 'HTG', ...joined(u) }] });
  const result = await payout.listSessionPayouts({ status: 'pending', consultantId: u.id, limit: 10 });
  expect(result[0]).toMatchObject({ consultant_email: email, currency_code: 'HTG', consultant_share_cents: 12500 }); noMetadata(result); expect(mockQuery.mock.calls[1][1]).toEqual(['pending', u.id, 10]);
});

test('participant invite lookup is a blind-index match and fails closed before INSERT on mismatched ciphertext', async () => {
  const u = owner(), consultant = owner('consultant@example.test'), wrong = owner('wrong@example.test');
  mockQuery.mockImplementation(async sql => {
    if (String(sql).includes('FROM consulting_sessions')) return { rows: [{ id: 7, user_id: 'client', consultant_assigned_id: consultant.id, status: 'active' }] };
    if (String(sql).includes('FROM users')) return { rows: [{ id: u.id, email_encrypted: wrong.email_encrypted, email_blind_index: u.email_blind_index }] };
    return { rows: [] };
  });
  const r = res(); await confidentiality.addParticipant({ params: { sessionId: '7' }, body: { email, role: 'observer' }, user: { id: consultant.id, role: 'consultant' } }, r);
  expect(r.statusCode).toBe(500);
  const query = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM users'));
  expect(query[0]).toContain('email_blind_index = $1 AND deleted_at IS NULL'); expect(query[1]).toEqual([u.email_blind_index]);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO consulting_session_participants'))).toBe(false); expect(sendEmail).not.toHaveBeenCalled(); noMetadata(r.body);
});

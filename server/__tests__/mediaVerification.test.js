'use strict';

jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/oxsteedCreditPendingActionService', () => ({ requestPendingAction: jest.fn() }));

const pool = require('../db');
const audit = require('../services/auditService');
const { requestPendingAction } = require('../services/oxsteedCreditPendingActionService');
const verification = require('../controllers/mediaVerificationController');
const verificationAdmin = require('../controllers/mediaVerificationAdminController');

function resMock() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe('OxSteed Media verification paths', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pool.query.mockReset();
    pool.connect.mockReset();
  });

  test('returns Didit, business, and restaurant status for the signed-in owner', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ is_verified: false, didit_status: 'pending' }] })
      .mockResolvedValueOnce({ rows: [{ id: '12', business_name: 'Local Works', is_verified: false, request_status: 'submitted' }] })
      .mockResolvedValueOnce({ rows: [{ id: '7', display_name: 'Ox Cafe', is_verified: true }] });
    const res = resMock();

    await verification.getCenter({ user: { id: 'user-1' } }, res);

    expect(res.json).toHaveBeenCalledWith({
      helper: expect.objectContaining({ is_verified: false, didit_status: 'pending' }),
      businesses: expect.arrayContaining([expect.objectContaining({ id: '12' })]),
      restaurants: expect.arrayContaining([expect.objectContaining({ id: '7', is_verified: true })]),
      publishers: expect.arrayContaining([
        // Dec 2 audit batch (B10): an unverified personal publisher is
        // unavailable (Compose must not offer a Publish button that
        // publishPost then refuses); verification_required flags it.
        expect.objectContaining({ actor_type: 'user', verified: false, available: false, verification_required: true, eligibility: { text: false, photo: false, video: false } }),
        expect.objectContaining({ actor_type: 'restaurant', entity_id: '7', verified: true }),
      ]),
    });
    expect(pool.query).toHaveBeenCalledTimes(3);
  });

  test('a fresh Didit record makes the personal publisher available (Dec 2 B10)', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 'user-1', is_verified: false, didit_status: 'verified', didit_verified_at: new Date().toISOString() }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const res = resMock();

    await verification.getCenter({ user: { id: 'user-1' } }, res);

    const publishers = res.json.mock.calls[0][0].publishers;
    expect(publishers).toEqual(expect.arrayContaining([
      expect.objectContaining({ actor_type: 'user', verified: true, available: true, verification_required: false, eligibility: { text: true, photo: true, video: true } }),
    ]));
  });

  test('a managed business appears as a publisher (Dec 2 B11)', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 'manager-1', is_verified: false, didit_status: 'pending' }] })
      .mockResolvedValueOnce({ rows: [{ id: '12', business_name: 'Managed Works', is_verified: true }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = resMock();

    await verification.getCenter({ user: { id: 'manager-1' } }, res);

    const publishers = res.json.mock.calls[0][0].publishers;
    expect(publishers).toEqual(expect.arrayContaining([
      expect.objectContaining({ actor_type: 'business', entity_id: '12', available: true, verified: true }),
    ]));
    // The business lookup includes the manager-membership predicate.
    expect(pool.query.mock.calls[1][0]).toContain('business_members');
    expect(pool.query.mock.calls[1][0]).toContain("bm.role = 'manager'");
  });

  test('preserves an operational verification dependency error', async () => {
    pool.query.mockRejectedValueOnce({
      status: 503,
      isOperational: true,
      code: 'media_identity_unavailable',
      message: 'Identity verification is temporarily unavailable.',
    });
    const res = resMock();

    await verification.getCenter({ user: { id: 'user-1' } }, res);

    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Identity verification is temporarily unavailable.',
      code: 'media_identity_unavailable',
    });
  });

  test('keeps unknown verification failures generic', async () => {
    pool.query.mockRejectedValueOnce(new Error('database password leaked'));
    const res = resMock();

    await verification.getCenter({ user: { id: 'user-1' } }, res);

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      error: 'Failed to load verification status.',
      code: 'media_verification_load_failed',
    });
  });

  test('only creates a request for an owned unverified entity', async () => {
    const client = { query: jest.fn(), release: jest.fn() };
    pool.connect.mockResolvedValue(client);
    client.query
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ id: '7', display_name: 'Ox Cafe', is_verified: false }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'request-1', status: 'submitted' }] })
      .mockResolvedValueOnce({});
    const res = resMock();

    await verification.createRequest({
      user: { id: 'user-1' },
      body: { entity_type: 'restaurant', entity_id: '7', details: { notes: 'Downtown location' } },
    }, res);

    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ request: expect.objectContaining({ id: 'request-1' }) });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO media_verification_requests'))).toBe(true);
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  test('admin approval queues for a second admin instead of flipping the flag (Dec 2 A10, D-1103)', async () => {
    const client = { query: jest.fn(), release: jest.fn() };
    pool.connect.mockResolvedValue(client);
    client.query
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ id: 'request-1', requester_user_id: 'user-1', entity_type: 'business', entity_id: '12', status: 'submitted' }] })
      .mockResolvedValueOnce({ rows: [{ id: '12', display_name: 'Local Works', is_verified: false }] })
      .mockResolvedValueOnce({});
    requestPendingAction.mockResolvedValue({
      pendingAction: { id: 'pending-1', actionType: 'media_verification_approve' },
      replayed: false,
    });
    const res = resMock();

    await verificationAdmin.reviewVerificationRequest({
      params: { id: 'request-1' },
      user: { id: 'admin-1' },
      body: { status: 'approved', note: 'Ownership confirmed.' },
      ip: '127.0.0.1',
      headers: {},
    }, res);

    expect(requestPendingAction).toHaveBeenCalledWith(expect.objectContaining({
      actionType: 'media_verification_approve',
      requestedBy: 'admin-1',
      payload: expect.objectContaining({ requestId: 'request-1', entityType: 'business', entityId: '12' }),
    }));
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({
      pendingAction: { id: 'pending-1', actionType: 'media_verification_approve' },
      replayed: false,
    });
    // Nothing is verified at review time: no flag flip, no audit row, no commit.
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE businesses SET is_business_verified = TRUE'))).toBe(false);
    expect(audit.logAdminAction).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalledWith('COMMIT');
  });

  test('the requester cannot approve their own verification request (Dec 2 A10)', async () => {
    const client = { query: jest.fn(), release: jest.fn() };
    pool.connect.mockResolvedValue(client);
    client.query
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ id: 'request-1', requester_user_id: 'admin-1', entity_type: 'business', entity_id: '12', status: 'submitted' }] })
      .mockResolvedValueOnce({ rows: [{ id: '12', display_name: 'Local Works', is_verified: false }] })
      .mockResolvedValueOnce({});
    const res = resMock();

    await verificationAdmin.reviewVerificationRequest({
      params: { id: 'request-1' },
      user: { id: 'admin-1' },
      body: { status: 'approved', note: 'Ownership confirmed.' },
      ip: '127.0.0.1',
      headers: {},
    }, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'media_verification_self_approval' }));
    expect(requestPendingAction).not.toHaveBeenCalled();
  });

  test('a rejection keeps the direct audited path (no queue, no flag flip)', async () => {
    const client = { query: jest.fn(), release: jest.fn() };
    pool.connect.mockResolvedValue(client);
    client.query
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ rows: [{ id: 'request-1', requester_user_id: 'user-1', entity_type: 'business', entity_id: '12', status: 'submitted' }] })
      .mockResolvedValueOnce({ rows: [{ id: '12', display_name: 'Local Works', is_verified: false }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    const res = resMock();

    await verificationAdmin.reviewVerificationRequest({
      params: { id: 'request-1' },
      user: { id: 'admin-1' },
      body: { status: 'rejected', note: 'Proof of ownership missing.' },
      ip: '127.0.0.1',
      headers: {},
    }, res);

    expect(requestPendingAction).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ ok: true, status: 'rejected', request_id: 'request-1' });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE businesses SET is_business_verified = TRUE'))).toBe(false);
    expect(audit.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'media_verification_rejected' }));
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });
});

'use strict';

jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));

const audit = require('../services/auditService');
const { executeVerificationApproval } = require('../services/mediaVerificationApprovalService');

function mockClient(onceValues) {
  const client = { query: jest.fn(), release: jest.fn() };
  for (const value of onceValues) client.query.mockResolvedValueOnce(value);
  return client;
}

describe('mediaVerificationApproval executor (Dec 2 A10, D-1103)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('second admin applies the flag flip, marks the request approved, and audits', async () => {
    const client = mockClient([
      { rows: [{ id: 'request-1', requester_user_id: 'user-1', entity_type: 'business', entity_id: '12', status: 'submitted' }] }, // request FOR UPDATE
      { rows: [{ id: '12', display_name: 'Local Works', is_verified: false }] }, // entity FOR UPDATE
      {}, // UPDATE businesses flag
      {}, // UPDATE request
    ]);

    const result = await executeVerificationApproval({
      client,
      payload: { requestId: 'request-1', entityType: 'business', entityId: '12', requesterUserId: 'user-1', note: 'Ownership confirmed.' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    });

    expect(result).toEqual({ requestId: 'request-1', status: 'approved', entityType: 'business', entityId: '12' });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE businesses SET is_business_verified = TRUE'))).toBe(true);
    const requestUpdate = client.query.mock.calls.find(([sql]) => sql.includes('UPDATE media_verification_requests'));
    expect(requestUpdate[1]).toEqual(['request-1', 'admin-2', 'Ownership confirmed.']);
    expect(audit.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: 'admin-2', action: 'media_verification_approved', client, throwOnError: true,
    }));
  });

  test('the requesting admin cannot execute their own approval', async () => {
    const client = mockClient([]);
    await expect(executeVerificationApproval({
      client,
      payload: { requestId: 'request-1', requesterUserId: 'admin-1' },
      actorUserId: 'admin-1',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 403, code: 'media_verification_self_approval' });
    expect(client.query).not.toHaveBeenCalled();
  });

  test('an already-decided request fails closed instead of re-applying', async () => {
    const client = mockClient([
      { rows: [{ id: 'request-1', requester_user_id: 'user-1', entity_type: 'business', entity_id: '12', status: 'approved' }] },
    ]);
    await expect(executeVerificationApproval({
      client,
      payload: { requestId: 'request-1', requesterUserId: 'user-1' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 409, code: 'media_verification_already_decided' });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE businesses'))).toBe(false);
  });
});

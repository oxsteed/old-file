'use strict';

/**
 * G1-D3 — business-path refund request 400s on every real job.
 *
 * businessRefundRequestController parsed req.params.jobId with Number(),
 * but jobs are UUIDs, so Number(uuid) is NaN and every real business
 * refund request failed validation with a 400 before reaching the
 * service. The customer controller already validates jobId as a UUID
 * string; this suite pins the business controller to the same contract:
 * a UUID jobId reaches the service untouched, and a non-UUID jobId 400s.
 */

jest.mock('../services/businessRefundRequestService', () => ({
  requestBusinessRefund: jest.fn(),
  listBusinessRefundRequests: jest.fn(),
}));
jest.mock('../services/businessOwner/policyService', () => ({
  assertRefundRequestAllowed: jest.fn(async () => undefined),
}));

const controller = require('../controllers/businessRefundRequestController');
const service = require('../services/businessRefundRequestService');

const JOB_UUID = '11111111-2222-3333-4444-555555555555';

function mockReq(overrides = {}) {
  return {
    params: { businessId: '7', jobId: JOB_UUID },
    user: { id: 'user-1' },
    businessRole: 'owner',
    body: {},
    query: {},
    get: () => null,
    ...overrides,
  };
}

function mockRes() {
  const res = {};
  res.statusCode = 200;
  res.body = undefined;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

beforeEach(() => {
  jest.clearAllMocks();
  service.requestBusinessRefund.mockResolvedValue({
    approval: { id: 12, status: 'pending', amount_cents: 5000, currency_code: 'USD' },
    replay: false,
    requestId: 'req-1',
  });
  service.listBusinessRefundRequests.mockResolvedValue([]);
});

describe('G1-D3 business refund request controller', () => {
  test('requestRefund passes a UUID jobId to the service and returns 202', async () => {
    const req = mockReq();
    const res = mockRes();
    const next = jest.fn();
    await controller.requestRefund(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(service.requestBusinessRefund).toHaveBeenCalledWith(expect.objectContaining({
      businessId: 7,
      userId: 'user-1',
      jobId: JOB_UUID,
    }));
    expect(res.statusCode).toBe(202);
    expect(res.body.approvalId).toBe(12);
  });

  test('requestRefund 400s a non-UUID jobId', async () => {
    const req = mockReq({ params: { businessId: '7', jobId: 'not-a-uuid' } });
    const res = mockRes();
    const next = jest.fn();
    await controller.requestRefund(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(next.mock.calls[0][0].statusCode).toBe(400);
    expect(service.requestBusinessRefund).not.toHaveBeenCalled();
  });

  test('listRefundRequests passes a UUID jobId to the service', async () => {
    const req = mockReq();
    const res = mockRes();
    const next = jest.fn();
    await controller.listRefundRequests(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(service.listBusinessRefundRequests).toHaveBeenCalledWith(expect.objectContaining({
      businessId: 7,
      jobId: JOB_UUID,
    }));
    expect(res.body).toEqual({ requests: [] });
  });

  test('listRefundRequests 400s a non-UUID jobId', async () => {
    const req = mockReq({ params: { businessId: '7', jobId: '123' } });
    const res = mockRes();
    const next = jest.fn();
    await controller.listRefundRequests(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(next.mock.calls[0][0].statusCode).toBe(400);
    expect(service.listBusinessRefundRequests).not.toHaveBeenCalled();
  });
});

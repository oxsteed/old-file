'use strict';

/**
 * Sweep C-1 (2026-12-13 design2 slice A): two bare 'USD' defaults left
 * in oxsteedCreditController — the account letter (~588) and the admin
 * step-up challenge issue (~1900). SWEEP14C-1 (D-2096) precedent:
 * requested, then the existing wallet / verified-country currency
 * (letter) or the pending action's own currency (checker step-up);
 * none known fails closed with 400 credit_currency_required. Money
 * fails closed, never invents a currency.
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/stepupChallengeService', () => ({
  issueStepupChallenge: jest.fn(),
  verifyStepupChallenge: jest.fn(),
  amountRequiresStepup: jest.fn(),
  TOTP_STEPUP_ACTION_TYPES: ['pending_action_request', 'pending_action_approve'],
}));
jest.mock('../services/oxsteedCreditPendingActionService', () => ({
  requestPendingAction: jest.fn(),
  decidePendingAction: jest.fn(),
  listPendingActions: jest.fn(),
  resolveCheckerStepupAmountCents: jest.fn(),
}));
jest.mock('../services/oxsteedCreditService', () => {
  const actual = jest.requireActual('../services/oxsteedCreditService');
  return {
    ...actual,
    getCustomerCreditAccount: jest.fn(),
    issueAccountLetter: jest.fn(),
  };
});
jest.mock('../services/access/featureRegistry', () => ({
  verifiedCountry: jest.fn(),
}));

const controller = require('../controllers/oxsteedCreditController');
const { issueStepupChallenge } = require('../services/stepupChallengeService');
const { resolveCheckerStepupAmountCents } = require('../services/oxsteedCreditPendingActionService');
const { getCustomerCreditAccount, issueAccountLetter } = require('../services/oxsteedCreditService');
const { verifiedCountry } = require('../services/access/featureRegistry');

function makeReq(body = {}, { query = {}, role = 'customer' } = {}) {
  return {
    body,
    params: {},
    query,
    user: { id: 'user-1', role, email: 'user@example.test' },
    ip: '127.0.0.1',
    correlationId: null,
    get: () => undefined,
  };
}

function makeRes() {
  const res = { status: jest.fn(), json: jest.fn(), set: jest.fn(), send: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  getCustomerCreditAccount.mockResolvedValue(null);
  verifiedCountry.mockResolvedValue({ country: null, source: null });
  issueAccountLetter.mockResolvedValue({ filename: 'letter.txt', text: 'letter' });
  issueStepupChallenge.mockResolvedValue({
    challenge: {
      id: 'challenge-1', actionType: 'pending_action_request',
      amountCents: 100, currencyCode: 'EUR', expiresAt: 'future',
    },
    delivery: 'totp',
  });
});

describe('account letter currency', () => {
  test('no currency anywhere fails closed 400, letter never issued', async () => {
    const next = jest.fn();
    await controller.downloadMyAccountLetter(makeReq({}), makeRes(), next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400, code: 'credit_currency_required',
    }));
    expect(issueAccountLetter).not.toHaveBeenCalled();
  });

  test('derives from the existing wallet when none is requested', async () => {
    getCustomerCreditAccount.mockResolvedValue({ currencyCode: 'HTG' });
    const res = makeRes();
    await controller.downloadMyAccountLetter(makeReq({}), res, jest.fn());
    expect(issueAccountLetter).toHaveBeenCalledWith(expect.objectContaining({ currencyCode: 'HTG' }));
    expect(res.send).toHaveBeenCalledWith('letter');
  });

  test('derives from the verified country when there is no wallet', async () => {
    verifiedCountry.mockResolvedValue({ country: 'FR', source: 'didit' });
    await controller.downloadMyAccountLetter(makeReq({}), makeRes(), jest.fn());
    expect(issueAccountLetter).toHaveBeenCalledWith(expect.objectContaining({ currencyCode: 'EUR' }));
  });

  test('explicit currency still wins', async () => {
    await controller.downloadMyAccountLetter(
      makeReq({ currencyCode: 'EUR' }), makeRes(), jest.fn(),
    );
    expect(issueAccountLetter).toHaveBeenCalledWith(expect.objectContaining({ currencyCode: 'EUR' }));
    expect(getCustomerCreditAccount).not.toHaveBeenCalled();
  });
});

describe('admin step-up challenge currency', () => {
  test('no currency anywhere fails closed 400, challenge never issued', async () => {
    const next = jest.fn();
    await controller.issueAdminStepupChallenge(
      makeReq({ actionType: 'pending_action_request', amountCents: 100 }, { role: 'admin' }),
      makeRes(),
      next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 400, code: 'credit_currency_required',
    }));
    expect(issueStepupChallenge).not.toHaveBeenCalled();
  });

  test('checker challenge derives currency from the pending action payload', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ action_type: 'credit_adjustment', payload: { currencyCode: 'HTG', amountCents: 500 } }],
    });
    resolveCheckerStepupAmountCents.mockResolvedValue(500);
    const res = makeRes();
    await controller.issueAdminStepupChallenge(
      makeReq(
        { actionType: 'pending_action_approve', pendingActionId: 'pending-1' },
        { role: 'admin' },
      ),
      res,
      jest.fn(),
    );
    expect(issueStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({
      amountCents: 500, currencyCode: 'HTG',
    }));
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('currency-less config action derives the admin verified-country currency', async () => {
    verifiedCountry.mockResolvedValue({ country: 'FR', source: 'didit' });
    await controller.issueAdminStepupChallenge(
      makeReq({ actionType: 'pending_action_request' }, { role: 'admin' }),
      makeRes(),
      jest.fn(),
    );
    expect(issueStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({ currencyCode: 'EUR' }));
  });

  test('explicit currency still wins', async () => {
    await controller.issueAdminStepupChallenge(
      makeReq(
        { actionType: 'pending_action_request', amountCents: 100, currencyCode: 'EUR' },
        { role: 'admin' },
      ),
      makeRes(),
      jest.fn(),
    );
    expect(issueStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({ currencyCode: 'EUR' }));
  });
});

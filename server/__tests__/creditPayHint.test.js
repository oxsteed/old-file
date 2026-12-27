'use strict';

/**
 * Dec 1 audit batch (B10, D-1140): getCreditPayHint resolves partner
 * eligibility for the conversation's pinned payee only. Client-supplied
 * payee ids are ignored, matching payWithOxsteedCredit (A3): a client
 * helperId must not make the hint report eligibility for a provider the
 * pay path would never pay.
 */

jest.mock('../services/chatThreadAccess', () => ({
  // Keep the shared SQL predicate real; only route membership calls are stubbed.
  conversationParticipantSql: jest.requireActual('../services/chatThreadAccess').conversationParticipantSql,
  assertConversationParticipant: jest.fn(),
  assertGuestInquiryAccess: jest.fn(),
  assertBusinessAccess: jest.fn(),
  isProviderOnConversation: jest.fn(),
  isCustomerOnConversation: jest.fn(),
}));

jest.mock('../services/creditSpendAdapter', () => ({
  spendWithCreditInTransaction: jest.fn(),
  resolveSpendParticipant: jest.fn(),
}));

jest.mock('../services/oxsteedCreditService', () => ({
  getCustomerCreditAccount: jest.fn(),
  CREDIT_CURRENCY: 'USD',
}));

describe('credit-hint payee pin (Dec 1 batch B10)', () => {
  const chatThreadAccess = require('../services/chatThreadAccess');
  const creditSpendAdapter = require('../services/creditSpendAdapter');
  const creditService = require('../services/oxsteedCreditService');
  const controller = require('../controllers/chatOxsteedCreditPaymentController');
  const { mockQuery, resetMocks } = require('./setup');

  const notFound = () => {
    const e = new Error('participant not found');
    e.code = 'credit_participant_not_found';
    return e;
  };

  function mockReqRes(query) {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    const req = {
      params: {},
      body: {},
      query,
      user: { id: 'cust-1', first_name: 'Casey', last_name: 'Customer' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    };
    return { req, res, next: jest.fn() };
  }

  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
    chatThreadAccess.isCustomerOnConversation.mockReturnValue(true);
    creditService.getCustomerCreditAccount.mockResolvedValue({
      availableBalanceCents: 5000,
      currencyCode: 'USD',
    });
  });

  test('a client-supplied helperId never reaches participant resolution', async () => {
    chatThreadAccess.assertConversationParticipant.mockResolvedValue({
      id: 'conv-1',
      customer_id: 'cust-1',
      helper_id: 'help-1',
      business_id: null,
    });
    creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({ partnerId: 'p-1' });
    const { req, res, next } = mockReqRes({
      conversationId: 'conv-1',
      helperId: 'evil-helper',
      businessId: '999',
    });

    await controller.getCreditPayHint(req, res, next);

    expect(creditSpendAdapter.resolveSpendParticipant).toHaveBeenCalledWith(
      expect.anything(),
      { type: 'helper', subjectId: 'help-1' },
      'chat',
    );
    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ subjectId: 'evil-helper' }),
      expect.anything(),
    );
    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ subjectId: '999' }),
      expect.anything(),
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ partnerEligible: true }));
    expect(next).not.toHaveBeenCalled();
  });

  test('the conversation business wins and a client businessId is ignored', async () => {
    chatThreadAccess.assertConversationParticipant.mockResolvedValue({
      id: 'conv-1',
      customer_id: 'cust-1',
      helper_id: 'help-1',
      business_id: 7,
    });
    creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({ partnerId: 'p-1' });
    const { req, res } = mockReqRes({
      conversationId: 'conv-1',
      businessId: '999',
      helperId: 'evil-helper',
    });

    await controller.getCreditPayHint(req, res, jest.fn());

    expect(creditSpendAdapter.resolveSpendParticipant).toHaveBeenCalledWith(
      expect.anything(),
      { type: 'business', subjectId: '7' },
      'chat',
    );
    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ subjectId: '999' }),
      expect.anything(),
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ partnerEligible: true }));
  });

  test('an enrolled stranger does not make the thread eligible', async () => {
    chatThreadAccess.assertConversationParticipant.mockResolvedValue({
      id: 'conv-1',
      customer_id: 'cust-1',
      helper_id: 'help-1',
      business_id: null,
    });
    creditSpendAdapter.resolveSpendParticipant.mockImplementation(
      async (_db, { subjectId }) => {
        if (String(subjectId) === 'evil-helper') return { partnerId: 'p-evil' };
        throw notFound();
      },
    );
    const { req, res } = mockReqRes({
      conversationId: 'conv-1',
      helperId: 'evil-helper',
    });

    await controller.getCreditPayHint(req, res, jest.fn());

    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ subjectId: 'evil-helper' }),
      expect.anything(),
    );
    // The thread helper is not enrolled and the helper-businesses fallback
    // (mockQuery default: no rows) finds nothing, so the thread is not eligible.
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      partnerEligible: false,
      partnerCode: 'credit_provider_not_eligible',
    }));
  });
});

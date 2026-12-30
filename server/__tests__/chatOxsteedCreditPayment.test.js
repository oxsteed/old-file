'use strict';

const {
  normalizeCreditPayPayload,
  normalizePaymentRequestPayload,
  normalizeIdempotencyKey,
  parsePositiveAmountCents,
  buildPaymentRequestMarker,
  parsePaymentRequestMarker,
  stripPaymentRequestMarkers,
  canPayWithOxsteedCredit,
  deriveQuotePaymentStatus,
  assertMembershipForCustomerPay,
  CREDIT_PAY_METHOD,
} = require('../services/chatOxsteedCreditPayment');

describe('chatOxsteedCreditPayment helpers', () => {
  test('amount validation rejects zero/negative/non-integer', () => {
    expect(parsePositiveAmountCents(0).code).toBe('invalid_amount');
    expect(parsePositiveAmountCents(-5).code).toBe('invalid_amount');
    expect(parsePositiveAmountCents(10.5).code).toBe('invalid_amount');
    expect(parsePositiveAmountCents(2500).amountCents).toBe(2500);
  });

  test('normalizeCreditPayPayload requires conversation + idempotency + amount', () => {
    expect(normalizeCreditPayPayload({}).code).toBe('validation_failed');
    expect(
      normalizeCreditPayPayload({ conversationId: 'c1', amountCents: 100 }).code,
    ).toBe('idempotency_required');
    const ok = normalizeCreditPayPayload({
      conversationId: 'c1',
      amountCents: 1500,
      currency: 'usd',
      idempotencyKey: 'idem-key-12345',
      quoteKind: 'helper',
      quoteId: 'q9',
      payeeBusinessId: 42,
    });
    expect(ok.error).toBeUndefined();
    expect(ok.amountCents).toBe(1500);
    expect(ok.currency).toBe('USD');
    expect(ok.payeeBusinessId).toBe(42);
    expect(ok.quoteKind).toBe('helper');
  });

  test('idempotency key helper enforces min length', () => {
    expect(normalizeIdempotencyKey('short').code).toBe('idempotency_required');
    expect(normalizeIdempotencyKey('long-enough-key').idempotencyKey).toBe('long-enough-key');
  });

  test('membership: only conversation customer may pay', () => {
    const conv = { customer_id: 'cust-1', helper_id: 'help-1' };
    expect(assertMembershipForCustomerPay('cust-1', conv).ok).toBe(true);
    expect(assertMembershipForCustomerPay('help-1', conv).code).toBe('customer_only');
    expect(assertMembershipForCustomerPay('x', null).code).toBe('forbidden');
  });

  test('guests cannot pay with credit unless guest credit exists', () => {
    expect(canPayWithOxsteedCredit({ isAuthenticated: true }).ok).toBe(true);
    expect(
      canPayWithOxsteedCredit({ isAuthenticated: false, guestVerified: true }).reason,
    ).toBe('auth_required_for_credit');
    expect(
      canPayWithOxsteedCredit({
        isAuthenticated: false,
        guestVerified: true,
        guestCreditAvailable: true,
      }).ok,
    ).toBe(true);
  });

  test('payment request marker round-trip', () => {
    const marker = buildPaymentRequestMarker({
      id: 'pr1',
      amountCents: 9900,
      currency: 'USD',
      status: 'open',
      memo: 'Deposit please',
      quoteKind: 'business',
      quoteId: '77',
    });
    const parsed = parsePaymentRequestMarker(`Please pay\n${marker}`);
    expect(parsed.id).toBe('pr1');
    expect(parsed.amountCents).toBe(9900);
    expect(parsed.memo).toBe('Deposit please');
    expect(parsed.quoteKind).toBe('business');
    expect(stripPaymentRequestMarkers(`Hi\n${marker}\nBye`)).not.toMatch(/\[payment_req:/);
  });

  test('normalizePaymentRequestPayload', () => {
    expect(normalizePaymentRequestPayload({ amountCents: 100 }).code).toBe('validation_failed');
    const ok = normalizePaymentRequestPayload({
      conversationId: 'c1',
      amount: 12.5,
      memo: 'Deposit',
    });
    expect(ok.amountCents).toBe(1250);
    expect(ok.memo).toBe('Deposit');
  });

  test('deriveQuotePaymentStatus', () => {
    expect(deriveQuotePaymentStatus(10000, 0)).toBe('unpaid');
    expect(deriveQuotePaymentStatus(10000, 5000)).toBe('partially_paid');
    expect(deriveQuotePaymentStatus(10000, 10000)).toBe('paid');
    expect(deriveQuotePaymentStatus(10000, 12000)).toBe('paid');
  });

  test('CREDIT_PAY_METHOD constant', () => {
    expect(CREDIT_PAY_METHOD).toBe('oxsteed_credit');
  });
});

const {
  resolveChatPurchaseOrderType,
  normalizeCreditRefundPayload,
  buildCreditRefundMarker,
  parseCreditRefundMarker,
  stripCreditRefundMarkers,
} = require('../services/chatOxsteedCreditPayment');

describe('chat credit refund + order-type helpers', () => {
  test('resolveChatPurchaseOrderType prefers service then first allowed', () => {
    expect(resolveChatPurchaseOrderType([])).toBe('service');
    expect(resolveChatPurchaseOrderType(['service', 'pickup'])).toBe('service');
    expect(resolveChatPurchaseOrderType(['pickup', 'delivery'])).toBe('pickup');
  });

  test('normalizeCreditRefundPayload requires reason + idempotency', () => {
    expect(normalizeCreditRefundPayload({}).code).toBeTruthy();
    expect(normalizeCreditRefundPayload({ reason: 'too short?' }).code).toBeTruthy();
    const ok = normalizeCreditRefundPayload({
      reason: 'Customer cancelled the job',
      amountCents: 1500,
      idempotencyKey: 'refund-key-12345',
      popId: 'pop-1',
    });
    expect(ok.error).toBeUndefined();
    expect(ok.amountCents).toBe(1500);
    expect(ok.popId).toBe('pop-1');
  });

  test('credit refund marker round-trip', () => {
    const marker = buildCreditRefundMarker({
      id: 'rf1',
      amountCents: 2500,
      currency: 'USD',
      status: 'posted',
      popId: 'pop9',
      refundTxnId: 'txn9',
    });
    const parsed = parseCreditRefundMarker(`Refunded\n${marker}`);
    expect(parsed.id).toBe('rf1');
    expect(parsed.amountCents).toBe(2500);
    expect(parsed.popId).toBe('pop9');
    expect(stripCreditRefundMarkers(`Hi\n${marker}\nBye`)).not.toMatch(/\[credit_refund:/);
  });
});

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

describe('chat credit refund transaction binding (M10)', () => {
  const chatThreadAccess = require('../services/chatThreadAccess');
  const controller = require('../controllers/chatOxsteedCreditPaymentController');
  const { mockQuery, resetMocks } = require('./setup');

  function mockReqRes(body) {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    const req = { params: {}, body, query: {}, user: { id: 'help-1' }, headers: {}, ip: '127.0.0.1', socket: {} };
    return { req, res, next: jest.fn() };
  }

  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
    chatThreadAccess.assertConversationParticipant.mockResolvedValue({ id: 'conv-1', customer_id: 'cust-1', helper_id: 'help-1' });
    chatThreadAccess.isProviderOnConversation.mockReturnValue(true);
    chatThreadAccess.assertBusinessAccess.mockResolvedValue(true);
  });

  test('rejects a body-supplied creditTxnId that differs from the pop transaction', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: 'pop-1', conversation_id: 'conv-1', credit_txn_id: 'txn-real',
      amount_cents: 1000, refunded_amount_cents: 0,
    }] });
    const { req, res, next } = mockReqRes({
      popId: 'pop-1',
      creditTxnId: 'txn-evil',
      reason: 'Customer cancelled the job',
      idempotencyKey: 'refund-key-m10-1',
    });

    await controller.refundChatCreditPayment(req, res, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'credit_txn_mismatch' }));
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects a pop that belongs to a different conversation', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: 'pop-1', conversation_id: 'conv-1', credit_txn_id: 'txn-real',
      amount_cents: 1000, refunded_amount_cents: 0,
    }] });
    const { req, res, next } = mockReqRes({
      popId: 'pop-1',
      conversationId: 'conv-2',
      reason: 'Customer cancelled the job',
      idempotencyKey: 'refund-key-m10-2',
    });

    await controller.refundChatCreditPayment(req, res, next);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'forbidden' }));
  });

  test('rejects a standalone creditTxnId that is not a chat payment for this conversation', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: 'txn-x', reference_type: 'purchase', reference_id: 'some-other-conv', metadata: {},
    }] });
    const { req, res, next } = mockReqRes({
      creditTxnId: 'txn-x',
      conversationId: 'conv-1',
      reason: 'Customer cancelled the job',
      idempotencyKey: 'refund-key-m10-3',
    });

    await controller.refundChatCreditPayment(req, res, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'credit_txn_mismatch' }));
  });
});

describe('chat credit payee pin (Dec 1 batch A3, decision 3)', () => {
  const chatThreadAccess = require('../services/chatThreadAccess');
  const creditSpendAdapter = require('../services/creditSpendAdapter');
  const controller = require('../controllers/chatOxsteedCreditPaymentController');
  const { mockQuery, resetMocks } = require('./setup');

  function mockReqRes(body) {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    const req = {
      params: {},
      body,
      query: {},
      user: { id: 'cust-1', first_name: 'Casey', last_name: 'Customer' },
      headers: {},
      ip: '127.0.0.1',
      socket: {},
    };
    return { req, res, next: jest.fn() };
  }

  const openRequest = (overrides = {}) => ({
    id: 'pr-1',
    conversation_id: 'conv-1',
    guest_session_id: null,
    business_id: null,
    helper_id: 'help-1',
    status: 'open',
    amount_cents: 1000,
    currency: 'USD',
    expires_at: null,
    ...overrides,
  });

  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
    chatThreadAccess.assertConversationParticipant.mockResolvedValue({
      id: 'conv-1',
      customer_id: 'cust-1',
      helper_id: 'help-1',
      business_id: null,
    });
    const notFound = new Error('participant not found');
    notFound.code = 'credit_participant_not_found';
    creditSpendAdapter.resolveSpendParticipant.mockRejectedValue(notFound);
  });

  test.each(['paid', 'missing purchase', 'lost close'])('aborts a competing payment or incomplete post: %s', async scenario => {
    creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({ partnerId: 'partner' });
    creditSpendAdapter.spendWithCreditInTransaction.mockResolvedValue({
      purchase: scenario === 'missing purchase' ? {} : { transaction: { id: 'fixture' } },
    });
    mockQuery.mockImplementation(async sql => {
      if (sql.includes('FROM chat_payment_requests WHERE id')) {
        return { rows: [openRequest({ status: sql.includes('FOR UPDATE') && scenario === 'paid' ? 'paid' : 'open' })] };
      }
      if (sql.includes('INSERT INTO chat_proof_of_payments')) return { rows: [{ id: 'proof' }] };
      return { rows: [] };
    });
    const { req, res, next } = mockReqRes({
      conversationId: 'conv-1', amountCents: 1000, currency: 'USD',
      idempotencyKey: 'fixture-request-retry', paymentRequestId: 'pr-1',
    });
    await controller.payWithOxsteedCredit(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(creditSpendAdapter.spendWithCreditInTransaction).toHaveBeenCalledTimes(scenario === 'paid' ? 0 : 1);
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO chat_proof_of_payments'))).toBe(scenario === 'lost close');
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO messages'))).toBe(false);
  });

  test('a bound request whose payee disagrees with the conversation is refused', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [openRequest({ helper_id: 'other-helper' })] });
    const { req, res, next } = mockReqRes({
      conversationId: 'conv-1',
      amountCents: 1000,
      currency: 'USD',
      idempotencyKey: 'pay-key-a3-0001',
      paymentRequestId: 'pr-1',
    });

    await controller.payWithOxsteedCredit(req, res, next);

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'payee_mismatch' }));
    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  test.each([
    ['missing stored helper', {helper_id:null}],
    ['legacy foreign business on direct thread',{business_id:42}],
    ['wrong destination dual record',{guest_session_id:'guest'}],
  ])('bound payment denies %s before participant resolution',async(_,badRequest)=>{
    mockQuery.mockResolvedValueOnce({rows:[openRequest(badRequest)]});
    const {req,res,next}=mockReqRes({conversationId:'conv-1',amountCents:1000,currency:'USD',
      idempotencyKey:'fixture-unsafe-payee',paymentRequestId:'pr-1'});
    await controller.payWithOxsteedCredit(req,res,next);
    expect(next).not.toHaveBeenCalled();expect(res.status).toHaveBeenCalledWith(409);
    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalled();
  });

  test.each([
    ['override bound quote',{quote_kind:'helper',quote_id:'q1'},{quoteKind:'helper',quoteId:'q2'}],
    ['attach quote to unbound request',{}, {quoteKind:'helper',quoteId:'q2'}],
    ['corrupt partial stored quote',{quote_kind:'helper'},{}],
  ])('bound payment denies %s before any ledger access',async(_,stored,supplied)=>{
    mockQuery.mockResolvedValueOnce({rows:[openRequest(stored)]});
    const {req,res,next}=mockReqRes({conversationId:'conv-1',amountCents:1000,currency:'USD',
      idempotencyKey:'fixture-wrong-quote',paymentRequestId:'pr-1',...supplied});
    await controller.payWithOxsteedCredit(req,res,next);
    expect(next).not.toHaveBeenCalled();expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'quote_thread_mismatch'}));
    expect(creditSpendAdapter.resolveSpendParticipant).not.toHaveBeenCalled();
  });

  test.each([
    ['different thread',{conversation_id:'other'}],['different provider',{helper_id:'other'}],
    ['both guest and conversation',{guest_session_id:'other'}],
  ])('unbound pay validates exact quote before spending: %s',async(_,drift)=>{
    creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({partnerId:'partner'});
    mockQuery.mockImplementation(async sql=>{
      if(sql.includes('FROM helper_quotes WHERE id'))return {rows:[{id:'q1',conversation_id:'conv-1',
        guest_session_id:null,helper_id:'help-1',business_id:null,...drift}]};
      return {rows:[]};
    });
    const {req,res,next}=mockReqRes({conversationId:'conv-1',amountCents:1000,currency:'USD',
      idempotencyKey:'fixture-unbound-wrong-quote',quoteKind:'helper',quoteId:'q1'});
    await controller.payWithOxsteedCredit(req,res,next);
    expect(next).not.toHaveBeenCalled();expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'quote_thread_mismatch'}));
    expect(creditSpendAdapter.spendWithCreditInTransaction).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO chat_proof_of_payments'))).toBe(false);
  });

  test.each(['guest destination changed','conversation helper changed'])(
    'locks and rejects %s before any Credit posting', async drift => {
      creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({partnerId:'partner'});
      mockQuery.mockImplementation(async sql => {
        if (sql.includes('FROM chat_payment_requests WHERE id')) return {rows:[openRequest(
          sql.includes('FOR UPDATE') && drift === 'guest destination changed' ? {guest_session_id:'foreign'} : {})]};
        return {rows:[]};
      });
      chatThreadAccess.assertConversationParticipant.mockImplementation(async (_user,_id,opts) => ({
        id:'conv-1', customer_id:'cust-1', helper_id:opts?.lock && drift === 'conversation helper changed' ? 'new-helper' : 'help-1',
      }));
      const {req,res,next}=mockReqRes({conversationId:'conv-1',amountCents:1000,currency:'USD',
        idempotencyKey:'fixture-race-pin',paymentRequestId:'pr-1'});
      await controller.payWithOxsteedCredit(req,res,next);
      expect(next).not.toHaveBeenCalled(); expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'payment_request_changed'}));
      expect(creditSpendAdapter.spendWithCreditInTransaction).not.toHaveBeenCalled();
    });

  test.each(['HTG',null])('unbound quote payment rejects unverified currency %s before spending',async currency_code=>{
    creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({partnerId:'partner'});
    mockQuery.mockImplementation(async sql=>{
      if(sql.includes('FROM helper_quotes WHERE id'))return {rows:[{id:'q1',conversation_id:'conv-1',
        guest_session_id:null,helper_id:'help-1',business_id:null,currency_code}]};
      return {rows:[]};
    });
    const {req,res,next}=mockReqRes({conversationId:'conv-1',amountCents:1000,currency:'USD',
      idempotencyKey:'fixture-wrong-currency',quoteKind:'helper',quoteId:'q1'});
    await controller.payWithOxsteedCredit(req,res,next);
    expect(next).not.toHaveBeenCalled();expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'quote_currency_unverified'}));
    expect(creditSpendAdapter.spendWithCreditInTransaction).not.toHaveBeenCalled();
  });

  test('same-key replay with a different quote does not claim success',async()=>{
    creditSpendAdapter.resolveSpendParticipant.mockResolvedValue({partnerId:'partner'});
    mockQuery.mockImplementation(async sql=>{
      if(sql.includes('FROM oxsteed_credit_transactions t'))return {rows:[{id:'journal',transaction_type:'purchase',
        reference_type:'chat_payment',reference_id:'conv-1',debit_customer_id:'cust-1',partner_id:'partner',
        metadata:{conversationId:'conv-1'},status:'posted',amount_cents:1000,currency_code:'USD'}]};
      if(sql.includes('FROM chat_proof_of_payments')&&sql.includes('credit_txn_id'))return {rows:[{id:'proof',
        conversation_id:'conv-1',helper_id:'help-1',business_id:null,quote_kind:'helper',quote_id:'original'}]};
      return {rows:[]};
    });
    const {req,res,next}=mockReqRes({conversationId:'conv-1',amountCents:1000,currency:'USD',
      idempotencyKey:'fixture-replay-wrong-quote',quoteKind:'helper',quoteId:'different'});
    await controller.payWithOxsteedCredit(req,res,next);
    expect(next).not.toHaveBeenCalled();expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({code:'chat_idempotency_conflict'}));
    expect(creditSpendAdapter.spendWithCreditInTransaction).not.toHaveBeenCalled();
  });

  test('client-supplied payee ids never reach participant resolution', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [openRequest()] }) // loadPaymentRequest
      .mockResolvedValueOnce({ rows: [] }); // helper-businesses fallback
    const { req, res, next } = mockReqRes({
      conversationId: 'conv-1',
      amountCents: 1000,
      currency: 'USD',
      idempotencyKey: 'pay-key-a3-0002',
      paymentRequestId: 'pr-1',
      payeeBusinessId: 999,
      payeeHelperId: 'evil-helper',
    });

    await controller.payWithOxsteedCredit(req, res, next);

    // The pinned payee (the request's helper) is the only subject ever
    // resolved; the client-supplied override is ignored, so the handler
    // fails here on enrolment, not on a payment to the wrong provider.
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
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ code: 'credit_provider_not_eligible' }));
    expect(next).not.toHaveBeenCalled();
  });
});

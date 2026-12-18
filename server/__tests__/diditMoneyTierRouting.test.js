'use strict';
// Didit money-tier routing + encrypted verification event ledger
// (2026-12-17/18): base $0.43 vs Money Tier AML $0.63, money fails
// closed without DIDIT_MONEY_WORKFLOW_ID, first required free,
// optional $1 / $0.90 Credit, ledger detail is ciphertext only.
const { mockQuery, resetMocks } = require('./setup');
const {
  resolveRouting, pricingQuote, workflowIdForTier, providerCostMinor,
} = require('../services/diditWorkflowRouting');
const ledger = require('../services/verificationEventLedger');
const { createSession } = require('../controllers/diditController');

const ENV_KEYS = ['DIDIT_API_KEY', 'DIDIT_WORKFLOW_ID', 'DIDIT_MONEY_WORKFLOW_ID'];
let savedEnv;
beforeEach(() => {
  resetMocks(); jest.clearAllMocks();
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe('routing resolution', () => {
  test('ordinary user routes base at $0.43', () => {
    const r = resolveRouting({ purpose: 'base', signals: {} });
    expect(r.tier).toBe('base');
    expect(r.providerCostMinor).toBe(43);
    expect(r.required).toBe(false);
  });

  test.each([
    ['station', { isStationOwner: true }],
    ['payout', { hasPayout: true }],
    ['cash_out', { hasCashOut: true }],
    ['high_value_helper', { isHighValueHelper: true }],
  ])('%s signal routes money at $0.63', (_name, signals) => {
    const r = resolveRouting({ purpose: 'base', signals });
    expect(r.tier).toBe('money');
    expect(r.providerCostMinor).toBe(63);
    expect(r.required).toBe(true);
  });

  test('client purpose can upgrade but never downgrade a money signal', () => {
    expect(resolveRouting({ purpose: 'station', signals: {} }).tier).toBe('money');
    expect(resolveRouting({ purpose: 'base', signals: { hasPayout: true } }).tier).toBe('money');
    expect(resolveRouting({ purpose: 'optional_badge', signals: {} }).tier).toBe('base');
  });

  test('money workflow fails closed when unconfigured, base keeps default', () => {
    expect(workflowIdForTier('money', {})).toBeNull();
    expect(workflowIdForTier('money', { DIDIT_MONEY_WORKFLOW_ID: '  ' })).toBeNull();
    expect(workflowIdForTier('money', { DIDIT_MONEY_WORKFLOW_ID: 'money-wf' })).toBe('money-wf');
    expect(workflowIdForTier('base', {})).toBeTruthy();
    expect(providerCostMinor('base')).toBe(43);
    expect(providerCostMinor('money')).toBe(63);
  });
});

describe('verification pricing', () => {
  test('first required verification is free (enforcement or money tier)', () => {
    const money = resolveRouting({ signals: { isStationOwner: true } });
    expect(pricingQuote(money, { priorVerifiedCount: 0 }))
      .toMatchObject({ amountMinor: 0, creditAmountMinor: 0, firstRequiredFree: true });
    const enforced = resolveRouting({ signals: {}, enforcementRequired: true });
    expect(pricingQuote(enforced, { priorVerifiedCount: 0 }).amountMinor).toBe(0);
  });

  test('optional verification is $1, or $0.90 in Credit, Bonus allowed', () => {
    const base = resolveRouting({ signals: {} });
    expect(pricingQuote(base, { priorVerifiedCount: 0 })).toMatchObject({
      amountMinor: 100, creditAmountMinor: 90, bonusCreditAllowed: true,
    });
  });

  test('repeat money-tier verification pays full price, no Bonus Credit', () => {
    const money = resolveRouting({ signals: { hasCashOut: true } });
    expect(pricingQuote(money, { priorVerifiedCount: 1 })).toMatchObject({
      amountMinor: 100, creditAmountMinor: 90, bonusCreditAllowed: false,
      firstRequiredFree: false,
    });
  });
});

describe('encrypted event ledger', () => {
  test('detail extractor allowlists fields, drops document number/DOB/images', () => {
    const detail = ledger.detailFromDecision({
      decision: {
        id_verifications: [{
          document_type: 'passport', issuing_country: 'ht',
          document_number: 'SECRET123', date_of_birth: '1990-01-01',
          full_name: 'Test Person', portrait_image: 'base64...',
        }],
        aml_screenings: [{ status: 'clear', risk_level: 'low' }],
        consent_status: 'given',
      },
    });
    expect(detail).toMatchObject({
      documentType: 'passport', documentCountry: 'HT',
      amlStatus: 'clear', riskLevel: 'low', consentStatus: 'given',
    });
    expect(JSON.stringify(detail)).not.toContain('SECRET123');
    expect(JSON.stringify(detail)).not.toContain('1990');
  });

  test('record encrypts detail, retains 5 years, idempotent insert', async () => {
    const calls = [];
    const db = { query: jest.fn(async (sql, params) => {
      calls.push({ sql, params }); return { rows: [{ id: 'evt-1' }] };
    }) };
    const eventAt = new Date('2026-12-18T12:00:00Z');
    const out = await ledger.recordVerificationEvent(db, {
      userId: 'user-1', workflowTier: 'money', purpose: 'station',
      result: 'approved', sessionId: 'sess-1', eventAt,
      detail: { documentType: 'passport', documentCountry: 'HT', consentStatus: 'given' },
      pricing: { amountMinor: 0, creditAmountMinor: 0, firstRequiredFree: true },
      providerCostMinor: 63,
    });
    expect(out).toMatchObject({ recorded: true, result: 'verified', workflowTier: 'money' });
    const { sql, params } = calls[0];
    expect(sql).toContain('ON CONFLICT');
    expect(params[5]).toBe(ledger.sessionHash('sess-1'));
    expect(params[5]).not.toContain('sess-1');
    // Ciphertext carries no plaintext detail.
    expect(params[6]).not.toContain('passport');
    expect(params[8]).toBe('2031-12-18T12:00:00.000Z');
    const roundTrip = ledger.readEventDetail({ user_id: 'user-1', detail_ciphertext: params[6] });
    expect(roundTrip).toMatchObject({
      result: 'verified', documentType: 'passport', documentCountry: 'HT',
      consentStatus: 'given', providerCostMinor: 63,
    });
    expect(roundTrip).not.toHaveProperty('documentNumber');
  });
});

describe('createSession routing', () => {
  function mockRes() {
    return { json: jest.fn(), status: jest.fn().mockReturnThis() };
  }

  test('money signal with no money workflow configured fails closed, no provider call', async () => {
    process.env.DIDIT_API_KEY = 'test-key';
    delete process.env.DIDIT_MONEY_WORKFLOW_ID;
    mockQuery.mockResolvedValue({
      rows: [{ didit_status: null, sig_station_owner: true, ledger_verified_count: 0 }],
    });
    const fetchMock = jest.fn();
    const original = global.fetch; global.fetch = fetchMock;
    const res = mockRes();
    try {
      await createSession({ user: { id: 'station-user' }, body: {} }, res);
    } finally { global.fetch = original; }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      code: 'didit_money_workflow_unconfigured', workflowTier: 'money',
      providerCostMinor: 63,
      pricing: expect.objectContaining({ amountMinor: 0, firstRequiredFree: true }),
    }));
  });

  test('money signal mints on the money workflow and records a pending ledger event', async () => {
    process.env.DIDIT_API_KEY = 'test-key';
    process.env.DIDIT_MONEY_WORKFLOW_ID = 'money-workflow-id';
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ didit_status: null, sig_payout: true, ledger_verified_count: '0', ledger_money_verified_count: '0' }],
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ session_id: 'money-1', session_token: 't', url: 'https://verify.example.test/money' }),
    });
    const original = global.fetch; global.fetch = fetchMock;
    const res = mockRes();
    try {
      await createSession({ user: { id: 'payout-user' }, body: { purpose: 'base' } }, res);
    } finally { global.fetch = original; }
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).workflow_id).toBe('money-workflow-id');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'money-1', workflowTier: 'money', providerCostMinor: 63,
    }));
    const ledgerCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('verification_event_ledger'));
    expect(ledgerCall).toBeTruthy();
    expect(ledgerCall[1][2]).toBe('money');
    expect(ledgerCall[1][4]).toBe('pending');
  });

  test('ordinary user mints on the base workflow at $0.43', async () => {
    process.env.DIDIT_API_KEY = 'test-key';
    process.env.DIDIT_WORKFLOW_ID = 'base-workflow-id';
    mockQuery
      .mockResolvedValueOnce({ rows: [{ didit_status: null, ledger_verified_count: '0' }] })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ session_id: 'base-1', session_token: 't', url: 'https://verify.example.test/base' }),
    });
    const original = global.fetch; global.fetch = fetchMock;
    const res = mockRes();
    try {
      await createSession({ user: { id: 'plain-user' }, body: {} }, res);
    } finally { global.fetch = original; }
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).workflow_id).toBe('base-workflow-id');
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      workflowTier: 'base', providerCostMinor: 43,
      pricing: expect.objectContaining({ amountMinor: 100, creditAmountMinor: 90 }),
    }));
  });

  test('base-verified money user may mint an AML upgrade instead of 409', async () => {
    process.env.DIDIT_API_KEY = 'test-key';
    process.env.DIDIT_MONEY_WORKFLOW_ID = 'money-workflow-id';
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          didit_status: 'verified', didit_verified_at: new Date().toISOString(),
          identity_verified: true, sig_station_owner: true,
          ledger_verified_count: '1', ledger_money_verified_count: '0',
        }],
      })
      .mockResolvedValue({ rows: [], rowCount: 1 });
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ session_id: 'upgrade-1', session_token: 't', url: 'https://verify.example.test/upgrade' }),
    });
    const original = global.fetch; global.fetch = fetchMock;
    const res = mockRes();
    try {
      await createSession({ user: { id: 'upgrade-user' }, body: {} }, res);
    } finally { global.fetch = original; }
    expect(fetchMock).toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'upgrade-1', workflowTier: 'money',
    }));
    // Upgrade mint preserves verified status (CASE WHEN $4).
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE users SET didit_session_id'));
    expect(update[1][3]).toBe(true);
  });
});

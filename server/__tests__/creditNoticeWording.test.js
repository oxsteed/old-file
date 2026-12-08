'use strict';

/**
 * Dec 2 audit batch B5: Credit compliance notices must describe a payout
 * to the user's bank account, not a bank account added to the wallet and
 * not a cash withdrawal. The old copy said "We added a bank account …
 * to your OxSteed wallet" and "the first cash-out to a new account"
 * (P2-4). Key names are unchanged on purpose (callers and
 * credit_notice_overrides rows reference them); only the copy moved.
 */
const { NOTICES, renderNotice } = require('../services/creditCompliance/notices');

const PAYOUT_KEYS = [
  'destination_micro_deposit',
  'destination_one_time_code',
  'destination_verified',
  'cashout_held_for_review',
  'reverification_required',
  'cashout_dispute_received',
  // D-1574: the 24 h security hold on a new payout account is payout
  // framing too; its copy must stay free of "cash-out" like the rest.
  'payout_security_hold',
];

const PARAMS = {
  last4: '4242',
  bank: 'Test Bank',
  days: 3,
  hours: 24,
  date: '2026-12-15',
  amount_minor: 2500,
  currency: 'USD',
  reference: 'REF-1',
  deadline: '2026-12-31',
};

describe('Credit notice wording is payout framing, not cash withdrawal (Dec 2 B5)', () => {
  test('no rewritten notice mentions cash-out or a bank account added to the wallet', () => {
    for (const key of PAYOUT_KEYS) {
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        const { subject, text } = renderNotice(key, lang, PARAMS);
        expect(`${subject} ${text}`).not.toMatch(/cash-out/i);
        expect(text).not.toMatch(/to your OxSteed wallet/i);
        expect(text).not.toMatch(/a tu billetera OxSteed/i);
        expect(text).not.toMatch(/à votre portefeuille OxSteed/i);
        expect(text).not.toMatch(/nan bous OxSteed ou/i);
        expect(text).not.toMatch(/إلى محفظتك في OxSteed/i);
      }
    }
  });

  test('the payout destination reads as a payout account for the balance', () => {
    const en = renderNotice('destination_micro_deposit', 'en', PARAMS);
    expect(en.text).toContain('is now the payout account for your OxSteed Credit balance');
    expect(en.text).toContain('the first payout to a new account is sent 3 days after it is confirmed');
    const verified = renderNotice('destination_verified', 'en', PARAMS);
    expect(verified.text).toContain('Your payout account ending in 4242 is confirmed');
    expect(verified.text).toContain('Your first payout to it can be sent from');
  });

  test('held, reverification and dispute notices use payout language', () => {
    expect(renderNotice('cashout_held_for_review', 'en', PARAMS).subject).toBe('Your payout is being reviewed');
    expect(renderNotice('cashout_held_for_review', 'en', PARAMS).text).toContain('Your payout of $25.00 needs a short review');
    expect(renderNotice('reverification_required', 'en', PARAMS).text).toContain('To keep receiving payouts');
    expect(renderNotice('reverification_required', 'en', PARAMS).text).toContain('payouts are paused');
    expect(renderNotice('cashout_dispute_received', 'en', PARAMS).subject).toBe('We received your payout report');
    expect(renderNotice('cashout_dispute_received', 'en', PARAMS).text).toContain('a payout of $25.00 did not arrive');
  });

  test('the other 7 keys are untouched payout/legal language', () => {
    const untouched = Object.keys(NOTICES).filter((k) => !PAYOUT_KEYS.includes(k));
    expect(untouched).toHaveLength(7);
    for (const key of untouched) {
      const { text } = renderNotice(key, 'en', PARAMS);
      expect(text).not.toMatch(/cash-out/i);
    }
  });
});

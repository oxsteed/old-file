'use strict';
// Station consent + workspace lifecycle (2026-12-22): signed
// consent facts, notification templates, route/client gates.
const fs = require('fs');
const path = require('path');
const {
  sessionConsentFacts, signConsent, verifyConsent, COMPLAINT_CATEGORIES,
} = require('../services/creditStationsService');
const { tNotif } = require('../utils/i18n');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

const session = {
  id: '11111111-1111-4111-8111-111111111111',
  station_id: '22222222-2222-4222-8222-222222222222',
  kind: 'cash_out', amount_minor: 10000, currency_code: 'HTG',
  spread_bps: 100, token_hash: 'a'.repeat(64),
  expires_at: new Date(Date.now() + 120000),
};
const station = { name: 'Test Station', cash_in_available: true, cash_out_available: true };

describe('signed session consent facts', () => {
  test('cash-out facts name direction, fee and exact cash', () => {
    const facts = sessionConsentFacts(session, station, {});
    expect(facts.direction).toBe('give_credit_receive_cash');
    expect(facts.amountMinor).toBe(10000);
    expect(facts.feeMinor).toBe(100);
    expect(facts.cashMinor).toBe(9900);
    expect(facts.expiresAt).toBe(session.expires_at.toISOString());
  });
  test('cash-in is at par with zero fee', () => {
    const facts = sessionConsentFacts(
      { ...session, kind: 'cash_in', spread_bps: 0 }, station, {});
    expect(facts.direction).toBe('give_cash_receive_credit');
    expect(facts.feeMinor).toBe(0);
    expect(facts.cashMinor).toBe(10000);
  });
  test('consent verifies only for the exact facts and session', () => {
    const { consentToken } = signConsent(session, station, {});
    expect(verifyConsent(session, station, {}, consentToken).cashMinor).toBe(9900);
    // Amount changed after preview: consent no longer matches.
    expect(() => verifyConsent({ ...session, amount_minor: 20000 }, station, {}, consentToken))
      .toThrow(expect.objectContaining({ code: 'station_consent_invalid' }));
    // Availability toggled after preview: consent no longer matches.
    expect(() => verifyConsent(session, { ...station, cash_out_available: false }, {}, consentToken))
      .toThrow(expect.objectContaining({ code: 'station_consent_invalid' }));
    // Another session cannot ride on this consent.
    expect(() => verifyConsent(
      { ...session, id: '33333333-3333-4333-8333-333333333333' }, station, {}, consentToken))
      .toThrow(expect.objectContaining({ code: 'station_consent_invalid' }));
    expect(() => verifyConsent(session, station, {}, null))
      .toThrow(expect.objectContaining({ code: 'station_consent_required' }));
    expect(() => verifyConsent(session, station, {}, 'v1.1.deadbeef'))
      .toThrow(expect.objectContaining({ code: 'station_consent_invalid' }));
  });
  test('complaint categories are a closed list', () => {
    expect(COMPLAINT_CATEGORIES).toContain('cash_short');
    expect(COMPLAINT_CATEGORIES).not.toContain('anything');
  });
});

describe('station completion notice copy', () => {
  test('templates exist in all five locales with params filled', () => {
    for (const key of [
      'credit_station_transaction_completed',
      'credit_station_reversal_requested',
      'credit_station_reversal_completed',
    ]) {
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        const t = tNotif(key, lang, { stationName: 'Test', amount: '100.00 HTG' });
        expect(t.title).toBeTruthy();
        expect(t.body).toBeTruthy();
        expect(`${t.title} ${t.body}`).not.toContain('{stationName}');
        expect(`${t.title} ${t.body}`).not.toContain('{amount}');
        expect(`${t.title} ${t.body}`).not.toContain('—');
      }
    }
    const catalog = read('server/utils/notificationTypeCatalog.js');
    for (const key of [
      'credit_station_transaction_completed',
      'credit_station_reversal_requested',
      'credit_station_reversal_completed',
    ]) expect(catalog).toContain(`type: '${key}'`);
  });
});

describe('consent and workspace gates stay wired', () => {
  const service = read('server/services/creditStationsService.js');
  const routes = read('server/routes/creditCashbackStations.js');
  const page = read('client/src/pages/CreditCashbackStationsPage.jsx');
  test('preview route exists and confirm requires consent before attempts', () => {
    expect(routes).toContain("'/stations/sessions/preview'");
    expect(routes).toContain('consentToken: req.body.consentToken');
    const consentAt = service.indexOf('verifyConsent(session0, station0, cfg, input.consentToken)');
    const attemptAt = service.indexOf('attempts = attempts + 1');
    expect(consentAt).toBeGreaterThan(-1);
    expect(consentAt).toBeLessThan(attemptAt);
  });
  test('QR payload is absolute and session-keyed', () => {
    expect(service).toContain('absoluteUrl(`/oxsteed-credit/station-confirm?t=');
    expect(service).toContain('&s=${rows[0].id}');
    expect(service).not.toContain("qrPayload: `/oxsteed-credit/station-confirm");
  });
  test('availability enforced at create, preview, confirm, reserve', () => {
    const hits = service.match(/assertKindAvailable\(/g) || [];
    expect(hits.length).toBeGreaterThanOrEqual(5); // definition + 4 call sites
    expect(service).toContain("SET status='cancelled'");
  });
  test('client has no first-station workspace and PIN follows preview', () => {
    expect(page).not.toContain('mine[0]');
    expect(page).toContain('selectedStationId');
    expect(page).toContain('/stations/sessions/preview');
    expect(page).toContain('consentToken: preview.consentToken');
    const previewAt = page.indexOf("t('cashback.consentTitle')");
    const pinAt = page.indexOf("t('cashback.enterAgentCode')");
    expect(previewAt).toBeGreaterThan(-1);
    expect(previewAt).toBeLessThan(pinAt);
    expect(page).toContain('transactionId: tx.id, rating:');
    expect(page).toContain('transactionId: tx.id, category:');
  });
  test('ratings and complaints are transaction-bound server-side', () => {
    expect(service).toContain('boundTransaction');
    expect(service).toContain('credit_station_ratings');
    expect(routes).toContain("'/stations/:id/workspace'");
    expect(routes).toContain("'/stations/my-transactions'");
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Email-audit batch C8 (D-1023): Add Credit shows a real error when Stripe
// is unconfigured, the Cards page uses the --oc-* dark-mode tokens, and the customer Credit page is closed-loop (no withdrawal history).
// Wiring assertions on the client + service source.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

test('top-up panel renders an error when the Stripe key is missing', () => {
  const panel = read('src/components/credit/OxsteedCreditTopupPanel.jsx');
  assert.match(panel, /if \(!stripePromise && step !== 'viewing' && !readOnlyRecord\) \{/);
  assert.match(panel, /t\('walletTopup\.unavailableTitle'\)/);
  assert.match(panel, /t\('walletTopup\.unavailableCopy'\)/);
  assert.match(panel, /role="alert"/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const credit = JSON.parse(read(`src/i18n/locales/${lang}/credit.json`));
    assert.equal(typeof credit.walletTopup.unavailableTitle, 'string', lang);
    assert.equal(typeof credit.walletTopup.unavailableCopy, 'string', lang);
  }
});

test('Cards page CSS uses --oc-* tokens, no hardcoded hex except white button text', () => {
  const css = read('src/pages/food/OxsteedCreditCardsPage.css');
  assert.match(css, /var\(--oc-surface-soft\)/);
  assert.match(css, /var\(--oc-ink\)/);
  assert.match(css, /var\(--oc-brand\)/);
  const hex = css.match(/#[0-9a-fA-F]{3,6}\b/g) || [];
  assert.deepEqual(hex.filter((h) => h.toLowerCase() !== '#fff'), []);
});

test('customer Credit page is closed-loop: no withdrawal history, localized closed-loop copy', () => {
  const page = read('src/pages/food/OxsteedCreditPage.jsx');
  assert.doesNotMatch(page, /withdrawalStatusText/);
  assert.doesNotMatch(page, /t\('withdrawalStatus\./);
  assert.match(page, /t\('redesign\.closedLoopTitle'\)/);
  assert.match(page, /t\('redesign\.closedLoopNote'\)/);
  assert.match(page, /id="credit-closed-loop-heading"/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const credit = JSON.parse(read(`src/i18n/locales/${lang}/credit.json`));
    assert.equal(typeof credit.redesign.closedLoopEyebrow, 'string', lang);
    assert.equal(typeof credit.redesign.closedLoopTitle, 'string', lang);
    assert.equal(typeof credit.redesign.closedLoopNote, 'string', lang);
  }
});

test('account letter and statement CSV localize from Accept-Language', () => {
  const service = read('../server/services/oxsteedCreditService.js');
  assert.match(service, /function creditLocaleFromHeader/);
  assert.match(service, /CREDIT_ACCOUNT_LETTER_COPY/);
  assert.match(service, /CREDIT_STATEMENT_CSV_HEADERS/);
  const controller = read('../server/controllers/oxsteedCreditController.js');
  assert.match(controller, /locale: creditLocaleFromHeader\(req\.get\('Accept-Language'\)\)/);
  assert.match(controller, /customerCreditStatementCsv\(statement, \{ locale: creditLocaleFromHeader/);
});

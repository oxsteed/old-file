import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Email-audit batch C9 (D-1024): receipt back link, Send placeholder,
// statement period help. (P3-3, the localized Issued date, was fixed in C8
// by buildAccountLetterLines and is pinned by creditArtifactLocale.test.js.)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

test('receipt back link says Back to OxSteed Credit, not Restaurants', () => {
  const page = read('src/pages/food/OxsteedCreditTransactionPage.jsx');
  assert.match(page, /to="\/oxsteed-credit"[^>]*>.*\{t\('backToCredit'\)\}/);
  assert.doesNotMatch(page, /backToRestaurants/);
});

test('Send placeholder leads with the member code', () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const credit = JSON.parse(read(`src/i18n/locales/${lang}/credit.json`));
    const placeholder = credit.redesign.transferRecipientPlaceholder;
    assert.equal(typeof placeholder, 'string', lang);
    assert.ok(
      /member code|código de miembro|code membre|kòd manm|رمز العضو/i.test(placeholder),
      lang,
    );
    assert.ok(!/^customer id/i.test(placeholder), lang);
  }
});

test('statement period help names UTC calendar months', () => {
  const page = read('src/pages/food/CreditStatementsPage.jsx');
  assert.match(page, /statement months are UTC calendar months/);
  assert.doesNotMatch(page, /periodHelp: 'Dates use UTC\./);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const credit = JSON.parse(read(`src/i18n/locales/${lang}/credit.json`));
    assert.match(credit.statements.periodHelp, /UTC/);
  }
});

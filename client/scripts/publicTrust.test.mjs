import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isValidSignatureName, loginPrerequisites } from '../src/shared/loginPrerequisites.js';
import { SIGNUP_COUNTRY_ALLOWLIST } from '../src/lib/countries.js';

const repo = path.resolve(import.meta.dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');

test('D-2474 signup: no hardcoded broker consent, country options equal allowlist', () => {
  assert.deepEqual([...SIGNUP_COUNTRY_ALLOWLIST], ['US', 'HT']);
  assert.doesNotMatch(read('client/src/pages/JoinPage.jsx'), /brokerAccepted/);
  assert.match(read('client/src/pages/JoinPage.jsx'), /options=\{SIGNUP_COUNTRY_ALLOWLIST\}/);
  assert.match(read('client/src/utils/signupValidation.js'), /SIGNUP_COUNTRY_ALLOWLIST\.includes\(form\.country\)/);
});

test('D-2474 login: Unicode signatures and shared passkey/password prerequisites', () => {
  for (const name of ['Emile Jean Philippe', 'Marie-Claire Désir', 'محمد علي', '王小明 李', "Jean O'Neil"]) {
    assert.equal(isValidSignatureName(name), true, name);
  }
  for (const name of ['Emile', 'Emile 123', 'A B', '']) assert.equal(isValidSignatureName(name), false, name);
  const base = { email: 'a@b.co', termsAgreed: true, signatureName: 'محمد علي' };
  assert.equal(loginPrerequisites(base).ok, true);
  assert.equal(loginPrerequisites({ ...base, requirePassword: true, password: '' }).ok, false);
  assert.equal(loginPrerequisites({ ...base, termsAgreed: false }).ok, false);
  assert.match(read('client/src/pages/Login.jsx'), /loginPrerequisites\(\{ email, termsAgreed, signatureName \}\)/);
  assert.match(read('server/controllers/authController.js'), /assertLoginAgreement\(\{ termsAgreed, agreementName \}, user\)/);
  assert.match(read('server/services/loginAgreementService.js'), /\\p\{L\}/);
});

test('D-2475 search: typed location carried, Discover geo and guest save guarded', () => {
  assert.match(read('client/src/pages/HomePage.jsx'), /p\.set\('location', locInput\.trim\(\)\)/);
  assert.match(read('client/src/pages/HelpersDirectoryPage.tsx'), /filters\.locationText/);
  const discover = read('client/src/pages/DiscoverPage.jsx');
  const scope = read('client/src/utils/discoverSearchScope.js');
  assert.match(scope, /searchLat === 0 && searchLng === 0/);
  assert.match(scope, /!numeric\(lat\) \|\| !numeric\(lng\)/);
  assert.match(discover, /!user&&scope\.q/);
  assert.match(discover, /!user\|\|!current\(\)\|\|lock\.current/);
  assert.match(discover, /\/login\?next=/);
  assert.doesNotMatch(discover, /toast\.error\(t\('discover\.signInToSave'\)\)/);
});

test('D-2476 booking: money before confirm, no dead back, slot prerequisites', () => {
  assert.match(read('client/src/components/booking/BookingConfirmation.jsx'), /BookingMoneyBreakdown/);
  const money = read('client/src/components/booking/BookingMoneyBreakdown.jsx');
  assert.match(money, /\/pricing\/quote/);
  assert.match(money, /moneyUnpriced/);
  assert.match(read('client/src/components/booking/BookingFlow.jsx'), /step !== 'calendar' \|\| onClose/);
  const calendar = read('client/src/components/booking/BookingCalendar.jsx');
  assert.match(calendar, /disabled=\{!slot\.available \|\| !prerequisitesMet\}/);
  assert.match(calendar, /slotPrerequisites/);
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`client/src/locales/${locale}.json`));
    for (const key of ['slotPrerequisites', 'moneyTitle', 'moneyUnpriced', 'moneyCustomerPays']) {
      assert.ok(catalog.booking[key], `${locale} booking.${key}`);
      assert.doesNotMatch(catalog.booking[key], /—/);
    }
  }
});

test('D-2475 server legs: typed location filters, real service price field', () => {
  // Server registration stays country-aware (global-first); the US/HT
  // allowlist governs presented signup options + country-access gate.
  const discover = read('server/controllers/discoverController.js');
  assert.match(discover, /locationText/);
  assert.match(discover, /query\.location/);
  const helpers = read('server/controllers/helpersController.js');
  assert.match(helpers, /hp\.service_city/);
  assert.match(helpers, /locationText/);
  const calendar = read('client/src/components/booking/BookingCalendar.jsx');
  assert.match(calendar, /base_price_cents/);
});

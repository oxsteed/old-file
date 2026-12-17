// Two PINs wiring (D-2283): one Your PINs surface on /verify with
// plain station/recovery labels, one station PIN form shared with
// the confirm remedy, error-code branching with a single auto-retry,
// and every new key in all five locales with no em dashes.
//
// Run: node --test client/scripts/twoPinsWiring.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const clientRoot = join(here, '..');
const read = (rel) => readFileSync(join(clientRoot, rel), 'utf8');
const verifyPage = read('src/pages/OxsteedVerifyPage.jsx');
const stationsPage = read('src/pages/CreditCashbackStationsPage.jsx');
const section = read('src/components/pins/PinSettingsSection.jsx');
const stationForm = read('src/components/pins/StationPinForm.jsx');
const pinsCss = read('src/components/pins/PinSettings.css');

const LEGACY_KEYS = [
  'pinsTitle', 'pinsIntro', 'stationPinTitle', 'stationPinBody',
  'stationPinSetStatus', 'stationPinNotSetStatus', 'stationPinLockedStatus',
  'stationPinUnknownStatus', 'setStationPin', 'changeStationPin',
  'stationPinLabel', 'stationPinRepeatLabel', 'stationPinSaved',
  'recoveryPinNewLabel', 'recoveryPinRepeatLabel', 'recoveryPinSetStatus',
  'recoveryPinNotSetStatus', 'recoveryPinNeedsVerify', 'changeRecoveryPin',
  'recoveryPinSaved', 'pinRepeatMismatch', 'pinErrorPasswordRequired',
  'pinErrorTotpRequired', 'pinErrorReauthInvalid', 'pinErrorReauthUnavailable',
  'pinErrorPinInvalid', 'pinErrorIdentityMissing', 'pinErrorRateLimited',
];
const CREDIT_KEYS = [
  'pinSetFirst', 'pinLockedRemedy', 'pinChangeRemedy', 'pinForgot',
  'pinManage', 'pinRetrying', 'pinIncorrect', 'pinNotSetAgain',
  'pinLocked', 'pinNotSet',
];
const LANGS = ['en', 'es', 'fr', 'ht', 'ar'];

test('exactly one recovery PIN form and one station PIN form component', () => {
  assert.equal((section.match(/function RecoveryPinForm/g) || []).length, 1);
  assert.equal((stationForm.match(/export default function StationPinForm/g) || []).length, 1);
  // The old identity-block recovery card is gone from the Verify page.
  assert.ok(!verifyPage.includes('pinForm'), 'old pinForm state must be gone');
  assert.ok(!verifyPage.includes("t('oxsteedVerify.pinTitle')"),
    'recovery card must live in PinSettingsSection, not the identity block');
  assert.ok(verifyPage.includes('<PinSettingsSection'));
  // Section mounts outside the identity-only block.
  assert.ok(verifyPage.indexOf('<PinSettingsSection') < verifyPage.indexOf('{identity && ('),
    'Your PINs must render without a Verify identity');
});

test('station card always shows its form; recovery form needs an identity', () => {
  assert.ok(section.includes('<StationPinForm'));
  assert.ok(section.includes('recoveryPinNeedsVerify'));
  assert.ok(section.includes("api.get('/credit-cashback/pin')"));
  assert.ok(section.includes('identity.recoveryPinSet'));
  assert.ok(section.includes("api.post('/verify/recovery-pin'"));
  assert.ok(stationForm.includes("api.post('/credit-cashback/pin'"));
});

test('both forms: repeat field, step-up fields, secrets cleared, repeat never sent', () => {
  for (const src of [stationForm, section]) {
    assert.ok(src.includes('repeatPin'));
    assert.ok(src.includes('pinRepeatMismatch'));
    assert.ok(src.includes('autoComplete="off"'));
    assert.ok(src.includes('autoComplete="current-password"'));
    assert.ok(src.includes('autoComplete="one-time-code"'));
    assert.ok(src.includes('maxLength={8}'));
    assert.ok(src.includes('clearSecrets()'));
    // Repeat value is compared locally, never posted.
    assert.ok(!/api\.post\([^)]*repeatPin/.test(src));
  }
});

test('error mapping covers the required codes and 429 by code, not server English', () => {
  for (const code of [
    'reauth_password_required', 'reauth_totp_required', 'reauth_invalid',
    'reauth_unavailable', 'pin_invalid', 'verify_pin_invalid',
    'verify_identity_missing',
  ]) {
    assert.ok(stationForm.includes(`case '${code}'`), `missing mapping for ${code}`);
  }
  assert.ok(stationForm.includes('status === 429'));
  assert.ok(!stationForm.includes('data?.error'), 'must not show server English');
  assert.ok(!section.includes('data?.error'));
});

test('confirm flow: pre-check, code branches, token preserved, one auto-retry', () => {
  assert.ok(stationsPage.includes("api.get('/credit-cashback/pin')"));
  assert.ok(stationsPage.includes("code === 'pin_not_set'"));
  assert.ok(stationsPage.includes("code === 'pin_locked'"));
  assert.ok(stationsPage.includes("code === 'pin_incorrect'"));
  assert.ok(stationsPage.includes('pinNotSetAgain'));
  assert.ok(stationsPage.includes('autoRetriedRef'));
  assert.ok(stationsPage.includes('!autoRetriedRef.current'));
  assert.ok(stationsPage.includes('autoRetriedRef.current = true'));
  // Confirm submit disabled while known not set: zero attempts burned.
  assert.ok(stationsPage.includes('disabled={knownPinNotSet || confirming}'));
  // Token and agent code preserved across the remedy; PIN field cleared.
  assert.ok(stationsPage.includes("setConfirm((c) => ({ ...c, pin: '' }))"));
  assert.ok(!stationsPage.includes('token: \'\''), 'token must not be cleared by the remedy');
  // Forgot link and manage link.
  assert.ok(stationsPage.includes("t('cashback.pinForgot')"));
  assert.ok(stationsPage.includes('<Link to="/verify">'));
  assert.ok(stationsPage.includes("t('cashback.pinManage')"));
  // Inline remedy reuses the shared form component.
  assert.ok(stationsPage.includes('<StationPinForm'));
});

test('plain labels: station PIN and recovery PIN, generic Your PIN gone', () => {
  const enLegacy = JSON.parse(read('src/locales/en.json')).oxsteedVerify;
  const enCredit = JSON.parse(read('src/i18n/locales/en/credit.json')).cashback;
  assert.equal(enLegacy.pinsTitle, 'Your PINs');
  assert.equal(enLegacy.stationPinTitle, 'Station PIN');
  assert.equal(enLegacy.pinTitle, 'Recovery PIN');
  assert.equal(enCredit.pin, 'Station PIN');
  assert.equal(enCredit.pinWarning, 'Never share your station PIN with the agent.');
  assert.ok(enLegacy.pinBody.includes('cannot move cash'));
  assert.ok(enLegacy.stationPinBody.includes('agent never needs'));
});

test('every new key exists in all five locales, no em dash, no defaultValue', () => {
  for (const lang of LANGS) {
    const legacy = JSON.parse(read(`src/locales/${lang}.json`)).oxsteedVerify;
    const credit = JSON.parse(read(`src/i18n/locales/${lang}/credit.json`)).cashback;
    for (const key of LEGACY_KEYS) {
      assert.equal(typeof legacy[key], 'string', `${lang} oxsteedVerify.${key}`);
      assert.ok(legacy[key].length > 0);
      assert.ok(!legacy[key].includes('—'), `${lang} ${key} has an em dash`);
    }
    for (const key of CREDIT_KEYS) {
      assert.equal(typeof credit[key], 'string', `${lang} cashback.${key}`);
      assert.ok(credit[key].length > 0);
      assert.ok(!credit[key].includes('—'), `${lang} ${key} has an em dash`);
    }
    assert.ok(!legacy.pinBody.includes('—'));
    assert.ok(!credit.pin.includes('—') && !credit.pinWarning.includes('—'));
  }
  for (const src of [section, stationForm]) {
    assert.ok(!src.includes('defaultValue'), 'no defaultValue fallbacks on new keys');
  }
});

test('pin CSS is imported by the components and theme/RTL aware', () => {
  assert.ok(stationForm.includes("import './PinSettings.css'"));
  assert.ok(section.includes("import './PinSettings.css'"));
  assert.ok(pinsCss.includes('var(--color-surface)'));
  assert.ok(pinsCss.includes('var(--color-text)'));
  assert.ok(pinsCss.includes('text-align: start'));
});

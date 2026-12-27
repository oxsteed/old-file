// Slice C items 14-21 (D-1567..D-1574): money in and out, client surface.
//
// Static tests in the same convention as credit25SliceD.test.mjs: the
// client API modules pull in Vite-only imports (import.meta.env), so the
// tests read source instead of importing it. A missing export here is what
// failed PR #908 CI on the proof-upload export; these tests pin every
// export the slice's screens call.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// Same convention as credit25SliceD.test.mjs: paths resolve from the
// client/ working directory.
const read = (file) => readFileSync(path.resolve(file), 'utf8');
const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const creditCatalog = (lang) => JSON.parse(read(`src/i18n/locales/${lang}/credit.json`));

function interpolationNames(value) {
  return [...String(value).matchAll(/{{\s*([A-Za-z0-9_.-]+)\s*}}/g)].map((match) => match[1]).sort();
}

test('slice C item 19: uploadFoodWalletLoadProof posts a private receipt and returns it by id', () => {
  const food = read('src/api/food.js');
  assert.match(
    food,
    /export const uploadFoodWalletLoadProof = \(restaurantId, file\) => \{/,
    'uploadFoodWalletLoadProof export is missing from src/api/food.js',
  );
  assert.match(
    food,
    /api\s*\n?\s*\.post\(`\/food\/customer\/wallets\/\$\{restaurantId\}\/load-proofs`, formData\)/,
    'proof upload does not post FormData to the load-proofs endpoint',
  );
  assert.match(food, /formData\.append\('file', file\)/, 'proof upload does not send the file as FormData');
  assert.match(food, /\.then\(\(r\) => r\.data\?\.proof \|\| null\)/, 'proof upload does not return the proof record');
});

test('slice C items 17-19: the merchant proof and load-policy API exports exist', () => {
  const food = read('src/api/food.js');
  assert.match(
    food,
    /export const getMerchantWalletLoadProof = \(restaurantId, requestId, signal\) =>/,
    'getMerchantWalletLoadProof export is missing',
  );
  assert.match(
    food,
    /api\.get\(`\/food\/restaurants\/\$\{restaurantId\}\/customer-wallet-load-requests\/\$\{requestId\}\/proof`,\s*\{signal\}\)/,
    'merchant proof fetch does not hit the signed-link endpoint',
  );
  assert.match(
    food,
    /export const setRestaurantCreditLoadPolicy = \(restaurantId, policy\) =>/,
    'setRestaurantCreditLoadPolicy export is missing',
  );
  assert.match(
    food,
    /api\.put\(`\/restaurants\/\$\{restaurantId\}\/credit-load-policy`, \{ policy \}\)/,
    'load-policy save does not PUT the policy',
  );
});

test('slice C item 17: the saved-methods API exports exist', () => {
  const api = read('src/api/oxsteedCredit.js');
  assert.match(api, /export const listCreditPaymentMethods = \(\) =>/, 'listCreditPaymentMethods export is missing');
  assert.match(api, /api\.get\('\/oxsteed-credit\/payment-methods'\)/, 'saved-methods list hits the wrong endpoint');
  assert.match(api, /export const createCreditPaymentMethodSetup = /, 'createCreditPaymentMethodSetup export is missing');
  assert.match(api, /\/oxsteed-credit\/payment-methods\/setup-intent/, 'setup-intent endpoint is wrong');
  assert.match(api, /export const confirmCreditPaymentMethodSetup = /, 'confirmCreditPaymentMethodSetup export is missing');
  assert.match(api, /export const removeCreditPaymentMethod = /, 'removeCreditPaymentMethod export is missing');
});

test('slice C item 19: both load-request modals upload privately and name the proof by id', () => {
  for (const file of ['src/pages/food/RequestCreditModal.jsx', 'src/pages/food/RestaurantCreditPage.jsx']) {
    const source = read(file);
    assert.match(source, /uploadFoodWalletLoadProof\(restaurantId, file\)/, `${file} does not use the private proof upload`);
    assert.match(source, /proofUploadId: proof\?\.id \|\| undefined/, `${file} does not send proofUploadId`);
    assert.doesNotMatch(source, /proofAttachmentUrl: proof\?\.url/, `${file} still sends the legacy proofAttachmentUrl`);
    assert.match(source, /PROOF_MAX_BYTES|10 \* 1024 \* 1024/, `${file} does not enforce the 10 MB client limit`);
    assert.match(source, /creditPay\.proofInvalid/, `${file} does not use the proofInvalid copy`);
  }
});

test('slice C items 17-18: the restaurant page keeps loadOptions and gates both load paths', () => {
  const page = read('src/pages/food/RestaurantCreditPage.jsx');
  assert.match(
    page,
    /\{ \.\.\.data\.eligibility, loadOptions: data\.loadOptions \}/,
    'eligibility fetch strips loadOptions, so the load-policy gating is dead',
  );
  assert.match(page, /cardLoadAllowed = topupApproved && topupEligibility\?\.loadOptions\?\.card !== false/, 'card load gating is missing');
  assert.match(page, /manualLoadAllowed = !topupEligibility \|\| topupEligibility\?\.loadOptions\?\.manual !== false/, 'manual load gating is missing');
  assert.match(page, /disabled=\{!manualLoadAllowed\}/, 'manual load button is not disabled when the policy forbids it');
  assert.match(page, /\{cardLoadAllowed && \(/, 'card top-up button is not gated on the policy');
});

test('slice C items 15, 17: the top-up panel polls processing, charges saved methods, and builds no PaymentElement step', () => {
  const panel = read('src/components/credit/OxsteedCreditTopupPanel.jsx');
  assert.match(panel, /status === 'processing'/, 'panel does not handle the processing top-up status');
  assert.match(panel, /creditPay\.bankProcessing/, 'panel does not show the bank-processing copy');
  assert.match(panel, /savedPaymentMethodId: savedMethodId/, 'panel does not charge the selected saved method');
  assert.match(panel, /finishServerConfirmedPayment\(stripePromise, result\.clientSecret\)/, 'panel does not finish a server-confirmed charge');
  assert.match(panel, /<SavedPaymentMethods/, 'panel does not render the saved-methods list');
  // The deferral lives in a comment (D-1586: the PaymentElement UI still
  // waits on mockup approval); check the executable code only, as the
  // item-17 test does for SavedPaymentMethods. Indented comments count
  // too: the D-1586 note sits inside CardStep's submit handler.
  const code = panel.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /PaymentElement/, 'panel builds the PaymentElement step, which waits on mockup approval');
  assert.doesNotMatch(code, /StripePaymentStep/, 'panel references the deferred StripePaymentStep screen');
});

test('slice C item 17: the saved-methods list never invents a setup step', () => {
  const list = read('src/components/credit/SavedPaymentMethods.jsx');
  assert.match(list, /onStartSetup && \(methods \|\| \[\]\)\.length < 5/, 'save button renders without its setup callback or past the 5-method cap');
  assert.match(list, /removeCreditPaymentMethod\(method\.id\)/, 'remove does not call the API');
  // The deferral lives in a comment; check the executable code only.
  const code = list.replace(/^\/\/.*$/gm, '');
  assert.doesNotMatch(code, /PaymentElement|createCreditPaymentMethodSetup/, 'list starts a SetupIntent without the mockup-approved step');
});

test('slice C item 17: server-confirmed charges finish 3-D Secure without a PaymentElement', () => {
  const confirm = read('src/lib/creditPayConfirm.js');
  assert.match(confirm, /stripe\.retrievePaymentIntent\(clientSecret\)/, 'confirm helper does not read the intent back');
  assert.match(confirm, /stripe\.handleNextAction\(\{ clientSecret \}\)/, 'confirm helper does not finish the requires_action step');
  assert.doesNotMatch(confirm, /import.*PaymentElement|<\s*PaymentElement/, 'confirm helper renders a PaymentElement');
});

test('slice C items 19-21: the merchant manager opens private receipts and owns the load policy', () => {
  const manager = read('src/pages/food/RestaurantCreditManager.jsx');
  assert.match(manager, /getMerchantWalletLoadProof\(scope,request\.id,controller\.signal\)/, 'manager does not fetch the scoped proof capability');
  assert.match(manager, /getMerchantWalletLoadProofContent\(scope,request\.id,controller\.signal\)/, 'manager does not fetch authenticated receipt bytes');
  assert.match(manager, /String\(request\.restaurantId\)!==scope/, 'manager proof scope is not fenced');
  assert.match(manager, /isCurrentAuthEpoch\(epoch\)/, 'manager proof lacks session guard');
  assert.match(manager, /window\.open\(proof\.url, '_blank', 'noopener,noreferrer'\)/, 'manager does not open the signed link in a new tab');
  assert.match(manager, /proofUnchecked/, 'manager does not flag pasted links as unchecked');
  assert.match(manager, /request\.proofUploadId/, 'manager does not distinguish private uploads from pasted links');
  assert.match(manager, /setRestaurantCreditLoadPolicy\(restaurant\.id, next\)/, 'manager does not save the load policy');
  assert.match(manager, /disabled: !loadPolicyApproved/, 'card options are not disabled until eligibility is approved');
});

test('slice C item 20: transfers surface the load-cooling rejection in the customer language', () => {
  const page = read('src/pages/food/OxsteedCreditPage.jsx');
  assert.match(page, /creditPayErrorMessage\(t, error, t\('errorLoad'\)\)/, 'transfer errors do not use the localized creditPay error mapping');
});

test('slice C: every creditPay key exists in all five locales with matching interpolations', () => {
  const catalogs = Object.fromEntries(LOCALES.map((lang) => [lang, creditCatalog(lang)]));
  const keys = [
    'creditPay.bankProcessing', 'creditPay.bankTitle', 'creditPay.bankFallback',
    'creditPay.cardTitle', 'creditPay.cardFallback', 'creditPay.bankDetail',
    'creditPay.cardExpires', 'creditPay.payWith', 'creditPay.removed',
    'creditPay.removeFailed', 'creditPay.remove', 'creditPay.removeLabel',
    'creditPay.newMethod', 'creditPay.newMethodDetail', 'creditPay.saveMethod',
    'creditPay.proofInvalid',
    'walletTopup.status.processing', 'walletTopup.statusExplanation.processing',
  ];
  const lookup = (catalog, dotted) => dotted.split('.').reduce((node, part) => node?.[part], catalog);
  for (const key of keys) {
    for (const lang of LOCALES) {
      assert.equal(typeof lookup(catalogs[lang], key), 'string', `${lang} credit.json is missing ${key}`);
    }
    const expected = interpolationNames(lookup(catalogs.en, key));
    for (const lang of LOCALES.filter((entry) => entry !== 'en')) {
      assert.deepEqual(
        interpolationNames(lookup(catalogs[lang], key)),
        expected,
        `${lang} ${key} interpolations differ from en`,
      );
    }
  }
});

test('slice C: every mapped creditPay error code has copy in all five locales', () => {
  const errors = read('src/lib/creditPayErrors.js');
  const codes = [...errors.matchAll(/'([a-z_]+)',/g)].map((match) => match[1]);
  assert.ok(codes.length >= 10, `expected at least 10 mapped error codes, found ${codes.length}`);
  for (const code of codes) {
    for (const lang of LOCALES) {
      const value = creditCatalog(lang).creditPay?.errors?.[code];
      assert.equal(typeof value, 'string', `${lang} credit.json is missing creditPay.errors.${code}`);
      assert.ok(value.length > 0, `${lang} creditPay.errors.${code} is empty`);
    }
  }
});

test('slice C: the load-policy and proof keys exist in all five legacy catalogs', () => {
  const keys = [
    'loadPolicyTitle', 'loadPolicyIntro', 'loadPolicyManual', 'loadPolicyManualDetail',
    'loadPolicyCard', 'loadPolicyCardDetail', 'loadPolicyBoth', 'loadPolicyBothDetail',
    'loadPolicySaved', 'loadPolicySaveFailed', 'loadPolicyCardNeedsApproval',
    'proofUnchecked', 'proofOpenFailed',
  ];
  for (const lang of LOCALES) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    const manager = catalog?.food?.creditCenter?.manager;
    assert.ok(manager, `${lang} legacy catalog is missing food.creditCenter.manager`);
    for (const key of keys) {
      assert.equal(typeof manager[key], 'string', `${lang} legacy catalog is missing food.creditCenter.manager.${key}`);
    }
  }
});

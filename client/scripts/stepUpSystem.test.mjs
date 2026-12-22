// Step-up system contract (2026-12-22): native prompt step-up codes are
// replaced by the shared in-app StepUpHost modal, and the helper instant
// payout control actually completes the server step-up it always
// required (it previously posted without a challenge and always failed).
//
// Run: node --test scripts/stepUpSystem.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const STEPUP_CALLERS = [
  'src/admin/lib/adminActionStepup.js',
  'src/admin/pages/JobDetail.jsx',
  'src/admin/pages/super/AffiliatePayouts.jsx',
  'src/admin/pages/super/MoneyApprovals.jsx',
  'src/admin/pages/super/RestaurantPayouts.jsx',
  'src/admin/pages/super/SubscriptionsAdminPage.jsx',
  'src/pages/helper/HelperPayoutsPage.jsx',
];

test('no step-up caller uses a native prompt for the code', () => {
  for (const file of STEPUP_CALLERS) {
    const src = read(file);
    assert.ok(!/window\.prompt\([^)]*stepup/i.test(src), `${file} must not window.prompt a step-up code`);
    assert.ok(src.includes('requestStepUpCode'), `${file} must collect the code via requestStepUpCode`);
  }
});

test('step-up host is mounted in both app shells', () => {
  assert.ok(read('src/App.jsx').includes('<StepUpHost />'), 'consumer App must mount StepUpHost');
  assert.ok(read('src/admin/AdminProviders.jsx').includes('<StepUpHost />'), 'admin providers must mount StepUpHost');
});

test('host modal is accessible and fail-closed', () => {
  const host = read('src/components/stepup/StepUpHost.jsx');
  for (const needle of ['role="dialog"', 'aria-modal="true"', 'aria-labelledby', 'aria-describedby',
    'autoComplete="one-time-code"', "event.key === 'Escape'", 'role="alert"',
    'dark:bg-gray-900', 'items-end', 'sm:items-center']) {
    assert.ok(host.includes(needle), `StepUpHost missing ${needle}`);
  }
  const prompt = read('src/components/stepup/stepUpPrompt.js');
  assert.ok(prompt.includes('Promise.resolve(null)'), 'no host must resolve null (fail closed), never a native prompt');
  assert.ok(!prompt.includes('window.prompt('), 'stepUpPrompt must not fall back to window.prompt');
});

test('instant payout issues a challenge, collects the code, then posts proof', () => {
  const page = read('src/pages/helper/HelperPayoutsPage.jsx');
  const issueIdx = page.indexOf("'/payments/payout/instant/stepup-challenges'");
  const collectIdx = page.indexOf('requestStepUpCode', issueIdx);
  const postIdx = page.indexOf("'/payments/payout/instant'", collectIdx);
  assert.ok(issueIdx !== -1, 'page must issue an instant payout step-up challenge');
  assert.ok(collectIdx > issueIdx, 'code collection must follow challenge issue');
  assert.ok(postIdx > collectIdx, 'payout post must follow code collection');
  const postBody = page.slice(postIdx, postIdx + 200);
  assert.ok(postBody.includes('stepupChallengeId: challengeId'), 'payout post must carry stepupChallengeId');
  assert.ok(postBody.includes('stepupCode: code'), 'payout post must carry stepupCode');
  assert.ok(page.includes('if (!code) return;'), 'cancelling the modal must abort before posting');
  assert.ok(!page.includes("window.confirm(t('helperPayouts.confirm'"), 'native confirm for instant payout must be gone');
});

test('step-up strings exist in all five locales', () => {
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${locale}.json`));
    for (const key of ['title', 'body', 'codeLabel', 'verify', 'verifying', 'cancel', 'failed']) {
      assert.ok(catalog.stepUp?.[key], `${locale} missing stepUp.${key}`);
    }
    for (const key of ['stepupEmailBody', 'stepupTotpBody', 'stepupSubmit', 'stepupFailed']) {
      assert.ok(catalog.helperPayouts?.[key], `${locale} missing helperPayouts.${key}`);
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (rel) => readFile(new URL(rel, root), 'utf8');

test('lender routes are registered in App.jsx', async () => {
  const app = await read('src/App.jsx');
  for (const route of ['/lender/dashboard"', '/lender/raises"', '/lender/raises/:id"', '/lender/invite"']) {
    assert.match(app, new RegExp(`path="${route.replace(/"/g, '')}"`));
  }
});

test('return calculator uses shared math and policy notices', async () => {
  const src = await read('src/pages/lender/LenderReturnCalculator.jsx');
  assert.match(src, /computeLenderInterestOnlyReturn/);
  assert.match(src, /lender\.calculator\.interestStartNotice/);
  assert.match(src, /lender\.calculator\.withdrawalNotice/);
});

test('lender locales exist across all twenty catalogs', async () => {
  const langs = ['ar', 'bn', 'de', 'en', 'es', 'fr', 'hi', 'ht', 'id', 'it', 'ja', 'ko', 'pt', 'ru', 'sw', 'th', 'tr', 'ur', 'vi', 'zh'];
  for (const lang of langs) {
    const catalog = JSON.parse(await read(`src/locales/${lang}.json`));
    assert.ok(catalog.lender?.calculator?.interestStartNotice, lang);
    assert.ok(catalog.nav?.lender, lang);
    assert.ok(catalog.lender?.invite?.title, lang);
    assert.ok(catalog.lender?.admin?.queues?.invite, lang);
  }
});

test('lender invite page calls lender-invitations API', async () => {
  const src = await read('src/pages/lender/LenderInvitePage.jsx');
  assert.match(src, /\/lender-invitations\/verify/);
  assert.match(src, /\/lender-invitations\/accept/);
});

test('lender invite page uses PageShell and accessible labels', async () => {
  const src = await read('src/pages/lender/LenderInvitePage.jsx');
  assert.match(src, /PageShell/);
  assert.match(src, /lender-invite-email/);
  assert.match(src, /lender\.invite\.emailLabel/);
});

test('return calculator renders MotionBars chart helper', async () => {
  const src = await read('src/pages/lender/LenderReturnCalculator.jsx');
  assert.match(src, /<MotionBars/);
});

test('lender dashboard loads tax statement API', async () => {
  const page = await read('src/pages/lender/LenderDashboardPage.jsx');
  const api = await read('src/api/lender.js');
  assert.match(page, /getLenderTaxStatement/);
  assert.match(api, /\/lender\/tax-statements\//);
});
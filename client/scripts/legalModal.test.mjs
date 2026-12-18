import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  isPlainLegalClick,
  legalDocForHref,
  legalDocForPathname,
  legalModalHistoryState,
  readLegalModalMarker,
} from '../src/utils/legalModal.js';

const origin = 'https://oxsteed.com';

test('only plain legal document links open in the modal', () => {
  assert.equal(legalDocForHref('/terms', origin), 'terms');
  assert.equal(legalDocForHref('/privacy', origin), 'privacy');
  assert.equal(legalDocForHref('/terms/', origin), 'terms');
  assert.equal(legalDocForHref('https://oxsteed.com/privacy', origin), 'privacy');
  // Deep links keep their meaning on the full page.
  assert.equal(legalDocForHref('/privacy?lang=es', origin), null);
  assert.equal(legalDocForHref('/terms#terms-section-3', origin), null);
  // Every footer legal document opens in place.
  assert.equal(legalDocForHref('/security', origin), 'security');
  assert.equal(legalDocForHref('/legal/credit-terms', origin), 'creditTerms');
  assert.equal(legalDocForHref('/cookie-policy', origin), 'cookiePolicy');
  assert.equal(legalDocForHref('/do-not-sell', origin), 'doNotSell');
  assert.equal(legalDocForHref('/accessibility', origin), 'accessibility');
  // Other account surfaces are not this modal.
  assert.equal(legalDocForHref('/settings/privacy', origin), null);
  assert.equal(legalDocForHref('/privacy/upcoming', origin), null);
  assert.equal(legalDocForHref('https://example.com/terms', origin), null);
  assert.equal(legalDocForHref('mailto:support@oxsteed.com', origin), null);
  assert.equal(legalDocForHref('', origin), null);
  assert.equal(legalDocForPathname('/terms'), 'terms');
  assert.equal(legalDocForPathname('/join'), null);
});

test('modified clicks keep their native new-tab meaning', () => {
  const plain = { button: 0, defaultPrevented: false };
  assert.equal(isPlainLegalClick(plain), true);
  for (const patch of [
    { button: 1 },
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { defaultPrevented: true },
  ]) {
    assert.equal(isPlainLegalClick({ ...plain, ...patch }), false, JSON.stringify(patch));
  }
});

test('history marker merges router state and validates on read', () => {
  const routerState = { usr: { from: '/join' }, key: 'abc', idx: 4 };
  const pushed = legalModalHistoryState(routerState, 'terms', 1);
  assert.deepEqual(pushed.usr, { from: '/join' });
  assert.equal(pushed.key, 'abc');
  assert.equal(pushed.idx, 4);
  assert.deepEqual(readLegalModalMarker(pushed), { doc: 'terms', depth: 1 });
  assert.deepEqual(readLegalModalMarker({ oxLegalModal: { doc: 'privacy', depth: 2 } }), { doc: 'privacy', depth: 2 });
  assert.deepEqual(readLegalModalMarker({ oxLegalModal: { doc: 'terms', depth: 0 } }), { doc: 'terms', depth: 1 });
  assert.deepEqual(readLegalModalMarker({ oxLegalModal: { doc: 'security', depth: 1 } }), { doc: 'security', depth: 1 });
  assert.equal(readLegalModalMarker({ oxLegalModal: { doc: 'settings', depth: 1 } }), null);
  assert.equal(readLegalModalMarker(routerState), null);
  assert.equal(readLegalModalMarker(null), null);
});

test('host contract: one interception point, real pages, OxSteed header', async () => {
  const [shell, modal, app, policyPage] = await Promise.all([
    readFile(new URL('../src/components/LegalModalHost.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/LegalModal.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/App.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/pages/LegalPolicyPage.tsx', import.meta.url), 'utf8'),
  ]);
  const host = `${shell}\n${modal}`;
  assert.match(app, /<LegalModalHost \/>/);
  // Startup budget: App mounts only the shell; the modal chunk loads on the
  // first legal click, and a failed chunk load falls back to the real page.
  assert.doesNotMatch(app, /components\/LegalModal['"]/);
  assert.doesNotMatch(shell, /from '\.\/LegalModal'/);
  assert.doesNotMatch(shell, /LegalModal\.css/);
  assert.match(shell, /import\('\.\/LegalModal'\)/);
  assert.match(shell, /window\.location\.assign\(fallback\.href\)/);
  // Same embedded source as the full routes and the Media modal.
  assert.match(host, /import\('\.\.\/pages\/terms'\)/);
  assert.match(host, /import\('\.\.\/pages\/privacy'\)/);
  assert.match(host, /<LegalPage key=\{openDoc\} embedded \/>/);
  // Header names OxSteed outside Media, and Media routes are left alone.
  assert.match(host, /legal-modal-kicker">OxSteed</);
  assert.doesNotMatch(host, /legal-modal-kicker">OxSteed Media/);
  assert.match(host, /\/\^\\\/media\(\?:\\\/\|\$\)\//);
  // Back closes via the pushed entry; Open full page opts out.
  assert.match(host, /window\.history\.pushState\(/);
  assert.match(host, /window\.history\.go\(-marker\.depth\)/);
  assert.match(host, /data-legal-modal="off"/);
  assert.match(host, /t\('legalModal\.openFullPage'\)/);
  // Embedded documents do not claim the underlying page title, and the
  // mobile sheet carries a collapsed table of contents.
  assert.match(policyPage, /\{!embedded && <PageMeta/);
  assert.match(policyPage, /legal-toc-collapsed/);
});

test('legalModal strings exist in all five locales', async () => {
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(
      await readFile(new URL(`../src/locales/${locale}.json`, import.meta.url), 'utf8'),
    );
    for (const key of ['close', 'openFullPage', 'loading', 'loadError']) {
      assert.equal(typeof catalog.legalModal?.[key], 'string', `${locale} legalModal.${key}`);
      assert.ok(catalog.legalModal[key].length > 0, `${locale} legalModal.${key}`);
      assert.ok(!catalog.legalModal[key].includes('—'), `${locale} legalModal.${key} em dash`);
    }
  }
});

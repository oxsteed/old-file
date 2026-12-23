// Slice C item 18 (BO-16): the Credit apply page must show localized
// labels for every surface and participant type, format dates in the
// user's language, and show localized error text keyed by the server
// error code instead of the server's English message. Static source
// test: the page is a form with effects and navigation, so the wiring
// is asserted here; the server-side checks have DB coverage in
// credit25SliceC.creditApplyChecks.db.test.js.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/pages/CreditApplyPage.jsx', import.meta.url), 'utf8');
const credit = JSON.parse(readFileSync(new URL('../src/i18n/locales/en/credit.json', import.meta.url), 'utf8'));

test('every server surface is offered, with a localized label and no raw-code fallback', () => {
  // The server CREDIT_SURFACES set has 13 entries; the page offered 12.
  assert.ok(source.includes("'logistics'"), 'logistics surface missing from SURFACE_OPTIONS');
  const labelFn = source.slice(source.indexOf('const surfaceLabel'));
  assert.doesNotMatch(labelFn, /defaultValue/, 'surfaceLabel still falls back to the raw code');
  for (const surface of ['food_online', 'food_pos', 'chat', 'jobs', 'direct', 'qr', 'subscriptions', 'delivery', 'consulting', 'invoices', 'products', 'rentals', 'logistics']) {
    assert.ok(`creditApplySurface_${surface}` in credit, `creditApplySurface_${surface} missing from the credit catalog`);
  }
});

test('participant status list labels every type, not just helper vs business', () => {
  assert.doesNotMatch(
    source,
    /participantType === 'helper' \? 'adminParticipantTypeHelper' : 'adminParticipantTypeBusiness'/,
    'status list still labels every non-helper participant "Business"',
  );
  for (const type of ['business', 'helper', 'restaurant', 'subscription_merchant', 'qr_merchant', 'delivery_merchant', 'consulting_seller', 'invoice_seller', 'product_seller', 'rental_seller', 'logistics']) {
    assert.ok(source.includes(type), `participant type ${type} missing from the page's type map`);
    assert.ok(`adminParticipantType${type.replace(/(^|_)([a-z])/g, (_, __, c) => c.toUpperCase())}` in credit
      || `adminParticipantType${type}` in credit, `adminParticipantType key missing for ${type}`);
  }
  assert.ok('adminParticipantTypeLogistics' in credit, 'adminParticipantTypeLogistics missing from the credit catalog');
});

test('dates are formatted in the user language', () => {
  assert.doesNotMatch(source, /\.toLocaleDateString\(\)/, 'bare toLocaleDateString() with no language still present');
  assert.match(source, /\.toLocaleDateString\(i18n\.language/, 'no locale-aware date formatting found');
});

test('submit errors map the server error code to a localized key', () => {
  assert.match(source, /data\?\.code/, 'submit does not read the server error code');
  for (const code of ['credit_apply_business_not_found', 'credit_apply_business_suspended', 'credit_apply_business_unpublished', 'credit_currency_not_supported']) {
    assert.ok(source.includes(code), `error map missing code ${code}`);
  }
  assert.doesNotMatch(source, /throw new Error\(data\?\.error/, 'submit still throws the raw server error text');
  assert.doesNotMatch(source, /setError\(err\.message/, 'submit still shows the raw thrown message');
});

test('page chrome: PageShell with navbar and footer, plus a document title (LB-8)', () => {
  assert.match(source, /import PageShell from '\.\.\/components\/PageShell'/, 'PageShell import missing');
  assert.match(source, /import PageMeta from '\.\.\/components\/PageMeta'/, 'PageMeta import missing');
  assert.match(source, /<PageShell>/, 'page does not render inside PageShell (no navbar/footer)');
  assert.match(source, /<PageMeta title=\{t\('creditApplyTitle'\)\}/, 'page sets no document title');
  assert.match(source, /<\/PageShell>/, 'PageShell is not closed');
  assert.doesNotMatch(source, /return \(\s*<main>/, 'page still renders a bare <main> with no chrome');
});

// D-3218 credit live: revealed secrets auto-mask.
test('card secret auto-masks and hides', () => {
  const src = readFileSync(new URL('../src/components/credit/CreditCardsDrawer.jsx', import.meta.url), 'utf8');
  assert.match(src, /setTimeout\(\(\) => setRevealed\(null\), 30000\)/);
  assert.match(src, /hideSecret/);
});

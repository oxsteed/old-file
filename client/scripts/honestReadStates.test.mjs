import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(new URL(p,import.meta.url),'utf8');
// D-3208: failed reads name themselves with retry, never false empty/zero.
test('my quotes and invoices failed reads retry instead of false empty', () => {
  const quotes=read('../src/pages/MyQuotesPage.jsx');
  assert.match(quotes,/SectionLoadError onRetry=\{load\}/);
  assert.match(quotes,/PageLoadingState/);
  const invoices=read('../src/pages/InvoicesPage.jsx');
  assert.match(invoices,/loadFailed && invoices\.length === 0/);
  assert.match(invoices,/SectionLoadError onRetry/);
  assert.doesNotMatch(invoices,/toast\.error\(t\('invoices\.loadError'\)/);
  assert.doesNotMatch(invoices,/\|\| 'My Invoices'/);
});

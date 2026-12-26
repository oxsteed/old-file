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
  assert.match(invoices,/read.status==='loading'&&<PageLoadingState/);
  assert.match(invoices,/\['error','not_found'\]\.includes\(read.status\)&&<SectionLoadError onRetry=\{read.refresh\}/);
  assert.match(invoices,/read.status==='ready'&&<>[\s\S]*rows.length>0\?<>[\s\S]*<EmptyInvoices/);
  const scopedRead=read('../src/lib/creditCustomerRead.js');
  assert.match(scopedRead,/state.scope===scope\?state/);
  assert.match(scopedRead,/version===serial.current&&mounted.current/);
  assert.match(invoices,/SectionLoadError onRetry/);
  assert.doesNotMatch(invoices,/toast\.error\(t\('invoices\.loadError'\)/);
  assert.doesNotMatch(invoices,/\|\| 'My Invoices'/);
});

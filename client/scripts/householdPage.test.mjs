// Household page (G2R2 client legs): scope-gated controls, coordinator
// honesty, currency-aware amounts, document warnings/targets, archived
// contacts, disruption rendering, and locale parity for new keys.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fromMinor, toMinor } from '../src/shared/money.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const page = read('src/pages/HouseholdPage.jsx');
const bookingFlow = read('src/components/booking/BookingFlow.jsx');
const LANGS = ['en', 'es', 'fr', 'ht', 'ar'];
const catalogs = Object.fromEntries(LANGS.map((l) => [l, JSON.parse(read(`src/locales/${l}.json`)).household]));

test('prepare, handoff, and unavailable controls need visit-action scope', () => {
  assert.match(page, /\{canVisitAction && \(\s*<button[^>]*onClick=\{\(\) => setOpenPrep/);
  assert.match(page, /canEditPrep=\{canVisitAction\}/);
  // Unavailable and prep-handoff forms are canEditPrep-gated like reassign.
  assert.equal((page.match(/\{canEditPrep && \(/g) || []).length >= 6, true);
});

test('use template only for owner/book; coordinator badge and controls honest', () => {
  assert.match(page, /const canUseTemplate = isOwnerView \|\| heldScopes\.includes\('book'\)/);
  assert.match(page, /\{canUseTemplate && \(/);
  assert.match(page, /d\.status === 'accepted' && d\.isCoordinator/);
  assert.match(page, /\{!d\.isCoordinator && \(/);
  assert.match(page, /isCoordinator: false/);
  assert.match(page, /household\.removeCoordinator/);
});

test('amounts are minor-unit and currency aware, empty threshold refused', () => {
  assert.equal(fromMinor(1200, 'JPY'), '1200');
  assert.equal(fromMinor(1250, 'USD'), '12.50');
  assert.equal(toMinor('1200', 'JPY'), 1200);
  assert.equal(toMinor('12.50', 'USD'), 1250);
  assert.doesNotMatch(page, /\/ 100\)\.toFixed\(2\)/);
  assert.doesNotMatch(bookingFlow, /spendingThresholdCents \/ 100/);
  assert.match(page, /rawAmount === '' \? null : toMinor/);
  assert.match(page, /currency: approvalCurrency \|\| undefined/);
  assert.match(page, /household\.amountInCurrencyLabel/);
  assert.doesNotMatch(page, /amountDollarsLabel/);
});

test('document warning, view_records targets, archived contacts, disruption', () => {
  assert.match(page, /documentForm\.bookingId && \(/);
  assert.match(page, /household\.documentBookingRecipientWarning/);
  assert.match(page, /household\.documentBookingSummaryWarning/);
  assert.match(page, /d\.scopes\.includes\('view_records'\)/);
  assert.match(page, /includeArchived: 'true'/);
  assert.match(page, /household\.archivedContactsTitle/);
  assert.match(page, /window\.confirm\(t\('household\.deleteContactConfirm'/);
  assert.match(page, /prep\?\.disruption/);
  assert.match(page, /prep\?\.followUp/);
  assert.match(page, /household\.disruptionHistoryCount/);
});

test('coordinator scope refusal surfaces localized missing scopes', () => {
  assert.match(page, /COORDINATOR_SCOPES_MISSING/);
  assert.match(page, /household\.coordinatorScopesMissing/);
  assert.match(page, /household\.coordinatorScopesWarning/);
});

test('new household keys exist in all five locales, no em dashes', () => {
  const keys = [
    'removeCoordinator', 'amountInCurrencyLabel', 'amountPlainLabel',
    'documentBookingRecipientWarning', 'documentBookingSummaryWarning',
    'archivedContactsTitle', 'noArchivedContacts', 'deleteContactConfirm',
    'disruptionTitle', 'followUpTitle', 'disruptionHistoryCount',
    'coordinatorScopesMissing', 'coordinatorScopesMissingGeneric',
    'coordinatorScopesWarning', 'missingCoordinatorScopes',
  ];
  const groups = {
    approvalStatus: ['pending', 'approved', 'denied'],
    documentKinds: ['document', 'receipt', 'visit_summary'],
    missedActions: ['reschedule', 'replacement', 'note'],
    disruptionTypes: ['replacement_request', 'recipient_unavailable', 'emergency_fallback'],
    disruptionStatus: ['requested', 'noted', 'notified', 'contacted_confirmed', 'fallback_recorded'],
  };
  for (const lang of LANGS) {
    for (const key of keys) {
      assert.equal(typeof catalogs[lang][key], 'string', `${lang}.${key}`);
      assert.doesNotMatch(catalogs[lang][key], /—/, `${lang}.${key}`);
    }
    for (const [group, members] of Object.entries(groups)) {
      for (const member of members) {
        assert.equal(typeof catalogs[lang][group]?.[member], 'string', `${lang}.${group}.${member}`);
      }
    }
    // G2R-A6: manage_addresses promises use/read only, never edit/manage.
    assert.doesNotMatch(catalogs[lang].scopeGrants.manage_addresses.join(' '), /Manage|Gestionar|Gérer|Jere|إدارة|Set entry|Definir|Définir|Mete|تعيين/);
  }
});

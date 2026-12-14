// Group 3 client LOW batch (2026-12-14): G3S-2 ack without instructions,
// R37 completed helper bookings, G3-B4 alternate delivery link, G3-A4
// sponsorship terminal states, JPY/KRW household amount parsing, and
// G2R2-N8 truncated list notices.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { toMinor } from '../src/shared/money.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const tokenPage = read('src/pages/PublicBookingStatusPage.jsx');
const participant = read('src/components/booking/BookingParticipantView.jsx');
const requestCard = read('src/components/booking/BookingRequestCard.jsx');
const myBookings = read('src/pages/MyBookingsPage.tsx');
const household = read('src/pages/HouseholdPage.jsx');
const householdServer = read('../server/controllers/householdController.js');
const LANGS = ['en', 'es', 'fr', 'ht', 'ar'];
const catalogs = Object.fromEntries(
  LANGS.map((l) => [l, JSON.parse(read(`src/locales/${l}.json`))]),
);

test('G3S-2: acknowledge instructions is not offered without instructions', () => {
  for (const page of [tokenPage, participant]) {
    assert.match(page, /filter\(\(type\) => type !== 'acknowledge_instructions'\)/);
    assert.match(page, /const effectiveActionType = siteActionTypes\.includes\(actionType\)/);
    assert.match(page, /<select value=\{effectiveActionType\}/);
    assert.match(page, /\{siteActionTypes\.map\(\(type\) => \(/);
  }
  assert.match(tokenPage, /const arrivalInstructions = status\?\.arrivalInstructions \|\| summary\?\.arrivalInstructions/);
  assert.match(tokenPage, /actionType: effectiveActionType/);
  assert.match(participant, /summary\.arrivalInstructions\s*\n?\s*\? SITE_ACTION_TYPES/);
  assert.match(participant, /type: effectiveActionType/);
});

test('R37: completed is in the helper union and not counted active', () => {
  assert.match(myBookings, /'accepted_cancelled' \| 'completed';/);
  assert.match(
    myBookings,
    /helperBookings\.filter\(\(booking\) => !\['declined', 'expired', 'cancelled', 'accepted_cancelled', 'completed'\]\.includes\(booking\.status\)\)/,
  );
  assert.match(myBookings, /completed:\s+\{ icon: CheckCircle,[^}]*t\('booking\.statusCompleted'\)/);
});

test('G3-B4: alternate delivery surfaces the returned link honestly', () => {
  assert.match(requestCard, /const result = await deliverBookingLinkAlternate\(/);
  assert.match(requestCard, /if \(result\?\.link\) \{/);
  assert.match(requestCard, /setAlternateLink\(/);
  assert.match(requestCard, /booking\.linkDeliverForwardManually/);
  assert.match(requestCard, /booking\.linkDeliverForwardHint/);
  assert.match(requestCard, /else if \(result\?\.delivered\) \{/);
  assert.match(requestCard, /booking\.linkDeliverNotSent/);
  assert.match(requestCard, /navigator\.clipboard\?\.writeText\(alternateLink\)/);
  assert.doesNotMatch(
    requestCard,
    /await deliverBookingLinkAlternate\(live\.id, \{ kind: deliverKind, email: deliverEmail\.trim\(\) \}\);\s*\n\s*toast\.success\(t\('booking\.linkDelivered'\)\);/,
  );
});

test('G3-A4: expired, declined, and refunded sponsorships render a status', () => {
  for (const status of ['voided', 'expired', 'declined', 'refunded']) {
    assert.match(tokenPage, new RegExp(`preview\\.status === '${status}'`));
  }
  assert.match(tokenPage, /booking\.token\.sponsorshipExpired/);
  assert.match(tokenPage, /booking\.token\.sponsorshipDeclined/);
  assert.match(tokenPage, /booking\.token\.sponsorshipRefunded/);
});

test('JPY/KRW: household amounts parse in the stored currency, never USD by default', () => {
  assert.equal(toMinor('1200', 'JPY'), 1200);
  assert.equal(toMinor('1200', 'KRW'), 1200);
  assert.doesNotMatch(household, /\|\| 'USD'/);
  assert.match(household, /selectedHeld\?\.spendingThresholdCurrency\s*\n\s*\|\| selectedHeld\?\.ownerPreferredCurrency/);
  assert.match(household, /approvalNeedsCurrency/);
  assert.match(household, /household\.currencyRequired/);
  assert.match(household, /toMinor\(String\(approvalForm\.amountDollars\)\.trim\(\), approvalCurrency\)/);
  assert.match(household, /currency: approvalCurrency \|\| undefined/);
  assert.match(household, /d\.ownerPreferredCurrency/);
  assert.match(household, /toMinor\(rawAmount, thresholdCurrency\)/);
  // The server payload carries the owner preferred currency both ways.
  assert.match(householdServer, /ownerPreferredCurrency: row\.owner_preferred_currency/);
  assert.equal(
    (householdServer.match(/preferred_currency AS owner_preferred_currency/g) || []).length,
    2,
  );
});

test('N8: truncated flags render a showing-first notice per list', () => {
  for (const flag of ['contacts', 'archivedContacts', 'approvals', 'documents', 'recipientDocuments']) {
    assert.match(household, new RegExp(`${flag}: data\\.truncated === true`));
    assert.match(household, new RegExp(`truncatedFlags\\.${flag} &&`));
  }
  assert.match(household, /triage\?\.truncated &&/);
  assert.equal((household.match(/household\.listTruncated/g) || []).length, 6);
  assert.match(householdServer, /truncated: rows\.length > 200,\s*\n\s*documents: rows\.slice\(0, 200\)/);
});

test('new keys exist in all five locales with no em dashes', () => {
  for (const lang of LANGS) {
    const c = catalogs[lang];
    const values = [
      c.booking.token.sponsorshipExpired,
      c.booking.token.sponsorshipDeclined,
      c.booking.token.sponsorshipRefunded,
      c.booking.linkDeliverForwardManually,
      c.booking.linkDeliverForwardHint,
      c.booking.linkDeliverNotSent,
      c.household.listTruncated,
      c.household.currencyRequired,
    ];
    for (const value of values) {
      assert.equal(typeof value, 'string', lang);
      assert.ok(value.length > 0, lang);
      assert.doesNotMatch(value, /—/, lang);
    }
    assert.match(c.household.listTruncated, /\{\{count\}\}/, lang);
  }
});

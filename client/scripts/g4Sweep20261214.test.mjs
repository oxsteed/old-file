// G4 sweep 2026-12-14 client wiring pins: suitability currency/units,
// profile honesty, earnings/payouts entries, checklist advisory,
// reschedule/handback actionable paths, wizard country prefill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('G4R2-A1 suitability uses job currency and viewer distance unit', () => {
  const src = read('src/components/JobSuitabilityPreview.jsx');
  assert.match(src, /data\.currency_code/);
  assert.match(src, /formatMoney/);
  assert.match(src, /distanceKm/);
  assert.doesNotMatch(src, /toLocaleString\('en-US'\)/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const d = JSON.parse(read(`src/locales/${lang}.json`));
    assert.ok(d.helperSuitability.distanceKm.includes('{{km}}'), lang);
    assert.doesNotMatch(d.helperSuitability.budgetRange, /\$/, lang);
    assert.doesNotMatch(d.helperSuitability.budgetFrom, /\$/, lang);
    assert.ok(d.helperProfile.chat.rateCurrencyNotRecorded, lang);
    assert.ok(d.helperEarningsV2.statementLink, lang);
    assert.ok(d.helperEarningsV2.paymentIssue, lang);
    assert.ok(d.helperPayouts.paymentIssueCta, lang);
    assert.ok(d.helperWork.checklistAdvisory, lang);
    assert.ok(d.helperG4.reschedule.openCalendar, lang);
    assert.ok(d.helperG4.handback.supportPath, lang);
    assert.ok(d.helperG4.breakdown.recordedAt, lang);
    assert.ok(d.jobEdit.fields.assignedHelper, lang);
  }
});

test('G4R2-A2 profile hides unset radius and invented rate dollars', () => {
  const loc = read('src/components/helperProfile/LocationSection.tsx');
  assert.match(loc, /radiusMiles != null/);
  assert.doesNotMatch(loc, /\|\| 10/);
  const dyn = read('src/components/helperProfile/DynamicBlocks.tsx');
  assert.doesNotMatch(dyn, /\$\{data\.hourlyRate/);
  assert.match(dyn, /rateCurrencyNotRecorded/);
});

test('G4-12/23/39 earnings and payouts entries', () => {
  const earn = read('src/components/HelperJobEarnings.jsx');
  assert.match(earn, /\/statements\?statementRecord=helperEarnings/);
  assert.match(earn, /supportKind=payment_issue/);
  const payouts = read('src/pages/helper/HelperPayoutsPage.jsx');
  assert.match(payouts, /tab=earnings/);
  assert.match(payouts, /\/statements\?statementRecord=helperEarnings/);
  const breakdown = read('src/components/HelperJobBreakdown.jsx');
  assert.match(breakdown, /recordedAt/);
  assert.match(breakdown, /a\.reference/);
  const support = read('src/components/HelperJobSupport.jsx');
  assert.match(support, /supportKind/);
});

test('G4-34/41/42/40 advisory, actionable errors, country prefill', () => {
  assert.match(read('src/components/HelperWorkPanel.jsx'), /checklistAdvisory/);
  const resched = read('src/components/JobRescheduleProposals.jsx');
  assert.match(resched, /use_appointment_reschedule/);
  assert.match(resched, /to="\/calendar"/);
  assert.match(read('src/components/JobHandback.jsx'), /supportPath/);
  const wizard = read('src/components/businessHub/BusinessCreationWizard.jsx');
  assert.match(wizard, /p\.address_country/);
  assert.match(wizard, /getDefaultCurrency\(next\.address_country\)/);
});

test('G4-14 revision history never renders raw helper UUID', () => {
  const fmt = read('src/utils/jobRevisionFormat.js');
  assert.match(fmt, /assigned_helper_id/);
  assert.match(fmt, /displayNames/);
  assert.match(read('src/components/JobRevisionHistory.jsx'), /change_display_names/);
});

test('no-show codes, self-report UI, reschedule decider warning', () => {
  const job = read('src/pages/JobDetailPage.jsx');
  assert.match(job, /who_no_showed/);
  assert.match(job, /no-show\/confirm/);
  assert.match(read('src/components/JobRescheduleProposals.jsx'), /p\.availabilityWarning/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const d = JSON.parse(read(`src/locales/${lang}.json`));
    for (const code of ['no_show_too_early', 'attendance_window_passed', 'no_show_subject_invalid',
      'no_show_self_confirm_forbidden', 'no_show_report_not_found', 'no_show_report_closed',
      'business_capacity_reached', 'business_daily_limit']) {
      assert.ok(d.helperG4.errorCodes[code], `${lang} ${code}`);
    }
    assert.ok(d.helperG4.noShow.pending, lang);
  }
});

test('payout codes, idempotency key, per-currency balances', () => {
  const tl = read('src/components/HelperPayoutTimeline.jsx');
  assert.match(tl, /Idempotency-Key/);
  assert.match(tl, /data\.balances/);
  assert.match(tl, /attemptRef/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const d = JSON.parse(read(`src/locales/${lang}.json`));
    for (const code of ['payout_currency_mismatch', 'payout_currency_required', 'payout_currency_unknown',
      'payout_currency_invalid', 'payout_user_not_found']) {
      assert.ok(d.helperG4.payoutTimeline.errorCodes[code], `${lang} ${code}`);
    }
    assert.ok(d.helperG4.payoutTimeline.balancesTitle, lang);
  }
});

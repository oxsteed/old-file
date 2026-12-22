# Equipment remainder checkpoint brief (2026-12-21)

Quality prioritized over speed. No deploy. Decisions D-2452..D-2455
(flippable). Audit items 551-600 remainder after the #1200 checkpoint:
G11S-A6, A8, B1, B2, B3, B4. Relay/Twilio number pool stays excluded
as Emile domain (D-2287). Slice-C LOWs (Verify admin search and
pagination, dead payout-void fields, supplemental payout_kind label)
are cross-domain surfaces, not equipment; they stay queued for their
own lanes and are not claimed here.

## Long-term system

One unpaid-booking expiry clock for every pre-rental state
(`server/utils/toolRentalRules.js`): unapproved request, approved but
never invoiced, and invoice sent but never paid each expire after
72 hours or once the start date passes, so no unpaid state blocks the
calendar forever. An invoice with payment proof submitted never
expires. Earnings aggregates group by stamped currency and never add
unlike currencies. Maintenance scheduling and booking creation guard
each other under the same per-tool lock. The return-to-availability
checklist reads the last ended handoff. Every operations transition
notifies the counterparty, including extension cancel and pickup
report. The appointment payload carries the frozen listing timezone
and whether the owner has confirmed it.

## What it deletes

- The approved-uninvoiced and invoice-sent calendar blocks with no
  expiry (G11S-A8) and the expiry notice copy claiming every expiry
  was an unapproved request.
- Cross-currency earnings sums wearing one number (G11S-B1), including
  the monthly chart scaling bars across currencies.
- Maintenance scheduled over a live booking (G11S-B2), the reverse of
  the booking-over-maintenance guard that already existed.
- The checklist last-booking pick that let a future payment-confirmed
  booking demand a return report and mask the real last return
  (G11S-B3).
- Silent extension cancels and silent pickup reports (G11S-B4), the
  two operations transitions that notified nobody.
- Pickup times shown with no timezone and no owner-confirmation state
  (G11S-A6).

## Gate

`equipmentRemainder20261221.test.js` (expiry legs, appointment
derivation, per-currency grouping, maintenance guard, checklist pick,
notice registration in five locales), existing group11 suites, client
build:ci, growth instrumentation regeneration if registries move, CI
green on exact head before merge.

## Decisions

- D-2452: one 72-hour expiry clock per unpaid state (request,
  approved-uninvoiced from approval, invoice-sent from invoicing);
  payment proof submitted exempts an invoice from expiry.
- D-2453: earnings are reported per stamped currency; maintenance
  over a live booking is refused with `maintenance_booking_conflict`.
- D-2454: the checklist last booking is the newest returned or
  completed handoff, never a future confirmed booking.
- D-2455: appointment confirmation is owner approval on a live
  booking, shown with the timezone frozen in the agreement snapshot.

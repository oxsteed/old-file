# Slice C sweep 2026-12-14 23:00 EST: delta f854239de..fdd8b1750 (PR #1029 g6-sector + sync #1028)

Read-only, worktree audit-2026-12-14-2300 at backup fdd8b1750 (clean), default
a34b75bce at check time. Quality/long-term stability prioritized. No code edited.

## Delta
11 commits (551d666c1 promote merge content, a34b75bce #1027, f8038fda3 sync,
9d378c49a #1028, then 543a08507 HD-01/RS-01/fee, 63158e613 N1, 7b14051e5 N2/B2,
3c899f28e N3/N4/N5/B1/B3, 4965b46d8 test mocks, fa7d0cce7 sponsor/crew,
fdd8b1750 #1029 merge), 39 files, +1219/-199. Decisions added: only
D-2178 (per-currency cancellation cap), D-2179 (permission-scoped inbox/threads),
D-2180 (visit/payee never split). N3/N4/N5/B1/B3/HD-01/RS-01 have no D-number.

## Claimed closures verified firsthand
- HD-01 CLOSED: householdDelegationService.js:325-397 calendarVisitShape redacts
  address/recipient/helper/prep for view_calendar (and view_records) delegates;
  householdController getCalendar routes through it.
- RS-01 CLOSED (read legs): bookingRecipientService.js:82-96 token resolves only
  invited/accepted/paid; loadTokenBooking returns 404 link_revoked with no
  service/date/amount.
- Closed sponsor confirm refund CLOSED for token legs: bookingRecipientController.js
  248-266 allowClosedSponsor only on confirmSponsorPaymentByToken:2851 and
  confirmChargePaymentByToken:2963; downstream verifyConfirmIntent binding
  (stored intent + metadata + amount + USD) runs before any refund, foreign
  intent refused untouched, own succeeded intent on expired/voided/declined/
  refunded row refunds (2480-2482, charge 2674-2675). Read/preview legs still
  get link_revoked only. Residue C-4 below (account legs).
- Crew exceptions decide with business CLOSED in the main case:
  jobExceptionService.js:60-102 CLIENT_ACTIONABLE no longer routes to client;
  businessDeciderFor picks active unexpired manager else owner (expiry columns
  checked, deleted/inactive business excluded); customer only notified for
  client-actionable categories; can_decide = routed_to only (summary + update,
  self-review guard kept). Residue C-5.
- G6R-N1 MOSTLY CLOSED: businessMemberScope.js resolveMemberScopes (both expiry
  columns, effective permissions so deny bites), hasBookingFullScope
  owner/manager/bookings.manage/jobs.view_all, messageScopeFor business.view +
  view_all/view_assigned + reply gate. Incoming inbox
  bookingRequestLifecycle.js:420-490: full-scope businesses only for whole inbox,
  assigned-only rows otherwise, expired-member business rows dropped,
  statusToken nulled on every provider row, recipient/site-contact phones nulled
  without full scope. Thread SQL scope applied at 17 messageController sites,
  chatThreadAccess, socket validateConversationAccess + room expiry. Residue C-1.
- G6R-N2/B2 CLOSED as claimed: teamCommon.js:222-266 assertVisitPayeeMove /
  coMovePendingBookingProvider; coverage guard now helper_id <> toUser (B2
  third-party); claim/release/decline (workStartService), exception reassign
  (workJobsService, customer notified), manager reassign + unassign
  (businessAppointmentsController, also isStaff + time-off), accept-reuse aligns
  staff_id to provider with assignment event, booking transfer co-moves converted
  job assignee only while accepted/in_progress and undisputed. Accepted or
  third-person provider blocks booking_transfer_required; pending unassigned
  co-moves in-transaction. No new payout path.
- N3 CLOSED: TeamMemberWork dispatched accept/decline buttons; server admits
  dispatched member (helper_id shortcut + active membership in
  isBookingManagerForBooking, business bookings skip helper-capability gate in
  routes/bookings.js:20-37); BusinessHub panel ungated + hideWhenEmpty.
- N4 PARTIAL: deny override blocks re-request and non-owner flip, NEVER_REQUEST
  ungrantable, managers notified (workStartService); mention creation blocks
  manager without jobs.view_all. Preview rescope incomplete: C-2.
- N5 MOSTLY CLOSED: dispatch conflict 409 + recorded override, transfer time-off
  409 + recorded override, exception routing above. Residue C-3.
- B1 CLOSED: coverage booking_transfer_required renders transfer link to
  workspace calendar (transfer UI exists in BookingRequestsPanel).
- B3 CLOSED: delegation skipped visits named with reason in response + UI,
  absent member and delegate notified, not only manager.
- Fee cap D-2178 CLOSED: cancellationFeeSchedule.js:48-76 table (USD 10000,
  JPY 15000, KWD 31000, HTG 1320000 etc), stored cap clamped down never raised,
  unknown code exponent-aware, missing code legacy USD; jobController assignHelper
  uses currency exponent; default-policy endpoint takes ?currency=.
- Prior still-live NOT addressed (no delta file touches them, repeats):
  BO-B7 MED, BO-B11 MED, G5R-A3 LOW, C-2 MED margin currency, C-3 MED
  reconciliation/deposit currency, plus 20:00 LOW bundle outside G6 sector.

## Hygiene
- Migrations: none added or modified in delta. 886 pin:
  server/__tests__/migrationRecovery.test.js:28-35 pins sha256
  1c476d6e...dff3c70; file hash verified identical firsthand.
- Locales: +6 keys x en/es/fr/ht/ar (acceptDispatch, declineDispatch,
  transferBookingFirst, visitsNeedManager, visitSkippedPayee,
  visitSkippedConflict), all translated, parity exact for delta
  (47114->47120 en/es/fr/ht; ar 47232->47238, its +118 extra keys pre-existing
  at f854239de, not delta). Sharded catalogs are build-generated (prebuild).
- Growth: client and server elementKeys.json byte-identical, 4237 keys
  (was 4235), sorted, no duplicates; new data-tracks ui.9ab3b7b94b.17/.18 and
  ui.af40cdbf1b.17 registered (last one pre-registered, only 2 keys added).
- Invite-only/AI: no new invite-only surface, no AI surface in delta; only
  sponsor invite_token status gating. No leak.
- US/USD hardcodes: none new outside tests/comments; legacy USD default for
  missing currency and sponsor USD-only guard are documented pre-existing
  (D-2178 / G3S-3), fee descriptions de-$100ed. Client strings all via t().

## Repeats / queue (unchanged, delta touches none)
Q5 backup-restore, Q7 staging, Q8 business health, Q10 topology still open
(Emile domain). Q6 release feed and Q11 accountable closure remain PARTIAL.
G1-C1 standing; G13-N1 customer retry still Emile's call. Item 707, G15-N1,
750, break rule closed, not re-listed.

## New findings ranked (all auto-fixable)
1. MED C-1 N1 residue, two legs. (a) helper_id party leg bypasses the new scope:
   messageController.js:268,381,423,546,782 (+ send/react/archive/attach sites),
   chatThreadAccess.js:16-27, socketService.js:164-191 admit c.helper_id=user
   with no membership-expiry or messages.* check, so a removed/expired assigned
   member (or one deny-overridden on messages.reply) keeps reading and replying
   on the business customer thread; inbox drops such rows, threads do not.
   Fix: when business_id is set, helper leg also requires live membership
   (both expiry columns) and messages scope. Effort small-medium.
   (b) businessMessageScopeSql (businessMemberScope.js:146-170) has no owner
   leg, unlike canAccessBusinessThread/messageScopeFor (owner=all, D-2179):
   owner who is neither helper_id nor a member row is excluded at list
   (messageController.js:547), send (1158), reactions, archive, attachments,
   guest list sites that lack the explicit owner EXISTS clause other sites have.
   Fix: add owner EXISTS inside businessMessageScopeSql. Effort small.
2. MED C-2 N4 mention previews still leak: workCommsService.js:110-120 rescope
   admits any active manager (no jobs.view_all check, so pre-existing mentions
   and post-mention permission revocation still preview), and staff/crew legs
   have no live-membership check (removed member still previews). Creation gate
   is fixed; read rescope is not. Fix: mirror readable gate in inbox query.
   Effort small.
3. LOW-MED C-3 dispatch conflict check fails open: bookingController.js:1878-1882
   validateBookingSlot .catch(() => ({ ok: true })) and only slot_conflict
   blocks (helper_unavailable ignored), so a guard error dispatches onto a
   conflict silently. Fix: fail closed 409/503 on guard error, block
   helper_unavailable or record override. Effort small.
4. LOW C-4 closed-sponsor refund path is token-only: account confirm legs
   (bookingRecipientController.js:2762,3185) still resolveParty-gate closed
   rows out, so an account sponsor whose row closed cannot trigger the refund
   confirm; only the invite-token legs can (webhook stranded path aside).
   Fix: allowClosedSponsor equivalent on account legs scoped to own row.
   Effort small.
5. LOW C-5 exception decider edges: sole owner-operator (raiser = only decider)
   routes to the customer, who then decides a crew report
   (jobExceptionService.js:89-102); manager decider picked by seniority with no
   jobs.view_all check. Fix: park owner-raised with no second decider as
   acknowledged-by-owner queue, or document; check manager permission.
   Effort small.
6. LOW C-6 dead/silent delta code: useBizG56 errorDetail exported, no consumer;
   FEE_CAP_MINOR export now unused; BusinessHubPage.js:2423-2435 heading +
   description render even when panel hideWhenEmpty returns null (empty section
   shell for non-managers with no requests); accept-reuse assignment-event
   insert .catch(() => {}) silent; several new tests are source-string
   assertions (auditFix20261214G6Sector.test.js N1/N2/N3 legs) rather than
   behavior. Effort small.

## Sweep other groups (delta only)
No newly dead code beyond C-6; silent failures are best-effort notifications
with warn logs except C-3/C-6. No money movement added; payee guard fails
closed. Open PR at check: #1030 promote/backup-2026-12-14-2300 (parent phase).

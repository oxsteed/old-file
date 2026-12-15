# Co-founder audit 2026-12-14 23:00 EST: Group 7 Property manager (301-350) re-verification + sweep

Quality/long-term stability prioritized over speed. Audited backup `fdd8b1750` read-only
(worktree audit-2026-12-14-2300, removed after). Three pass-1 slices (A 301-325 +
PROP-1/2, B 326-350 + PROP-3/4/5, C delta/sweep) plus parent pass-2 verification
(G7R-A1 threshold: routes/propertyManager.js:41 PATCH perm business.edit_profile,
portfolioService.js:88-91 accepts approval_threshold_cents with no owner-only guard,
while owner_user_id is owner-only guarded; workService.js:82 gate compares to that
threshold). Slice reports: self-audit-2026-12-14-2300-group7-slice-{A,B,C}.md.

## Phase 1 / 1b
- Backup `fdd8b1750` (#1029 G6 sector), CI 49451229306 success exact tip; default
  `a34b75bce`; backup 9 ahead, 0 open PRs.
- Promotion PR #1030 (head `5bb4f7eb8`, CI 49459427133 success exact head, CLEAN)
  MERGED; default now `048310569`.
- Phase 1b sync PR #1031 (head `2390bf155`, CI 49460847595 attempt 1 browser
  timeout flake on tree identical to default, attempt 2 success exact head) MERGED;
  backup now `6a64e9d57`, default-ahead 0, 0 open PRs, branches/worktrees deleted.
- Latest: backup `6a64e9d57`, default `048310569`.

## Verdicts: 26 BUILT / 24 PARTIAL / 0 MISSING (Dec 12: 20/30/0)
301-325: 5/20 (317 upgraded, external-owner inbox at /my-properties).
326-350: 21/4 (partial 331 flag-only inspection, 341 no on-call rotation D-515,
345 no owner-summary share UI, 349 occupant notice manual/account-only;
327,328,347,348,350 upgraded).
Scenarios PROP-1..5 all code-verified, none live: PROP-1 completes for manager,
breaks scoped staff at duplicate step; PROP-2 happy path holds, breaks on threshold
config, approval binding, approver quote comparison; PROP-3 completes except owner
summary share + rotation; PROP-4 completes with uncheck/lost-key bypasses;
PROP-5 mostly completes, occupant notification breaks.

## Prior findings
G7 property batch PR #971 (D-2040..D-2045) landed since Dec 12. Closed firsthand:
F-A2 legacy scope, F-A3 convert notes/status, F-A4 external owner UI, F-A5 rejected
quote, F-A7 duplicate target, F-A8 unit-contact paging; B-1 emergency owner/logger,
B-2 invited assignments, B-3 vendor FK remap, B-5 invite expiry/name-only keys,
B-6 finance leaks, B-7 schedule UI, B-8 CSV injection, B-10 invoice NTE race.
Partial: F-A1, F-A6, F-A10, F-A11, F-A13. Open repeats: F-A9 (Emile), F-A12.

## New / ranked findings (auto-fixable unless noted)
1. HIGH G7R-A1 (new, F-A1 residual, S): manager cannot appoint approver but can raise
   approval_threshold_cents arbitrarily via manager PATCH route, defeating gate.
   Fix owner-only threshold changes (mirror owner_user_id guard). Do first.
2. MED G7R-A2 (S): approval not bound to property/quote/estimate; re-link, estimate
   edit, quote re-select, re-request after decline carry/overwrite approval.
3. MED repeats: vendor explicit-approved/self-approve; RequestDetail dead for
   staff/finance-denied managers; approver inbox does not render returned quotes
   (PROP-2 compare fails); quote/WO state edges; entry consent default-granted +
   uncapped instruction expiry; unit-contact key/area/count leaks; tenant/helper
   over-read (F-A12); B-4 occupant notice never fired by transfer/reassign,
   contact-only excluded; B-13/345 dead owner-summary share leg; B-9 turnover
   un-wind + lost/unit-less keys; B-12 unit_contact property-wide incidents/keys;
   B-16 reassign non-atomic, can leave manager-less.
4. LOW: dead console options, coverage invite clocks, unit move, delete-active,
   category free-text, finance in write responses, no currency in money payloads,
   B-11 SPEND counts cancelled, N-1 transfer carries approver silently, B-14/B-15/N-2.

## Sweep (delta f854239de..fdd8b1750 = sync #1028 + PR #1029)
11 commits, 39 files, +1219/-199, D-2178..D-2180. Verified closed: HD-01, RS-01
read legs, closed-sponsor refund binding, crew exceptions with business, G6R-N2/B2
payee guard, N3 dispatched accept/decline, B1 transfer leg, B3 skipped visits,
D-2178 fee cap; G6R-N1 mostly closed. New: MED C-1 N1 residue helper_id party leg
bypasses expiry/messages.* + businessMessageScopeSql lacks owner leg; MED C-2
mention previews without jobs.view_all / live-membership; LOW-MED C-3 dispatch
conflict fails open; LOW C-4/C-5/C-6. No migrations, 886 pin matches, locales
+6x5 parity in delta, growth registries byte-identical 4237 keys, no invite-only/
AI leaks, no new US/USD hardcodes. Repeats BO-B7/B11, G5R-A3, 20:00 C-2/C-3 live.
Q5/Q7/Q8/Q10 open (Emile), Q6/Q11 partial, G1-C1 + G13-N1 retry standing.
707/G15-N1/750/break closed, not re-listed.

## Routing / Phase 3
Auto-fix loop: G7R-A1 first, then A2, C-1, C-2, B-4/B-13/B-9/B-12/B-16, MED repeats,
LOW batch. Emile-only standing: F-A9 intake trust, F-A10 consent alternative,
331 checklist shape, D-515 on-call rotation, G1-C1, G13-N1 retry, Q-items,
Coolify/deploy. Phase 3: no roadmap coordinator running (expected, fix loop owns
batches), no live roadmap PR. HEALTHY.
Next run: Group 8 Restaurant owner/manager (351-400) + sweep.

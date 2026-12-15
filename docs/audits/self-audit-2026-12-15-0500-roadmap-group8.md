# Self-audit 2026-12-15 05:00 EST — Group 8 Restaurant owner/manager (351-400)

Quality/long-term stability prioritized over speed. Audited backup `6a64e9d57` read-only worktree `audit-2026-12-15-0500`; default `048310569`. Slices A/B/C alongside; parent pass-2 verified NEW-1, NEW-C1, G7R-A1 firsthand.

## Phase 1 / 1b
Backup CI green exact tip run 49462506460; default CI green 49460774003 (+CodeQL 49460774033). Trees identical (699eda49b); backup ahead 2 only by sync merge #1031, so nothing to promote (promoting would loop promote/sync on merge commits only). Default-not-in-backup 0, nothing to sync. 0 open PRs.

## Counts
**20 BUILT / 30 PARTIAL / 0 MISSING** (Dec 12: 13/37/0). A 351-375: 9/16/0. B 376-400: 11/14/0. PR #974 G8 batch (D-2046..D-2054) closed all three Dec 12 HIGHs (launch inverted, transfer decide 404, delivery fee/radius) plus menu-history, downtime, escalate-notify, substitution UI, pickup code legs.

## Scenarios (code-verified)
REST-1 FAIL step 4 (readiness does not gate go-live). REST-2 PASS with caveats (non-2-decimal currency break). REST-3 PARTIAL (cancel disposition cancels/refunds nothing; Pause ack-only; POS bypass). REST-4 FAIL steps 1+5 (no location statement, no refund approval queue, NEW-C1). REST-5 PARTIAL (alert managers only; substitution expiry cosmetic; pickup code complete).

## New findings (ranked)
1. **HIGH NEW-C1 (385, S, auto):** refund modal dollars-shaped (hint total_cents/100, FoodMerchantPage.jsx:582) but sends parseInt(amount) as amount_cents (:358,:855). Entering 5.00 refunds 5 cents. Money wrong by 100x. Fix: exponent-aware parse to minor units.
2. **HIGH NEW-1 (354/REST-1, S, auto):** launch readiness bypassed; new locations inserted `status || 'active'` (restaurantAppFlowController.js:2764), order path only checks active. Fix: default draft/pending until launch passes.
3. **HIGH repeat G7R-A1 (S, auto, first):** manager raises own approval_threshold_cents (propertyManager.js:41, portfolioService.js:88-91 no owner guard). Still live.
4. **MED NEW-2 (354, S):** readiness staff check counts only memberships rows (ownerService.js:26); solo owner can never launch.
5. **MED NEW-3 (356/358, S):** import/scheduled prices hardcode x100//100 (ownerService.js:249); JPY/KWD wrong 100x/10x.
6. **MED NEW-C2 (393, S):** POS order create (restaurantAppFlowController.js:4444) never checks emergency closure; online does (foodController.js:3912).
7. **MED NEW-C3 (REST-5, S):** substitution no_response flip cosmetic; customerRespond accepts any age, no staff notify (teamService.js:359-360,410-425).
8. **MED approved-not-built:** bell/Activity batch (PersonaActions.jsx:103-109 plain link; ActivityPage.jsx:378 limit=60, :71-72 /100 USD). Approved Dec 14, queued, effort M.
9. LOW: NEW-4 zero-location empty state; closure blocks future scheduled orders regardless of time; report sections lack empty states.

Still live prior (repeats, in slices): G7-2/3 fail-open all-store scope HIGH, G7-10, G7-R7/R8/R9, G7-6/24/25/29/33/52/53/55/58 and A-scope list; G7-R4/R5/R6 partial. R1 group3 early-refund CLOSED (#1020), do not re-list.

## Sweep / delta / queue
Delta Dec12 0acffc54b..6a64e9d57: 246 commits, 543 files, +37,825/-4,830, PRs #972-#1031. Since Dec14 23:00: zero file diff, 0 new sweep findings. Migrations 23 added/0 modified/0 deleted; 886 pin intact. Queue unchanged: Q5/Q7/Q8/Q10 open 74 days, Q6/Q11 PARTIAL.

## Phase 3
No roadmap coordinator running (expected; build complete, fix loop owns queue). Fix-loop coordinators done/blocked earlier; no live build PR, 0 open PRs. Healthy, no stall.

## Routing
Auto-fix loop: G7R-A1 first, then NEW-C1, NEW-1, NEW-2, NEW-3, NEW-C2, NEW-C3, LOWs, then still-live repeats; bell/Activity approved batch queued. Needs Emile: nothing new; standing Q5/Q7/Q8/Q10, Q6 D-1311, Q11 D-1313, Coolify/deploy values.
Next run: Group 9 Restaurant team member (401-450).

# Open build list — PR #883 completion status

Branch: `cursor/open-build-list-audit-fixes-4d01` → `old-files-claude` @ `6565625c0` (CI run [47034682684](https://github.com/oxsteed/old-file/actions/runs/47034682684) **success**)  
Evidence: commit messages, `server/__tests__/openBuildList*.test.js`, `client/scripts/navbarNavigation.test.mjs`, and source pins in `openBuildListFinalStatus.test.js`.

## Summary (163 items)

| Priority | Done | Skipped (Emile decision) | Skipped (5-locale i18n) | Not reproducible on branch¹ |
|---:|---:|---:|---:|---:|
| P0 | 1 | 1 | 0 | 0 |
| P1 | 21 | 8 | 1 | 0 |
| P2 | 72 | 3 | 9 | 1 |
| P3 | 42 | 1 | 0 | 3 |
| **All** | **136** | **13** | **10** | **4** |

¹ *Not reproducible*: finding already addressed on this branch (tests/source pins); no additional change required.

**Forbidden / out of scope:** `P3-1009`, PR #809, locale backfill outside `en` / `fr` / `es` / `ht` / `ar`.

## Skipped — Emile decisions

| ID | Reason |
|---|---|
| CREDIT-P0-1 | Closed-loop withdrawal removal — decision 6 |
| RC-1 / RC-2 / RC-3 | Kiosk cash-out policy — decision 1 |
| RC-9 | Guest Credit limits — decision 2 |
| P-3 / RC-14 | POS hold vs debit-then-adjust — decision 3 |
| C-12 | Paying-customer Didit — decision 4 |
| (lone super-admin bootstrap) | Documented break-glass — decision 5 |
| F-1 | Food cancel fee/consent — decision 7 |
| BO-1 / BO-2 | Invoice mark-paid proof / second approver — decision 8 |
| RC-7 | Cash-out UI only if cash-out kept (with RC-1) |

## Skipped — i18n (5 shipped locales only)

CREDIT-P1-2 (15 locales), C-9, N-9, H-6, F-5, R-9, D-5, RC-10, BO-9, BT-8 — **deferred**; `en`/`fr`/`es`/`ht`/`ar` updated on this branch where new strings were added.

## Ops — apply on deploy

| Migration | Purpose |
|---|---|
| `20261203021500_credit_stepup_funding_verify_action.sql` | Step-up action for R-1 funding verify |
| `20261203040000_credit_stepup_funding_instructions_action.sql` | Step-up for R-2 funding instructions |
| `20261203063000_driver_approval_two_person.sql` | D-1 / D-2 two-person driver approval |
| `20261203120000_business_api_key_hash.sql` | BO-4 API key digest storage |

No new env vars beyond existing Credit step-up / Stripe / Didit configuration.

## P0

| ID | Status |
|---|---|
| CREDIT-P0-1 | Skipped (decision) |
| R-1 | Done |

## P1 (done unless listed under skips)

All other P1 IDs (CREDIT-P1-2 five-lang scope, N-1, N-2, C-2, C-3, H-1, R-2, R-3, R-5, P-1, P-2, D-1, D-2, BT-1, BT-2, AD-P1-2, AD-P1-3…AD-P1-8): **Done** (see commits + `adminDesignP1Items.test.js`, dual-approval routes).

## P2 / P3 — not reproducible (already fixed on branch)

| ID | Evidence |
|---|---|
| F-03…F-13 (except skipped) | Existing `storageServeSafety`, `securityReviewAuthTokens`, socket and POS tests on default branch + F-10 commit |
| CREDIT-P2-1…P2-6 | `server/index.js`, `OxsteedCreditTopupPanel`, themed CSS, localized artifacts, mint audit — `openBuildListFinalStatus.test.js` |
| D-3 | Food ↔ delivery via runner tasks / `delivery_orders` plumbing (no separate product mount required) |
| D-4 | Live dispatch boards use existing socket workers; no naked stale board on audited paths |

## Representative done (P2 / P3)

Full checklist matches commit subjects on the branch (`git log origin/old-files-claude..HEAD --grep=^fix`). Highlights: N-3…N-8, N-11, N-13, N-15; C-4…C-16; H-1…H-4, H-9; F-2…F-7; R-4…R-15; RC-4…RC-8, RC-12, RC-13, RC-15; BO-3…BO-12; BT-3…BT-7; LB-1…LB-7; AD-P2-11, AD-P2-12; P-4…P-7; D-6, D-7, D-8; security F-07, F-10, F-14…F-19 covered by named tests on branch.
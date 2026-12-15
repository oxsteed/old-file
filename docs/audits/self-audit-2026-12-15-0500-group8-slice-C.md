# Self-audit 2026-12-15 05:00 EST — Group 8 slice C (delta / CI / migrations / queue / repeats / sweep)

Quality/long-term stability prioritized over speed. Read-only. Worktree
`audit-2026-12-15-0500` at backup `6a64e9d57` (clean); default `048310569`
verified firsthand after `git fetch origin`. No code edited/committed/pushed/merged.

## 1. Delta since Dec 12 11:00 audited backup `0acffc54b` → `6a64e9d57`

- **246 commits** (143 non-merge), **543 files, +37,825 / −4,830**.
- **60 PR merges, #972–#1031 contiguous**: promotion/sync pairs interleaved with
  fix batches #974 G8 restaurant, #977 restaurant-team, #980 G9 driver,
  #983 G10, #986 G11, #989 G12, #992 G13+design1, #995 G14, #998 G15+design2,
  #1001 G16 country, #1004 G17, #1007 G18, #1010 G19 legal, #1013 Admin,
  #1016 G1R3, #1019 G2R2, #1020 G3, #1023 G4, #1026 G5, #1029 G6 sector,
  ending #1030 promote + #1031 sync. 0 open PRs at check time.
- Backup is 2 commits ahead of default (the #1031 sync merge + its sync commit);
  `git rev-list --count origin/old-files-claude --not origin/backup` = **0**
  (default fully contained in backup; nothing to sync, promotion of the sync
  merge itself would be a no-op content-wise).

### Restaurant / food-ordering files changed: yes, extensively — Dec 12 G8 findings were fixed

41 changed paths match restaurant/food/kitchen/cashier/POS. Core subset
(`client/src/pages/food`, `RestaurantOpsPanel.jsx`, `foodController.js`,
`server/services/restaurantPersona`, `server/routes/restaurantPersona.js`):
15 files, +1,113/−203. The Dec 12 11:00 report's "0 closed" verdict is superseded
the same afternoon by **PR #974 `audit-fix-2026-12-12-g8-restaurant`**
(11 commits, `492a273e5`…`66befe4c3`, D-2046..D-2054), then #977
restaurant-team, G13 cashier legs (`1c94aef6a`, `96338db32` PIN retry D-2094),
design-phase touches (`099483395`, `ee4a9526d`, `bfc302ce9`).

Headline Dec 12 G8 findings, re-verified at `6a64e9d57`:

| Dec 12 finding | Status now | Evidence |
|---|---|---|
| HIGH 1 launch inverted (354/396) | **CLOSED** | `RestaurantOpsPanel.jsx:115-118` renders Launch when `!launched_at`, disabled unless `ready`, with not-ready hint |
| HIGH 2 transfer decide 404 (392) | **CLOSED** | Panel posts `transfers/:id/decision` (`RestaurantOpsPanel.jsx:524,526`) = route `server/routes/restaurantPersona.js:58` |
| HIGH 3 delivery fee $0 / radius split (376, money) | **CLOSED** | Canonical resolver `server/services/restaurantDeliveryPricing.js:31-39` (column first, JSON fallback; `delivery_radius_meters` then `service_area_radius_meters`); quote/create use it (`foodController.js:3316,4033`); writers sync both columns + JSON (`foodController.js:1600-1629,6555-6572`); migration `20261212130000_restaurant_delivery_fee_radius_unify.sql` |
| MED 4 menu history invisible (360) | **CLOSED** (spot-check) | `ownerService.js:331` history query admits `h.location_id IS NULL` rows under a location filter |
| MED 5 downtime auto-86 unreachable (391) | **CLOSED** (spot-check) | Panel holds affected-item picker state and sends `affected_item_ids` (`RestaurantOpsPanel.jsx:395,402-407`) |
| MED 7 escalate notifies nobody (378) | **CLOSED** (spot-check) | `teamService.js:332` only stamps `escalated` when another manager exists; `:343-344` notifies managers/escalatee |
| MED 6 ops read gates / guest phones; MED 8 closure disposition/guest notice/Pause bypass; LOWs 9–12 | Claimed by #974 S1/S2 commits (`492a273e5` guest closure notice + pause guard, `a58df2295` ops read gates/menu history/downtime/escalation/locale prices/dead routes); not individually re-walked in slice C — slices A/B own the item-level verdict | commit subjects + files above |

No new restaurant finding from the delta itself in this slice; remaining G8
residuals, if any, are for slices A/B to name against current lines.

## 2. CI on exact tips (gh, firsthand)

- **Backup `6a64e9d575c733bdc7ecc49dac55ad672fc45eb0`: GREEN.** CI run
  `49462506460`, completed/success, head SHA exact match, created
  2026-12-15T04:22:24Z.
- **Default `048310569bbd34de3c3328930dc4b31664eead85`: GREEN.** CI run
  `49460774003` success exact head; CodeQL run `49460774033` success exact head;
  both created 2026-12-15T04:09:36Z.
- No red/unknown CI on either line; no open PRs.

## 3. Migration hygiene (delta `0acffc54b..6a64e9d57`)

- **23 migrations added, 0 modified, 0 deleted** (`git diff --name-status --
  server/migrations/`: 23× `A`). All timestamp-prefixed
  `20261212130000`…`20261214210100` (restaurant fee/radius + late-order,
  G9 driver, G10, consultant, G11×3, G12, G13×2, learner, country allowlist,
  dispute/QA, support closure, G3 recipient, G4×3, G5×2). No applied-migration
  byte edits in the delta — the 2026-10-17 failure class is absent.
- **886 pin intact:** `server/__tests__/migrationRecovery.test.js:28-33` pins
  SHA-256 `1c476d6e…dff3c70`; `sha256sum` of
  `server/migrations/886_customer360_watchlist.sql` in the worktree matches
  exactly. 886 untouched in delta.
- No finding. (Pre-existing duplicate numeric prefixes in old migrations are
  outside this delta and long-applied; not re-listed.)

## 4. Unfinished Audit Queue — unchanged

Doc last rechecked 2026-12-14 (default `ddc9fe98d`); nothing in the
`fdd8b1750..6a64e9d57` delta touches code at all (see §6), and spot-checks at
`6a64e9d57` confirm the Dec 14 statuses:

- **Q5 backup-restore proof, Q7 staging, Q8 business-health, Q10 topology:
  OPEN, Emile's domain**, now 74 days since the 2026-10-02 audit. No code
  evidence can close these; unchanged.
- **Q6 release feed: PARTIAL, unchanged.** Only two `release_history` INSERTs:
  startup auto-record `server/services/releaseHistoryRecorder.js:34` and manual
  POST `server/controllers/reliabilityController.js:59`; neither carries image
  digest or deploy ID; no CI-event writer. D-1311 still open. Severity MED
  (acquirer evidence), fix = CI/deploy writer with digest+deploy ID, effort M.
- **Q11 accountable closure: PARTIAL, unchanged.** Legacy ticket close still
  bypasses owner/checklist/second-person (`server/services/supportTicketLifecycleService.js:57`
  `transitionTicket`, `closed` reachable `:11-13`); `docs/q11-closure-model.md`
  untouched since 2026-11-09 (last commit touching it or the Q6 files:
  `f9d62c814` 2026-12-05). D-1313 still open. Severity MED, fix = route legacy
  closes through queue-closure model or retire them, effort M.

## 5. Standing repeats

1. **HIGH, repeat, still live — G7R-A1 approval threshold (Dec 14 23:00 Group 7).**
   Manager still raises the gate that restrains them:
   `server/routes/propertyManager.js:41` PATCH needs only
   `business.edit_profile`; `server/services/propertyManager/portfolioService.js:88-91`
   accepts `approval_threshold_cents` with only a null-reject, while the
   owner-only guard (`:44-52`, applied `:127-130`) covers `owner_user_id` only;
   gate compares against that threshold at `workService.js:82`. No fix landed
   since Dec 14 23:00 (delta is merge-only, §6). Fix: owner-only threshold
   changes mirroring the approver guard + audit event. Effort S. Auto-fix first.
2. **R1 Group 3 early-refund: CLOSED** (was HIGH Dec 14 11:00; fixed same day in
   PR #1020, `16bf7d338` + pin `a5bd122ba`). Verified at tip: both confirm legs
   verify intent-to-row binding **before** any refund branch
   (`server/controllers/bookingRecipientController.js:2467-2476` sponsor,
   `:2664-2673` charge; foreign intent refused untouched), and
   `refundIntentBestEffort` (`:159-190`) refunds only the row amount and
   verifies refund id/amount/currency/intent, recording a critical
   reconciliation exception on failure. Do not re-list as open.
3. **MED, approved-not-built — bell / Activity / dashboard-card batch**
   (Emile approved Dec 14 evening). Not in code at `6a64e9d57`: bell is still a
   plain link to `/dashboard` with unread badge and no panel
   (`client/src/components/PersonaActions.jsx:103-109`); Activity still fetches
   `limit=60` with no cursor (`client/src/pages/ActivityPage.jsx:378`) and
   money still divides by 100 with USD default (`:71-72`). This is queued
   approved work, not a new finding; fix = build the approved batch, effort M.
   Severity MED because the badge still promises a surface that does not exist.

## 6. Lightweight sweep since Dec 14 23:00 (`fdd8b1750..6a64e9d57`)

- **4 commits, all merge/promote/sync, zero file diff**
  (`git diff fdd8b1750..6a64e9d57` = 0 files): #1030 promotion of `fdd8b1750`
  to default `048310569`, #1031 sync back to backup `6a64e9d57`. Parents verified:
  `6a64e9d57` = `fdd8b1750` + `2390bf155`; `048310569` = `a34b75bce` + `5bb4f7eb8`.
- Therefore **no newly landed feature code, no silent failures, and no new dead
  code in this window** — there is nothing new to sweep. Other groups' last real
  change remains G6 sector (#1029, inside `fdd8b1750`, already audited Dec 14
  20:00/23:00 cycle). CI green on both exact tips (§2) corroborates.
- Sweep findings: **0 new.** Standing repeats are §5 only.

## Routing summary

- Auto-fix loop, in order: G7R-A1 (HIGH, S) — the only live code finding in
  this slice; then the approved bell/Activity batch (MED, M, already approved,
  build not re-decide).
- Emile's domain, unchanged: Q5/Q7/Q8/Q10 (74 days), Q6 D-1311, Q11 D-1313.
- Closed since last reports, do not re-list: Dec 12 G8 HIGHs 1–3 (+ spot-checked
  MEDs 4/5/7) via PR #974; R1 early-refund via PR #1020.

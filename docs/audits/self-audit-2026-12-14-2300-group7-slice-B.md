# Co-founder audit slice B — Property manager 326-350 + PROP-3/4/5 — 2026-12-14 23:00 EST

- **Tip audited:** backup `fdd8b1750` in read-only worktree `~/workspace/.fix-worktrees/audit-2026-12-14-2300`. No code edits/commits/tests/live browser. All scenarios **code-verified** (PROP-3 catalog asks live-verified for routing/notifications landing; that leg is NOT proven here).
- **Since Dec 12 (`4d7bac3ab`):** the G7 fix batch landed (slices 1-4, `0bad5ea31`/`1c6bcc07a`/`9fbc880aa`/`40c503a9c`, reconciled `c77c42301`). Of prior B-1..B-16: **9 closed** (B-1, B-2, B-3, B-5, B-6, B-7, B-8, B-10, and B-13's schedule leg), **7 still live** (B-4, B-9, B-11, B-12, B-13 owner-summary leg, B-14, B-15, B-16 — eight counting B-13 partial).
- **Verdict 326-350: 21 BUILT / 4 PARTIAL / 0 MISSING** (Dec 12: 16/9/0). PARTIAL: 331, 341, 345, 349.

## Per-item verdicts

| # | Item | Verdict | Evidence (current tip) |
|---|---|---|---|
| 326 | Inspection calendar | BUILT | `upkeepService.js:109-132` merges schedules+compliance+move-ins, assignment/unit scoped (`access.js:47-62`); month nav `PropertyConsolePanel.jsx:1072-1105`. Overdue rows pollute every month (B-14 repeat) |
| 327 | Equipment service schedule | BUILT | Create+kind+equipment_name `upkeepService.js:27-44`, form `Panel:1480-1517`; **Done/Edit/Deactivate now wired** `Panel:1027-1061` → `completeSchedule`/`updateSchedule` `upkeepService.js:51-71`. Was PARTIAL Dec 12 |
| 328 | Seasonal task schedule | BUILT | `nextSeasonal` `upkeepService.js:19-24` now reachable via Done UI (above). Was PARTIAL |
| 329 | Recurring vendor bookings | BUILT | Hourly sweeper started `server/bootstrap/backgroundWorkers.js:258`; `sweepDueVendorSchedules` `upkeepService.js:482-505` dedupes+advances, logger fixed `:497-503`; manual book `Panel:1107` (early-book flaw B-14) |
| 330 | Missed maintenance alerts | BUILT | `alerts()` `upkeepService.js:149-166`; SLA sweep started `backgroundWorkers.js:257`. Schedule-overdue notify still manual-only (B-14) |
| 331 | Move-out inspections | PARTIAL | Step toggle only, no inspection record/checklist/note UI: `upkeepService.js:10-16,246-297`, toggles `Panel:1140-1147`. **Repeat, standing; checklist shape is Emile's call** |
| 332 | Cleaning sequence | BUILT | Order gates on check `upkeepService.js:275-277`. Uncheck bypass B-9 repeat |
| 333 | Repair coordination | BUILT | Linked requests must close `:284-287`, property-scoped links `:258-268`; link UI raw UUID `Panel:1213-1234` (B-15) |
| 334 | Key return checklist | BUILT | Gate `:279-282`; console keys carry unit `Panel:840-870`. Lost/property-wide keys bypass (B-9) |
| 335 | Move-in readiness board | BUILT | `turnoverBoard` `upkeepService.js:316-332`; close requires `ready` `:299-315`; UI `Panel:1128-1162` |
| 336 | Property cost summary | BUILT | `costs()` `upkeepService.js:342-354`, finance-gated `routes/propertyManager.js:106`; UI `Panel:1166-1181`. SPEND flaws B-11 repeat |
| 337 | Unit spending report | BUILT | `unitSpend` `:355-364`, finance-gated route `:108`, UI `Panel:1457` |
| 338 | Budget variance alert | BUILT | Daily job started `backgroundWorkers.js:259`; `budgetAlerts` `upkeepService.js:366-374` |
| 339 | Vendor invoice matching | BUILT | NTE lock, approved-vendor, amount>0, no future dates `:376-416`; duplicate 409; UI `Panel:1183-1206`. B-10 closed |
| 340 | Maintenance reserve targets | BUILT | Ledger + derived balance, withdrawal fail-closed `:440-480`; reserve routes now finance-gated `routes:111-112` (B-6 closed); UI `Panel:332-365` |
| 341 | Emergency repair routing | PARTIAL | Auto-route at intake `maintenanceRequestController.js:404` → `workService.js:491-498`, owner now paged, manual re-route re-pages, logger fixed (B-1 closed). **No on-call rotation** — everyone assigned is paged (D-515, Emile) |
| 342 | Temporary relocation note | BUILT | Request fields+UI `BusinessHubPage.jsx:3864-3869`; incident note+until `Panel:760-761`, `workService.js:518-532` |
| 343 | Follow-up inspection | BUILT | Request leg + mark-done `BusinessHubPage.jsx:3883-3884`, controller `:774-792`; incident `follow_up_on` settable `Panel:771-775` but no incident mark-done/resolve UI (B-13 residual) |
| 344 | Case evidence folder | BUILT | `caseFolder` `workService.js:589-608`; UI `Panel:776-812`. Cross-property link flaw B-12 repeat |
| 345 | Owner incident summary | PARTIAL | Server `shareWithOwner`/`ownerIncidents` `workService.js:565-578` + owner read UI `Panel:1409-1445`, but **still no UI sets `owner_summary` or calls `/incidents/:id/share`** (client grep: only render `Panel:1439`). Repeat of Dec 12 |
| 346 | Portfolio handover export | BUILT | `portfolioExport`/`handoverExport` `portfolioService.js:426-449,565-601`; download UI `Panel:96-165`; CSV via shared formula-neutralizing helper `server/utils/csv.js` (B-8 closed); finance-gated `routes:124-133` |
| 347 | Property reassignment | BUILT | `reassign` `portfolioService.js:451-463` now ends invited managers too; `transferProperty` `:473-563` one transaction, both-businesses-owner, confirm+note. Residual non-atomic reassign B-16. Was PARTIAL |
| 348 | Vendor contact handoff | BUILT | Contacts copied deduped, status+insurance preserved, **vendor FKs remapped** old→new across schedules/WOs/quotes/invoices `:506-551` (B-3 closed). Was PARTIAL |
| 349 | Occupant notification update | PARTIAL | Manual button only `Panel:917`, account-holding requesters only `portfolioService.js:465-473`; transfer/reassign never trigger it; contact-only occupants excluded (B-4 repeat) |
| 350 | Property access revocation | BUILT | Ends active+invited, pending member invite expires, keys matched by holder id **and name**, listed+rendered `:603-627`, `Panel:950-960` (B-5 closed). Was PARTIAL |

## Scenario walks (code-verified)

### PROP-3 Emergency repair (341-345) — completes except owner summary + rotation
1. Emergency intake auto-routes: `maintenanceRequestController.js:404` fire-and-forget, never throws `workService.js:491-498` ✓ (B-1 closed: system actor, owner included `:477-483`, manual key distinct `:482`, logger `../../utils/logger`).
2. Routing: pages assigned manager/coverage/building_staff + owner. No on-call rotation (D-515) — partial.
3. On-call + owner notified: code path now includes owner ✓; live landing not proven here.
4. **Owner incident summary shared: BREAKS** — no manager UI to write/share it (345). Owner list works only if seeded via API.
5. Follow-up inspection: request leg complete; incident follow-up settable, no mark-done UI. Partial.

### PROP-4 Unit turnover (331-335) — completes, with bypasses (repeat)
Order gates enforced on check (`upkeepService.js:275-287`), keys gate engages for console unit keys, close requires `ready`. Breaking steps unchanged: unchecking a prerequisite after dependents are done leaves out-of-order state (B-9); lost/unit-less keys never block; step 1 (331) produces no evidence.

### PROP-5 Transfer to new manager (346-350) — mostly completes; occupant notice breaks
1. Transfer transaction moves property/units/requests/schedules/keys/incidents/turnovers/orders/quotes/invoices/areas/entry/compliance + converted jobs re-pointed `:525-551` ✓. Invited assignments now end + invites expire `:552-555` (B-2 closed); vendor FKs remapped (B-3 closed).
2. Vendor handoff ✓ (348). Note handover-export vendor list (`:441-444`) still only unions WO+schedule vendors, so a quote/invoice-only vendor is absent from the export though transfer carries it.
3. **Occupants notified: BREAKS** — not automatic, account-only (B-4).
4. Old manager access revoked ✓ incl. invited (350); keys to recover listed on revoke, but transfer receipt/UI still never lists out-keys or former managers.

## Prior findings re-verified

| Finding | Verdict |
|---|---|
| B-1 emergency excludes owner / deduped re-route / broken logger | **CLOSED** `workService.js:477-498,10`; `upkeepService.js:4,497` |
| B-2 invited assignments survive transfer/reassign | **CLOSED** `portfolioService.js:451-463,552-555`; `access.js:38-42,51-62` business-bound |
| B-3 vendor FKs not remapped / insurance dropped | **CLOSED** `portfolioService.js:506-551` |
| B-4 occupant notice manual/account-only/not fired | **STILL LIVE** `portfolioService.js:465-473` |
| B-5 revoke/transfer/archive leave invites; name-only keys missed | **CLOSED** `expireInvitesForEnded` `:25-45`, used archive/transfer/revoke; name match `:617-622` |
| B-6 finance leak around gate | **CLOSED** reserve/export/handover finance-gated `routes:111-112,124-133`; portfolio/profile strip `:18-21,80,190-192` |
| B-7 no schedule Done/Edit UI; sweeper logger | **CLOSED** `Panel:1027-1061`; logger fixed |
| B-8 CSV formula injection | **CLOSED** shared `server/utils/csv.js` via `portfolioService.js:565-567` |
| B-9 turnover un-wind; lost/unit-less keys | **STILL LIVE** `upkeepService.js:275-297` (no dependent check on uncheck; keys `unit_id=unit AND status='out'` only) |
| B-10 invoice NTE race / money-write gaps | **CLOSED** WO row lock + approved vendor + amount/date guards `:376-416`; `closeWorkOrder` finance/completed-only/atomic `workService.js:282-301` |
| B-11 SPEND counts money that never moved | **STILL LIVE** `upkeepService.js:334-341`: request `actual_cost` any status; matched invoice counts after WO cancellation; YTD no upper bound (future-invoice leg closed by B-10 date guard) |
| B-12 unit_contact / cross-property scoping | **STILL LIVE** incidents/keys property-wide `workService.js:426-475,512-532`; `createIncident` unit/request not property-validated `:520-526`; assignee any user `:506-511`; `caseFolder` bundles linked request `:589-608` |
| B-13 dead server legs | **PARTIAL** schedule leg closed; owner summary/share + incident follow-up-done/status still no client |
| B-14 calendar/alerts honesty | **STILL LIVE** overdue in every month `upkeepService.js:131`; no overdue-schedule job (manual Notify `Panel:1125`); `bookOccurrence` no due check `:73-92` |
| B-15 raw-ID inputs | **STILL LIVE** transfer business ID `Panel:945` (no name confirm), repair-link request ID `:1229`, incident assignee UUID `:758`, invoice WO UUID `:1246` |
| B-16 reassign non-atomic / can end all managers | **STILL LIVE** `portfolioService.js:451-463`: assign-then-end, no transaction; `already_assigned` (target holds another role) swallowed, prev managers still ended → no manager |

## Findings ranked (all repeats except N-1/N-2; auto-fixable unless noted)

**MED B-4 (repeat, small)** — Occupant notification manual, account-only, never fired by transfer/reassign. Fix: fire from both, deliver via `deliverOccupantNotice` to stored contacts, name new contact. Copy may want Emile's eye; mechanism auto-fixable.

**MED B-13/345 (repeat, small)** — No UI to write/share owner incident summary; incident follow-up-done/resolve also dead. PROP-3 step 4 breaks. Fix: summary textarea + Share button in IncidentsSection; follow-up done/resolve buttons.

**MED B-9 (repeat, small)** — Turnover order un-windable; keys gate ignores lost + property-wide keys. Fix: refuse unchecking step with done dependents (or cascade); count lost/property-wide out keys or require lost-key acknowledgement.

**MED B-12 (repeat, small)** — unit_contact reads/acts property-wide on incidents/keys; incident unit/request/assignee unvalidated; case folder cross-property. Fix: unit-scope like D-1843; validate unit/request belong to property; assignee assigned/member.

**MED B-16 (repeat, small)** — Reassign non-atomic, can leave property manager-less. Fix: one transaction; existing non-manager assignment = role upgrade or 409 before ending anyone.

**LOW-MED B-11 (repeat, small)** — SPEND counts cancelled/rejected request actual_cost and post-cancellation matched invoices; YTD unbounded above. Fix: status-filter both legs, bound YTD to month end.

**LOW-MED N-1 (new, small)** — Transfer carries `properties.owner_user_id` (the spend approver) into the target business unchanged (`portfolioService.js:525` updates only `business_id`); a third-party approver from the source business keeps approving spend and receiving shared incident summaries (`workService.js:565-578`) after the move, with no surface naming them. Fix: clear or explicitly confirm approver carry-over in transfer; surface in receipt. (Same-owner-both-businesses limits blast radius, hence LOW-MED.)

**LOW B-14 (repeat, small)** — Calendar overdue pollution, no overdue-schedule sweep, early booking allowed. Fix as Dec 12.

**LOW B-15 (repeat, small)** — Raw-ID inputs (transfer/repair-link/assignee/invoice-WO). Fix: pickers; transfer shows target business name + confirm.

**LOW N-2 (new, small)** — Handover export vendor list omits quote/invoice-only vendors (`portfolioService.js:441-444` vs transfer's wider union `:501-505`); export and transfer disagree on who the vendors are. Fix: reuse transfer union. Also global: slice has no per-property currency anywhere; all money is bare cents rendered without currency code (`Panel:25-29`) — portfolio totals silently assume one currency (page-honesty/global-first; medium if multi-currency properties are expected, Emile/product shape).

## Clean / held up
Impersonation: every propertyManager write `memberW/adminW` (rejectImpersonated first). Transfer ownership fails closed (both businesses). Reserve withdrawal fail-closed under lock. Budget/SLA/vendor jobs actually started at boot. Finance gates now consistent across costs/unit-spend/reserve/export/handover/quotes/WOs. Invite-only/orderable/AI surfaces: none in slice; vendor pickers only offer approved+insured vendors the server accepts (`Panel:31-34`, orderable-only ✓). No AI surface in slice.

## Needs Emile
- 331 checklist/record shape (standing): flag enough, or deposit-dispute evidence record?
- D-515 on-call rotation model (341): who is paged at 2am. B-1 mechanism no longer needs him.
- N-2 currency shape only if multi-currency properties are in scope.
- Nothing else: B-4/B-9/B-11/B-12/B-13/B-14/B-15/B-16/N-1/N-2 auto-fixable inside loop boundaries (no new money movement; B-11 fail-closed tightening).

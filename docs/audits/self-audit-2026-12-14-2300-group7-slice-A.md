# Self-audit 2026-12-14 23:00 — Group 7 slice A (Property manager 301-325, PROP-1/PROP-2)

- Tip: backup `fdd8b1750`, worktree `~/workspace/.fix-worktrees/audit-2026-12-14-2300`, read-only, code-verified only (no live browser, no tests run).
- Since Dec 12 slice A (`4d7bac3ab`, 4 BUILT / 21 PARTIAL): the G7 property fix batch landed, PR #971 (`0acffc54b`, slices `0bad5ea31`/`1c6bcc07a`/`9fbc880aa`/`40c503a9c`, decisions D-2040..D-2045). Most Dec-12 mechanisms are genuinely closed in code (verified below, not from receipts). The strict BUILT rule (backend + reachable UI + correct permission) still leaves most items PARTIAL on narrower residuals, plus one HIGH the batch missed: the manager who cannot appoint the approver can still raise the threshold itself.
- Checks applied where relevant: money fails closed, permissions, invite-only unseen (no invite-only surface in scope; `/my-properties` is user-scoped and empty for non-owners, `PropertyConsolePanel.jsx:84-91`), orderable-only (dead console options), AI-hidden (no AI surface in scope), page-honesty, global-first (money now renders plain amount, no hardcoded USD, panel `:22-32`; no currency code in payloads yet).

## Counts (301-325): 5 BUILT / 20 PARTIAL / 0 MISSING

BUILT: 304, 310, 313, 315, 317 (317 upgraded: external-owner inbox now reachable at `/my-properties`).

## Prior findings closure (Dec 12 F-A1..F-A13, firsthand)

| Finding | Status | Evidence |
|---|---|---|
| F-A1 approval fail-open trio | PARTIAL | Owner-only `owner_user_id` (`portfolioService.js:44-52,98,127-130`), null threshold rejected (`:88-91`), no-property issue/convert/approval refuse (`workService.js:72,237`; `maintenanceRequestController.js:979`), declined refuses before self-approve (`workService.js:240`). Residual: manager raises threshold itself (G7R-A1, HIGH). |
| F-A2 legacy scope | CLOSED | `legacyScope`/`scopeAllowsRequest` (`maintenanceRequestController.js:39-67`) applied list `:425`, properties `:560`, get `:634-641`, update `:687-693` incl. re-link target `:758-761`, convert `:959-960`. |
| F-A3 convert access_notes/status | CLOSED | Closed/no-property/duplicate/declined/pending/estimate guards (`:964-1015`); public description strips access notes/permission/times (`:1030-1037`). Residual: estimate is self-declared and editable after approval (G7R-A2). |
| F-A4 external owner UI | CLOSED | `/my-properties` route (`App.jsx:768`), `PropertyOwnerHome` (panel `:84-91`), notifications link there (`workService.js:92`). Residual: inbox UI does not render the quotes the API returns (G7R-A6). |
| F-A5 rejected quote resurrection | CLOSED | `selectQuote` refuses rejected/closed/duplicate/open-WO (`workService.js:205-213`); panel hides Select on rejected (panel `:654`). |
| F-A6 finance reads | PARTIAL | Portfolio/profile strip (`portfolioService.js:20-21,71-72,178`), quotes/WO finance-gated, vendors admin-only (`routes/propertyManager.js:56-64`). Residual: create/update property return full row incl. finance to finance-denied manager; opening reserve balance settable without finance (`portfolioService.js:96-119,133-135`). |
| F-A7 duplicate target/WO | CLOSED | Same property/unit, open primary, unit-scoped candidates (`workService.js:20-60`); WO refuses duplicates (`:235`). |
| F-A8 unit-contact paging | CLOSED | Scope in SQL before LIMIT/OFFSET and in count (`portfolioService.js:150-162`). |
| F-A9 intake trust | OPEN, Emile | Unchanged (see 311). |
| F-A10 staff-recorded consent | PARTIAL | Manager/admin only server-side (`workService.js:349`). Residual: console form defaults consent to `granted` and always sends it, so a manager saving windows mints consent, and staff saving windows 403s (panel `:598,626-633`). |
| F-A11 dead console options | PARTIAL | Vendor pickers filtered (panel `:34-37`), USD label gone. Residual: create-property form still ungated for staff (panel `:175-181`), export/reserve buttons shown to finance-denied managers, blank entry times still clear occupant selection, single-window UI. |
| F-A12 tenant/helper over-read | OPEN (repeat) | `forTenant` strips only `owner_notes` (`maintenanceRequestController.js:212-215`); `listAssignedRequests` returns `r.*` (`:1203-1225`). |
| F-A13 coverage/invite clocks | PARTIAL | Invited assignments end on archive with invite expiry (`portfolioService.js:187-196,26-42`). Residual: invited coverage truncated to invite expiry, existing-member invited coverage unbounded, reinstate revives expired rows. |

## Per-item verdicts

| # | Item | Verdict | Evidence / defect |
|---|---|---|---|
| 301 | Portfolio dashboard | PARTIAL | Counts/totals + finance strip (`portfolioService.js:54-73`). Create form renders for non-managers who 403 (panel `:175-181`); export buttons render for finance-denied managers who 403 (panel `:158-166`, route finance-gated); unit-contact rows carry property-wide open/urgent/pending counts (`portfolioService.js:60-63`). |
| 302 | Property profile | PARTIAL | PATCH/archive/restore/delete (`routes/propertyManager.js:36-41`). `owner_user_id` still API-only (no panel field); manager can raise `approval_threshold_cents` (G7R-A1); create/update return finance fields unstripped; empty fields omitted on save so values cannot be cleared (panel saveProfile). |
| 303 | Unit directory | PARTIAL | Add form panel UnitsSection. No unit edit/remove; `addUnit` with `unit_id` silently moves a unit from another property (`portfolioService.js:232-236`); unit contact phone/email/access_summary returned to all assigned staff (`:147`). |
| 304 | Common area directory | BUILT | Table + add/archive (`portfolioService.js:251-261`, panel AreasSection). Access-notes visibility to unit contacts counted under 309. |
| 305 | Archived property history | PARTIAL | `?archived=1` + history paging; invited assignments now end on archive (`:187-196`). Hard delete still offered on active properties and cascades keys/schedules/incidents (`:222-230`, panel `:199-203`); reinstate revives rows whose `ends_at` already passed (`:207-214`). |
| 306 | Property manager invite | PARTIAL | Invite mint + accept/decline works. Ending an assignment can still expire a pre-existing unrelated pending team invite when no other assignment depends on it (`:26-42`); invite-path dup check for existing members misses `invited` rows (`:331-335` checks `active` only). |
| 307 | Building staff permissions | PARTIAL | Console + legacy now assignment-scoped (F-A2 closed). Roles still undifferentiated on keys/entry/duplicates reads; staff RequestDetail dead (G7R-A5). |
| 308 | Temporary property coverage | PARTIAL | `ends_at` required on direct assign, expiry enforced (`access.js:8`). Invited coverage truncated to 14-day invite expiry (`portfolioService.js:355`); invited coverage for an existing member gets no `ends_at`, i.e. permanent (`:336-341` vs `:293`). |
| 309 | Unit-only service contact | PARTIAL | Requests/history/duplicates now unit-scoped. Still leaks: all keys + holders (`workService.js:433-440`), common-area access notes (profile `:148`), other assignments' contact details (`portfolioService.js:149,180` filter only unit_contact rows), `mine`/portfolio open counts property-wide (`:388-395`); staff UI read-only list, no request surface (`TeamMemberWork.jsx:237-267`). |
| 310 | Property access review | BUILT | Incl. invited rows + flags + keep/end (`portfolioService.js:375-386`). Minor: `member_inactive` ignores `access_valid_until/expires_at`; flagged count excludes invited. |
| 311 | Occupant request intake | PARTIAL | Public intake + picker + unit resolution (`maintenanceRequestController.js:287-415`). No residency verification (F-A9, Emile): any signed-in user files against any listed business/property/unit, spoofs contact, `intake_channel:'internal'`, `billable_party:'tenant'` (`:304-306`); `property_id` optional, label may contradict it; public endpoint lists all property addresses unauthenticated (`:253-259`). |
| 312 | Issue categorization | PARTIAL | UI picker constrained to supported categories, server accepts any free-text category (`:302`) and ignores `supported_issue_categories` on write. |
| 313 | Photo intake | BUILT | Max 5 images, private refs, published copies only on convert (`:336-348`, convert photo copy). |
| 314 | Duplicate request linking | PARTIAL | Candidates/link/unlink + guards now correct server-side (`workService.js:20-60`). Staff/finance-denied managers cannot reach it: RequestDetail returns quotes error before rendering duplicates/entry (panel `:602`). |
| 315 | Urgency triage | BUILT | Triage order (`maintenanceRequestController.js:470-485`), emergency auto-route at intake paging owner+staff (`:412`, `workService.js:474-498`). Urgency occupant-declared (F-A9). |
| 316 | Spending approval thresholds | PARTIAL | $0 default, enforced issue/convert, null rejected. Manager can raise threshold arbitrarily (G7R-A1); approval not bound to property/quote/estimate (G7R-A2). |
| 317 | Owner approval inbox | BUILT | Inbox/decide/trail (`workService.js:94-133`), reachable external owner at `/my-properties`, notifications link there. Quotes not rendered in inbox UI counted under 318. |
| 318 | Multi-quote comparison | PARTIAL | Quotes + lowest/needs-approval (`workService.js:182-191`), rejected re-select closed. Owner inbox API returns quotes (`:96`) but UI table never renders them (panel `:1354-1375`), so PROP-2 compare step fails for the approver; `addQuote` has no closed/duplicate/archived check (`:176-181`); $0 quotes allowed. |
| 319 | Approved vendor directory | PARTIAL | Pending-by-default, admin-only list. Create still accepts explicit `status:'approved'` (`workService.js:142,151-157`), same manager creates and approves, expired-insurance vendor can be approved via update (`:158-164`; usable check only at quote/WO). |
| 320 | Work order issuance | PARTIAL | Approved-vendor + NTE + approval + numbering (`:228-282`). Pending (unselected) quote issuable (`:248-252` only rejected refused); NTE may exceed quote amount unbounded below approval; archived-property requests issuable (no status check on property); second WO issuable after first completes (only issued-conflict stops it); `addQuote` state guards missing. |
| 321 | Entry consent record | PARTIAL | Manager-only recording (`:349`), expiry derivation. Console defaults consent `granted` and always sends it (panel `:598,628`); `consent_given_by` optional/free-text; intake `permission_to_enter` checkbox still stands alone with no window (`maintenanceRequestController.js:382`). |
| 322 | Occupant notification | PARTIAL | Status/note/entry notices with email/SMS fallback. Intake always sets `requester_id` to filer, so notices go to filer even when contact fields name someone else (`:376`); entry notify manual, no consent/future-window check (`workService.js:373-382`). |
| 323 | Access window selection | PARTIAL | Occupant picker + explicit consent checkbox (`MaintenanceRequestPage.jsx:66-128`). Console one window vs server six; past windows selectable both sides (`windowsOf` checks end>start only, `workService.js:308-312`); blank times send `offered_windows:[]` and clear occupant selection silently (panel `:624-633`, server `:360-362`); account-less occupants cannot select. |
| 324 | Key handover tracking | PARTIAL | Check-out/return/lost + history + unit/due UI. Unit contact sees/acts on every key (`workService.js:433-470`); `holder_user_id` any user; key-event `request_id` unvalidated; lost key can be returned and re-checked-out, no found distinction; add-key form renders for staff who 403 (panel KeysSection, route admin). |
| 325 | Visit instruction expiry | PARTIAL | Defaults to window end, read hides expired. Explicit `instructions_expire_at` uncapped to selected window (`:351-358`; cap only in selectWindow), and any assigned staff incl. unit contact can extend it without consent; instructions cannot be cleared (empty coalesces to old). |

## PROP-1 walk (311-315) — code-verified

1. Occupant submits picker/category/photos: works; unit exact-match resolution, ambiguous/unmatched null (`maintenanceRequestController.js:356-370`). Soft breaks: property optional, label may contradict, no residency check, category free-text (F-A9).
2. Duplicate linking offered: manager with finance read yes; building_staff/unit_contact/finance-denied manager no, RequestDetail dies on quotes fetch first (panel `:602`). Candidates now unit-scoped.
3. Urgency triage: works, emergencies first, auto-route pages staff+owner.
4. Manager picks up: works; legacy surface now assignment-scoped, unassigned employee 404s.

Verdict: completes for manager; breaks for scoped staff at step 2 (repeat).

## PROP-2 walk (316-320) — code-verified

1. Open approval inbox: business owner and external owner both reach it (`/my-properties`).
2. Compare quotes: manager yes in RequestDetail; approver no, inbox UI does not render returned quotes.
3. Approve/decline: works, audit-trailed, self-appointment closed. But manager can raise threshold first (G7R-A1), re-request after decline/approval/completion with no state guard (`workService.js:69-92`, only pending blocked; a within-threshold re-request overwrites a decline), and approval carries across property re-link/estimate edits (G7R-A2).
4. Issue work order: over-threshold blocked for non-owner, declined/pending/no-property/duplicate/closed refuse, rejected quote refused. Breaks: threshold raised by manager, pending quote issuable, NTE above quote, archived property, repeat WO after completion.

Verdict: happy path holds; threshold config and approval binding are the weak legs.

## New / still-live findings, ranked

### HIGH

**G7R-A1 (S, auto-fixable, F-A1 residual). Manager can raise the approval threshold.** `updateProperty`/`createProperty` accept `approval_threshold_cents` from any manager with `business.edit_profile` (`portfolioService.js:88-91`, route `propertyManager.js:38`); only `owner_user_id` got the owner-only guard. A manager sets threshold to max (1e10 cents) and issues/converts any spend with no owner approval, defeating D-2040. Fix: threshold changes owner-only like approver (or owner confirmation), audit event on change. Effort S.

### MEDIUM

**G7R-A2 (S, auto-fixable). Approval is not bound to property, quote, or estimate.** Approval fields live on the request; legacy update can re-link property/unit and edit `estimated_cost` without resetting approval (`maintenanceRequestController.js:743-800`), `selectQuote` can change vendor/amount after approval (`workService.js:214-215`), and `requestApproval` re-runs after decline/approval/completion (`:69-92`). An approval granted by property A's owner can fund spend on property B, or a decline can be overwritten by a within-threshold re-request then spent up to threshold. Fix: reset approval on property/estimate/quote change; refuse approval requests on closed requests; require amount tied to selected quote/estimate. Effort S.

**G7R-A3 (M, needs Emile, repeat F-A9). Intake trust model.** No residency proof, self-declared emergency pages staff+owner, spoofed contact/channel/bill-to, public property address list. Product call: residency code / invite link / rate limit / emergency confirmation. Effort M.

**G7R-A4 (S, auto-fixable, repeat 319). Vendor approval still self-service.** Explicit `status:'approved'` on create, same manager approves, expired insurance approvable (`workService.js:142,151-164`). Fix: ignore status on create (always pending), refuse approve with expired insurance. Effort S.

**G7R-A5 (M, auto-fixable, repeat F-A11/G6-R7). RequestDetail dead for staff and finance-denied managers.** Whole detail (duplicates, entry, notify) gated on finance-gated quotes fetch (panel `:589-602`; routes `:56`). Fix: render duplicates/entry independently; quotes section alone finance-gated/hidden. Effort M.

**G7R-A6 (S, auto-fixable). Approver cannot compare quotes.** Inbox API returns quotes, UI omits them (panel `:1354-1375`). Fix: render quote rows (vendor, amount, status, lowest) in inbox. Effort S.

**G7R-A7 (S, auto-fixable, repeat 320/318). Quote/WO state edges.** `addQuote` on closed/duplicate/archived; pending quote issuable; NTE above quote; archived property issuable; second WO after completion. Fix: state guards in addQuote/issue, require selected quote when quote_id given, cap NTE at quote or require approval for excess, refuse archived, one open/completed WO per request unless reopened. Effort S.

**G7R-A8 (S, auto-fixable, repeat F-A10/325). Entry consent/expiry UI+server edges.** Form defaults/sends `granted`; blank windows clear selection; explicit instruction expiry uncapped and extendable by unit contact; past windows accepted. Fix: consent field opt-in (no default), omit offered_windows when blank, cap expiry at selected/latest window, refuse past windows. Effort S.

**G7R-A9 (S, auto-fixable, repeat 309). Unit-contact residual leaks.** Keys/holders, common-area access notes, assignment contacts, property-wide counts. Fix: unit-scope keys/areas/counts, strip assignment contacts for non-admins. Effort S.

**G7R-A10 (S, auto-fixable, repeat F-A12). Tenant/helper over-read.** `forTenant` strips only owner_notes (costs, approval, vendor, billable, event metadata visible); assigned list returns `r.*` incl. owner_notes/access_notes. Fix: allowlist per audience. Effort S.

### LOW

**G7R-A11 (S, auto-fixable, repeat F-A11/F-A13/303/305/308).** Create-property/add-key forms and export/reserve buttons render for callers who 403; coverage invite clocks; unit move across properties; delete on active property; reinstate expired rows; category free-text; finance fields in create/update responses; opening reserve balance without finance; money payloads carry no currency code (plain amount is honest, global-first incomplete). Fix: gate by can_manage/finance flags from API, explicit ends_at on every coverage path, refuse unit move/delete-active, server category allowlist, strip finance in write responses, pass currency code. Effort S.

## Open decisions for Emile

1. F-A9/G7R-A3 intake trust model (residency verification / rate limits / emergency paging). Standing, unchanged.
2. F-A10 consent: manager-only recording is now the flippable default (D-2043); occupant confirmation link remains the alternative if he wants it. Standing.
3. On-call D-515: not in 301-325 scope, not re-listed as a finding; no change observed in this slice.

Everything else above is auto-fixable inside existing boundaries; money paths fail closed in the proposed fixes, no new money movement. Closed items G15-N1/750/break/707 not re-listed.

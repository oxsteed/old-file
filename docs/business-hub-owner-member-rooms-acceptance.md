# Business Hub Owner Console and My Work: scoped UI acceptance phase

Frozen source base: `9379fd339737327af6db487dbfb39dbb83eb26bb`.
UI-only g56 components, new isolated browser fixture. Not a backend
permission, financial, provider or route-launch change; no real data/actions,
global navbar/footer or other-sector changes.

## Mounted architecture and treatment

Owner Console keeps its nine actual children: Launch, Oversight, Policies,
Finance, Expansion, Reports, Property Console, Team Work and Continuity.
My Work keeps responsibilities, inbox, job details, board, open visit queue,
day, crew roster, assigned properties for non-managers and TeamMemberSchedule
(coverage, swaps, handovers, delegation, feedback, leave). No duplicate
navigation or artificial standalone pages, no hidden room enabled. The same
PropertyConsolePanel continues to serve the existing host; shared CSS and
read state enhancements are scoped to these Hub workspace wrappers.

- One contextual room title, harmonious panel/type/card/form treatment,
  outline/primary action styles (brand orange focus and contrast-accessible
  shaded button fill), RTL logical spacing, responsive wrap/scroll and
  44px buttons/fields/checkbox-label targets. Dark uses existing theme
  variables. Domain action IDs and current callbacks preserved.
- Existing optional no-access panels that were silent keep that behavior;
  formerly visible denials remain visible. Independent pending/error/retry
  states are no longer silent, and genuinely empty open-visit queue is
  distinguished from pending/error. No fabricated successful list. A panel
  render boundary prevents one malformed response from blanking other
  usable panels; board explicitly validates its required collection shape
  before rendering, with exact read retry. Other domain-specific DTO shapes
  have not been individually revalidated here.
- The existing selected business/role/access projection resets these scoped
  panels and open edit/detail state (including auth epoch); scoped URL read
  state rejects old-filter/tenant responses. Failed or stale component
  actions cannot return a success to a departed scope. Same-URL refresh
  retains current data until its read resolves or fails; unrelated existing
  hook consumers retain their legacy behavior. Actual server gates/payloads,
  scope selectors, statuses and money calculations remain untouched.
- WorkJobDetail uses the established BusinessWorkspaceDialog: actual open
  from board/inbox, always closeable from loading/error, exact retry, focus
  restoration, Escape and visible viewport sizing. The original close
  controls/IDs remain; completion/checklist/progress/material actions with
  unproven prerequisite read cannot proceed through the visible control,
  existing server permission contracts remain authority. Dedicated note
  excerpt fallback is retained with explicit failed read indicator.

## Actual proof executed

`client/scripts/businessHubOwnerMemberRooms.browser-check.cjs` bundles real
OwnerConsole/MyWork components with lightweight esbuild, serves a loopback
fixture only, mocks API/auth/booking dependencies and disallows external
origins. Fake owner selected business, launch 503 then exact retry/ready
empty, genuine nine mounted groups with independent denied reads. Fake
member inbox 503 and retry, opens handoff error as shared dialog, Escape
restores actual trigger focus; scope switch to another business with delayed
read hides earlier inbox note; real malformed board shape produces error
and retry without blanking inbox; switching a current access projection
remounts current data. 320px Arabic RTL/dark, mobile dialog, no viewport
overflow, all visible buttons measured at least 44px in fixture and no
unexpected mutation or page error. Desktop 1280. **1/1 dedicated mounted
browser scenario passed** (multiple assertions). No full application build
was requested for this isolated phase; root integrates and runs its own
release checks. Source compilation occurs as part of fixture bundling.

## Remaining acceptance boundaries

This is a meaningful shared UI/read/dialog quality pass, not proof of every
owner or member subworkflow and permission/financial state. Nine owner
groups mounted with representative failure/denial only; actual successful
policies/finance/expansion/reports/continuity/dispatch/property workflows,
detailed property forms, confirmations, lists/filters and representative
synthetic writes require separate journey fixtures. The member board and
inbox, job loading/error dialog and selected-scope/RTL behavior were tested,
not successful full completion, checklist, notes, handover, delegated work,
swaps, shift scheduling, role/access requests or leave. Other g56 restaurant
and standalone owner property screens remain separate regression coverage.
No new claims about field precision, payment/settlement or account/security
logic. Prior Hub invoice/Credit and other sector tests remain regression
baseline, not repeated here. Preserve non-runtime clones and launch-hidden
rooms pending separate decision.

## Follow-up: successful reads and previews in the actual mounted panels

Base `05b9971759a7797e7efbcad0824715d351e22613`. No change to API URLs,
parameters, calculations, decision/grant rules, actions, launch or app shell.

The owner Oversight heatmap keeps actual hours in a fixed chronological
16-hour grid with a focusable local scroll region and accessible labels
containing hour/booked/staffed counts (no invented cells/data). Its range
selector remains visible through scoped pending/error and retries the exact
selected range. The Repeat Customers and report tables keep native
semantics, col headers and actual values, with keyboard-accessible named
local scroll rather than whole-page overflow. Selects and completion summary
have explicit accessible names. OwnerTeamWork dispatch preview identifies
expanded/collapsed selection, shows pending/error or actual-empty candidate
list, and resets an unsent document draft when switching to another
appointment so a prior draft can't be mistaken for the current selection.
No crew/document submission or owner policy action performed.
My Work day date input remains mounted during selected-day loading/failure
and retains selected date for exact retry; old dates do not display in
current scope; separate end-of-shift read states and legitimate empty roster
are explicit. Existing no-access optional hiding retained.

The same real mounted loopback browser fixture now performs ordinary
successful owner reads: open assignment list, heatmap range change/failure/
retry, repeat customer native table, quote acceptance period change,
utilization/quality/cost/recurring report data, team dispatch open/candidate
switch/draft reset and team work report. Actual My Work success reads:
inbox/board, date-selected day and failed date retry without losing date,
crew roster, coverage, acknowledged handover and feedback. Full actual job
detail opens from board and reads synthetic handoff/checklist/progress/note/
document/completion preview, with explicit read-only completion state,
materials fixture, and safe Escape close. Test exercises both 1280 and 320
RTL/dark including owner data tables and member detail; no page overflow,
no unexpected writes, no unexpected page errors. Earlier denied/malformed/
tenant switch/error dialog tests remain in this same scenario.

**Final focused result: 1/1 expanded mounted browser scenario passed
(multiple actual UI assertions).** No full build, backend, owner policy edits,
financial/provider actions or real user data. Domain success inventory is now
stronger but still not exhaustive: owner policy/grant decisions, finance
mutations, expansion/location/continuity/property successful detail CRUD,
crew/assignment/approval/dispatch writes, member actual checklist/status/
progress/material writes, schedule swap/delegation/leave actions, all
specialized workflows and additional independent grant/read combinations
remain distinct future journey checks. Preserve prior tested constraints
rather than interpreting mock successes as production acceptance.

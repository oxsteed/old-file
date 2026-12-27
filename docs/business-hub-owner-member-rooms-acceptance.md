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

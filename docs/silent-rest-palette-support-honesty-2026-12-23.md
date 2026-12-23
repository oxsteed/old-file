# Restaurant, palette, support silent reads fail named (2026-12-23)

Long-term system: shared `SectionLoadError` plus the async honest-state gate
(`client/scripts/asyncHonestState.test.mjs`), extending the prior batches.
Quality and long-term stability prioritized over speed. Default ON. No deploy,
Coolify, legal, or live-money change.

## Deletions

Silent secondary-read catches in the owned slice (restaurant panels,
`BusinessSwitcher`, command palette, support surfaces), same scan before and
after (`.catch(() => {})`, `.catch(() => [])`, `.catch(() => null)`,
`.catch(() => setX([]))`, and catch blocks wiping a list to `[]`):

- Owned slice: 35 before, 0 after.
- Whole `client/src` under the narrower empty/null/list/object catch scan:
  174 before, 151 after. The remainder is outside this slice.

Deleted behaviors: failed reads rendering as empty lists, false zeros,
no-agents, no-saved-replies, no-articles, no-prior-tickets, or a blank
switcher; raw server English in restaurant/support toasts and banners
(shared food `apiErrorMessage` and local helpers now return translated
fallbacks only, coded fields still branch); blind submits, toggles, external
sends, reassignments, and follow-ups while required state is unknown.

## Decisions

- D-3150: Restaurant panels fail named. Tax rules, promotions, discounts,
  locations/HQ regions, temperature corrective actions, and compliance
  report sections (prime cost, schedules, deliveries, policies, erasure,
  brands, break attestations) warn with retry of the exact fetch, keep stale
  rows, suppress false-empty copy, and block blind toggles/submits.
- D-3151: BusinessSwitcher and command palette fail named. The switcher
  settles owned/managed reads independently, keeps same-user stale businesses
  and tenant identity, clears on user change or sign-out, and names a failed
  workspace-context save. Palette live/recents/discover sections settle
  independently and report `failedSections`; successful sections still
  render, stale rows stay, no-results copy is suppressed on error, and a
  failed lazy module load retries instead of loading forever.
- D-3152: Support surfaces fail named. Ticket history, areas, my tickets,
  ticket/case detail, merchant restaurant identity, agent portal sections,
  conversation workspace sections (queue, detail, customer 360, lifecycle,
  follow-ups, deliveries, exceptions, escalation history, capabilities,
  agents, employment, templates, knowledge), widget thread/clear, and
  escalation refresh/routing all warn with retry, keep stale state, show a
  dash instead of false zeros, and block blind actions.
- D-3153: Boundaries. A true 403 policy-hidden section stays hidden; other
  failures warn. Fire-and-forget analytics, storage, and optional nudge
  writes are not user-facing reads. Optimistic user-visible writes revert or
  are named on failure. Tenant identity is preserved on operator surfaces.
  Raw server English never renders; coded fields drive translated copy.

## Gate

`client/scripts/asyncHonestState.test.mjs` gains a D-3150..D-3153 test that
fails if any owned file regains a silent catch or raw server message, or
loses its named section errors, stale-keeping, false-empty/zero suppression,
or blind-action guards.

## Caveats

Code, gate, and CI verification only; no live authenticated leg is claimed.
Admin support pages outside the owned user/operator support slice were not
comprehensively rewritten. Older `defaultValue` strings remain outside the
five new five-locale keys. The shared food error-helper change also removes
raw server English from other food surfaces using it, by design.

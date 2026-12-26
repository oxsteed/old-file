# Silent secondary reads: Credit/Wallet, careers marketplace, messaging (2026-12-23)

Quality/long-term stability prioritized over speed. Default ON. No deploy,
no Coolify, no legal call, no live money. Money movement behavior is
unchanged and fails closed; only read-failure presentation and blind-action
blocking changed.

## Long-term system, deletions, gate

- System: shared `SectionLoadError`
  (`client/src/components/SectionLoadError.jsx`) plus the careers
  `LoadError`/`useLoad` pair, which already keeps stale data. Every failed
  secondary fetch in the slice now renders a named error whose retry reruns
  the exact fetch (or the loader that contains it), stale data stays
  visible, false-empty/false-zero/all-clear copy is suppressed, and actions
  that depend on the unknown state are blocked. No raw server English is
  shown; copy reuses existing five-locale keys, so no locale keys were
  added and no splitter run was needed.
- Deletions: the repo-wide silent-catch scan
  (`grep -rnE "\.catch\(\(\) => (\{\}|null|\[\]|\(\{)" client/src`)
  went from 183 hits at base `0d954f012` to 165 after this batch. The
  remaining hits are outside this slice (admin, fire-and-forget writes,
  local fallbacks, other queued surfaces). 33 removed diff lines matched
  silent-catch/degrade-silently/non-critical patterns in the slice.
- Gate: `client/scripts/asyncHonestState.test.mjs` gained three tests
  (D-3140, D-3141, D-3142) pinning the fixed surfaces, blind-action
  blocks, false-empty guards, and raw-English removal.

## Decisions

- D-3140 Credit/Wallet secondary surfaces. The main Credit page, Wallet,
  Cards page, top-up panel, identity panel, restaurant wallets, cards
  drawer, and location reconciliation settle secondary reads independently
  per section. A failed account read never renders a zero balance or
  default active status; unknown rail state blocks top-up/identity panels;
  unknown funded accounts block card issue and never read as no funded
  balance; unknown business payment methods or resolved top-up currency
  block top-up submit; unknown identity tier never renders tier 0 or a
  blind verification request; held/failed/pending top-ups, issued
  statements, dispute evidence, consent history, and the reconciliation
  checklist warn by name instead of disappearing. Currency switches clear
  wrong-currency rows before refetch so another currency is never shown as
  stale data. Card/fulfillment status unknowns use translated copy instead
  of raw status strings.
- D-3141 Careers marketplace. The shared `useCareerErrors` helper no
  longer returns raw server English; known codes localize, unknown
  failures use translated fallback. Marketplace and worker secondary
  `useLoad` errors (follows, screener defaults, referrals, reviews,
  questions, interview suggestions/notes/proposals, templates, shortlists,
  candidate alerts, tracker, EEO status, privacy profile) render named
  errors with exact reloads and suppress false-empty copy. Saving screener
  defaults or the screener editor is blocked while the loaded questions
  are unknown, so a failed read cannot replace employer questions with an
  empty set. Hiring board settings failure hides the paid tab; deep-link
  application lookup failure warns with retry instead of silently opening
  a default opening. Jobs-for-you, work-profile banner, and department
  counts warn by name; unknown counts render an em dash placeholder, never
  false zeros.
- D-3142 Messaging. Raw `response.data.error` fallbacks are removed across
  messaging components and the money-context hook; toasts use translated
  copy (the 429 rate-limit copy is preserved). Trust, translate prefs,
  reply stats, and blocked-state reads in the thread and contact drawer
  warn by name with stale state kept; block/unblock is blocked while
  blocked/trust state is unknown. Scheduled messages, mention members,
  saved searches, in-thread search, shared files, gallery, starred lists,
  job checklist, templates, quote history and price history, notification
  settings, message settings, and display prefs all fail named with retry,
  keep stale data, and suppress false-empty/false-zero copy. A failed
  global conversation search no longer notifies the inbox with zero
  results. Notification and display/translate controls are blocked while
  their server state is unknown, so defaults never pose as saved choices.
  Thread/conversation switches clear wrong-context data before refetch.
- D-3143 Gate, exclusions, verification. Presence stays advisory: a failed
  presence read leaves no dot (unknown), never false offline/online.
  Fire-and-forget writes stay excluded (clipboard, localStorage, beacons,
  template use-count, guest mark-read). Admin careers/credit surfaces and
  employer primary panels beyond the hiring board secondary reads are
  outside this slice and remain queued. Field-level careers validation
  messages from the server and the shared `safeCreditErrorMessage` helper
  still surface server-provided text by existing design; both are named
  here as remaining class debt, not silently claimed fixed. Verification
  is code, gate, build, and CI on the exact head; no live authenticated
  leg is claimed.

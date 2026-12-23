# Silent secondary reads remainder honesty (D-3080..D-3083)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, franchise, or purchase
in this batch. Money movement is unchanged and fails closed.
Verification is code, gate tests, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: shared async honest state (D-2480, D-2970) extended to the
  tool owner dashboard and maintain panel, the payment layer panels,
  the remaining logistics pages, and media communities. Silent
  secondary reads fail named through the shared `SectionLoadError`
  notice (`common.sectionLoadFailed` and `common.retry`, already
  present in en, es, fr, ht, and ar; no new locale keys), retry
  reruns the exact fetch, stale rows stay visible under the warning,
  and no failed read renders as an empty section, a false zero, a
  missing destination, dispute, supplier, lane, or Space. Clipboard,
  beacon, local-storage, and other fire-and-forget writes are
  unchanged.
- Deletions: silent catches on tool listings, bookings, and load
  more; maintenance events, safety documents, availability
  checklist, cleaning re-check, and repeat renters (including the
  post-followup refresh that wiped the list); cash-out eligibility,
  history, payout destinations, and disputes; rail switch, offline
  confirmation, tip history, tip quote, and cashback receipt;
  wind-down status, holder state, and redemption destinations; the
  payment layer config failure cached as all-flags-off for the
  session; marketplace listings, returns, and recurring routes;
  logistics business access, suppliers, lanes, and lane access;
  media communities and my suggestions. Raw server English error
  text no longer reaches the user on owned surfaces (tool maintain
  toasts, sourcing request submit, media suggestion submit). The
  sourcing requests retry no longer reloads the whole page.
- Gate: one appended test at the end of
  `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-read class on owned surfaces, the named section errors,
  the false-empty and false-zero guards, the blocked blind actions,
  and the translated-only error rule. Run
  `node --test scripts/asyncHonestState.test.mjs` from `client/`,
  the growth instrumentation check, and exact-head CI green before
  merge to `backup`.
- Inventory: the silent-catch pattern scan
  (`.catch(() => {})`, `.catch(() => null)`, `.catch(() => [])`,
  object-default catches, ignore comments) went from 225 hits to
  201 in `client/src`. The remainder is mostly fire-and-forget
  writes and local fallbacks, plus surfaces queued for later
  batches (admin, credit page secondary reads, careers components,
  messaging internals, restaurant panels, command palette).

## Decisions (flippable)

- D-3080: tool owner listings, bookings, and load more warn with
  exact retry and keep stale rows; stat tiles show a dash instead
  of false zeros while their source is in error with nothing
  loaded, and empty notes suppress. Maintain panel events,
  documents, checklist, and repeat renters warn per section;
  switching tools clears wrong-context rows before refetching, the
  checklist section renders on error, and making a tool available
  stays disabled while checklist state is unknown.
- D-3081: payment layer reads warn with exact retry and keep stale
  rows. Cash-out submit stays disabled while eligibility or
  destination state is unknown; offline confirmation, tip send
  (unknown cost quote), and rail switching never proceed blind. A
  404 cashback receipt stays hidden as the true not-the-payer
  state; every other failure warns. Wind-down status, holder, and
  destination failures warn instead of reading as no wind-down or
  no payout accounts. A failed payment layer config read still
  fails closed with flags off, but is no longer cached, so the
  next mount retries instead of pinning the layers off.
- D-3082: logistics marketplace listings, returns, and routes,
  business procurement access, suppliers, lanes, and lane access
  warn with exact retry and keep stale rows; empty notes suppress
  while their section is in error, and advancing past lane
  selection stays disabled while lane access is unknown instead
  of reading as allowed.
- D-3083: media communities and my suggestions warn with exact
  retry and keep stale rows; the empty Spaces note suppresses
  while communities are in error, and suggestion submit errors
  render translated copy only.

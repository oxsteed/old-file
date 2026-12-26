# Credit cashback and Stations section honesty (D-3040..D-3041)

Long-term system: shared async honest state (`SectionLoadError`,
`common.sectionLoadFailed`/`common.retry` in five locales, reused as-is,
no new keys and no inline styles). A failed secondary read is named
with a retry that reruns the exact fetch, stale rows for the same
context stay, and no section renders as empty, absent, or zero because
a fetch failed.

Deleted: silent `.catch(() => [])` / `.catch(() => null)` secondary
reads in CreditCashbackStationsPage (wallet, my stations, FX rates,
circles, my station transactions, station workspace, claim codes),
the silent PIN-status and circle member-search catches that rendered
as unknown or no results, the all-or-nothing page load where one
finder failure discarded every other section, and raw server English
(`response.data.error`) reaching the user from mutation and consent
preview failures. Money movement, amounts, PIN and consent flows are
unchanged; this is read honesty only.

Decisions (flippable):
- D-3040: wallet, finder, my stations, FX rates, circles, my station
  transactions, PIN status, and member search each settle
  independently; failure keeps stale rows, suppresses the false-empty
  copy (empty bonus, no posted rates, no transactions, no circles, no
  search results, PIN unknown), and raises a named notice whose retry
  reruns only that fetch.
- D-3041: station workspace and claim codes fail named the same way,
  with workspace false-empty copy (inventory, open sessions, station
  history, complaints) and claim-empty suppressed on failure. Rows
  for a different station, or member results for a different query,
  are wrong rather than stale, so a context switch clears them
  instead of keeping them under an error notice.

Gate: appended to `client/scripts/asyncHonestState.test.mjs`
(`test:async-honest-state`, in `build:ci`): the page carries no silent
catch class and no raw server error, every section marks and renders
its named error, false-empty guards and exact-fetch retries are
present. Live authenticated verification remains with the parent
browser pass.

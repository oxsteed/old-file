# Helper shell/media/availability legs (approved by name 2026-12-19) — build brief

Long-term system: one helper workspace truth layer. Directory/live status,
weekly template, dated blocks, and gallery media each render only
server-returned state; unknown (loading or load failure) is its own state,
never invented online/offline/not-live. One pure validation core
(`server/utils/helperLegsCore.js`) bounds availability slots/overrides and
gallery writes for every door (web editor, URL add, upload, mobile upload).
Helper identity leads the dashboard shell, workspace label second.
Default ON, no flag, no deploy. Five locales for new strings.

Deletes: invented `isListed=true` / `isLiveAvailable=false` defaults with
silent catch and enabled toggles, visible legacy dashboard tabs that the
tab router rejected (deep links bounced to pulse), browser-timezone label
for server-interpreted schedule times, silent split-shift drop on save,
English-only day names/aria in the availability editor, hover-only
unlabeled gallery delete, hooks-after-early-return in the media section,
unbounded gallery rows/caption/sort_order, `99:99` and overlapping
template slots, past/unbounded dated blocks, and false `false` status
for a missing helper profile row.

Gate: `server/__tests__/helperLegs.test.js` (validators, unknown-state and
routing wiring scans, locale parity for new keys), full server suite,
client `build:ci`, growth instrumentation check, i18n verify.

Decisions (flippable): D-2365 unknown status state; D-2366 gallery cap 30
and caption 200; D-2367 template max two windows per day, no overlaps,
dated blocks not in the past; D-2368 dashboard tab allowlist derives from
the same launch flags as the visible tab list.

# Messages live-review expansion checkpoint (2026-12-21)

Long-term system: single-pane Messages architecture with one session truth,
one search/list truth, one message state store, one overlay manager, and one
attachment/media state machine. Quality prioritized. No deploy; verification
is code, fixtures, and CI, not live.

Decisions: D-2413 triage actions get their own rate budget and a 429 is a
waiting state with one backed-off idempotent retry, never a logout. D-2414
one workspace query drives list, advanced, and archived search; selection
cannot outlive its filter. D-2415 edit, reaction, copy, and delete apply and
report from the mutation response, never silently. D-2416 one overlay
manager closes sibling thread panels and Escape closes them; media failure
is an explicit retry state for image, GIF, and video; translation failure is
visible with retry.

Deletes: send-budget exhaustion by pin/mute/read triage, the advanced-search
private query string, archived-search field drift, socket-only edit and
reaction updates, silent copy/delete/edit failure, stacked thread panels,
broken video tiles, and silent translation failure. No column-reverse exists
in the shell CSS and the gate pins that.

Gate: messagesShellV2 source gate D-2413..D-2416, browser-check fixture,
client build:ci, CI green on exact head. Live pinned/muted test thread was
not mutated from the builder; after deploy, restore it through the normal
row pin/mute actions and confirm the success toasts name unpin/unmute.

Restart checkpoint (lane A): CI red was the enumerated rateLimiter mock in
blockedUsersAudit drifting when messageTriageLimiter landed; the mock is now
a pass-through Proxy that cannot drift. The same audit closed the remaining
instances of each class: every thread panel opener (menu, context-panel
events, composer toolbar, hero) routes through openThreadOverlay including
gallery and starred; delete removes the bubble from the mutation response,
not only the socket echo; a 429 with a long Retry-After surfaces the wait
state instead of retrying inside the window; advanced search clears stale
totals and failure while loading; archive, restore, mark-read, and bulk
triage name the rate-limit wait instead of a load failure. Deletes: the
enumerated limiter mock, the dead contact drawer import and state, and the
last panel openers that bypassed the overlay manager. Gate: blockedUsersAudit
plus the three other suites that mount the messages router, and the extended
messagesShellV2 D-2413..D-2416 assertions. Modal flows (quote schedule,
credit refund, header pay, thread search) still open over panels by design.

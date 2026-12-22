# Messages root-classes checkpoint (D-2464..D-2467)

Quality prioritized over speed. No deploy. Verification is code, fixtures,
and CI, not live. This builds on #1210 (D-2413..D-2416), which already
landed the triage rate budget, one workspace search query, mutation-response
edit/reaction/copy/delete, the first overlay manager, and media/translation
failure states. This checkpoint closes the root classes that remained
underneath those fixes.

Long-term system: single-pane Messages architecture with one list-row
truth, one fetch truth, one send payload truth, and one overlay/support
truth.

Decisions (flippable):
- D-2464: one list-row truth. Active, guest, and archived rows all carry
  is_pinned/is_muted/is_starred (archived also preview/unread/other user);
  pin/mute/star toasts follow the server response, both lists patch
  together, and triage broadcasts to the user's other sessions. This is
  the root of the unpin/unmute wrong-toast class: archived and guest rows
  toggled from a missing field, and stale tabs repeated a direction.
- D-2465: one fetch truth. Latest conversation/archived fetch wins by
  sequence, an archive/restore refresh supersedes instead of being
  dropped by the loading guard, archived appends dedupe, and Back/forward
  URL params re-drive query/filter/side.
- D-2466: one send payload truth. The offline outbox stores metadata and
  the reply target and flushes them in the right slots with fromOutbox
  set, send failures name the rate-limit wait or the retry state, broken
  GIF tiles leave the grid with a named note, every in-flight upload
  aborts on cancel/thread switch, and composer popovers close on Escape.
- D-2467: one overlay and support truth. Thread search, schedule, pay,
  refund, report, and history join the overlay manager; the global
  support launcher no longer renders over Messages (footer Help is the
  one home, keyed per user so drafts never cross accounts, attachments
  validate and are never silently dropped on reply); a failed translate
  save rolls back; reactions are token-styled buttons with a clamped
  picker in light, dark, mobile, and RTL.

Deletes: archived/guest flag blindness, optimistic-guess triage toasts,
dropped archived refreshes, stale-response list overwrites, outbox
metadata/reply loss and duplicate re-enqueue, silent send failure, broken
GIF tiles, single-controller upload abort, stacked search/schedule/pay/
refund/report overlays, the duplicate global support door over Messages,
the Springfield footer literal, defaultValue locale fallbacks in the
workspace, and hardcoded gray reaction surfaces.

Gate: messagesShellV2 source gate D-2464..D-2467, messagesShellV2
browser-check fixture (reaction picker and GIF popover in viewport at
360px in light, dark, RTL, and dark RTL), targeted server tests, client
build:ci, CI green on exact head. New strings in five locales, no em
dashes. Remaining after this checkpoint: live verification after deploy
of the pinned/muted thread restore toasts and the support single-door
surface; modal money flows still open over panels by design.

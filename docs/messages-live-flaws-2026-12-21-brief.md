# Messages live-flaws checkpoint (D-2409..D-2412)

Quality prioritized over speed. No deploy. Verification is code plus
fixtures, not live.

Long-term system: single-pane Messages architecture with one chronological
state truth and bottom anchor, one composer per visible surface, one home
per control, a popover clamp primitive, and an attachment state machine.

Deletes: reverse-order initial rendering, duplicate thread search/details
and settings support doors, proactive support auto-open, always-reserved
blank details column, unconditional AI calculator in details, clipped
reply banner text, pale row/menu surfaces, and enabled-looking empty send.

Decisions (flippable):
- D-2409: every message list entering thread state is normalized
  oldest-to-newest; server pagination stays newest-first, load-older keeps
  scroll restoration, and the newest message anchors at the bottom.
- D-2410: one home per control. Reply/star stay visible on bubbles;
  copy/history/edit/delete/report/block move to overflow. Thread search
  and details live in the header only; Help lives in the list footer only;
  details reserve a column only after the user opens them.
- D-2411: a broken photo is an explicit error state with a retry that
  remounts the image with a fresh request; success is shown only after
  the image load event.
- D-2412: support never auto-opens. Explicit open only; close/minimize
  and Escape preserve the draft, and the support modal has one composer.

Regression gate: msgThreadHelpers and messagesShellV2 node tests plus the
messagesShellV2 browser-check fixture at mobile/desktop widths in light,
dark, and RTL asserting order, bottom anchor, pill/menu/banner placement,
row-menu contrast, broken-photo retry visibility, details hidden until
opened, and empty send disabled. Client build:ci and exact-head CI are
the merge gates.

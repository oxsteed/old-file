# Messages legs (approved by name 2026-12-19) — build brief

Long-term system: the business thread hero is the order rail's one home
inside the single-pane Messages shell (list / thread / details stack).
The business get-conversation payload carries the rail facts, resolved
server-side in `server/utils/businessOrderRail.js`; the hero renders only
what that payload proves. This is the D-1643/D-1679 flip: order-rail data
plumbing plus the assignee name source, without inventing a link between
food orders and conversations that no row records.

Smallest safe checkpoint: the rail renders order details only when the
customer has exactly one active food order at this business
(received/accepted/preparing/ready). Two or more active orders render an
honest "multiple active orders" note with no items, total, or code,
because picking one would guess which order the thread is about. The
pickup code itself never rides the messages payload; only its
verified/pending state does, so the chat surface cannot leak the code a
customer must present. Items are bounded (20, truncated flag), totals
carry the order's own currency, and team conversations get no rail.
The support-helper leg lands with it: the helper dock's open-full-page
now deep-links to the specific conversation instead of the list.
Default ON, no flag, no deploy. Five locales for new strings.

Deletes: the business hero's missing order facts where they are provable,
the assignee UUID omission (name resolved server-side, never an id in
the UI), and the helper full-page landing on the inbox list instead of
the open thread.

Parked, named: guest right panel (D-1682; needs its guest
contact/quote/intake source wired into a panel component and a
single-pane details placement decision), explicit order-to-conversation
linking at checkout or message-the-restaurant time (would lift the
exactly-one rule), business composer order-update actions (D-1681;
still need a write path, not just rail facts), pending-attachment
continuity between support surfaces.

Gate: `server/__tests__/messagesLegs.test.js` (rail resolution,
ambiguity, pickup-code exclusion, bounds, wiring scans, locale parity
for new keys), `msgThreadHero.test.mjs`, full server suite, client
`build:ci`, growth instrumentation check, i18n verify.

Decisions (flippable): D-2369 exactly-one active order rule; D-2370
pickup code state only, never the code; D-2371 assignee name resolved
server-side; D-2372 helper dock full-page deep-links the conversation.

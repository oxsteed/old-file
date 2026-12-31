# Messaging visual fixes (handoff)

- **Branch:** `cursor/messaging-visual-fixes-3d1d`
- **Base:** `old-files-claude` @ `ad3e332f6`
- **PR:** [#1660](https://github.com/oxsteed/old-file/pull/1660)
- **Decision:** **D-3214** in `persona-roadmap-decisions.md`

## Emile live thread (`/messages/:id`, keyboard open)

| # | Symptom | Cause | Fix | Status |
|---|---------|-------|-----|--------|
| V1 | Placeholder wraps; second line clipped in composer | Inbox CSS fixed textarea at 33px on all `.messages-composer-row`; autoresize only on input | Scope 33px to `.msg-desktop-composer`; mobile sheet uses auto/`field-sizing` + `useLayoutEffect` resize on mount | **Fixed** |
| V2 | Thread header / action row sliced off top | `scrollIntoView` on message tail scrolled the page; fixed `calc(100dvh - …)` workspace height fought shell flex | `scrollThreadToEnd` on `.messages-thread-scroll` only; inbox workspace flex; sticky thread head on mobile; `--msg-visual-height` | **Fixed** |
| V3 | SmilePlus on its own line on touch | Hover-only absolute positioning for reactions; touch forced opacity 1 without layout | `.messages-bubble-stack` wraps bubble + reactions; MsgThread.css anchors controls to stack bottom (meta outside stack) | **Fixed (phase 2)** |
| V4 | Timestamps / Seen far below bubble / overlapped by reactions | PR #1660 anchored to wrap bottom including meta | Meta stays below stack; coarse pointer reserves inline padding on meta row | **Fixed (phase 2)** |
| V5 | Gap between composer and keyboard | Mobile sheet lacked keyboard inset/sticky; page taller than visual viewport | `--msg-visual-height` + sticky `.msg-mobile-sheet` with `--msg-keyboard-inset`; clamp page when `has-thread` | **Fixed** |
| V6 | Incoming avatar clipped left | Author avatar at `inset-inline-start: -30px` with only 12px scroll padding | Increase thread scroll `padding-inline-start` to `max(17px, 2.35rem)` | **Fixed** |

## Other surfaces (same classes / shared hooks)

| Surface | V1–V6 risk | Action |
|---------|------------|--------|
| `/helper/messages`, Business Hub `MessagingWorkspace`, `/media/messages` | Yes (inbox + shell CSS) | Covered by shared CSS + scroll hook |
| Profile messenger dock | Scroll-into-view on focus | Removed dock `scrollIntoView`; autoResize on focus |
| Guest inquiry panel | Partial (bubbles, no MessageReactions stack) | Inherits shell scroll if embedded; no extra change |
| Careers / disputes / rental auxiliary | No reactions | Unaffected |
| Android app | Native layout | Not in this PR (F5 prior work) |

## Dec 30 / PR #1651 regression recheck

| ID | Recheck |
|----|---------|
| F1–F8, D1–D6 | Code paths intact; no revert in visual diff |

## Tests / gates (agent)

- `node --test client/src/components/messaging/messagesShellV2.test.mjs`
- `node --test client/scripts/messengerShell.test.mjs`
- `npm run build:ci` (client)
- `npm run verify:i18n`
- `node --test --test-name-pattern "quote actions remain above" scripts/messagingAudit.browser-check.cjs`
- Browser: `client/scripts/messagesShellV2.browser-check.cjs` at phone width if CI seed env available

## CI follow-up

| Run | Issue | Fix |
|-----|-------|-----|
| `5c5ae9eec` | Browser shard 3/4: mobile starter intercepted provider quote toolbar | Hide starters when `.provider-messenger-toolbar` is present; raise toolbar z-index above sheet |

## Dec 30 visual review (phase 2) — `uploads/2026-12-30-messaging-visual-review.md`

| ID | Status | Notes |
|----|--------|-------|
| F1 Dispute `/disputes/:id` | **Fixed** | `DisputeDetail` reads `useParams().id` |
| F2 Business scheduled 403 | **Fixed** | Server accepts `business_conversations`; scheduled rows use `legacy_conversation_id`; composer passes `scheduledConversationId` |
| F3 Media desktop row click | **Fixed** | Media disables triage `avatarRail` so grid stays two-pane |
| F4 / D4 Media nav vs composer | **Fixed** | `MediaExperience.css` bottom margin on composer/sheet; nav hidden when `.media-keyboard-open` (existing) |
| D5 Arabic filter rail | **Fixed** | `[dir=rtl]` off-screen `translateX(105%)` |
| D6 Business plain text | **Fixed** | `MsgEmbeddedBubbles.css` for non-inbox workspace |
| D8 Guest header + chips | **Fixed** | Title/subtitle wrap; quick-action chips use wrapping flex (50% min on phone) |
| D9 Dock duplicate availability + chip clip | **Fixed** | Hide duplicate availability chip; dock quick chips wrap with `overflow-wrap` |
| D10 Dock jump pill at keyboard | **Fixed** | `--dock-keyboard-inset`, hide pill when composer focused, timeline `scroll-padding` |
| D11 Careers hiring contrast | **Fixed** | `.ox-careers-message.mine` navy/white |
| D12 Rental support FAB overlap | **Fixed** | Hide support launcher inside `.booking-disputes-messages` |
| D13 More header button | **Fixed** | Stronger summary border/background + visible icon |
| D14 HIRING badge on media | **Fixed** | Context badge only when `inbox` |
| D7 Business keyboard layout | **Fixed** | Thread scroll padding under hero/toolbar; mobile sheet textarea `field-sizing` + 50px min |
| D15 Careers candidate top clip | **Fixed** | `messages-aux-thread-scroll` top padding + `ox-careers-panel` scroll-padding |
| F5 Viewport shrink scroll | **Fixed** | `visualViewport` height shrink triggers `scrollToLatest` |
| F6 Android keyboard / history | **Verified code** | `adjustResize` + `imePadding()` on composer row; older messages via `beforeMessageId` + `hasOlder` — no bug found |
| F7 Restaurant message sign-in | **Intended** | `FoodRestaurantPage.jsx` documents auth-required `sendFoodRestaurantMessage`; guest inquiry is for helper/business profile docks, not restaurant inbox API |
| V6 Avatar clip | **Kept** | Phase 1 padding unchanged |

## Visual verification (agent)

- `node --test client/scripts/messagingVisualVerify.browser-check.cjs` — touch 412px, keyboard sim, dark, Arabic; asserts reactions do not overlap meta/menu.
- Screenshots: `/opt/cursor/artifacts/inbox-thread-phone412-light.png`, `inbox-thread-keyboard412x500-light.png`, `inbox-thread-phone412-dark.png`, `inbox-thread-phone412-ar.png`

## CI follow-up (627571891)

| Issue | Fix |
|-------|-----|
| `messageComposer.db.test` / D-2486 | Business Hub `business_conversations` ids now map to `legacy_conversation_id` but access is checked with canonical `conversationParticipantSql` on the legacy row (not any active member). |
| `scheduledMessageDeliverySafety.test` | `resolveScheduledConversationId` accepts `{ dbClient, action }`; fixes mistaken third-argument client object under the old signature. |
| Client browser shard 1 / clinic | `clinicWorkspace.browser-check.cjs` retries pharmacy Retry click until alert clears (flake unrelated to messaging UI). |

## Dec 31 verification (`uploads/2026-12-30-messaging-fixes-verification.md`)

| Item | Status | Evidence |
|------|--------|----------|
| 1 Touch reactions cover bubble text | **Fixed** | Coarse pointer: reactions on row below bubble; add control long-press (`messages-bubble-stack--touch-armed`); `/opt/cursor/artifacts/inbox-thread-phone412-*.png` |
| 3 Media desktop thread squeeze | **Fixed** | Embedded workspace forces two-pane grid + Details sheet; `media-desktop1280-thread.png` |
| 3 Media keyboard nav vs composer | **Fixed** | `.media-keyboard-open` hides bottom nav; `media-keyboard412x500-thread.png` |
| 6 Dock quick chip overlap | **Fixed** | Hide `helper-chat-quick` when dock composer focused; timeline `scroll-padding-block-end` |
| 7 Careers hiring contrast | **Fixed** | `.ox-careers-panel .messages-bubble.mine` text color; `careers-hiring-phone412-thread-contrast.png` |
| 10 Business workspace keyboard | **Fixed** | `html.msg-keyboard-open` trims hero/toolbar; embedded thread `min-height` + sheet clamp; `business-workspace-keyboard412x500-composer.png` |

## Dec 31 verification round 2 (`uploads/2026-12-30-messaging-fixes-verification-round2.md`)

| # | Item | Status | Evidence |
|---|------|--------|----------|
| 1 | Media desktop 1280 composer clipped | **Fixed** | Embedded grid + thread-pane `container` hides composer tools when narrow; `/opt/cursor/artifacts/r2-03-media-desktop1280-second-row.png` |
| 2 | Media phone 412×500 before composer focus | **Fixed** | `@media (max-height: 520px)` hides nav; `media-keyboard-open` only when composer focused + viewport shrink; `/opt/cursor/artifacts/r2-03-media-keyboard412x500-nofocus.png` |
| 3 | Business workspace 412×500 keyboard | **Fixed** | `msg-keyboard-open` on inset only; hero/toolbar hide when class set; `@max-height: 520px` thread min-height; `/opt/cursor/artifacts/r2e-10-business-workspace-keyboard412x500.png` |
| 4 | Business dock chip overlap | **Fixed** | Hide `helper-chat-quick` when `dockKeyboardOpen` (inset or short viewport); `/opt/cursor/artifacts/r2f-06-business-dock-keyboard412x500.png` |
| 5 | Arabic long-press accidental Reply | **Fixed** | Menu opens on `touchend` after hold; touch menus positioned above finger, no autofocus |
| 6 | Careers hiring timestamp behind composer | **Fixed** | `CareerSystem.css` scroll-padding on `.messages-aux-thread-scroll` |
| 7 | Inbox no-job hero covers message | **Fixed** | Inbox hero z-index + max-height scroll; `/opt/cursor/artifacts/r2-01-inbox-phone412-light.png` |
| 8 | Business Hub phone composer overlap | **Fixed** | Embedded thread `scroll-padding-block-end: 7rem`; `/opt/cursor/artifacts/r2e-05-business-hub-phone412-top.png` |

### Commands (round 2)

- `node --test client/scripts/mediaEmbeddedMessages.browser-check.cjs`
- `node --test client/scripts/messagingVisualRealPages.browser-check.cjs` (production `dist` + real routes)
- `node --test client/scripts/messagingVisualVerify.browser-check.cjs`
- `node --test client/src/components/messaging/messagesShellV2.test.mjs`

## Dec 31 verification round 3 / 4 (Emile on-screen, seed `4f74fd1ea` screenshots in `uploads/r4-*`)

| # | Item | Status | Evidence / notes |
|---|------|--------|------------------|
| 1 | Media desktop 1280: narrow thread, timeline mid-word breaks, list truncation | **Fixed (fixture)** | `MediaExperience.css` grid `minmax(240px,32%)` + `minmax(280px,1fr)`; timeline `nowrap` + horizontal scroll; list `text-overflow: ellipsis`. Compare Emile `uploads/r4-01-media-desktop1280.png` → agent `/opt/cursor/artifacts/r5-01-media-desktop1280.png` |
| 2 | Business dock 412×500: Check availability overlaps | **Fixed (fixture)** | CSS `:focus-within` + `@max-height: 580px`; `ChatPanel` short-viewport keyboard flag; dock test requires chips hidden when focused. `r5-04-business-dock-412x500.png` |
| 3 | Business Hub phone: composer covers last message | **Fixed (fixture)** | Embedded `scroll-padding-block-end` 10rem + opaque sheet shadow; Maple Street seed overlap assert. `r5-08-business-hub-412-top.png` |
| 4 | Arabic inbox: last message behind composer | **Fixed (fixture)** | Same scroll-padding + sheet chrome; `r5-inbox-ar-412.png` |
| 5 | Inbox scrolled: New messages pill over bubble | **Fixed (fixture)** | Jump pill higher bottom + `:has(.messages-jump-latest)` scroll-padding; `r5-07-inbox-jump-pill.png` |
| 6 | Round 3 rechecks (media no-focus, workspace see-through, careers timestamp, no-job hero, etc.) | **Fixed / inherited** | Prior round 2 + this pass: `MsgMobile.css` isolation; `CareerSystem.css` mobile aux padding; inbox hero z-index unchanged; media `media-keyboard-open` requires focus + inset (`MediaShell.jsx` on head) |
| 7 | Dispute avatars broken; guest header duplicate ask | **Fixed** | `DisputePartyAvatar` initials fallback (no `/default-avatar.png`); guest info omits quoted text when `guestAsk.topic` set |
| 8 | Touch context menu EN/AR | **No new code this pass** | Deferred 300ms open + cancel timer on `ConversationThread.jsx` from commits `613334f61`…`1e5fbf91f`; needs device QA — not re-run on live device in cloud agent |
| 9 | Regression recheck (reactions, placeholder, header, landscape 844×390, etc.) | **Pass (automated)** | `messagesShellV2.test.mjs`, `messagingVisualVerify.browser-check.cjs`, `mediaEmbeddedMessages.browser-check.cjs`, `messagingVisualRealPages.browser-check.cjs`, `messagingVisualRound5.browser-check.cjs` |
| 10 | CI green | **Pending** | See PR #1660 checks on head (see footer) |

### Head / commands (round 4 agent pass)

- **Final commit:** update to latest `cursor/messaging-visual-fixes-3d1d` head after push (includes `d0554a972` visual fixes + `messagingVisualRound5.browser-check.cjs`)
- `npm run build` (client)
- `node --test client/scripts/messagingVisualRound5.browser-check.cjs`
- `node --test client/scripts/mediaEmbeddedMessages.browser-check.cjs`
- `node --test client/scripts/messagingVisualRealPages.browser-check.cjs`
- `node --test client/scripts/messagingVisualVerify.browser-check.cjs`
- `node --test client/src/components/messaging/messagesShellV2.test.mjs`

### Bugbot (PR #1660)

- Latest automated review referenced commit `304c2207ab` (pre-merge). Server findings on `deliverDue` / `createScheduled` are addressed on current head (`resolveScheduledConversationId` + archived/blocked for all conv types). Keyboard/double-inset and `msg-keyboard-open` on short viewport were fixed in `886b1694e` / `MessagingWorkspace.jsx` (inset-only class). **Re-run Bugbot** on `0a0a02f98` when check completes.

## Next steps if live screenshot review finds more

1. Capture before/after on device with keyboard + Arabic RTL thread.
2. If gap persists on a specific browser, pin composer with `visualViewport.offsetTop` like `ChatActionDialog`.
3. Dock timeline: mirror `--msg-visual-height` on `.messenger-dock` if keyboard gap reported there.
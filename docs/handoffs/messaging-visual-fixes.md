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
| V3 | SmilePlus on its own line on touch | Hover-only absolute positioning for reactions; touch forced opacity 1 without layout | `@media (hover: none), (pointer: coarse)` overlays add-button on bubble corner (inbox + workspace) | **Fixed** |
| V4 | Timestamps / Seen far below bubble | Reaction row consumed vertical space between bubble and meta | Same overlay rules; meta margin tightened on coarse | **Fixed** |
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

## Next steps if live screenshot review finds more

1. Capture before/after on device with keyboard + Arabic RTL thread.
2. If gap persists on a specific browser, pin composer with `visualViewport.offsetTop` like `ChatActionDialog`.
3. Dock timeline: mirror `--msg-visual-height` on `.messenger-dock` if keyboard gap reported there.
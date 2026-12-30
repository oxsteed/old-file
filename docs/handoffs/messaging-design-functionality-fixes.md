# Messaging design & functionality fixes (handoff)

- **Branch:** `cursor/messaging-design-functionality-fixes-13ac`
- **Base:** `old-files-claude` @ `696759f97`
- **PR:** [#1651](https://github.com/oxsteed/old-file/pull/1651)

## Surfaces reviewed

| Surface | Reviewed | Notes |
|---|---|---|
| Customer/helper/business inbox (`MessagingWorkspace`) | Yes | Dec 1 audit items largely fixed on base; F7 blocked composer hint |
| Profile dock (`ChatPanel`, `MessageBubble`, `MessageComposer`) | Yes | F1–F3, F2 delete, D1, D4, D5, **D6** |
| Guest inquiries (`GuestInquiryPanel`) | Yes | F6, F8 server |
| Careers (`MessageThread`, `TeamInboxPanel`) | Yes | F4, inbox live refresh, **D3** auxiliary shell |
| Disputes (`DisputeDetail`) | Yes | **D2** full card chrome + **D3** auxiliary thread |
| Android (`MessagesScreens`, `CustomerApi`) | Yes | F5 poll + older pages + list limit 100 |
| Admin (`ConversationsAdmin`) | Recheck only | Dec 1 items fixed on base |
| Restaurant order chat, job chat, media messages | Recheck | Shared inbox shell |
| Legacy guest-chat, logistics, consulting | No dedicated UX | Confirmed absent or API-only |
| Tool rental escalations (`RentalDisputesPanel`) | Yes | **D3** auxiliary thread for escalation messages |

## Dec 1 audit (17 findings)

| # | Status | Notes |
|---|---|---|
| 1–17 | **Fixed** (base + this PR) | Dock pagination in this PR |

## Dec 30 review findings

| ID | Sev | Status | Files / evidence |
|---|---|---|---|
| F1–F8 | High–Low | **Fixed** | Prior commits on branch |
| D1, D4, D5 | Low | **Fixed** | Prior commits |
| D2 | Low | **Fixed** | `DisputeDetail.jsx` — header, evidence sidebar, appeals/resolution cards use dark tokens; thread uses `AuxiliaryMessengerThread` + locale times + `messages.sendMessage` on send |
| D3 | Low | **Fixed (safe subset)** | `AuxiliaryMessengerThread.jsx` + CSS; careers `MessageThread.jsx`, `DisputeDetail.jsx`, `RentalDisputesPanel.tsx` share bubbles/composer chrome. **Not merged:** careers/dispute/rental still use their own APIs, report flows, and evidence/claim UI (unsafe to mount full `ConversationThread`) |
| D6 | Low | **Fixed** | `ChatPanel.tsx` — `ShieldAlert` opens `ConversationContactDrawer` when `conversationId` is set (block/report same as inbox drawer); providers still have toolbar contact |

## Decisions

- **D-3110** in `persona-roadmap-decisions.md`

## Tests run (agent)

- `client`: `npm run test:messenger-shell`, `node --test scripts/messengerDock.test.mjs`, `foodKioskConfirmation.browser-check.cjs`, `messageDraftRecovery.browser-check.cjs` (CI-stable session/draft waits), `npm run verify:i18n`
- `server`: `guestProfileMessageStrictReads.test.js` (incl. newest-500 DESC + chronological order), `profileChatIdempotency.test.js`
- CI: **all 23 checks green** on `03aadac61` (2026-12-30), including client browser shard 3/4 and Server and Client Verification

## Remaining (intentional)

- Full `ConversationThread` / `MsgTrustPanel` inside careers, disputes, or tool-rental would drag inbox-only state (money, receipts, job actions) and break party-specific workflows; auxiliary shell is the supported convergence point.
- `MsgTrustPanel` (pause/mute/leave) remains inbox-only; dock uses `ConversationContactDrawer` block/report per D6.
# Messaging design & functionality fixes (handoff)

- **Branch:** `cursor/messaging-design-functionality-fixes-13ac`
- **Base:** `old-files-claude` @ `696759f97`
- **PR:** (open when pushed)

## Surfaces reviewed

| Surface | Reviewed | Notes |
|---|---|---|
| Customer/helper/business inbox (`MessagingWorkspace`) | Yes | Dec 1 audit items largely fixed on base; F7 blocked composer hint added |
| Profile dock (`ChatPanel`, `MessageBubble`, `MessageComposer`) | Yes | F1–F3, F2 delete, D1, D4, D5 |
| Guest inquiries (`GuestInquiryPanel`) | Yes | F6, F8 server |
| Careers (`MessageThread`, `TeamInboxPanel`) | Yes | F4, inbox live refresh |
| Disputes (`DisputeDetail`) | Yes | D2 partial (thread panel + send) |
| Android (`MessagesScreens`, `CustomerApi`) | Yes | F5 poll + older pages + list limit 100 |
| Admin (`ConversationsAdmin`) | Recheck only | Dec 1 items fixed on base |
| Restaurant order chat, job chat, media messages | Recheck | Shared inbox shell |
| Legacy guest-chat, logistics, consulting | No dedicated UX | Confirmed absent or API-only |
| Tool rental escalations | Skim | Plain list; D3 backlog |

## Dec 1 audit (17 findings)

| # | Status | Notes |
|---|---|---|
| 1 Credit payee override | **Fixed** (base) | Verified `chatOxsteedCreditPaymentController.js` |
| 2 Thread pagination order | **Fixed** inbox/Android; **Fixed** dock this PR | `order=desc` + merge helpers |
| 3 Admin block | **Fixed** (base) | |
| 4–17 | **Fixed** (base) | Rechecked per Dec 30 review doc |
| UI window.confirm | **Fixed** dock this PR | `MessageBubble` + templates manager |
| UI unblock | **Fixed** (base) | `ConversationThread` |

## Dec 30 review findings

| ID | Sev | Status | Files / evidence |
|---|---|---|---|
| F1 Dock empty for signed-in user | High | **Fixed** | `ChatPanel.tsx` resolve conversation on open + hydrate |
| F2 Dock delete local-only | High | **Fixed** | `ChatPanel.tsx` `DELETE` + `MessageBubble` confirm |
| F3 Dock load earlier paging | Med | **Fixed** | `ChatPanel.tsx`, `messengerDockState.js` |
| F4 Careers >50 messages | Med | **Fixed** | `MessageThread.jsx` `?before=` |
| F5 Android live + history | Med | **Fixed** | `MessagesScreens.kt`, `CustomerApi.kt`, strings |
| F6 Guest inquiry load error | Med | **Fixed** | `GuestInquiryPanel.jsx` |
| F7 Blocked composer hint | Low | **Fixed** | `useConversationChat.js` meta `status` |
| F8 Guest inquiry oldest 500 | Low | **Fixed** | `messageController.js` DESC + reverse |
| D1 window.confirm | Low | **Fixed** | `MessageBubble.tsx` |
| D2 Dispute dark/locale/a11y | Low | **Partial** | `DisputeDetail.jsx` message column only; card chrome still light |
| D3 Shell fragmentation | Low | **Not fixed** | Careers/dispute/tool-rental remain separate; product decision |
| D4 Dock attachments | Low | **Fixed** | `MessageComposer.tsx` file input |
| D5 Clear chat wording | Low | **Fixed** | `messages.clearChatConfirm` en/fr/es/ht/ar |
| D6 Dock block/report | Low | **Not fixed** | User can use full inbox via “Open full page” once F1 sets id; dedicated dock menu is follow-up |

## Decisions

- **D-3110** in `persona-roadmap-decisions.md`

## Tests run (agent)

- `client`: `npm run test:messenger-shell`, `node --test scripts/messengerDock.test.mjs`, `node --test scripts/messengerClientFixes.test.mjs`
- CI gates: run on PR (`build:ci`, growth, `verify:i18n`, migration history, server jest)

## Next steps

1. Merge PR after CI green; address Bugbot if any.
2. D2: theme remaining `DisputeDetail` cards (evidence sidebar) for dark mode.
3. D3/D6: optional dock overflow with block/report via `ConversationContactDrawer` when `conversationId` set.
4. Add server test asserting guest inquiry messages return newest 500 when >500 rows (if fixture exists).
5. Manual QA: signed-in user reopens profile dock with existing thread; delete persists; careers load earlier; Android poll.
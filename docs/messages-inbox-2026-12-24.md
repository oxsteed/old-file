# Messages inbox verification, December 24, 2026

The standalone Messages workspace uses the standard site navbar and footer. No shared navigation or footer components changed. On wide screens the conversation list, thread, and details share the available height. Below 1280 px, open the conversation menu to see details. The existing embedded workspace retains its own shell.

The booking strip expands to show the job link, timeline and eligible actions. Quote history, availability, payment, tips and checklist items use existing conversation data and workflows. Tips appear separately when the server reports eligibility. The profile card falls back to the conversation's contact information when a public profile is unavailable. Quick replies only fill a draft.

## Calling

Audio and video use the existing chat socket. Both participants must have Messages open in a compatible browser. The server selects the other party from an active direct conversation, checks access and account state, and excludes business workspace, guest, impersonation, blocked, paused, archived and recipient-muted calls. Invitations expire after 30 seconds. Media starts after acceptance and browser permission. The server exchanges session descriptions between the two participating tabs. It does not record media.

Call state is local to one chat process. The browser uses Google's public STUN service for address discovery. There is no TURN relay, so some combinations of networks will fail to connect. No background ringing is provided after leaving Messages.

## Checks

- The client command `NODE_OPTIONS=--max-old-space-size=8192 npm run build:ci` passed. The first attempt with the default Node heap ran out of memory during type checking. After final layout adjustments, `npm run build` and `npm run verify:dist-assets` passed with 1,462 emitted assets.
- The client command `npm run test:messenger-client-fixes` passed 22 tests. The command `node --test scripts/messengerShell.test.mjs scripts/msgListTriage.test.mjs src/components/messaging/messagesShellV2.test.mjs` passed 57 tests.
- The server command `./node_modules/.bin/jest --runInBand --runTestsByPath __tests__/messageCalls.test.js __tests__/responseSanitizer.test.js __tests__/chatNamespaceConversationJoin.test.js __tests__/chatNamespaceGuestChatAdmin.test.js __tests__/chatNamespaceOpsRoom.test.js` passed 31 tests.
- Local Chrome checks used synthetic conversation data and viewports from 320 to 1440 px, including 1344 × 756 and dark mode. Verified search, unread and active job filters, draft insertion, booking expansion, quote history, availability picker, payment dialog, help, desktop panel collapse, phone sheet dismissal and footer scrolling.
- Two Chrome sessions used simulated media devices with a local Socket.IO server and stubbed authorization and database responses. Both audio and video connected, and mute and hang-up worked. No production accounts, real payments, booking changes, live database authorization, separate physical devices or cross-network calls were tested.

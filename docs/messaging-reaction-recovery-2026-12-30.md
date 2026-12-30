# Messaging reaction privacy and recovery

The independent audit identified a conversation mismatch in the reaction
read endpoint. The same mismatch was also present in reaction removal:
a participant in conversation A could supply message B's ID. This is a
source-level finding, not evidence of production exploitation.

- GET authorizes the URL conversation and verifies that the live message
  belongs to it. Aggregates also join back to the scoped, non-deleted message.
- INSERT and DELETE enforce message/conversation membership in their mutation
  statements; DELETE never broadcasts a result for a foreign ID.
- Initial message pages include per-viewer reactions; HTTP responses include
  the actor's own selection and named users. Shared socket events omit that
  actor-specific flag and the receiving client derives it from its viewer ID.
- The mounted test discovered an additional picker layout problem: on a short
  desktop thread, the upward menu went under the pinned thread hero, making
  buttons unclickable. Expanded options stay inside the scrollable message.
  Tests verify real clicks and toggling on desktop and narrow mobile.

## Evidence

- 39/39 Jest tests across message edit/delete/reactions, strict primary
  message reads and admin message controller; includes foreign/deleted
  lookup, denied foreign removal, scoped aggregates and socket/HTTP shape.
- 7/7 actual query assertions using a minimal synthetic PGlite schema:
  foreign/deleted read denied, foreign insert/delete denied, own vs other
  viewer flag, and correctly scoped initial page aggregate.
- 36/36 mounted Chromium messaging suite (CHROME_PATH=/tmp/chromium node
  --test scripts/messagingAudit.browser-check.cjs). The last test checks
  both participants adding/removing reactions, cross-conversation event
  ignoring, own pressed state and narrow mobile picker reachability.
- No actual users, messages, production DB, or provider connection.
  Full protected-branch CI, native migrated DB and physical device
  accessibility verification remain pending.

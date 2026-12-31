# OxSteed Messenger: Work tools and compact composer

**Scope:** registered and guest conversations in the /messages, /helper/messages, guest-inquiry and Business Hub messaging workspace. Source-only UI change; not a production release.

## What changed

- The conversation's existing three-dot menu now has a **Work tools** section. It uses existing action panels, not new payment, quoting or intake functionality.
- On a guest inquiry, it contains Client intake, Draft price list, Share a quote, Share an agreement and Share proof of payment. Guest information remains in its independent collapsible summary; the existing pin/favorite controls remain independent of the work group, when available.
- On regular provider conversations, the menu contains Draft price list, Share a quote, Parts list, Request payment, Share an agreement, Share proof of payment, Schedule and eligible refund. Existing provider/merchant eligibility remains authoritative. The normal customer only sees the existing proof-of-payment action. Client intake is not shown on regular threads: that existing API requires a guest-session ID, so it would be misleading to present a dead or unauthorized button.
- Draft price list inserts the existing translated starter into the composer. It does not fetch or send a price list, initiate a payment, or erase the typed message.
- Both menus use the same flat, neutral, left-aligned rows, section divider, subtle hover/selected state and visible keyboard focus. Scrollable menus fit to the measured composer and available viewport, including keyboard and rotation resizing. At the three narrow widths, the last action remains reachable and the menu stays clear of the composer.
- The duplicate registered provider toolbar and duplicate guest composer action panel are removed from the message transcript; the guest's duplicate More actions controls are removed. Registered generic writing/template tools retain their existing composer control; contextual job/pay/booking actions remain where appropriate. The context-dependent helper profile dock is not rewritten.
- Quick replies occupy one horizontally scrollable row in an independent disclosure near the composer, rather than multiple rows or the expanded business-action panel. Clicking a reply inserts text; existing starter/send controls keep their behavior.
- Back navigation has a single visible arrow, with an accessible name. The menu/disclosure closes with Escape and restores focus without leaving the conversation. The existing guest inquiry/conversation switch resets the menu and preserves the per-conversation draft boundary.
- Both new labels are translated across all 20 existing catalog languages. Existing message, role, payment, archive and refund authorization, call controls, modal viewport adaptation, navbar and footer are unchanged.

## Verification

Mounted Chrome uses the actual application route components with a synthetic API/socket harness. No real provider, payment, customer, account or production requests occur. The harness blocks network requests and exercises actual conversation and dialog UI rather than a static design mockup.

- Guest and registered provider: 320, 390 and 430 px; one back arrow and work group, appropriate role-specific items, price list appends to existing draft, one quick-reply row.
- Registered customer: existing proof-of-payment action only.
- Guest inquiry switch: existing draft and open menu do not leak to the next inquiry.
- Full mounted messaging audit: 42/42 passed on the source immediately before the final Escape-only disclosure handler and screenshot/test assertions. Final focused mounted rerun: 4/4 passed, including two-person active-call quote and focus recovery, keyboard reachability, guest quote scope, and all six narrow menu/draft scenarios with Escape and guest switch checks. Focused node tests: 75/75. Static growth event inventory: 4,529/4,529 named (100%); only the retired duplicate guest intake event key was removed from both manifests. Locale verification: 40,706 static references resolve, duplicate-key and translation checks passed. Final visual polish separately passed all four focused mounted tests, including menu bounds, neutral rows, actual icon alignment and last-action hit testing at 320/390/430 px, and the 24 shell tests. Full protected build/CI must still run after merge alignment.

**Limits:** synthetic browser verification is not a physical iPhone/Android acceptance test. No real provider transactions, live account access, actual deployment or production schema changes were performed. The regular-user intake API is a separate backend product request. This must be reconciled with the concurrent messaging audit changes before protected CI and rollout.

## Earlier conversation-menu and Message settings design

Before the cloud agent stopped, you reviewed a more complete redesign of the regular conversation menu and a dedicated **Message settings** sheet. The following is the earlier design recommendation, not a claim that the entire preference redesign has already been implemented.

### Conversation menu: proposed organization

| Functionality | Intended single location |
|---|---|
| Voice/video calls | Conversation header |
| Pin and star an entire conversation | Conversation header in regular chat; guest menu only where supported |
| Search and jump to date | Conversation menu, grouped together |
| Starred individual messages | Conversation menu; distinguish from starring the whole conversation |
| Media, links and shared files | One combined library entry |
| Proof of payment and related business tools | Work tools section in the conversation menu |
| Mute and notification preferences | Message settings |
| Translation and language | Message settings |
| Display and accessibility | Message settings |
| Report, block, pause/filter/support | Conversation menu, in a separate Safety & trust section |

The Work tools portion, single visible arrow and quick-replies disclosure are implemented in this branch. The draft still preserves the existing separate media/gallery and translation/notification entry points rather than removing working functions before the consolidated settings experience has been implemented and tested.

### Message settings: proposed dedicated sheet

The earlier visual groups ongoing preferences with explicit scope labels. It uses a clear close control and readable switches so users do not need to navigate several overlapping menus.

| Group | Proposed control | Scope and current implementation evidence |
|---|---|---|
| Notifications | Mute notifications | Existing conversation-mute action; move it into settings in a subsequent UI integration. |
| Notifications | Desktop alerts: All / Mentions only / None | Existing per-conversation notification preferences panel; consolidate it into the settings sheet. |
| Notifications | Email digest for messages unread after one hour | Existing conversation notification preference; preserve existing delivery rules and user consent. |
| Translation | Auto-translate: Off / Incoming only / Entire chat | Currently a device-local enable/disable toggle plus a separate server-backed per-conversation translate-all preference. A single three-state control requires an explicit compatibility/storage model. |
| Translation | Translate to: chosen target language | Existing server-backed per-conversation target language; preserve failed-save rollback and scoped fetch. |
| Display & accessibility | Larger text; high-contrast bubbles; reduce motion | Existing server-persisted user prefs; apply across chats and make scope clear. |
| Display & accessibility | Sync across devices | The existing server-persisted display prefs support this goal. Do not claim synchronization for device-local translation settings until unified storage is verified. |

### Recommended follow-on implementation

1. Reuse existing MessageSettingsPanel and notification preference APIs; do not add another preferences store merely for appearance.
2. Define authoritative translation precedence and a migration/compatibility policy for the local toggle versus per-chat translation preferences.
3. Group activity-related settings without quietly changing whether an alert or digest is allowed. Preserve unsupported/disabled conditions.
4. Consolidate gallery and shared files only after verifying each media/link/file category, authorizations, downloads and loading/error states.
5. Separate safety tools and check actual available actions on guest, customer, helper and business surfaces. Keep report/block confirmation behavior and calls intact.
6. Verify mounted desktop/mobile and keyboard controls, screen-reader labels, RTL, per-conversation switching, failed-save rollback, cross-device display, no leakage across user or conversation, and a small/short viewport. No changes to the global navbar or footer.

**Earlier visual:** Message-settings-design.png (design mockup, not live UI). The guest/registered Work tools visuals previously shared are the updated companion previews.

**Status:** The dedicated Work tools redesign is a separate implementation; the rest of the earlier message-settings consolidation remains a recommended next change. Existing functional settings remain available.

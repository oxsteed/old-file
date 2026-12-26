# OxSteed Media and Social — UX consistency sector

Scope: 24 entries in the supplied Media atlas. Existing Media launch, deferred
creator marketplace, signed-in route protection, admin route grants, location
selection, private data and social/moderation policies are not altered.
Global Navbar, Footer, PageShell and MediaFooter links/layout/legal modal,
and MessagingWorkspace remain unchanged. No provider or production mutations.

## Exact inventory and acceptance

| # | Entry | Surface / workflow | Treatment |
|---|---|---|---|
| 1 | MediaFlags | /admin/media-flags (existing moderate_content grant) | Flag queue first; independent load failure and scope guards; readable review tables, forms, existing confirmation and counter-notice restore dialog. |
| 2 | CreatorMarketplaceLaunchGate | Shared route gate | Deferred redirect unchanged; do not enable marketplace. |
| 3 | MediaActorPage | /media/:handle | Profile identity, verified badge, readable handle and posts, follow policy unchanged. |
| 4 | MediaBookmarksPage | /media/bookmarks (protected) | Saved timeline, accessible loading and retry, server bookmark toggle and immediate unsave. |
| 5 | MediaCommunitiesPage | /media/communities | Responsive Space cards and suggestions; existing independent reads/errors; translated suggestion fields, categories, statuses. |
| 6 | MediaCommunityPage | /media/communities/:slug | Specific channel header, membership action and independently named action failure; stale route results ignored. |
| 7 | MediaComposePage | /media/compose (protected) | Writing-first layout, consistent inputs/controls, retained drafts, visible discard action, keyboard-aware mobile action bar. Existing uploader, autosave and safety verification preserved. |
| 8 | MediaCreatorPage | /media/creator (deferred) | Shared visual primitives on existing marketplace; inspect and test in isolated direct fixture only, gate remains disabled. |
| 9 | MediaFeedPage | /media | Existing guest and signed-in journeys, real neighborhood art and content; consistent post/list/shortcuts and primary action rhythm, same location and tab semantics. |
| 10 | MediaFooter | Shared Media chrome | Unchanged component and legal links/layout; preserve embedded legal modal. |
| 11 | MediaGuestGate | Shared sign-in gate | Focus trap, Escape/backdrop/close, restore trigger and original login return. |
| 12 | MediaLaunchGate | Shared route gate | Existing visibility flag and redirect unchanged. |
| 13 | MediaLinkModal | Shared allowed route/auth modal | Visual viewport sizing and consistent controls; allowlist, auth and return path unchanged. |
| 14 | MediaMessagesPage | /media/messages (protected) | Existing stabilized MessagingWorkspace embedded; scope outer Media keyboard and available-height layout, no messenger edits. |
| 15 | MediaModerationPanel | Shared owner-only post-unavailable workflow | Actual owner moderation endpoint after public 404, loading/retry/error, existing appeal conditions and returned status. |
| 16 | MediaNeighborhoodArt | Shared visual asset | Unchanged artwork; reuse actual illustrations. |
| 17 | MediaNeighborhoodContext | Shared location provider | Scope provider to current signed-in identity (or guest), retain existing explicit saved browser preferences and device lookup. |
| 18 | MediaNotificationsPage | /media/notifications (protected) | Accessible alert rows, unread rule unchanged, failure distinguished from all-caught-up; existing action navigation retained. |
| 19 | MediaPostCard | Shared timeline/post preview | Consistent content, assets, status, engagement and reports; synchronous action protection, active states, keyboard/focus, boost flow scoped and unchanged. |
| 20 | MediaPostDetailPage | /media/post/:id | Existing owner edit/delete, replies, quotes and linked entities; differentiate public 404 vs service outage and independent reply read failure. |
| 21 | MediaReplyComposer | Shared reply form | Labeled textarea, 44 px submit, guarded duplicate submit, existing draft-then-publish flow. |
| 22 | MediaSearchPage | /media/search | Responsive input/account/post results, long handles wrap in RTL, retry submitted query and loading. |
| 23 | MediaShell | Shared Media application | Existing navigation, account/location links and badges, responsive keyboard-aware visual viewport and account/route identity boundary. |
| 24 | MediaVerificationPage | /media/verification (protected) | Existing personal identity and business/restaurant entity verification cards; actual statuses, retry, scope-safe dialog with in-flight lock. |

## Design system and verification approach
- Semantic theme surface/ink/border/brand/action tokens, high contrast action
  foregrounds, 8px control radius, 12px cards and restrained elevation; content-first
  timeline with one visually consistent family of cards, forms, statuses and states.
- Desktop and mobile (320px and 390px), RTL long loaded handles and 20px text-size
  preference; semantic focus, minimum 44px controls, fixed bar above measured mobile
  navigation when keyboard closed; keyboard can scroll forms without competing
  fixed surfaces.
- Existing synthetic browser and source-contract suites remain authoritative for
  interaction and route compatibility; only loopback synthetic service fixtures.
- Device hardware/mobile browser assistive technology, real notifications,
  media uploads, admin review operations and real money are not live-tested.
  Deferred Creator gate not activated.

## Recorded focused evidence
- 60/60 Media, destructive-confirm and async-honest-state source contracts passed.
- 68/68 existing shared messenger shell source contracts passed; no shared messenger modifications.
- Production Vite build: 4919 modules; dist asset verifier: 1580 emitted assets.
- No-new-inline-styles: 4729 occurrences below 5191 baseline; no duplicate JSON keys.
- Final loaded matrix: 60 screenshots across 10 surfaces and six device/language/
  theme combinations, including 320px Arabic dark with 20px root font size and
  unbroken sample names; screenshot directory /tmp/oxsteed-media-loaded-oHPnEk.
- Existing compose 10 viewport/theme combinations passed after docking correction.
  Screenshot directory /tmp/oxsteed-composer-design-a4JzFq.
- Dedicated viewer/route-switch bookmark, community, membership, suggestion,
  post/reply, owner-only moderation appeal, guest focus and deferred Creator
  gate browser regression passed with synthetic service responses.

Separate future review, not changed here: deferred marketplace paid boost
creation is keyed by purchaser and exact post/currency/amount; settlement
idempotency is scoped to the returned boost ID. Closing/reopening after an
ambiguous settlement result can generate another creation key. Keep the
marketplace deferred and review durable exact-scope retry/confirmation before
launch. No automatic retries, new money semantics or real payments in this work.
- Actual compiled /media/messages route (loopback fixture): 390px English
  light, 320px Arabic dark and 1320px desktop all passed loaded thread/draft,
  no horizontal overflow, composer above nav and simulated visualViewport
  keyboard handling without losing the draft. Screenshot directory
  /tmp/media-embedded-messages-yTXGmF. No shared MessagingWorkspace edits.
- Guest and signed phone welcome action can be centered and hit-tested without
  any interference from the existing floating support launcher or navigation:
  source scope scroll spacing only; reference layout browser proof passed.

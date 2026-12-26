# Account footer design & functional acceptance

## Scope and decisions

Five remaining Account destinations: guest /login and /join; authenticated /post-job, /dashboard and /careers/me. Also the existing Join with a Code dialog, post-login handoff and owner booking deep link. Previously reviewed Business Workspace and Credit journeys are retained. The footer link registry, global Navbar and Footer are unchanged. The existing login-local handoff defers the footer during explicit pending team-code login and returns the normal content on completion or recovery. This is not a new global shell rule.

| Journey | Design and functional result |
| --- | --- |
| Sign in / registration | Consistent touch-sized inputs and states, mobile support-launcher clearance, actual MFA backup-code contract, safe signup/resume and current-session request handling. |
| Join with Code | Explicit review before joining; short team-code survives signed-out login; valid pending vs active state, modal focus/keyboard and bounded viewport controls. |
| Post a Job | Compact responsive quick and detailed workflows; current draft scope and recoverable state, exact source-currency budget/open bid, valid coordinate pairs, private notes, mixed media, safe immutable retry and server actor-bound replay. |
| Dashboard | Existing persona routing, named/authorized workspaces, native-currency exact known zero vs unknown, truthful loading/error and membership states, modal focus and responsive quick actions. |
| My Careers | Shared read sources for all eight tabs and badges; existing actions update actual state, no premature zero/empty, real résumé upload target, permission and offer expiry affordances. |

Detailed evidence and limitations: [Authentication](account-auth-experience-acceptance.md), [Post Job](post-job-account-ux-audit.md), [Dashboard](account-dashboard-ux-audit.md), [My Careers](account-my-careers-ux-audit.md).

The underlying job creation contract uses an optional, actor/fingerprint-bound request ID, atomic job and replay ledger creation, safe same-request replay, and conflict on changed payload. Existing unkeyed clients retain legacy behavior. The migration adds a classified ledger; account erasure/export scope covers its actor history without exporting the internal hash as raw request content. The job currency validation uses exact canonical minor units and preserves supported legacy two-decimal postings without guessing non-two-decimal legacy values. This does not change provider settlement support or introduce FX conversion. Best-effort external side effects are not represented as a globally exactly-once outbox.

## Integrated verification

Exact runtime source 4c7e5e94978aefd946a928752c1674a0ac877ca2 (before this documentation):
- Full client build:ci passed, including existing gates and verification of 1,597 emitted assets.
- Full client smoke: 1,734/1,734.
- 17/17 combined actual browser checks: account authentication, built App/footer team handoff, dashboard personas, career marketplace and My Careers, and Post Job. Includes synthetic local HTTP fixtures, desktop, small mobile, Arabic RTL, keyboard focus and representative error/empty/loading, retry and scope changes. Some source-bundled fixtures substitute chrome; the built handoff checks actual App and Footer.
- 175/175 focused server job, money, replay, classification, migration, privacy, erase/export and related regression tests. Isolated PostgreSQL-compatible rehearsal verifies ledger, concurrency, migration reapplication and precise money behavior.
- Growth instrumentation: 4,503/4,503 named interactive elements. Locale split regenerated from the merged five-language legacy catalogs; existing locale validation passed.
- Product code does not edit the global Navbar or Footer.

No real registration, offer acceptance, job posting, payment, identity verification, external notification or account erasure was performed. Prior specialized dashboards were not exhaustively re-tested; this group checks their dispatcher selection and compatible content slots, and tests the new Account workflow independently. Protected GitHub release gates and live deployment are separate from local verification.

A subsequent integration check restored the same seven dashboard additions to the named common catalogs (the legacy display catalog already contained them); the exact five-language parity assertion and full locale validation passed. No layout or behavior changed.

Protected CI exposed two browser harness mismatches. The existing Footer fixture suppressed the two real newly imported invitation-modal stylesheets, allowing the cookie banner to cover its unpositioned mock dialog; the fixture now loads both actual styles and asserts the fixed overlay. The built handoff fixture could activate the temporary RouteLoadingFallback Footer before the actual Home route loaded: a 4× CPU throttle reproduced the footer node replacement after the click. It now explicitly waits for the actual Home body both before guest activation and after login; exact workflow assertions remain, including one redemption-free handoff and no replay. Both corrected fixtures passed together and the built route passed independently at 4× CPU throttle. Existing global loading-shell/Navbar/Footer source remains unchanged; the temporary fallback's action state is a pre-existing architectural edge case, not represented as a durable Home interaction.

A further protected browser run reproduced intermittent My Bookings history mismatch: after switching from the owner tab to Service Bookings and navigating Back, the URL could restore `tab=my-tools` while the separately synchronized selected React tab stayed stale. The issue also reproduced locally after waiting for the exact intervening history URL. The owner selection now derives from the actual router location rather than a second effect-synchronized state; the other tab choices stay local, and valid existing invoice bookingId links retain renter-tab precedence. The browser fixture verifies URL and selected tab on Back and Forward, as well as direct reload and current-account data. This is presentation-only, with no change to booking API authorization, actor scope or financial actions.

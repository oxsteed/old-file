# Homepage startup performance

Scope: ordinary public visits to `/` only. No change to authentication,
authorization, page visibility, application design, production settings or
deployment. Non-home entry routes, status host, signed-in hints, installed
displays and preview audiences retain the normal locale bootstrap.

## Baseline

[DebugBear mobile test, December 30](https://www.debugbear.com/test/website-speed/cIupsFGW/overview):
69/100 Lighthouse, 509 ms TTFB, 1.03 s FCP, 4.23 s LCP (the actual hero
heading), 659 ms total blocking time, CLS 0, 1.59 MB page weight. The LCP
breakdown isolated 3.72 s of render delay; the English legacy, common and
Credit locale requests alone accounted for roughly 850 KB. This is one lab
run, not field data.

## Changes

- Generate a bounded homepage resource for every supported language from
  the same source catalogs; preserve whole visible home roots, shared
  navigation and fallback strings. Preload only the chosen home locale,
  English fallback where needed, and the lazy homepage/gate modules.
- Keep the real auth and launch-visibility checks. An unresolved/changed
  credential never grants guest privileges or mounts an account-specific
  page with an incomplete catalog. Non-home navigation, session recovery,
  language switching, support, palette and legal dialogs hydrate complete
  catalogs before exposing the destination. Missing compact files fall back
  to the normal startup; failed full hydration offers retry.
- Remove the eager restaurant API import by sharing its existing
  in-memory display-session flag; keep its per-request header rules intact.
  Load business-switcher CSS with its existing lazy component.
- Use the actual localized hero title/subtitle in the server's initial
  homepage shell without changing canonical SEO metadata or links.
- Sentry error/trace monitoring remains initialized normally. For ordinary
  homepage visitors only, delay masked session replay's first DOM snapshot
  until after hero paint/idle (bounded fallback). Clinic privacy remains
  latched and late replay attachment is blocked on private documents.
  Startup errors are still reported, but the first few seconds may not
  be present in replay.
- Enforce a 450 KiB critical English homepage JS/CSS/font budget in the
  existing build check (45 KiB for the locale itself); keep the existing
  global PWA budget unchanged.

## Evidence

Builds were compared using a local isolated synthetic API fixture with gzip
assets, a 390×844 mobile viewport, 12 Mbps/70 ms network and 2x simulated CPU.
Three cold loads per version; transfer through roughly 800 ms after the
hero appeared: 1,280,593 bytes before vs 459,647 bytes after the locale and
entry changes, a 64.1% reduction. Identical byte counts across repetitions.
The last measured critical graph was 438,311 bytes, with English home locale
34,661 bytes. These are controlled fixture measurements, not a promise of
production LCP. The local fixture did not use a real Sentry DSN.

Regression coverage includes the seven mounted guest locale variants
(en/es/fr/ht/ar/zh/ur), route transition to a fully localized directory,
credential hints and cookie-only account recovery, unavailable compact
chunks, verified language switch, all 20 generated locale resource subsets,
metadata/SSR and clinic privacy. CI also checks the built byte budget.

After review and deployment, rerun the same DebugBear mobile test against
the exact deployed Git SHA. Aim for LCP <=2.5 s, Lighthouse >=90, no layout
shift regression. If the site is still slow, inspect the fresh waterfall
before changing CDN/cache policy or expanding route-first boot to other
pages. Do not cache authenticated or personalized responses.

### Guest sign-in and registration extension (same PR)

DebugBear mobile baseline for sign-in: [report](https://www.debugbear.com/test/website-speed/cT0JnKsh/overview), score 85, LCP 3.06s, FCP 1.17s, 1.65 MB, TBT 371ms. Registration: [report](https://www.debugbear.com/test/website-speed/rP3USDMM/overview), score 86, LCP 2.96s, FCP 1.08s, 1.68 MB, TBT 366ms. The cookie banner was the LCP element, not necessarily the form; these numbers do not establish form readiness.

Both pages downloaded about 850 KB of English/common/Credit catalog assets. Guest /login and /join now share a separate route-specific catalog for all 20 languages, retaining auth, validation, consent, verification, shared shell and footer translations. Ordinary bootstrap remains for hinted accounts, preview, standalone, other routes and embedded fixtures. A real production document marker prevents pathname alone from enabling this optimization in unrelated embedded apps. Full locales load before session-establishing credential/OTP requests (with original account-epoch checks), before leaving the covered route group, on a language change, and on demand for optional widgets. The server remains authoritative for authentication and access. No change to account requirements or legal agreements.

Separate budgets cover auth English locale <= 50 KiB gzip, sign-in critical assets <= 430 KiB and registration <= 450 KiB with fonts counted raw. Homepage/PWA limits remain unchanged. Isolated final production build measured sign-in 436,725 bytes, registration 453,083 bytes, homepage 438,794 bytes, and global startup 772,947 bytes raw / 245,982 gzip (existing ceiling 246,000). All 20 locale source checks passed; mounted build tests passed in 5 representative languages (direct login/signup, cross-route, consent, validation, switching, session establishment, signup OTP continuation, first optional widget interaction, missing asset fallback). Record final integrated CI results before merge. Live DebugBear measurements must be repeated only after authorized deployment.

## Follow-up: phase 2 public startup contention

The user approved a separate cohesive performance follow-up on default
`ad3e332f6967dfc2757575e9f72e56b0db6f4e2b`, after the first-phase deployment.
DebugBear mobile readings supplied for that deployed version: homepage
89 / LCP 3.35s / TBT 208ms / 752 KB; login 86 / 2.72s / 400ms / 746 KB;
signup 82 / 2.74s / 550ms / 804 KB. Signup's largest blocking work was
attributed to shared JavaScript. These are the pre-follow-up field-style
lab readings, not measurements of this new candidate.

- Split the optional masked Replay implementation into a dynamic module.
  Error/trace reporting is initialized immediately as before. Eligible
  guest forms and hero signal actual paint before optional recorder load;
  no timed fallback snapshots a still-loading public form. A document
  that enters clinic privacy cannot attach a pending recorder, and an
  attached recorder stops through the existing privacy latch. Existing
  masks, URL scrubbing, cookie consent behavior and server gates remain.
- Anonymous activity collection is denied by the authoritative server gate;
  don't download/parse its large UI registry until an account exists.
  The authenticated registry and consent/config checks remain in place.
  The below-fold newsletter loads after a bounded idle delay on compact
  guest startup, with the existing reserved footprint.
- Coalesce PWA notice layout inspection only while the existing cookie
  gate already holds updates; collect all geometry before writing style
  properties, and skip identical writes. Immediate observation outside
  that gate still protects edited forms, modals and worker updates.
- Preload only the selected eligible public route's CSS, matching Vite's
  anonymous CORS stylesheet requests so they reuse the preload. Do not
  pre-apply styles or speculate on hidden/protected/slow-data routes.
  No new eager font hints: comparative tests showed extra Latin-serif
  hints competed with text/JS startup. Existing self-hosted swap fonts
  retain their behavior. Global CSS is deliberately not split across
  features without a broader cascade/visual audit.

### Controlled measurements and uncertainty

Use `node scripts/measurePublicStartup.cjs <baseline-dist> <candidate-dist>`
with the same isolated fixture, 390x844 viewport, 12 Mbps/70ms network,
2x CPU and a synthetic, intercepted DSN (`https://public@example.invalid/1`).
No real account, provider, tracking data or production request is used.
The script measures visible hero/first form input readiness, latest reported
LCP and long-task blocking through readiness + 1.2s; the latter is **not**
DebugBear/Lighthouse TBT. Three alternating samples per route showed:

| Route | Baseline readiness median (range), ms | Intermediate candidate readiness median (range), ms | Baseline LCP median (range), ms | Intermediate candidate LCP median (range), ms | Blocking median baseline → candidate, ms |
|---|---:|---:|---:|---:|---:|
| Homepage | 5140 (4331–10754) | 4988 (4647–8702) | 2672 (2508–5356) | 3136 (2504–3580) | 1648 → 1784 |
| Login | 5376 (4974–8366) | 4359 (3152–6328) | 3244 (3096–5872) | 2440 (2164–4276) | 1502 → 1311 |
| Signup | 5533 (4985–8315) | 4320 (3468–4977) | 3308 (3076–5944) | 2544 (2336–2712) | 1459 → 1120 |

These were measured before removing speculative font hints and correcting
stylesheet preload CORS; the initial homepage median LCP regression was
investigated rather than accepted. Three paired HTML-only tests removed
the fonts: median home LCP 3116 → 2332 ms, readiness 4655 → 3813 ms.
Then three paired tests compared no homepage CSS hint against a corrected
anonymous-CORS CSS hint (identical code/assets, no new fonts): median LCP
3340 → 1828 ms, readiness 5188 → 2873 ms, pre-readiness blocking
1607 → 354 ms. Median transferred asset bytes were identical (517,652),
eliminating the earlier duplicate stylesheet transfer. This is a directional
local comparison with noisy shared-executor timing, not a promise of live
LCP/TBT or a Lighthouse score.

With synthetic telemetry enabled, the clean static JS graph decreased
994,701 → 874,513 bytes raw / 317,652 → 281,952 gzip; the optional recorder
became a separate 123,899-byte raw chunk. Global CSS remained exactly
57,746 bytes gzip. Normal non-DSN build PWA/route budgets remain unweakened: final PWA 770,539 bytes raw / 245,802 gzip; homepage 438,640 bytes, login 436,784, signup 453,058; all 1,745 emitted assets verified. All 46 focused source tests and four final mounted browser suites passed.
Regression tests cover all existing language/auth/OTP/consent/session cases,
guest registry omission and authenticated loading, PWA offline/worker update
safety, support clearance and one request per critical stylesheet. A
separate synthetic-DSN browser verification
(`node scripts/checkSyntheticReplay.cjs <synthetic-dist>`) captured an early
error while the Replay import was held, navigated to clinic before releasing
the import and verified no late private telemetry reached the intercepted
endpoint. The dropped initial replay seconds are an intentional tradeoff;
error/trace reporting remains immediately active.

After approved deployment, repeat the same DebugBear mobile tests against
the exact deployed commit; use the reported LCP element, waterfall and
long-task attribution to choose the next optimization. The desired 90+
score / homepage LCP ≤2.5s / auth TBT <200ms are targets, not verified
production outcomes from this local comparison.

## Phase three: continuous public-page paint and guest navigation

Base: `305a98948b251c796a88009266f180d39cb28bae` (deployed phase two).
The reported issue was the blank/branding spinner and then a second loading
state before homepage, sign-in and account creation appeared, plus visible
loading on homepage → sign-in → signup links. The change does not promise
zero time before a network response or pretend that a noninteractive form
can accept input before the application is ready.

- The production build renders the actual guest route components with
  explicit anonymous providers for all twenty languages and emits a private
  build manifest (not another separately maintained page). The HTML response
  contains that visual-only, inert preview outside the React root. A
  matching locale and ordinary anonymous request are required; credentials,
  uncertain sessions, signup drafts, installed displays, preview audiences,
  special queries and custom launch/hidden navigation policies retain the
  existing path. Existing crawlable metadata, SEO shell, and no-JavaScript
  behavior remain. No password, autofill, submit, link or interactive action
  exists in the preview. Theme and responsive nav reflect the live components.
- The actual route's layout commit removes the snapshot and inline preview
  CSS before the next paint. Errors, recovered identity and a bounded 12s
  timeout release it as well. Cookie consent remains the real separately
  policy-ready banner/modal and is accessible even before route commit.
  No new telemetry or consent rule. This is progressive startup continuity,
  not general React SSR hydration: authenticated routing, storage/locale
  state, dynamic feature gates and signup continuation still belong to live
  React and the authoritative server.
- Only URL-free, exact emitted CSS is inlined for missing route styles, with
  normal same-origin stylesheet fallback for other CSS. The snapshot's CSS
  is removed at handoff once Vite has applied the real stylesheet. In two
  paired signup tests, inline instead of linked render-blocking route CSS
  moved median first actual paint 1064 → 698ms, readiness 4321 → 4101ms,
  and actual LCP 2514 → 2296ms. LCP was the real consent paragraph on both.
- The live production CSP header was verified to disallow all inline script
  execution, including the existing authored theme, manifest and locale
  preload snippets. The build now hashes exactly four known script IDs
  (those three plus the fixed snapshot handoff); both script directives
  receive only these immutable trusted hashes. No script unsafe-inline,
  user/request-derived hashes, nonce broadening, or external origin changes.
  The current application style policy already allows inline CSS; the
  generated CSS has no external URLs/imports or closing style tag. Real
  Express tests hash the exact response bytes and Chromium confirms an
  unauthorized injected script is blocked.
- Guest home and auth can merge the complementary compact language scope
  instead of hydrating the whole catalog on navigation. Both selected and
  English fallback resources must load, or the existing full hydration and
  retry path takes over. Authenticated/recovering users, all other routes,
  actual identity writes, explicit language switches and optional widgets
  still require full resources exactly as before. Post-paint intent/idle
  hints warm actual route-specific JS/CSS/compact locale only for verified
  anonymous, good connections, never SaveData/slow/offline. These are
  browser asset hints, not form mounts or API writes.

### Measurement procedure

Build each exact version. In the candidate, run
`STARTUP_CAPTURE_DIR=/tmp/public-capture NODE_ENV=test npx --no-install jest --runInBand __tests__/prerenderMarketing.test.js`
from `server` to capture real production response documents using the
synthetic test database. For the base capture use the same opt-in capture
harness against its middleware. Then from `client` use
`node scripts/measurePublicPreview.cjs <base-dist> <base-capture> <candidate-dist> <candidate-capture>`
and `node scripts/measurePublicNavigation.cjs <base-dist> <candidate-dist>`;
repeat alternating pairs. Both use the matching build's actual strict CSP
script-source policy, intercepted synthetic read-only API, Chromium at
12 Mbps/70ms latency and 2x CPU. Direct entry uses mobile 390x844; link
clicks use visible desktop nav. No real accounts, third-party provider,
production writes, or DSN. First paint is not LCP or interactive readiness;
long-task blocking through ready+1.2s is not DebugBear TBT. Timing is noisy
and not an assertion about deployed field scores.

### Final safety review and measured results

Preview-bearing documents are explicitly `private, no-store` even for
anonymous visitors; neither CDN handling of `Vary: Cookie` nor a stale
policy response is a session/visibility boundary. Existing visibility
and registry enforcement keeps its prior behavior. The optional snapshot
alone requires successful fresh relevant registry, sector, country, and
hidden-rule cache reads; a failure or unknown policy declines the preview.
All presented anchor destinations and home search actions are checked.
For public-but-starter-hidden navbar links, the server uses the same
`resolveSectors(null)` guest projection as `/api/feature-access` and
removes only those inert nav anchors. Actual allowed content CTAs are not
hidden by starter navigation. A live anonymous read confirmed Discover is
public/enabled, relevant content sectors are public/allowed, and starter
navigation hides Learn and Direct; no relevant hidden rules were returned.
No privileged or identity-specific projection is cached in the document.

Two alternating base/candidate pairs with each build's real script CSP
produced the following locally simulated readings. The shared executor
was variable and a low-priority typecheck ran during part of the series;
these are directional measurements, not production DebugBear scores.
The final confidence/no-store and starter-projection refinement leaves
all JS/CSS unchanged; final home HTML is 401 bytes smaller, and final
login/join response HTML is byte-identical to the measured candidate.

| Route | First paint median base → candidate (ms) | Ready median (range) base → candidate (ms) | LCP median (range) base → candidate (ms) |
|---|---:|---:|---:|
| Homepage | 878 → 806 | 6550 (5477–7622) → 4198 (3327–5069) | 4500 (4064–4936) → 2458 (2100–2816) |
| Login | 876 → 984 | 7270 (4920–9620) → 3624 (2948–4300) | 3984 (2760–5208) → 2330 (1996–2664) |
| Signup | 924 → 1270 | 7457 (5577–9336) → 4933 (4926–4940) | 4026 (3408–4644) → 2592 (2480–2704) |

All candidate snapshots were active by the first actual paint, remained
visible until live route commit, and never reverted to blank or branding
loading states after visible paint. The first login/signup paint may be
later than the old logo or SEO text because it now shows the real form
layout. Actual consent paragraph remained the measured LCP element;
CLS was ≤0.0005. Extra HTML is approximately 11.8/6.8/8.8 KB gzipped for
home/login/signup; post-ready hints intentionally increase some asset
transfers on fast connections. No new initial budget or full guest
catalog was introduced.

Actual link navigation, two alternating pairs; target heading visible:

| Dwell time after paint | Home → login median base → candidate | Login → signup median base → candidate |
|---|---:|---:|
| Immediate click | 2927 → 1996 ms | 1436 → 1561 ms |
| 1.2s ordinary dwell | 3749 → 2130 ms | 2182 → 1056 ms |

The second hop with an immediate click is not demonstrably faster; the
warmed ordinary-dwell path improved. All candidate link sequences used
compact English rather than full English/Credit. Do not claim instant
navigation; rerun the same mobile DebugBear tests after an approved
merge/deployment and measure actual click-to-form-ready on the deployed
revision. No deployment or live writes were made by these tests.

Final static build verification: PWA 770,950 raw / 245,918 gzip, below
unchanged 246,000 cap; homepage 440,159, login 438,311, signup 454,576
critical bytes; all 1,745 assets verified. TypeScript completed with a
4GB heap after default 2GB heap exhausted. Six mounted browser suites
passed under strict script CSP, then three focused final route dependency,
held preview and CSP tests passed again. Actual production Express
prerender/CSP tests passed 25/25 including visibility uncertainty, no-store
and real starter navigation. All previously checked auth form, OTP,
consent modal, language switch, recovered account, error/timeout,
no-JS, desktop dark and EN/AR/HT transition behavior remain covered.

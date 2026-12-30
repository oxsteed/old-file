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

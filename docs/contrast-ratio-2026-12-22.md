# Contrast ratio determinism: atomic theme flip (2026-12-22)

Base: `origin/backup` bcefdfa91. Quality and long-term stability
prioritized over speed, default ON, decisions D-2920 to D-2923
(flippable). No merge, deploy, legal reading, live money, or
Emile-domain value in this checkpoint. Prior receipts:
`docs/contrast-remaining-2026-12-22.md` (D-2840..D-2847).

## Evidence

Sync PR #1294 CI attempt 1 failed in
`client/scripts/contrastPhase0.browser-check.cjs`:
`dark-desktop neutral fg ratio 4.45:1 below 4.5:1`. The duplicate
push run on the same head passed. A pair that passes and fails on
the same head is a sampling problem, not a token problem, and the
steady-state math confirms it: `text-fg-gray-muted` dark `#9ca3af`
on the fixture panel (`bg-surf-slate-900/70` over a
`bg-surf-slate-950` body) composites to 7.33:1 dark and 7.46:1
light. Every neutral muted tier is above 7.2:1 on that composite
in both themes.

Root cause, reproduced firsthand: the fixture flipped the theme
after load (`classList.add('dark')` after `setContent`), and `body`
carried `transition: background-color 0.25s ease, color 0.25s ease`
while every token surface flips instantly. The alpha panel
therefore composited over a body still transitioning from the light
theme, and the computed neutral ratio swept 2.69:1 at the flip to
7.33:1 at rest. CI sampled it at 4.45:1; a slower local run sampled
it after the transition and passed. The same transient existed for
real users toggling the theme: surfaces flipped in one frame, the
body lagged 0.25s behind, and alpha panels over the lagging body
dropped neutral text below 4.5:1 mid-flip.

## Long-term system

Contrast is a property of a pair at rest in a declared theme. The
system now makes that state the only reachable one:

- Theme flips are atomic in the product. `body` carries no
  background or color transition, so the body and every token
  surface resolve in the same frame. There is no intermediate
  composite to sample, in CI or for a user toggling the theme.
- The browser fixture declares its theme in the initial document
  (`class` and `data-theme` on `<html>`, `lang="ar"` for RTL),
  mirroring the pre-paint script in `client/index.html` that real
  pages already use. The matrix is light and dark across desktop,
  mobile and RTL (six runs; dark-mobile and dark-rtl are new), and
  each run pins the computed body surface to the declared theme's
  exact `surf-slate-950` value, so a mid-transition sample fails
  with the surface named instead of a misleading ratio.
- The exact alpha-composited panel surface is verified statically
  in the gate from token values: every neutral hue (slate, gray,
  zinc, neutral, stone) at every tier (strong, base, muted) on
  `bg-surf-slate-900/70` over `bg-surf-slate-950`, in both themes,
  at the unchanged 4.5:1 threshold. The pair is proven without a
  browser; the browser fixture then proves the computed rendering
  matches the token math, islands included.
- Token values are unchanged. Lightening `--fg-gray-muted` to chase
  a transient would have weakened the muted tier's meaning in both
  themes and still failed at a faster sample point. No threshold
  was weakened anywhere: 4.5:1 normal text, 3:1 disabled, as before.
- No user-visible string changed, so the five shipped locales
  (en, es, fr, ht, ar) are preserved by construction; the gate and
  theme test keep pinning the locale-embedded fg token pairing, and
  RTL runs in Arabic. No interactive element changed, so the growth
  registry is unaffected.

## Deletions

- The `body` background/color transition in `client/src/index.css`
  (the only lagging surface in a theme flip).
- The fixture's post-load theme flip
  (`classList.add('dark')` after `setContent`).
- The timing dependence itself: no wait, retry, or tolerance was
  added, because there is no longer a transient state to wait out.

Not deleted: component transitions (buttons, chips, the theme
toggle track and thumb), which animate within one theme and carry
no cross-theme text pair.

## Gate and tests

- `client/scripts/contrastGate.mjs` (in `build:ci` as
  `test:contrast-gate`): 30 alpha-composite verifications added;
  a body background/color/all transition fails the gate naming
  D-2920; a post-load fixture theme flip, or a fixture that does
  not declare `data-theme` on `<html>` before `<body>`, fails
  naming D-2921. Both bans were probe-verified: re-adding either
  shape fails the gate, removing it passes.
- `client/scripts/themeContrast.test.mjs`: deterministic-surface
  test pinning the atomic flip, the pre-paint fixture and its
  six-run matrix, the alpha composite for all neutral tiers in
  both themes, and the five-locale fg pairing.
- `client/scripts/contrastPhase0.browser-check.cjs`: six computed
  runs (light/dark, desktop/mobile/RTL) with the body surface pin
  and neutral strong asserted alongside neutral muted, chips,
  veil, solid, surf flip and island patterns, all at 4.5:1.
  Passed three consecutive local runs with screenshots reviewed
  in dark desktop; CI on the exact head is the merge gate.
- Client `build:ci` and the growth instrumentation check are run
  before push; results are in the PR receipt. No merge or deploy
  in this checkpoint.

## Decisions (flippable)

- D-2920: theme flips are atomic. `body` carries no background or
  color transition; the gate bans one returning. Component
  transitions inside a theme are unaffected.
- D-2921: contrast fixtures declare theme, language and direction
  in the initial document, mirroring the `index.html` pre-paint
  script; post-load theme flips in the fixture are banned, and
  each run pins the computed body surface to the declared value.
- D-2922: alpha-composited panel surfaces are verified statically
  in the gate from token values at 4.5:1, so a computed-surface
  pair is proven deterministically and the browser check only
  confirms rendering matches the token math.
- D-2923: token values and thresholds are unchanged. The 4.45:1
  reading was a mid-transition sample of a 7.33:1 pair; fixing the
  sampling and the flip, not the token, is the root fix.

# Contrast remaining remap slices: root token system (2026-12-22)

Base: `origin/backup` afa0b89ef, merged forward to `origin/backup`
d9d78c628 (status remainder) with no file overlap. Quality and
long-term stability prioritized over speed, default ON, decisions
D-2840 to D-2847 (flippable). No merge, deploy, legal reading, live
money, or Emile-domain value in this checkpoint. Spec:
`contrast-design-system-spec.md` sections 7, 8, 9 and 11 (Phase 5
removes the remap; end state is first-class token values in both
themes). Prior receipts: `docs/contrast-p3-2026-12-22.md`,
`docs/contrast-p5-2026-12-22.md` (slices A and B; this checkpoint
builds every named remaining slice).

## Long-term system

Property-scoped tokens are the root system; a class now names the
surface role it plays, and the token layer owns the light, dark and
declared-island values. The Phase 0 utility remap is fully deleted:
`client/src/index.css` goes from 2,127 lines / 176 KB to about 1,130
lines / 55 KB, and the only `html:not(.dark)` selector left is the
light token block itself.

- Surface tokens `bg-surf-{hue}-{700,800,900,950}` (plus neutral 600,
  `bg-surf-hex-{hex}` for arbitrary dark hex surfaces, and
  `bg-surf-black` for gradient stops), also `from-surf-*`, `via-surf-*`,
  `to-surf-*` and state/responsive variants. Dark and island values
  are the original palette; light values are the former remap flip
  values, so dark rendering is unchanged in character and light
  rendering matches the remap it replaces. Chromatic alpha surfaces
  (`bg-red-950/20`) compose the tint pattern the codebase already
  uses (`bg-red-500/10`) instead of a flipped alpha panel.
- Line tokens `border-line-{hue}-{level}` (also divide, ring, outline,
  decoration) for every border family the remap touched, plus neutral
  600-950. Alpha borders carry the boosted alpha the remap applied,
  so a `border-line-orange-500/65` chip border keeps its strength in
  light mode instead of washing out.
- Solid tokens `bg-solid-{hue}` / `hover:bg-solid-{hue}-hover` for
  saturated fills carrying a white label. The solid level per hue is
  the lightest level whose white label passes 4.5:1 (orange and brand
  resolve to the existing action color family), theme-independent, so
  the saturated restores, saturated hover restores and saturated
  disabled darkening rules all delete. Saturated fills with a dark
  label (`bg-amber-500 text-gray-950`) are a correct pair and stay
  raw; the gate only bans a saturated fill paired with a white label.
- `text-fg-white` for white text on a flipping surface (dark label in
  light, white in dark and in islands), `text-on-solid` stays the
  label on a solid fill. Branch-paired labels were audited literal by
  literal: where one branch is solid and the other is a surf surface,
  each branch carries its own label token, because a shared white
  label vanishes on the flipped surface in light mode.
- `bg-veil/{alpha}` and `border-veil/{alpha}` replace low-alpha white
  panels and borders, flipping to a dark veil in light mode and
  restoring white inside islands.
- Neutral text composes fg tiers: 500 becomes `text-fg-{hue}-muted`,
  600 becomes `text-fg-{hue}`, legacy `placeholder-{hue}-*` becomes
  `placeholder:text-fg-{hue}-muted`, and the readable-gray override
  layer deletes. Explicit `dark:` pairings stay allowed; the six
  `dark:text-{gray,slate}-{500,600}` that depended on the readable
  override now pair at 400.
- Placeholder and disabled floors are base token rules, not light
  remap: `--color-placeholder` (dark, light and island values, each
  verified) drives `::placeholder`, and the disabled legibility floor
  is `opacity: 0.85` in both themes. `disabled:opacity-*` utilities
  below the floor migrated to `disabled:opacity-85`.
- Arbitrary dark hex surfaces and gradient stops compose surf tokens:
  `bg-surf-hex-111318`, and arbitrary gradients carry
  `var(--surf-*)` stops so the accent radial survives while the base
  gradient flips in light and restores in islands. Always-dark
  overlays (`bg-black/60` scrims) are not surfaces and stay.
- Declared dark islands (`data-surface="inverse"`) resolve every fg,
  surf, line, veil and placeholder token to its dark value by
  variable override on the island element. The island restore grid
  deletes with the light remap.
- Page vocabulary that was never a utility class (messages, analytics,
  feature-guide and verify-identity surfaces in `index.css`) now
  composes semantic tokens in both themes instead of light-only
  overrides. Scoped utility bridges in HelperDashboard,
  SupportEscalation, VerifyIdentity, Dashboard, DirectCatalog and
  SharedMessengerShell CSS delete; the tokens carry those surfaces.

Migration total: about 19,000 class occurrences across 471 component
files (neutral text 4,331, line 5,879, surf 2,917, fg-white 1,785,
solid and solid-hover 1,254, on-solid 765, veil 616, tint 350,
disabled opacity 970, arbitrary hex 137, placeholder 168, plus
branch-label and alpha-solid fixes from the literal audit). No
user-visible string changed in any locale, so the five shipped
locales (en, es, fr, ht, ar) and RTL are preserved by construction;
the browser fixture runs light, dark, mobile and RTL. No interactive
element changed, so the growth registry is unaffected (check passes).

## Deletions

- The entire Phase 0 remap section of `client/src/index.css` (1,168
  lines): text-white flip and alpha variants, saturated solid and
  hover restores, saturated disabled darkening, dark background,
  border and gradient flips, neutral 500/600 and placeholder rules,
  the light-only disabled floor, arbitrary hex flips, and the full
  dark-island restore grid.
- The readable-gray utility layer and `--readable-gray-*` variables.
- Scoped utility-override bridges listed above (about 250 lines of
  page CSS), including the HelperDashboard Tailwind utility bridge.
- Dead class strings the tokens replace, including the shared-label
  conditional branches that would have vanished on flipped surfaces.

Not deleted: explicit `dark:` pairings (the correct pattern, now the
only pairing mechanism besides tokens), saturated fills with dark
labels, tint alpha classes (`bg-{hue}-500/10`), pale surface classes
(`bg-gray-100`), and always-dark scrims. Each is theme-correct
without a remap.

## Gate and tests

- `client/scripts/contrastGate.mjs` (in `build:ci` as
  `test:contrast-gate`): fg tier verification for all 69 tiers;
  surf (120), line (82) and solid (46) token verification including
  island equality, Tailwind exposure, fg-on-surf ratios at 900/950 in
  both themes, and white-on-solid ratios; zero bans on pale text,
  plain text-white, neutral 500/600 text, raw dark surfaces, raw line
  classes a token covers, low-alpha white veils, arbitrary dark hex
  surfaces and gradient stops, saturated white-label pairs, and
  disabled opacity below the floor, across component code, locale
  embedded classes, `index.html` and the theme preview; scoped CSS
  utility-override ban; remap selectors and readable-gray must stay
  deleted. Explicit `dark:` pairings are stripped before scanning. A
  probe file carrying eight banned patterns fails the gate with the
  token fix named for each.
- `client/scripts/themeContrast.test.mjs`: remaining-slices pin (one
  `html:not(.dark)` selector, no island utility selectors, token
  families declared and exposed, solid white-label ratios, floors,
  five-locale fg token, branch-paired labels) and surf/line/solid/
  veil utility generation for base, hover, gradient, alpha and
  placeholder variants.
- `client/scripts/contrastPhase0.browser-check.cjs`: fixture renders
  fg chips, surf flip, saturated solid and hover, surf-800, consultant
  hex surface, gradient hero with surf stops, neutral fg, veil panel,
  island alpha/badge/input and disabled solids, asserting computed
  contrast at or above 4.5:1 (3:1 disabled) in light desktop, dark
  desktop, light mobile and light RTL with the real `index.css` and
  Tailwind output.
- Client `build:ci` test chain and growth instrumentation check pass
  locally; typecheck and production build pass with a 4 GB heap (the
  default 2 GB heap OOMs in `tsc` on this VM, unrelated to this
  change). CI green on the exact head is the merge gate. No merge or
  deploy in this checkpoint.

## Decisions (flippable)

- D-2840: dark-first surfaces compose surf tokens and white text on
  them composes `text-fg-white`; the text-white flip and dark-surface
  flips delete. Light values are the former remap values, dark and
  island values are the original palette.
- D-2841: borders the remap touched compose line tokens with the
  remap alpha boost preserved in the class; raw line classes a token
  covers are banned.
- D-2842: saturated fills with a white label compose solid tokens at
  the lightest level passing 4.5:1 with white, theme-independent;
  saturated restores and disabled darkening delete. Dark-label
  saturated pairs stay raw.
- D-2843: islands resolve tokens by variable override only; the
  island restore grid deletes and island utility selectors are banned.
- D-2844: neutral 500/600 text and legacy placeholders compose fg
  tiers; the readable-gray layer deletes.
- D-2845: placeholder color is a verified token with dark, light and
  island values driving a base `::placeholder` rule.
- D-2846: the disabled legibility floor is 0.85 opacity in both
  themes as a base rule; utilities below the floor are banned.
- D-2847: arbitrary dark hex surfaces and gradient stops compose
  surf-hex tokens and surf var stops; the utility remap, scoped
  utility bridges and readable overrides must stay deleted, enforced
  by the gate on every build.

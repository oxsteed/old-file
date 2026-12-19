# Design system and profile templates

Brief (long-term fix always, Emile 2026-12-17). Quality prioritized.

- System: semantic tone tokens (`--tone-*-fg/bg/border`, verified
  foreground/background pairs in light and dark) in `client/src/index.css`;
  shared primitives `Chip`, `Badge`, `StatusPill`, `Alert`, `Section`,
  `EmptyState` in `client/src/components/ui/primitives.jsx`; all 42 free
  profile templates compose `profileTemplates/shared.jsx`, which composes
  the primitives. Page honesty lives in the shared layer: empty sections
  hide, no rating renders no stars, zero stats are omitted, prices format
  in the payload currency and never invent a dollar sign.
- Deletes: the invented `TemplatePresentationShell` with its category
  presentations and per-template promise/audience/highlights overrides
  (English-only marketing copy shown on every public profile), and
  `TemplateFeatureStack` with `templateFeaturePacks.js` (sample
  offerings and demand copy not set by the owner). Alpha-background badge
  guessing replaced by tone pairs.
- Gate: `client/scripts/designSystemTemplates.test.mjs`
  (`npm run test:design-system`, wired into `build:ci`) verifies tone
  contrast in both themes, primitive exports, logical-property (RTL)
  CSS, 44px touch target, 42 free templates composing shared pieces,
  deleted layers staying deleted, shared honesty rules, and
  `profileTemplates` strings in en/es/fr/ht/ar.

Default ON: no flag; the renderer always shows only the owner-chosen
template with owner-set data. Remaining template-internal hardcoded
dark surfaces and English section heads migrate onto tokens/primitives
as each template family is touched; the gate ratchets the shared layer
so new page patches cannot reintroduce the deleted shells.

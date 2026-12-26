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
template with owner-set data.

Per-template internal migration checkpoint (2026-12-19, quality
prioritized, smallest safe family first): the Care family
(care_trust, pet_services, tutoring_education, child_development)
migrated onto verified violet/indigo accent tone pairs plus the
success/warning tones, shared `ox-template-*` surfaces, and
`profileTemplates.*` keys in en/es/fr/ht/ar (83 new keys, none
unused; the gate proves both). Deleted in this family: every hex and
pale-hue class, every inline style, hardcoded dollar prices
(services now render through the shared currency-aware bar),
invented credentials/availability/requirements, and invented or
zero stats (shared StatsRow omits them). Shared-piece color defaults
are token vars now, and BadgeList/SpecialtyPill take a tone.
Gate ratchet: `MIGRATED_FAMILIES` in the design-system test fails on
hex, rgba, inline style, palette class, dollar price, or invented
claim regressing into a migrated family, and verifies accent
contrast in both themes. Remaining families (Batch1,
EventsBeautyTech, Home, Creative, Health) migrate the same way, one
family per checkpoint, appending to that list.

Template-mode depth checkpoint (2026-12-22, D-2723/D-2724): every
registry slug declares its business mode in `templateBehavior.js`
(new field-service, event and showroom modes; music/writing join
creative, tech joins trades diagnostic), each mode declares a
completable route kind that `BusinessProfilePage` routes by, and
label/CTA copy resolves through `templateBehavior.modes.*` keys in
en/es/fr/ht/ar. Admin TemplateManagement shows the localized mode.
Deleted: the never-mounted TemplateBehaviorPanel and its CSS, the
English-only headline/workflow/setup copy no surface rendered, and
the silent standard fallback for real templates. Gate:
`client/scripts/templateModes.test.mjs` (`npm run test:template-modes`,
wired into `build:ci`).

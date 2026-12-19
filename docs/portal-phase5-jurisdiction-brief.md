# Portal Phase 5 jurisdiction checkpoint brief (2026-12-19)

Emile approved the missed approved queue 2026-12-19 (skip flagged, one
builder, ordinary repo work, no deploy). Portal Phase 1 (identity/ledger)
and Phase 4 (execution home) are flagged and stay queued; this is the
smallest safe Phase 5 checkpoint that does not depend on them.
Long-term stability and quality prioritized over speed. Jurisdiction
packs are code and configurable evidence only: no legal claim, no
compliance claim, counsel validates.

## Long-term system
Shared operator shell (existing StaffScheduler labor panel) plus a
server truth layer: a versioned rule-pack registry in
`server/services/laborJurisdictionRules.js` wrapping the existing
presets as the single parameter truth. Every pack carries version,
effective-from/to, status, and source label; resolution by work date
fails closed on an unknown code, a date no version covers, or
overlapping versions, never a silent fallback pack. A manager rollout
read (`GET /businesses/:id/staff/labor-jurisdiction/rollout`) reports
every store in scope with its pack code/version/status, configured
versus unconfigured-default, CUSTOM flag, and local override count,
plus a SHA-256 evidence fingerprint over the report so an exported
snapshot can be verified later. Pay calculation paths are unchanged:
finalized pay is never recomputed by a pack change.

## Deletes
- Unconfigured store silently looking configured: a store with no
  jurisdiction row now reports as unconfigured-default (US-FED preset)
  in the rollout, named as an exception.
- Ad-hoc preset listing as the only pack truth: the jurisdiction read
  now returns registry pack metadata (version, effective dates, status,
  source) from the same registry the rollout uses.
- Unverifiable rule snapshots: the evidence export carries the pack
  registry, per-store assignments, and a fingerprint; a changed
  assignment changes the fingerprint.

## Regression gate
`server/__tests__/portalPhase5RulePacks.test.js` (registry completeness
against presets, effective-date boundary, fail-closed unknown/gap/
overlap, rollout exceptions and counts, fingerprint stability, route
permission scan), verify:i18n five locales, growth instrumentation,
client build:ci before full server suite.

## Decisions (flippable, in persona-roadmap-decisions.md)
D-2349 pack registry versioning and unverified-seed status;
D-2350 rollout exceptions and evidence fingerprint;
D-2351 no pay-path change this checkpoint.

## Parked
Effective-dated assignment activation inside the pay path, new
country/state/city packs and Haiti counsel validation, franchise
policy push with per-store exceptions workflow, legal hold, dispute/
conflict analytics, ledger partitioning/archival (needs Phase 1
ledger), retroactive recompute reports.

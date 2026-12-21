# GitHub Security findings checkpoint, 2026-12-21

Quality prioritized over speed. No deploy.

## Long-term system
Dependency and workflow security hygiene: vulnerable transitive
ranges are overridden to patched versions in the lockfile truth,
and every workflow carries explicit least-privilege top-level
`permissions` so the GITHUB_TOKEN never inherits implicit write-all.

## What this deletes
- `glob@7.2.3` (Dependabot #258, development scope via Jest 29)
  from `server/package-lock.json`, replaced by patched
  `glob@14.0.7` through a named npm override until Jest itself
  moves to a patched glob line. Runtime `archiver-utils` already
  resolved `glob@14.0.7`; it now dedupes to the same patched copy.
- Implicit workflow token permissions in `android.yml`
  (CodeQL #27, actions/missing-workflow-permissions) and `ci.yml`;
  both now declare top-level `contents: read`. Artifact upload
  needs no token write. Sibling web workflows already declared
  least-privilege permissions with `packages: write` for image
  publication and are unchanged.

## Overlap not duplicated
Dependabot PR #1057 already carries `vite 8.3.5 -> 8.4.4`
(alert #262, patched at 8.3.7) and `semver 7.8.5 -> 7.8.6`
(alert #260). Per standing instruction those bumps are not
duplicated here; PR #1057 refreshes separately and is never
merged stale red. This checkpoint therefore does not claim
alerts #262 or #260 closed.

## Regression gate
`server/__tests__/githubSecurity20261221.test.js` pins patched
glob resolution, top-level workflow permissions, and absence of
`write-all`. CI exact-head full verification is the merge gate;
alert state on default is rechecked after promotion.

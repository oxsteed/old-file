# Business hub and profile section honesty (D-3000..D-3001)

Long-term system: shared async honest state (`SectionLoadError`,
`common.sectionLoadFailed`/`common.retry` in five locales). A failed
secondary read is named with retry, stale rows stay, and no section
renders as empty, absent, or zero because a fetch failed.

Deleted: silent `.catch(() => [])` / `.catch(() => {})` secondary reads
in BusinessHubPage (managed list, vortex tokens, access codes, job
roles, offboarding, post-mutation refreshes, clipboard) and
BusinessProfilePage (six specialized public operations reads). A failed
post-revoke refresh no longer empties the token/code list.

Decisions (flippable):
- D-3000: team secondary reads settle independently; failure keeps
  stale rows and raises one named notice with retry in the team tab;
  managed-list failure warns above the business switcher.
- D-3001: specialized profile operations failure warns on the public
  profile with retry instead of the section silently disappearing.

Gate: `test:async-honest-state` asserts both files carry no silent
catch class and keep the named-error wiring. Money movement unchanged.
Live authenticated verification remains with the parent browser pass.

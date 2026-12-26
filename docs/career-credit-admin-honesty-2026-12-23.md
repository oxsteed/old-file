# Career, credit apply, and Direct admin section honesty (D-3010..D-3012)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: shared async honest state (D-2480, D-2970) on the career
  opening apply panel, the Credit participant apply page, and the
  Direct admin portal. Secondary reads fail named through the shared
  `SectionLoadError` notice (common locale keys, reused) with a retry
  that reruns the exact fetch; stale rows stay visible under the
  notice and no failed read renders as an empty section.
- Deletions: silent catches on career screener defaults, the credit
  post-submit status refresh, Direct profile settings, calendar
  assignees, and calendar customer context; the ignored career facts
  error; the unrendered Direct inbox queue error; calendar blocks and
  audit reads killing the whole calendar through one `Promise.all`;
  the credit status read clearing stale participants; and every raw
  server-English error string in the Direct portal (17 sites), which
  now use the existing translated fallbacks. Money movement, credit
  activation, and Direct writes are unchanged and server-enforced.
- Gate: `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-catch and raw-server-text classes on all three surfaces, the
  named error states, the false-empty guards, and the save guards.
  Growth instrumentation check, exact-head CI green before merge to
  `backup`.

## Decisions (flippable)

- D-3010: career screener-defaults and shareable-facts failures warn
  with retry above their fields; typed answers and stale facts stay,
  and blank preset fields never read as no saved answers.
- D-3011: a failed credit status read warns, keeps stale participants,
  suppresses the no-application checklist, and holds the apply form
  closed while status is unknown so a duplicate application cannot be
  started blind; a failed businesses read warns with retry and the
  manual business-id input only shows after a successful empty read.
- D-3012: Direct profile settings, inbox queue and detail, calendar
  blocks, audit, assignees, and customer context each fail named with
  exact-fetch retry and stale data kept; the inbox edit save and the
  settings save stay disabled while their source read is failed, the
  assignee select disables only with no stale assignees, and a failed
  case record shows the retry notice instead of no record found.

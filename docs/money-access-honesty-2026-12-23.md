# Money and access section honesty (D-2990..D-2992)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, client build, and exact-head CI, not live.

## Long-term system, deletions, gate

- System: shared async honest state (D-2480, D-2970) on money and
  access surfaces. Secondary reads fail named through the shared
  `SectionLoadError` notice with exact-fetch retry; stale rows stay
  and no failed read renders as an empty list, a zero balance, a
  missing pending request, or no workspaces and grants.
- Deletions: silent catches on job refund-request lists (customer
  and business paths, initial load and post-submit refresh), wallet
  cashback bonus balances, affiliate partner-application status, and
  Vortex workspaces, progressive-access grants, post-redeem refresh,
  and workspace-context set. Refund submit errors no longer surface
  raw server text; they use the translated failure string. Money
  movement itself is unchanged and still server-enforced.
- Gate: `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-catch class on all four surfaces, the named error states,
  the translated refund error, and the Vortex empty-state guard.
  Growth instrumentation check, full client `build:ci`, exact-head
  CI green before merge to `backup`.

## Decisions (flippable)

- D-2990: a failed workspace or grants read warns with retry and
  suppresses the no-workspaces empty state; code entry stays usable.
- D-2991: refund-request history failure warns above the form; the
  form stays usable and submit errors are translated only.
- D-2992: bonus balance and partner-request status failures warn
  instead of reading as no bonus or no pending request; the partner
  request button is replaced by the retry while status is unknown,
  so a duplicate application cannot be started blind.

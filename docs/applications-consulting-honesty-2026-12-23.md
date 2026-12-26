# Applications and Consulting section honesty (D-3060..D-3061)

Quality and long-term stability prioritized over speed. Default ON.
No deploy, legal, Coolify value, live money, or purchase in this batch.
Verification is code, gate tests, and exact-head CI, not live.
Base: `origin/backup` at `ce69ca5d1` when this branch was cut; the
coordinator stacks later if `backup` has moved.

## Long-term system, deletions, gate

- System: shared async honest state (D-2480, D-2970) on the Settings
  Applications page and the Consulting portal. Silent secondary reads
  fail named through the shared `SectionLoadError` notice
  (`common.sectionLoadFailed` and `common.retry`, already present in
  en, es, fr, ht, and ar; no new locale keys and no new inline
  styles), retry reruns the exact fetch, stale rows stay visible under
  the warning, and no failed read renders as an empty section, a
  false zero, a missing invitation, provisioning request, credit
  status, history, receipt, attachment, engagement, package, action
  item, or appointment panel. Fire-and-forget writes are out of scope
  and unchanged.
- Deletions: Applications invitation, provisioning, credit-participant,
  and access-history reads that defaulted to empty; the request-detail
  read that silently closed the editor, and the detail refreshes that
  wiped stale detail to null; receipt and attachment failures with no
  retry and stale attachments hidden. Consulting dashboard and package
  reads that defaulted to an empty portal; action-item reads that
  defaulted to empty and false zero stats; appointment-detail reads
  that hid the schedule panel; participating-engagement list,
  confidentiality, and deliverables reads that disappeared or claimed
  everyone had acknowledged. Raw server English error text no longer
  reaches the user on the Consulting portal; translated fallback
  strings render instead. Applications already rendered only
  translated strings keyed by server error code, and still does.
- Gate: one appended test at the end of
  `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-read class on both pages, the named section errors, the
  false-empty and false-zero guards, the blocked blind actions, and
  the translated-only error rule. Run
  `node --test client/scripts/asyncHonestState.test.mjs`, the growth
  instrumentation check, and exact-head CI green before merge to
  `backup`.

## Decisions (flippable)

- D-3060: Applications secondary reads (invitations, provisioning,
  credit participants, access history) warn with retry and keep stale
  rows; history and invitation empty states and the provisioning
  section suppress on error, and the partner-access request stays
  disabled while provisioning state is unknown, so a duplicate request
  cannot start blind. A failed request-detail read keeps the request
  open and any stale detail for that same request, warns with retry,
  and never silently closes the editor. Receipt and attachment reads
  warn with exact retry, stale attachments stay listed, and upload and
  remove stay disabled while attachment state is unknown.
- D-3061: Consulting dashboard failure is not an empty journey: the
  start-your-journey hero, packages, and steps suppress, the warning
  offers retry, participating engagements still render, and a failed
  dashboard refresh keeps stale sessions under the warning. Packages
  warn in place with stale packages kept. Action-item failure warns,
  keeps stale items, suppresses the no-items claim, and shows a dash
  instead of false open and overdue zeros. Appointment-detail failure
  renders the warning with retry instead of hiding proposals,
  attendance, and cancellation, above stale detail when there is any.
  Participating engagements warn with retry and keep stale rows; a
  failed confidentiality read suppresses the all-acknowledged claim
  and blocks blind acknowledgment, and a failed deliverables read
  keeps stale deliverables under the warning.

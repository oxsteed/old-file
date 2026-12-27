# Franchise application document scope and upload durability

The local private franchise application document family retains identity,
entity, capital/financial and territory-plan documents, including rejected
records. The existing applicant detail intentionally denies an outgoing
original applicant after approved/launched handoff (G12-B1), while the
specific download remint and upload endpoints previously used the broader
historical applicant-or-owner check. A former applicant who knew a document
UUID could still mint a short-lived bearer URL. The upload inserted bytes
before the row, with no durable cleanup reservation on rollback/process
failure. An admin document review could cross a committed territory archive
between the open-territory middleware read and its unguarded write.

Exact repairs: same existing detail audience predicate applied to document
remint/upload (current nondead owner OR original applicant until approval/
launch; original applicant may continue reading their rejected/archived
record). Existing dead territory mutation 409 retained for the historical
authorized actor; unrelated actors remain hidden. Read-time applicant bundle
rechecks ownership before minting file URLs. Legacy proof link format and
HQ auth/TOTP/global manage_operations route remain unchanged; no new
grants. HQ review locks the same application row and rechecks existing open
state before document modification; reject reason, state, audit event and
notification behavior remain unchanged. Prospective upload validates exact
actor and open state before putting, reserves an exact fresh source key
durably before put, then locks its live same-reason reservation plus actual
current application state/owner in the insertion transaction. Document row
and activity commit together. On failure or ambiguous commit only refresh
that staging reason; worker locks exact queue and checks every retained
document reference, regardless of review status. No direct deletion,
plaintext scan or retention/hold/CASCADE change. Existing accepted generic
multipart file types, malware scanning, byte limits and EXIF behavior are
untouched; original filename/audit copy remains existing debt.

Red evidence in actual PGlite route fixture: pre-fix outgoing applicant
remint returned 200 rather than 404; prior admin open-state middleware
observed approved, then fixture committed archived before controller,
yet document row became accepted. Green 19/19 focused tests (actual
synthetic router + rollback/committed object and handoff during put,
lifecycle, impersonation); full migrated G12A check extended for actual
handoff/archived route parity, optional CI. No real identity documents,
network storage, notifications or actual users accessed.

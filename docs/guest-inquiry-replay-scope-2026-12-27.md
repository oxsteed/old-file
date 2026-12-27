# Guest inquiry retry scope remediation

Public guest inquiry creation now requires exact existing request scope
before returning an idempotent retry response. Client request identifiers
are retry selectors, not independent authorization. Both legacy and
leave-message replay paths reject mismatches with a generic 409, do not
issue new credentials or repeat notifications on conflicts, and preserve
same-intent retries and existing authorized guest history access.

The legacy matcher checks the stored initial request/message, current
matching destination and creation route. Known subsequent support target
reassignment is not treated as proof of the original target; ambiguous
retries fail closed. Historic target evidence that no longer exists
is not reconstructed. A separate immutable future intent record may be
reviewed if needed. Existing token, OTP, claim and retention policies
remain unchanged.

Verified on disposable PostgreSQL/PGlite using real controllers and mocked
external dependencies: 41/41 tests across six suites, zero skips. Exact
retry, normalization, conflict and cross-route scope rejection, known
reassignment, authorized history, duplicate create conflict and no duplicate
side effects passed. Concurrent submissions used a single serialized
disposable engine; not a native multi-connection concurrency proof.

An independent pre-existing leave-message deadline constraint inconsistency
was reproduced; this remediation does not change that schema, status or
workflow. No migration, production access, real user information, provider
calls or encryption source-gate activation.

# Staged guest inbound body (source OFF)

Scope only guest_profile_chat_inbound.message. The original schema and
repair migration permit NULL; empty string and a real body are different.
Existing leave-message insert, legacy session insert, modern pending
verification insert, and first-message COALESCE update retain their existing
transaction boundaries, idempotency, actual persisted first body, metadata
and conflict handling. The stage wraps each standalone write in one
transaction with its sidecar; existing transaction callers reuse their
transaction. In source-off mode the original SQL and fallback remain.
Staged old-schema metadata-column fallback still seals the original in its
own transaction and never falls back to plaintext on encryption failure.
The pre-existing leave-message deadline schema inconsistency remains
independent; not altered by this migration.

Exact typed nullable body under explicit messaging DEK v2 authenticated by
immutable session UUID, nullable original client request UUID, field and
nonnull presence. Sidecar is not exposed by legacy wildcard DTOs. Existing
scope changes (helper/support assignment, business, guest claim) do not
rebind immutable body identity or grant access. Old body/key updates
invalidate shadow; existing session deletion cascades. The nonnull marker
is operational: unread count includes an empty stored body but not NULL,
consistent with existing SQL. Strict list uses that marker and authenticates
the returned snapshot/marker before any output; same SQL snapshot covers
count and projected rows. No new user scope, role, quote, payment or claim
rules. Strict metadata-only projection for artifact access that doesn't
consume the message. Scoped inbox/list/detail, fallback history, guest
session, existing break-glass audit and verified-account claim use explicit
authenticated body only when strict mode is independently enabled. When
both guest child and inbound gates are selected in synthetic tests, latest
message preview combines the actual scoped child and original inbound
fallback as before. A true empty/null strict seed does not invent content.
Legacy normal behavior remains unchanged. Exact replay scope remains
governed by the separately reviewed retry remediation.

Exact values capped at 64KiB UTF-8; oversized older values fail proof, not
truncated. Bounded owner tool rejects before DB initialization while stage
OFF; later --owner-approved-bounded-run --after-id START/UUID --limit
1..100, backfill/verify/rotate only. Per-row locks, prior source equality,
authenticated presence and active key parity, no payload output. Known
pseudonymized guest/claimed subject blocks owner proof before body read; no
guessing unlinked historical associations, no new erasure or retention
policy. Existing inactivity retention (default 180 days, configurable at
least 30) and authorized deletion/FK cascades unchanged.

All three source gates literal false. Original plaintext remains named
debt. Guest transition queue and other support/business mirrors remain;
claimed primary mirror is a separate staged family. Modern guest child's
original independently committed insert precedes first-body maintenance;
a failure in that pre-existing saga may leave the inbound seed missing or
stale and later idempotent retry does not necessarily re-run it. This stage
does not reconstruct content from another table or widen delivery policy.
Complete migration coverage and operational proof across all copies and
legacy compatibility, privacy/subject retention and access replay remain
cutover blockers. Mark-read behavior is unchanged, not a new promise of
atomic read-cursor and response. No real messages, credentials, providers,
payments or production.

Verification: 73/73 Jest tests in ten suites, zero skips, actual disposable
PGlite with canonical guest/body migrations and real scoped controllers.
Three insertion shapes, actual persisted first value and second-message
COALESCE, atomic rollback, known missing legacy counter fallback, null vs
empty and unread count, guest bearer and helper/provider scope including
assigned business membership expiry, combined strict child/inbound latest
preview, authorized history/detail, exact same/corrupt replay refusal,
admin mandatory break-glass row before plaintext release (optional secondary
audit table not in fixture), verified-account claim exact real seed,
authenticated presence tamper/foreign exclusion, owner rotation and
known subject block, delete cascade. Existing guest message, authorization,
idempotency and contact regressions pass. Single disposable PG engine, not
native concurrent production timing or full fleet/ACL activation proof.
Registry 20,918 columns/1,706 tables/553 JSONB/105 encrypted/5,613 debt
unchanged/267 hashed; contact inventory567 exact zero pending, migration
history passes exact wave13 parent and corrected retry base. No production
work or activation.

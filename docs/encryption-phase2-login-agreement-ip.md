# Login agreement IP evidence — staged, not activated

Two actual application INSERT paths: authController password login inline
agreement logging (after existing session issuance/CSRF), and loginAgreementService
shared passkey/2FA completion. The existing code selects IP from forwarded
header/socket/request fallback and stores raw-or-null in login_agreements,
alongside typed full name, user agent, agreed_at. Legacy values may be raw,
opaque or previously hashed; no IP interpretation, new capture, normalization,
rehashing, truncation or change to consent hash is introduced.

One helper preserves the two exact preexisting SQL forms and parameter order
while hard-off. Password/2FA/passkey authorization, signature name validation,
session issuance, original nonfatal agreement logging and independent
user_consents writes are unchanged. In particular, the shared service still
uses hashIP for its consent hash exactly as before and the password route's
independent consent block remains untouched. A staged sidecar insert failure
rolls back the parent agreement, throws a sanitized error into the existing
nonfatal agreement logger, and the independent consent path retains its old
behavior. No new acceptance requirement or session decision is added.

Canonical migration 153 defines BIGSERIAL agreement ID, NOT NULL user UUID
FK/cascade, original signer, nullable IP/agent, signed timestamp. No direct
application IP read, lookup or equality predicate, export or other write
to this table was found. The separate user_consents version history is not
a substitute for original agreement evidence, and no version/digest mapping
is invented for the agreement row (schema has no version or text field).
Other legal evidence, login history/session IP and user-agent/signer debts
are distinct from this IP checkpoint.

Additive migration 20261227053800 creates a private FK shadow for exact
nullable IP evidence. The v2 identity DEK is explicit wrapped, with distinct
context bound to typed bigint ID, owner UUID, exact original signer,
agreed_at microsecond epoch, and exact nullable UA. SQL NULL, empty, Unicode
and historical opaque values are authenticated distinctly; source remains
verbatim, no owner guess. Unrepresentable or >64KiB IP or contextual source
is a visible proof blocker, including oversized historical agent. Canonical
owner NOT NULL is verified; unexpected legacy schema refuses rather than
assigning a subject. Source/context changes invalidate only the shadow;
original hard-delete/cascade retained, no independent deletion policy.

Both literal source-only gates remain false. No runtime read projection or
blind index; dedicated bounded owner maintenance uses actual schema/FK/
trigger proof, repeatable-read read-only aggregate coverage, parent locks,
exact source CAS and prior shadow CAS for authenticated retired rotation.
Present corrupted/mismatched data never overwritten; no generic single-column
binding rotation claim. Full proof still requires separate production
approval; original named debt remains unchanged.

Synthetic canonical PostgreSQL (PGlite) tests exercise actual shared
recordLoginAgreement and both exact insert forms, nullable/opaque raw source,
original signer/time, consent hash/version parity, rollback and nonfatal
shared consent behavior, owner FK/auth guard, exact current and retired
proof, timezone independence, old-source invalidation/delete cascade,
oversize and disabled trigger. 11 focused + 111 existing auth/2FA/passkey,
admin security and registry tests passed. Registry gate: 20,968 columns,
1,718 tables, 118 encrypted, 5,613 named plaintext debt on this exact base.
No real login, user, acceptance, service call, key or production change.

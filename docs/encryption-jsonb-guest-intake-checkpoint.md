# Guest profile intake private JSONB snapshot — source off

This additive checkpoint implements only guest_profile_chat_intakes.fields
and responses from [the existing inventory](guest-intake-jsonb-key-path-design.md).
It does not encrypt or transform title/description, guest sender names/emails,
historical marker copies, the guest-body column, claimed primary messages,
notification copies or other JSONB. Both original columns remain in the debt
registry; there is no plaintext retirement, production census or activation.

Migration 20261231004120_guest_intake_jsonb_envelopes.sql creates a private
sidecar with the exact intake FK and two v2 strict typed envelopes. The
original JSONB text is read directly as fields::text and responses::text
from PostgreSQL. The encryptor validates a known field/answer shape and wraps
the exact text as a single classified content value; it never rebuilds JSON
from JavaScript, and protects dynamic field-ID names as well as answers.
SQL NULL is an authenticated typed null, distinct from text null, empty
object, absent key and empty string. No operational filter is added or changed.
The immutable binding includes exact intake, session, helper and nullable
business identity and distinct field AAD. Wrong row/scope/field, malformed,
bootstrap and unknown/special/duplicate fields fail closed. The bounded
source size (256 KiB per value), max field/option lengths and dynamic suffix
ID bound are staging limits, not an assertion that all historical rows fit.
Any incompatible old shape/length requires quarantine and owner review.

The three existing transaction writers invoke a no-op hard-off hook after
canonical insert/update and before the unchanged literal historical marker
write, parent counter and COMMIT. In a later reviewed staged writer release
the hook would capture the exact scoped current parent/provider and snapshot
on that same transaction client. No external notifications/broadcast behavior
is changed. A parent-only old writer has no private-sidecar access: narrowly
scoped fixed-search-path SECURITY DEFINER triggers invalidate exact derived
ciphertext on base content or parent/provider change. FK cascades preserve
existing parent retention. Other runtime readers are untouched: no strict
reader or maintenance CLI/API is shipped. There is no automatic production
backfill, rotation, decryption, copy removal or secret access.

Before activating: review exact actual historical shape/size/ownership
counts, parent/provider role and guest-token scoping, restricted actual
database ACLs and key readiness; verify writer/marker transaction and
old-version rollback compatibility; implement an owner-scoped bounded
parent-before-intake-lock sweep with explicit compare/auth/parity proofs
and active/retired generation counts. Unknown, corrupt or changed scope
must remain blocked. Strict read requires post-ACL projection and exact
snapshot parity with source proof; do not expose sidecar metadata or fall
back to plaintext. Guest and claimed primary marker copies remain independent
debt and require their own verification, retention and erasure proofs.

Synthetic unit coverage lives in guestIntakeJsonbEncryption.test.js.
node server/scripts/guest-intake-jsonb-sql-check.cjs with the existing
disposable PGlite module exercises the original and new migrations,
exact PG JSONB text, typed SQL/JSON null distinction, case-sensitive IDs,
explicit wrapped key, wrong row/session/provider/field, restricted old writer
invalidating only derived copies, transaction rollback and deletion cascade.
No production rows or keys were inspected. Native protected CI and actual
restricted production role/activation proof are separate requirements.

Native PostgreSQL 16 proof is additionally reproducible with
PG16_BIN_DIR pointing to the installed PG16 bin directory and
node server/scripts/guest-intake-jsonb-native-check.cjs. The script creates
its own unique private disposable cluster, random credentials, and explicit
loopback port, verifies server data directory/version and actual login role
identities before queries, applies the exact two migration files, and always
stops/removes only its own cluster. It uses 16 MiB shared buffers and four
clients; no Docker, DSN, external service or existing database is consulted.
The native proof specifically exercises genuine independent restricted LOGINs,
no legacy private-table read/update/direct trigger execute, two observed
pg_blocking_pids waits (staged parent/intake before old writer, and old
parent-provider update before staged capture), scope invalidation, NULL
parity, rollback and retention cascade. Native test credentials and content
are synthetic only; operational ACL and cutover review remain outstanding.

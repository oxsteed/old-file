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

## Source-off compatibility hardening (successor to 07ea800e)

The real response controller uses ordinary JavaScript objects to read and
store values by caller-provided field ID. A missing value with field ID
`toString`, `hasOwnProperty` or another inherited Object.prototype name
can resolve to a function and be coerced into a nonempty answer; the prior
shadow validator rejected only three reserved IDs. The staged parser now
quarantines **all** inherited prototype names plus the explicit `prototype`
name. The refusal is in the already hard-off shadow capture only, so no
legacy controller response, persisted content, or route behavior changes.
Case-sensitive ordinary IDs remain allowed. The existing private-field
boundary stays exact: all contents of the fields and responses values,
including caller-controlled dynamic keys; operational IDs, title/description,
status, counters and timestamps retain their current separate classifications.

The native check now authenticates actual restricted-role snapshots against
wrong row/session/helper/business, swapped field ciphertext, and a separate
wrapped key, and rejects each reserved-name mutation in an isolated
transaction. Every rejected mutation rolls back both the old source and
previous authenticated snapshot. Existing native concurrency, restricted
role and deletion proofs continue to pass.

Activation remains blocked by: (1) exact count-only historical shape/size
census and remediation policy for ambiguous IDs, including fixing genuine
legacy writer semantics before the staged gate is enabled; (2) approved
least-privilege deployed writer and parent ACL/guest token proof; (3) bounded
parent-before-intake-lock backfill and exact source/shadow parity; (4) strict
authorized reader integration and retirement of every marker copy in guest
and claimed messages, including history, retention and erasure; (5) a
verified backup/recovery receipt and full protected CI. No new migration,
production operation, registry-debt adjustment, key access or gate change.

## Exact one-row owner-only copy and strict reader readiness (hard OFF)

The source-only candidate still uses the exact existing sidecar migration
20261231004120, with original fields and responses preserved. The three
actual writer transactions retain their staged capture hook before marker
write/commit. Strict candidate hydration authenticates source and current
shadow from one parent-bound snapshot after the existing provider or
guest authorization, before relying on saved fields/responses; newly
captured updates verify the exact snapshot before composing the
historical marker. DTO absence and typed SQL/JSON null are preserved,
operational title/status/time fields untouched. A separate strict GET
branch first discovers only the parent ID; then locks the parent and
rechecks the exact current guest token or provider reply scope using
existing helpers, only afterwards reading private values. No secret
or envelope is exposed. Legacy GET and controller output remain
unchanged while STRICT_GUEST_INTAKE_JSONB_READS=false, and strict read
requires the actual staged writer. No runtime activation in this proof.

A read-only count-only query is exposed as EXACT_INTAKE_CENSUS_SQL:
total, expected fields-array/responses-object count, solo-helper and
business-scoped row counts; no identities or content. Exact owner-only
maintenance is separately literal OFF. The test-only one-shot first
proves explicit dedicated wrapped JSONB generation and full-table role
visibility, sets bounded timeouts, and holds parent -> intake -> sidecar
table locks with application writers drained. Exactly one matching source
row, equal parent/helper/business identity, active nonerased helper and
either solo helper or current business owner are required. Delegated
business assignments need separate historical authority proof and
conservatively refuse. It never reveals actor or source values. Unknown
field shape, wrong owner, malformed shadow or retired generation blocks
the entire transaction. Existing exact source bytes and all status/time
metadata are matched, both authenticated current-key envelopes read back
together before the count-only strictReady receipt; dry trial cannot
claim persisted coverage. Original source fields, responses and metadata
are unchanged.

This is copy/strict-read staging, **not full guest intake encryption**:
original JSONB columns remain plaintext, and historical guest/helper
marker messages plus claimed primary copies, titles/descriptions, other
export/search paths and legal retention require their own coordinated
read/write retirement proof. Strict hydration relies on canonical
plaintext comparison and cannot retire those columns until separately
reviewed read/write representation changes. An old compatibility
binary can still read original fields; old writer changes deliberately
invalidate sidecar. A rollback must either stay in maintenance or
reprove/repair complete current sidecars before resuming strict mode.
No claim of encrypting real content, no source/registry retirement.

Native PostgreSQL16 proof extends the already mandatory CI native
script using exact migrations, actual restricted LOGINs and a separate
fixture-only exact maintenance role. It passes exact-one dry/apply
receipt, idempotent retry, old writer invalidation, owner mismatch/
inactive helper/delegated business rejection, malformed prototype
fields, synthetic corrupt-shadow trigger rollback, same source parity,
current-generation proof, retired-key refusal, scope read denial and
retention cascade. Existing source-off, ACL and lock-wait tests remain.
Before activation separately review actual count-only shape/solo scope,
existing protected role permissions, key/recovery, strict guest/provider
mounted ACL workflows, real historical markers/claimed copies, and
controlled rollout with compatibility rollback.

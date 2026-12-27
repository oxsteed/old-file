# Access-request supporting evidence: staged object encryption

## Scope and authority
This is a source-hard-OFF additive batch following the separate durable
attachment compensation repair. One existing access-request attachment
BIGSERIAL row holds one original private object (key is generated under
`access-requests/<exact request BIGINT>/<128-bit random>[extension]`).
Migration 20261227042400 adds only an opaque random shadow key, fixed
format and creation timestamp; registry treats these three as operational
metadata, not encrypted fields or eliminated debt. No original object, note,
filename, decision, applicant answer, case status, grant, hold, or historical
record is rewritten. No original object scan or deletion is scheduled.
The existing 10 MiB limit, five-file cap, file sniffer and malware scanner
remain. Retention policy says supporting files stay with the case; existing
explicit applicant detach while draft/needs_information remains the only
normal detach mechanism. Existing request/user FK cascade is unchanged; its
relationship to physical erasure and indefinite-record retention requires
separate legal/owner review before any plaintext sweep or deletion redesign.

## Staged security and lifecycle
Both source flags (STAGE_ACCESS_REQUEST_ATTACHMENT and
READ_ACCESS_REQUEST_ATTACHMENT) are literal false and operator CLI refuses
before importing DB/storage. No env, request, or CI proof enables them.
Future staged writer uses explicit wrapped uploads DEK and OXSTEED_KEK,
independent random source/shadow keys, durable queue before each put, exact
reservation lock and actual source read-back, authenticated full binary
canonical v2 envelope over immutable attachment ID, parent ID, uploader
UUID, original key, opaque shadow key, MIME, exact byte length and cleaned
filename. Restriction/assignment and current case status are deliberately
not cryptographic identity: they can legitimately change and are checked
live for access. Exact source key must match the row parent, type/size and
existing sniffer must agree; unknown/malformed data fail closed. No direct
cleanup on ambiguous commits. Both original and shadow references in every
case state (including restricted evidence) fence the cleanup worker; detach
queues both only within the existing transaction. Shadow-only aged orphan
inventory may explicitly queue exact 256-bit opaque namespace keys, after
rechecking references and then via same fenced worker; never scans source
plaintext. Delayed remote puts after process death remain the existing
distributed storage orphan issue; bounded owner shadow scan is a mitigation,
not proof of absence.

Existing reviewer endpoint stays unchanged OFF (signed short-lived legacy
link with metadata). Strict capability returns no signed URL or object key;
same authenticated endpoint with content=1 authorizes exact request/capability
via current reviewer role and grants, denies self-review, enforces existing
restricted rule (assigned reviewer or super admin), then decrypts bounded
bytes, rechecks live authority and exact attachment/context before release.
No-store, nosniff, attachment disposition and restrictive CSP. No new applicant
download grant. Existing reviewer panel requests Blob with current scope and
auth epoch, aborts prior request on unmount/version change, validates actual
returned bytes, revokes temporary URL. No external URL is requested in strict
mode. Ciphertext prefix denied by generic signer and local signature verifier.
No provider, model, account, or actual document has been accessed.

## Separate proof/activation responsibilities
Future explicit owner-only bounded batches (<=10) of backfill, verify, rotate
and shadow-only scan. Owner counts all retained attachment rows including
restricted/closed, starts verify from cursor 0, compares total/high-water for
each batch, verifies every original byte/MIME/size against authenticated
shadow and current explicit key generation; missing, stale-generation,
corrupt, or changing scopes block readiness. Every row including retained
legacy rows must be accounted for. Repeat complete census with deployed
writer and quiesced changes, verify permissions and wait out existing signed
legacy bearer links; check retained references and owner key custody and
restore drill. Do not treat a single page, test, timestamp, missing-count-only
or code merge as activation permission. Compare exact database coverage and
storage audit independently; no automatic source removal. Explicit separate
review/approval required for both flags, and later plaintext migration only
after retention/CASCADE review and verified rollback plan.

Tests use synthetic memory storage and disposable PostgreSQL WASM, no real
object or account. Existing migrated DB reviewer tests remain optional local
skip and protected CI reruns against disposable PostgreSQL.

Frozen local checks: focused eight server suites 55 passing (14 optional DB
tests skipped), strict HTTP suite final 9/9 including source-OFF legacy
download and pre-query denial; contact inventory 2/2; real reviewer
DecisionPanel browser fixture plus reviewer static checks 12/12. Registry
gate and append-only migration history pass. The PGlite owner-batch fixture
uses one isolated connection for reservation SQL; production uses independent
durable compensation, verified separately using real SQL transaction fault
simulation in the legacy safety fixture. No claim of production sweep, key
custody, storage reconciliation, or activation.

# JSONB checkpoint: Media verification request notes (inert)

Scope: `public.media_verification_requests.details.notes`, S3 owner free text
that may contain S2 evidence. The existing key classifier explicitly assigns
`notes` S3. No other JSONB key or column is classified as complete by this
checkpoint. Keep the current registry's plaintext-debt entry: no backfill or
production encryption is active.

## Inventory

- Owner write: `mediaVerificationController.createRequest` inserts a new row
  or resubmits an existing needs-changes row. Both call the same writer;
  request UUID generated before insert for stable AAD. Input cleaning permits
  only an optional string note, as before.
- Owner read: `getCenter` returns scoped requests via requester UUID and
  entity predicates. Duplicate and newly created/resubmitted responses decode
  only the known notes path. Reviewer list uses the same decoder within its
  existing reviewer route. Maker/checker processing uses only status, entity
  and requester IDs, never the details payload.
- There are no SQL predicates or indexes on details or notes; request status,
  entity, ownership and chronology predicates are unchanged. No payment,
  contact, approval or identity changes. No other details keys are known non-sensitive keys from the inventoried writer; all historical keys besides notes remain unknown. Operational columns outside details (status, entity, timestamps and ownership) stay queryable. Unknown historical keys are preserved
  in compatibility mode and quarantined during backfill; strict mode rejects
  them rather than guessing. Null and absent values retain their original shape.
- Authenticated per-value v2 envelope uses existing jsonb DEK and AAD
  `media_verification_requests/details:notes/request UUID`, not a whole-payload
  wrapper. An invalid/authentication-failing marker never falls back to plaintext.

## Activation boundary

All three source constants (write, strict read, backfill) are literally false.
No environment switch, production API route or CLI enables them. The runtime
compatibility reader accepts legacy plaintext and authenticated notes envelopes.
Only the offline synthetic test seam can exercise enabled transforms and CAS
using an explicitly supplied fixture database and fixture key.

After separate review: prove all reader binaries compatible and the deployment
has a validated explicit-wrapped jsonb keyring and distinct dedicated OXSTEED_KEK (never a derived bootstrap generation); enable writes first; validate actual writer
coverage and authorized output; then enable a separately reviewed bounded,
owner-scoped backfill. Dry run returns counts only, with keyset continuation
and explicit owner UUID. Limit 1–200 per batch. CAS on owner, row ID, and
original JSONB prevents clobbering a concurrent edit and preserves updated_at.
Classify separately any quarantined historical shape. Strict read remains off
until verified coverage and zero plaintext are demonstrated, including
quarantines and races. Do not change registry protection or debt counts
before that evidence exists. No production action was performed.


### Operator invocation and proof (future reviewed release only)

No production entrypoint is shipped; `backfillOwnerDetails(db, options)`
is deliberately inaccessible while its source gate is false. After a
separate reviewed maintenance release and owner authorization, invoke that
export from the approved maintenance runner with its authorized DB adapter
and explicit requester UUID, `apply:false`, `limit:50`, and
`afterId:null`. Advance using the returned keyset cursor; repeat with
`apply:true` only after reviewing dry-run counts. Never pass production
keys on the command line, expose this export in an API, or log note values,
envelopes, SQL bind parameters, or row content. The output is counts, the
nonsecret active key ID and an opaque continuation UUID only.

Activated writes, strict reads and backfill all validate the dedicated KEK
and explicit wrapped keyring, with an active non-bootstrap jsonb generation.
Compatibility reads may authenticate existing old ciphertext with its
available key; no new activated write can use bootstrap derivation. Every
proof scan authenticates envelopes under row/key AAD, counts the current
active generation versus readable retired generations, and counts absent,
empty and null notes, null details, unknown keys, malformed/authentication
failures, pending plaintext and races. Empty and null values are counted as
non-content; their original representation is preserved. Unknown or corrupt
rows block a coverage claim. This per-owner bounded scan is not global
coverage evidence: all owners and all pages must be accounted for, with
reconciliation for concurrent writers and another final scan. No rotation
of retired ciphertext occurs here; a separately reviewed authenticated
CAS rotation pass is required before retiring keys or claiming all
nonempty notes use the current generation. Changing active key ID invalidates
previous generation coverage; keep old keys until fresh proof and retention
requirements are met.

## Successor owner-and-entity-bound typed note path

The previous inert v2 note codec authenticated only the request UUID. The
actual schema does not make requester_user_id or entity_id immutable, so
a preserved row-only ciphertext is not affirmative proof of the requester
or owned entity's historical scope. A new opt-in typed path envelope now
binds request UUID, actual requester UUID, exact business/restaurant kind,
actual entity ID (canonical decimal string) and the notes leaf using the
strict JSONB codec with explicit wrapped key. All other details keys are
unknown and forbidden in the typed path; operational status/entity/time/
reviewer columns remain untouched. Notes must be losslessly representable
text within the actual 4,000-character writer bound. No null/unknown
reconstruction, classifier expansion or other provider workflow change.

Owner create/resubmit and its requester-scoped center projection now pass
actual context from their existing owned-entity/owner predicates; admin
list uses the already-selected requester/entity columns. Existing plaintext
legacy writer output and row-only compatibility read remain unchanged when
the source gates are off. Typed marker compatibility reads authenticate
full context and never fall back to plaintext or expose raw envelope.
Strict mode (still OFF) requires the new owner-bound representation.
Old readers cannot understand typed envelopes; deploy and verify all
compatibility readers first. Do not enable writers in mixed versions.

The owner-scoped backfill entry point is still unconditionally blocked.
The future test-only planner uses exact requester scope, keyset, limit,
current vs retired generation proofs, and exact CAS on request/owner/entity
type/entity ID/original JSONB. Existing row-only encrypted notes are counted
and quarantined, not silently re-encrypted into the new format without
historical owner/entity continuity proof. Unknown shapes and malformed
typed markers also quarantine. No status, reviewer, or timestamp update.
Original fixture-only legacy proof remains available for backwards
compatibility tests, not the future maintenance runner.

Native PostgreSQL16 test server/scripts/media-verification-owner-details-native-check.cjs
uses exact migration 737 in an isolated cluster, synthetic users, actual
restricted LOGINs and explicitly fixture-only requester RLS/grants. It
proves owner/entity substitutions and wrong wrapped key fail, no cross-owner
read/conversion, unknown or nested shape rejection, row-only historical
quarantine, original OFF writer/no maintenance SQL, rollback, exact
scope-change CAS refusal, unchanged status/timestamps, user cascade and
subsequent valid conversion. No actual media verification/provider call.

Activation still requires actual schema/role/writer/reader deployment
proof, historical owner/entity continuity decision for any old row-only
ciphertext, count-only exact shape and generation census, independently
reviewed bounded maintenance with races reconciled, owner/admin private
rendering mounted tests, retention/export and encrypted restore, and
compatibility rollback version. Ownership changes of the underlying
business/restaurant and legal erasure need review independent of the
request row. No gate enabled, migration added, production key inspected,
or registry debt retired.

## Exact one-row controlled maintenance readiness (source OFF)

A separately approved count-only census can execute EXACT_NOTES_CENSUS_SQL
exported by the security module: it reports total, exact nonempty plaintext
notes shape, exact typed-marker shape and historical row-only marker count.
It returns no owner IDs, row IDs, private strings or ciphertext. Shape
counts are not evidence of parity, authentication or current generation.

The test-only exact-one maintenance proof acquires a new dedicated connection,
starts a transaction with bounded lock/statement timeouts and full-table
visibility required, then locks media_verification_requests SHARE ROW
EXCLUSIVE. It accepts precisely one row with exactly one nonempty plaintext
note or an authenticated current-generation owner-bound marker, zero
row-only markers, and no other shape. It locks current active requester and
actual business/restaurant owner entity according to existing controller
predicates. Existing row-only envelopes, absent owner/entity, changed scope,
unknown shape and readable but retired generations all refuse. The proposed
conversion authenticates original exact content in memory and updates only
the exact request/owner/entity/original JSONB under lock. The final readback
authenticates content and current generation, compares status and all
review/submission/update timestamps, and reconfirms complete typed-only
coverage while still locked. The receipt reports counts only plus the
nonsecret active generation ID; strictReady is true only after full
authenticated current-generation coverage, never a dry-run plaintext trial.
All errors roll back and return a generic failure. No real data or keys
are read in this rehearsal.

The actual exact maintenance export has its own independent literal gate,
EXACT_MAINTENANCE_ACTIVE=false, separate from generic BACKFILL_ACTIVE=false.
A separately frozen, owner-only maintenance artifact may enable only
EXACT_MAINTENANCE_ACTIVE while the application/worker are drained; that
artifact must never run as a production web/worker binary. Generic
backfill remains OFF. The separately reviewed runtime release may enable
the compatibility writer and strict reader only after the real exact
strictReady receipt. Runtime must keep both maintenance gates OFF. The owner may authorize
a maintenance window, halt old writers/workers, verify exact current
schema/key/backup/reader binaries, run the count-only census, and only if
it matches the exact-one contract run the approved tooling inside the
transaction with its dedicated maintenance connection and no logging of
raw SQL bind values. The operator must have full-table visibility and
specific table/row-lock privileges; never provision unrestricted access
to application roles. No retry on a changed count, ambiguous historical
marker, unexpected ownership, stale snapshot or current generation.
After a verified strictReady receipt and while the approved drain remains
in force, a separately frozen strict-read source revision may be deployed.
Do not enable strict reads from synthetic results or shape-only census.
Rollback must use the typed-compatible reader revision, not an older binary.

Native PG16 test now proves filtered-role census refusal, exact one-row
dry-run leaves plaintext unchanged and strictReady false, row-only and
wrong-current-owner cases refuse, a synthetic database trigger causing
unexpected status drift rolls back the entire conversion, actual current
generation receipt, idempotent retry, and retired-generation refusal in a
second restricted maintenance LOGIN with full visibility for the isolated
fixture. The only temporary fixture grants are on the exact media table
and parent identity/ownership tables; no actual role changes. Both native
cohorts remain mandatory in the kernel-isolated protected CI step.

### One-deployment strict activation boundary

The approved operator can run the one-shot exact maintenance artifact
against a drained application only after the exact scope census, key
continuity and encrypted backup verification. The strict runtime source
may be built in advance, but it must not be started before the real
transaction commits with strictReady=true under the intended current key.
No source gate is dynamically inferred from an unverifiable receipt or
environment variable. With the maintenance and strict runtime artifacts
separate, one code deployment suffices after the isolated conversion:
prebuilt strict writer/reader app starts only after proof, while both
maintenance flags remain false in the web/worker artifact. A deployment
or strict proof failure before opening traffic requires rollback to the
reviewed typed-compatible version; an old binary that predates
readDetails owner-bound typed marker support is not a valid rollback.
A compatibility rollback with writing disabled must remain in maintenance
or be replaced by a verified compatibility writer, because reopened
legacy writes would reintroduce plaintext. Any subsequent strict
activation needs a fresh exact census and current-generation proof.

## Hypothetical strict runtime artifact — not approved for start

This separate frozen source revision selects WRITE_ACTIVE and
STRICT_READ_ACTIVE, with both maintenance gates still false. It must
not be pushed, merged or started before the owner approves the exact
maintenance and the real current-key strictReady receipt is independently
verified under a continuous old-writer/application drain. Synthetic
PG16 checks prove correct strict runtime writer output, strict reader
refusal of legacy plaintext and row-only envelopes, and actual typed
compatibility path context; the revised controller/Jest fixtures must
pass protected CI before release. This is preparation, not evidence
of any live encrypted field. Keep the earlier owner-bound-compatible
revision available as the maintenance-only rollback; pre-typed legacy
reader binaries cannot safely serve converted data.

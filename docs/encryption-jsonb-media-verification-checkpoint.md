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

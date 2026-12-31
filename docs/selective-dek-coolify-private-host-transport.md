# Staged local Coolify key phase transport

Source only; no actual installed owner/fence trust policy or live entry.
Repository `createPrivateCoolifyHostTransport()` refuses before reading inputs because exact private install pins are null. The isolated
fixture factory is test-only, accepts **fixture-mode** attestations and an
injected fake subprocess runner. It does not authorize real Docker access.
There is no CLI, automatic release hook, or application import.

## Authority and exact target

Owner approval originates in the authenticated owner's exact scoped ChatGPT
reply, not a signature from an owner-held cryptographic key. A future
independently reviewed **trusted local coordinator** must authenticate that
reply and the corresponding question/approved scope, then issue an
operation-bound local approval attestation (message ID/digest, question digest,
nonce, source, backup, expected package and three full config/assignment
digests, exact selected purposes/version, approved maintenance scope and
expiration). The local attestation signer must be pinned in the private
installed trust policy; its signature attests the coordinator's verified
observation, never purports to be the owner's own signature. No such actual
signer, owner proof or trust root is provisioned by this source.

A distinct trusted fence observer must measure the actual route closure,
stopped old application and every worker, absence of competing deployments,
held backup and release leases and direct writer census. Its fresh signed
response binds the exact target profile and owner attestation, nonce, random
challenge, phase, step, plan/journal digests and evidence hashes. It is
rechecked before and after each inspect/mutation/readback and immediately
before possible mutation. Proofs expire within 30 seconds; challenge replay,
wrong signer/scope, unavailable or nonpositive evidence all fail closed.
The fixture's signed local evidence is not real physical closure; future
operational trust policy and independent authenticated measurement are
mandatory. No generic caller boolean establishes actual authority.

The signed explicit target is exact local Coolify container ID and image ID,
dockercompose application UUID, independently observed profile fingerprint,
DB server/database/session identity fingerprint, existing row ID, initial full
raw snapshot and encrypted raw-value digest, and exact audited PHP source
SHA256. Fixed `/usr/local/bin/docker --context colima` transport verifies
container ID/image/running before each distinct invocation. The fixed PHP
program from the phase coordinator verifies exact native model/trait/source
hashes and calls only `SelectiveDekCoolifyMutation::inspect/replaceExisting`.
It uses private stdin exclusively for the bounded exact wrapped-ring bytes,
not entire environment bytes; no secrets in CLI arguments, shell, process
environment, stdout, logs, or plaintext files. Child stdout/stderr are
bounded, private and wiped after metadata parsing, failures are sanitized,
and candidate copy is wiped after execution. Current source uses no live
subprocess; the synthetic runner verifies the fixed command shape.

## Exact integration with the phase coordinator

Keep the old app and worker stopped throughout both config phases and later
atomic ciphertext write. Authenticate owner package and one-use private
handoff first; expose only safe phase binding and raw assignment bytes to
this transport. The eventual verified private coordinator can connect the
following narrow interface, **not yet installed**:

- `inspect(phase)` returns exact existing-row raw snapshot and backend PID.
  The first snapshot/row/raw-value digest and DB identity must match the
  independently pinned owner-approved preflight.
- Construct exact `phaseBinding` from the authenticated handoff's metadata
  (no byte buffers); construct CAS `plan` with the reviewed verifier. Persist
  journal `phase-entering` with SHA256 of the exact JSON
  `{binding:phaseBinding,plan,db:before.dbIdentitySha256,backendPid:before.backendPid}`
  before attempting mutation.
- `replace({phaseBinding,plan}, candidateAssignmentBytes)` independently
  checks complete journal sequence/binding, exact entering record digest,
  mode/ownership and current native readback. A separate exclusive private
  attempt directory consumes the operation nonce; fsync one exclusive
  attempt record before each possible native write. The native transaction
  still checks full snapshot/row/value CAS, existing flags and all preview/
  unrelated rows. No deletion, new row or preview copy.
- `readback(phase)` runs in a separate process/backend, exact same DB
  fingerprint and a different PID, compares every committed metadata field
  including full snapshot and raw ciphertext fingerprint. Any failed ACK,
  readback, fence or mismatch after a possible write is terminal ambiguous.
  No retry, automatic rollback or reopening; no reused nonce.
- The separately authenticated no-network candidate crypto probe and
  encrypted recovery verification (without production worker/process
  startup) authorize the existing coordinator's phase-verified event.
  Active mutation requires prior compatibility-verified journal proof.
  This transport never performs the ciphertext phase, restarts production,
  reopens traffic, retires keys, or restores original ring. If ambiguity
  remains, keep physical maintenance fence and perform independently
  approved read-only reconciliation.

Operational installation still requires review of actual pinned Coolify
model, loaded runtime configuration and logging/audit profile; authenticated
approval from the owner conversation, independent positive fence/writer
measurements, actual signed local trust roots, durable one-use intent,
the existing privately verified recovery bundle and fresh encrypted restore
proof. The staged adapter refuses all actual calls and mode=actual fixture
attestations. An actual transport integration must explicitly replace the
hard refusal under a separately reviewed installation, not environment
flags or test-only functions.

## Verification

`NODE_ENV=test node --test server/scripts/selective-dek-coolify-private-host-transport.test.cjs`
uses disposable Ed25519 local attestation/fence keys, real fsync'd synthetic
journal and one-use attempt directories, and an injected fake subprocess.
Tests both phases, exact fixed command/stdin/no secret argv-env, immediate
and readback fence failures, forged owner proof, wrong signature/signer/
image/DB, challenge replay, wrong/missing entering record, wrong CAS, lost
acknowledgement, same backend or changed readback, and restart replay
refusal. It cannot attest actual owner/fleet or real runtime. The exact
PHP mutation and program were independently exercised in isolated native
Coolify/PG15, including distinct backend and real commit-ACK fault fixture,
in the preceding source work; this new host transport's Docker exec wrapper
has not been exercised against native models or actual Coolify target.


## Actual private installation seam (not installed)

The separately reviewed private installation may copy the exact source
bundle into a private owner-controlled mode0700 directory and replace
**only** these two literal pins in the private copy, never in the protected
repository/runtime source:

- `const INSTALLED_POLICY_PATH = null;` → exact absolute private policy file.
- `const INSTALLED_POLICY_SHA256 = null;` → SHA256 of that actual policy file.

Do not perform this installation before the authenticated exact owner
reply and independent positive physical writer fence are proven. The
policy is mode0400/0600, ordinary file, single link, same owner, canonical
compact JSON with optional final LF, and its parent must be mode0700 and
canonical non-symlink. It contains **public** local attestation/fence keys,
not private signing material or owner recovery identity. Exact keys:

- `version:1`, `mode:"actual"`
- `ownerExpectation`: exact approved local-attestation payload excluding only
  issuedAt/expiresAt; includes exact owner message ID/digest and question
  digest, scope purpose, operationNonce, journal binding digests, target
  metadata (including actual initial show-once bit), original/compat/active
  wrapped assignment digests, selected purposes/version and fence ID.
- `localApprovalAttestationPublicKeyDer`, `fenceAttestationPublicKeyDer`:
  independently pinned distinct Ed25519 public SPKI DER base64.
- `journalRoot`, `attemptRoot`: distinct canonical private existing mode0700
  directories; actual append-only journal and one-use transport claims.
- `observerPath`, `observerSourceSha256`: exact reviewed standalone private
  fence observer sibling file, mode0400/0600, immutable source digest.
  Observer reads the fresh challenged metadata JSON from stdin, genuinely
  measures physical route/old fleet/lease/writer state and returns only
  challenge-bound signed evidence. Its private key stays in its separate
  owner-protected custody. Do not sign arbitrary supplied success JSON.
- `nodeExecutablePath`, `nodeExecutableSha256`,
  `dockerExecutableSha256`: exact local canonical Node binary and fixed
  Docker binary identity. Executables must be regular, executable, not
  group/world writable. They are independently rehashed before invocation.

The actual private factory's whole API is
`createPrivateCoolifyHostTransport({ownerApprovalAttestation})`. No
caller-supplied target, key, policy path, observer callback, command,
subprocess runner or mode switch. It verifies the signed local attestation
against the exact installed policy and separately pinned public keys, rechecks
policy/observer identity before each fresh challenge, runs only the fixed
native transport and pinned observer. Observer source travels through an
opened private descriptor; the child independently verifies its SHA256 before
compiling, with request metadata only on stdin. No raw wrapped assignment is
ever sent to the observer. Future private coordinator uses the reviewed actual
age one-use handoff and journal before calling inspect/replace/readback; no
test-only entry on actual data. Actual authority remains absent from the
repository. Distinct fixture-policy tests exercise a real standalone synthetic
observer subprocess and fake Docker runner, wrong/modified policy/observer,
revoked source, and default hard refusal. No actual policy installed and no
production call rehearsed.

The false show-once flag does **not** invalidate generated Compose in the
native model. Before startup, obtain a separate authoritative derived-cache/
effective-runtime proof; preserving the flag means no assumption of cache
refresh, and no production worker restart across the two keyring row phases.

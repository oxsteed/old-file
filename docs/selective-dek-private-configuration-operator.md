# Private configuration-phase operator composition

Source only, no actual installation or execution. The default repository
entry refuses **before reading input** because exact private helper pins
are null. It cannot be enabled by a runtime flag. The separate private
Coolify host transport also refuses without its explicitly installed
actual owner/fence trust policy. Do not use testOnly against actual data.

## Actual private installation contract

After the verified exact scoped owner reply and separately authenticated
positive physical maintenance fence, the trusted local root coordinator
can install independently reviewed exact source in a private owner-only
directory. Install the actual transport policy as reviewed in the existing
host transport runbook. Additionally copy this composition module and
replace **only** its two literal private pins:
\x60INSTALLED_HELPER_PATH\x60 and \x60INSTALLED_HELPER_SHA256\x60. They point to
the exact reviewed, owner-controlled mode0400/0600 standalone helper
module, in a mode0700 canonical non-symlink directory. It must not embed
secret values, rely on untrusted module/config paths, accept arbitrary
caller success flags or sign supplied assertions. The wrapper validates
source bytes and file identity before compiling and revalidates the
source before every helper read/probe. Source pinning alone does not
establish truth; the helper's real authenticated observations and
dependency custody are separately reviewed by the trusted root.

The actual host transport independently validates the local attestation
of the authenticated owner's exact message/reply scope, installed target
profile, package and nonce, and fresh challenged actual fence observer.
The composition calls that fixed actual transport with only the signed
local approval attestation. No external caller can inject actual
transport, callbacks, signer keys, paths, subprocess commands or mode.
The observer signs the whole existing challenge request; added steps:
\x60handoff-issue\x60, \x60handoff-consume\x60,
\x60handoff-before-native-inspect\x60, \x60handoff-before-native-mutation\x60,
\x60handoff-after-native-readback\x60, \x60handoff-after-native-write\x60,
\x60handoff-after-isolated-candidate-proof\x60,
\x60handoff-after-isolated-candidate-proof-readback\x60,
\x60before-final-snapshot\x60, \x60after-final-snapshot\x60. Sign only after
independent actual positive physical measurements for the fresh challenge.

Actual private call:

\x60runPrivateConfigurationPhases({ownerApprovalAttestation, ownerVerifyArgs, journal})\x60

\x60ownerVerifyArgs\x60 are the existing exact owner age verification adapter
arguments (authorized local encrypted file paths and digest identifiers;
no secret values). \x60journal\x60 must be the genuine same-process open
\x60createSelectiveRotationJournal\x60 handle created by the trusted root
using the same exact installed module and pinned policy's journal root,
operation nonce and binding. It must be \x60new\x60; copied objects and
reopened nonces refuse. Root retains this private handle in the same
process, for separately verified later ciphertext and backup stages.
The composition writes exactly intent/compatibility-entering/
compatibility-verified/active-entering/active-verified. It returns only
safe metadata receipts, not raw configs, a journal capability, worker
activation, ciphertext mutation or proof of overall rotation completion.

## Exact private helper ABI

The helper exports exactly two synchronous functions.

1. \x60readFencedCurrent(scope, step)\x60 returns a fresh private Buffer with
   the **actual** byte-exact full current config, not expected package
   bytes or a fabricated success. The trusted helper must authenticate
   sealed original bytes with actual owner-local age recovery identity
   and pinned original/plain/cipher digests. Independently retrieve the
   existing production KEYRING row from the exact approved Coolify
   app/model/DB scope and compare actual raw snapshot/row ID, encrypted
   value hash, runtime-only literal flags and unchanged actual show-once
   boolean to independent native receipts; retain proof of unchanged
   unrelated rows and exact app/cache scope. Actual raw assignment is
   received only via bounded private process memory (Docker exec stdout
   captured privately, never forwarded, printed, put in argv/env/logs or
   written plaintext to disk; wipe on all paths). A read failure,
   ambiguous shape or wrong actual digest refuses.
   The private reconstruction utility
   \x60reconstructFencedRawConfig({authenticatedOriginalBytes,expectedOriginalSha256,actualPersistedRingBytes,expectedCurrentSha256})\x60
   replaces only the unique actual assignment in original bytes,
   preserving every other line byte and terminal LF, rejecting duplicate
   names, malformed UTF8/line grammar, wrong original/current hashes.
   Caller wipes returned private Buffer. The native transport separately
   verifies entire raw snapshot initially, at CAS, via distinct backend
   readback, after isolated probe, and again exact prior compatibility
   snapshot at active preflight. No unrelated row changes are allowed
   between the two phases. The old app and workers remain stopped;
   full-config reconstruction is not a substitute for raw snapshot CAS.
2. \x60verifyIsolatedCandidate(probeScope, privateCandidateBytes)\x60 receives
   a bounded in-memory copy of the exact age-authenticated full candidate,
   no secret arguments to subprocess, no logs. The installed trusted
   helper genuinely verifies encrypted recovery and isolated candidate
   cryptographic continuity against actual pinned image in no-network,
   read-only no-worker/no-provider container, destroys exact fixture
   resources and separately authenticates the evidence. Must verify
   SHA256 of candidate bytes and original, all retained/active purpose
   keys and correct selected phase statuses, no root/legacy retirement.
   It returns the exact fields of probeScope plus strict safe metadata:

   probeScope = phase, packageSha256, runtimeConfigSha256,
   snapshotSha256, operationNonce, intentSha256, backupManifestSha256,
   sourceSha256, fenceSha256, dbIdentitySha256, productionRowId,
   productionIsShownOnce, ownerProofSha256, challenge.

   Additional receipt fields = mode:'actual', syntheticOnly:false,
   isolatedCryptoProbeVerified:true, encryptedRecoveryVerified:true,
   noNetworkIsolationVerified:true, oldFleetStopped:true,
   noWorkerStarted:true, noCompetingWriters:true,
   productionRestartVerified:false, receiptIntegrityVerified:true,
   probeReceiptSha256, encryptedRecoveryEvidenceSha256,
   isolationEvidenceSha256, observedAt (fresh epoch milliseconds after
   invocation). These are accepted only from the exact separately
   reviewed installed helper's genuine verified evidence, not external
   caller booleans. All hashes canonical lowercase SHA256.

Transport revalidates actual signed physical fence before/after age
handoff reads, CAS, independent readback and isolated proof. The
full config read is challenged before/after by the age handoff itself;
postwrite reads are separately challenged. Stamp exact entering event
before native CAS, ensure durable transport one-use claim, check
independent readback from distinct PID and full raw snapshot equality,
no-network probe and fresh final snapshot, then mark phase verified.
Active phase cannot enter without unchanged compatibility snapshot and
its final independent verification. Never restart production app/worker
between phases. No automatic replay, rollback to original, or reopen:
missing ACK, drift, failed probe/lease, uncertain readback or journal
failure requires independently authenticated reconciliation, preserving
sticky nonce/state. The composition deliberately leaves journal open at
active-verified in this process for the root's later separate controlled
ciphertext and recovery sequence, and closes key phase transport.

## Tests

\x60NODE_ENV=test node --test server/scripts/selective-dek-private-configuration-operator.test.cjs\x60:
actual disposable age package/one-use handoff, real fsynced branded journal,
signed fixture host transport and fake native subprocess. Exercises both
phases, exact private reconstruction, lost native ACK, wrong probe challenge,
failed isolated proof, attempted production restart, reader drift, unrelated
snapshot change after probe, copied journal/default actual refusal, and
retention of same-process journal handle. Existing native PHP/PG15 CAS,
independent-backend and Compose serialization fixtures separately prove
the native transaction and persisted config/normal redeploy mechanism.
No actual helper, owner/fence signer, production target or startup was
installed or exercised by this source.

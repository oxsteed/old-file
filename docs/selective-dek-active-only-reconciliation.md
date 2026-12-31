# Active-only reconciliation after a verified compatibility phase

Source-only. No policy pins installed, no actual key or configuration data,
no production authorization or process restart implied. This is a distinct
contract for the specific interruption **after compatibility verified and
before any active attempt**. Do not reopen the old nonce, edit old journal
files, manufacture compatibility records, reinstall the original ring or
repeat compatibility. Keep the fleet and routes fenced.

1. Independently verify the old operation's exact immutable terminal journal
   (intent-recorded, compatibility-entering, compatibility-verified,
   reconciliation-required) and the sole compatibility-attempt record, with
   no active attempt or ciphertext change. Observe actual persisted
   compatibility full-config SHA, complete Coolify PRE snapshot, raw row
   digest and ring digest, physical DB/row/scope, exact source census
   (139 rows, zero staged shadows), authenticated backup/package, and
   ongoing stopped-fleet/worker/deployment fences. Do not infer these
   from a phase name or the last expected state. A separately verified
   fresh owner interaction authorizes the remaining active-only operation.
2. Create fresh operation nonce, intent, current source/fence bindings and
   independently pinned trust policy. Preserve the prior recovery package,
   backup and original/compatibility/active full-config digests. Native
   target's initial snapshot/raw digest now describe the independently
   observed compatibility state, not original.
3. Independent trusted fence signer issues an Ed25519 envelope using the
   existing domain `OxSteed selective DEK private host receipt v1\0`
   with exactly these payload keys:
   `version:1, mode, purpose:"selective-dek-active-only-reconciliation",
   priorOperationNonce, newOperationNonce, priorJournalSha256s,
   priorAttemptSha256, compatibilityProofSha256, compatibilityReceipt,
   compatibilityConfigSha256, censusSha256, totalRows:139, shadowRows:0,
   oldFleetStopped:true, noActiveAttempt:true, noCiphertext:true,
   observedAt, expiresAt`.
   The four journal SHA256 values are exact whole file bytes in sequence;
   attempt SHA256 is exact prior compatibility-attempt file bytes;
   compatibilityProofSha256 matches the old compatibility-verified
   journal proof digest. compatibilityReceipt is all eight native PRE
   metadata fields from actual independent readback, not a generated
   compatibility write receipt. The signed proof validity is <=30s,
   checked when opening the transport. Fresh actual fence challenges
   continue throughout all later operations. Preserve the separate
   externally verified source census evidence; do not output raw rows.
4. New owner signer produces the existing owner envelope with `version:2`
   and one extra field `reconciliation` containing that complete signed
   fence envelope. The original owner and independent fence signer keys
   remain distinct. Owner attestation contains genuine current reply,
   question/authenticated answer digests and new nonce, not a retried
   old signed request. Installed policy ownerExpectation is the exact new
   payload without issuedAt/expiresAt. Separate transport and operator
   entry points explicitly require v2; v1 cannot consume this contract.
5. Create new durable handle via `createActiveOnlyReconciliationJournal`
   with exact new root/nonce/binding. Call only the privately installed
   `runPrivateActiveOnlyReconciliation` (source pins default null). A
   durable O_EXCL claim in the attempt root keyed by prior nonce prevents
   another active-only operation from consuming the same old reconciliation
   even with another new nonce, after entry or interruption. Old files
   remain byte-exact untouched.
6. New journal starts `reconciliation-intent-recorded`, bound to SHA256 of
   canonical JSON `{intentSha256,reconciliation}`. The active transport
   obtains a fresh native inspect equal to every independently attested
   PRE field; revalidates old journal/attempt records before active CAS;
   journals active-entering before the single existing native mutation;
   uses only candidate assignment on private stdin; verifies distinct
   physical readback, isolated probe, full config and final native snapshot.
   No original compatibility receipt is invented. Existing native CAS
   predicates still detect drift between inspect and mutation. Active
   already installed, original ring, mismatch, stale proof, old active
   attempt or a consumed prior reconciliation all refuse.
7. Returns only the actual **active** evidence, `activeOnlyReconciliationVerified:true`,
   `configurationPhasesVerified:false`, journal state active-verified,
   no runtime restart/admission/rotation-complete claims. The same journal
   handle can then proceed through separately authorized and verified
   ciphertext/recovery phases; `isOpenSelectiveRotationJournal(handle,
   expected,'active-verified',true)` identifies this variant. Do not
   repeat an ambiguous operation; preserve new/old claims and journals and
   perform a new independent reconciliation if verification fails.

Focused tests use real disposable age package/handoff and signed synthetic
local observer, old journal and attempt actually created by the inherited
synthetic operator, fake subprocess transport clearly identified. The
existing native PostgreSQL/Laravel mutation path is unchanged; its separate
native fixture remains required for actual deployment, including active CAS
from compatibility, stale duplicate rejection, independent readback and
raw/preview/unrelated field preservation. No production adapter was invoked.

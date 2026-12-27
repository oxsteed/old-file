# Credit payout destination bank code — exact routing mirror, source OFF

Canonical 20261027110100 creates nullable VARCHAR(40) legacy bank_code,
BIGSERIAL destination identity, required user UUID FK RESTRICT, country/
currency/type, canonical encrypted_details and account fingerprint. Exact
stored bank code may be null, empty, opaque, legacy spelling or canonical
routing text. No normalization, guess, rehash, account access, or field
validation policy change in this stage.

## Writer and routing/duplicate census

The sole runtime INSERT is creditPayoutDestinationService.addDestination.
Existing input normalization/validation chooses country currency and
country-specific routing/account formats (IBAN/BIC, ABA, sort code, etc.;
HT generic optional code). Existing account fingerprint uses country,
normalized input bank code and account number; duplicate candidate matching
uses existing keyed fingerprints, scoped advisory lock and live-replay
state. Destination cap, identity holder match, sanctions review, encrypted
canonical details and all verification/cooling/access/KYC behavior remain.
Canonical encrypted_details contains bankCode alongside account/holder/
bankName with existing payout-purpose owner-only binding; do not replace or
reconstruct it, or use sidecar to infer canonical account identity. Rotation
sweeper may rekey canonical details/fingerprint; neither is stage proof
input or modified.

Owner view/list/add/verification/disable exposes bank name and masked
last4, not bank_code. Raw bank_code is a routing fallback, not a new
display entitlement. In-house creditBankPayoutService.exportBatch (super
admin, reject impersonation) decrypts canonical details and writes exact
legacy fallback details.bankCode || row.bank_code || '' to existing CSV,
with existing formula neutralization, currency exponent/amount and file
SHA-256, country/currency locking and instruction state transitions.
Canonical details win even if old legacy routing differs. A null/empty
canonical code can intentionally need exact historical fallback. This stage
leaves that reader, fallback, file digest, provider/adapter contract and
all authorization unchanged. Cashout worker/adapter reads destination
records, instruction rail takes ID/owner/country/currency; external adapters
remain gated. Credit compliance AML/wind-down/KYC/cooling and customer360
use owner/fingerprint/status/country/masked details rather than this field's
new representation. No independent source bank_code update, equality
search or blind-index need identified. Existing source code isn't mutated
by the proof or owner backfill. Duplicate routing integrity remains an
explicit unresolved review, not proven from the sidecar alone.

## Additive stage

20261227060000 creates private FK sidecar; exact typed nullable code
authenticated under explicit wrapped payout DEK, context actual stable row
bigint ID, owner UUID, source country/currency/type and created_at epoch
at PostgreSQL precision. Unknown owner/context or oversized values block
proof, no parse/normalize/drop historical data. Scope verifies owner FK
and actual user row. Source or bound metadata changes invalidate only
shadow, unchanged status/verification/first-payout updates preserve it,
and parent deletion follows existing FK/cascade; no new retention policy.

One coordinator now prepares independently gated bank-name and bank-code
shadows, after original validation/replay and before original INSERT;
writes exact actual returned/scoped source within that transaction
before review, verification instructions, compliance audit, KYC and
postcommit notice. Source gates literal OFF (both independently), original
SQL/params and live duplicate replays unchanged. If both staged, failure
rolls back destination and both shadows before side effects. No output
field or strict routing reader, new payout, account, verification, or
financial policy change.

Read-only bounded repeatable-read proof examines only destination
ID/owner/code/country/currency/type/created_at and shadow (never canonical
encrypted_details, account fingerprint/holder/last4). Test-only bounded
parent-lock exact source and prior cipher CAS for missing/current/retired
proof; corrupt/mismatched data never overwritten. OwnerMaintenance gate
OFF and production apply/rotate inaccessible. coverageComplete is local
shadow proof only; routingParityProven:false and activationReady:false
permanently. No generic single-binding rotator or full duplicate
confidentiality claim. Before any source cutover independently review
production canonical-details/legacy routing divergence, fallback/null
behavior, fingerprint integrity, all provider/CSV bytes and finance
regressions with original grants. Original bank code named debt unchanged.

Synthetic canonical PGlite actual addDestination service with fake
alphanumeric fixture accounts, all instruction/notice/audit/sanctions/KYC
side effects mocked; original bank-name tests, independence and both
shadow rollback before queues, historical nullable/opaque exact proofs,
scope/retired/CAS and source invalidation. Actual unchanged CSV generation
on disposable synthetic instructions demonstrates canonical-code precedence
over differing legacy fallback, exact legacy fallback when canonical
null, and both-null empty. No actual export/portal/transfer/provider or
real account. 42/42 across four suites; registry 20,989 columns,
1,728 tables, 129 encrypted, 5,613 named debt on current local base.
No production, keys/config, activation, sweep, push or deployment.

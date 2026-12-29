# Bank payout statement reference — proof-only, activation blocked

Canonical 20261027110100 creates nullable VARCHAR(120) bank_reference
on BIGSERIAL credit_bank_payout_instructions, required user/destination
FK RESTRICT, amount_minor BIGINT, currency/country, purpose, cashout/batch,
confirmation status, first/second admin and timestamps. Consumer protection
migration 20261103100000 extends purpose to cashout_reissue. Exact bank
statement value is retained as nullable/empty/opaque string, no normalization,
guess, rehash, shortening, settlement policy or financial operation change.

## Actual money and evidence dependency census

- creditBankPayoutService.createInstruction is the one canonical INSERT,
  idempotent by key and exact amount/destination/purpose check; bank_reference
  initially defaults SQL NULL. Actual cashout worker/outbox, destination
  verification microdeposits/code, wind-down redemption and dispute reissue
  call it. Outbox adapter is separately gated, no bank API call here.
- exportBatch makes a country/currency CSV and locks/stamps exported
  instructions and batch digest/amount; no bank_reference mutation, separate
  payment_reference in CSV may carry verification code. No proof or reader
  stage may alter that file/routing/amount or expose code.
- confirmInstruction is the only runtime reference writer. Requires exported
  instruction, row lock, separately authorized super-admin via admin mount
  /credit-licence plus rejectImpersonated. First confirmation stores exact
  existing bounded input reference via COALESCE($4,bank_reference), writes
  actor/outcome/failure code and afterState.bankReference audit. Same actor
  second is rejected. Different, disagreeing second resets first confirmer
  metadata but **keeps prior bank_reference**, audits conflict. Matching
  different second stores optional reference with same COALESCE, final
  status/actor/time; terminal two-person DB CHECK remains. No new
  reference equality requirement between actors; don't infer statement
  evidence based on reference matching or alter first/second rules.
- settlePurpose cashout uses exact settled row bank_reference ||
  payment_reference on paid (failed uses existing failure code). Cashout
  settleInTransaction releases reserved funds/posts journal, stores
  partner_reference and audit afterState.reference; later reconciliation
  worker/adapter gets status/reference. getInstructionStatusByCashout
  returns paid reference bank_reference || null, deliberately not the
  settlement fallback. Preserve distinct behavior. Verification returned
  changes destination; wind-down/redemption and dispute reissue callbacks
  maintain their existing balances/journals/states. Reissue may use a
  different verified destination for same cashout; do not enforce
  same original destination or infer amount/currency conversions.
- listInstructions/viewInstruction expose existing bank_reference to
  authorized super-admin Money Out section; no independent bank_reference
  equality/search predicate or owner-facing reference endpoint identified.
  No changed DTO fields, permission, impersonation, settlement, idempotency,
  ledger, payout/owner limit, retention or provider semantics.
- **Immutable mirror**: insertComplianceAudit writes raw first-confirmation
  after_state.bankReference to oxsteed_credit_audit_events (and cashout
  paid audit/partner_reference may repeat it). Canonical 467 hash-chain
  computes event hash over exact JSONB before_state/after_state/metadata
  and other event fields, with append-only UPDATE/DELETE guard and
  anchors/truncate protections. Never mutate/re-encrypt historical
  JSONB in place, rewrite digest, drop guards, or claim that reference
  sidecar protects immutable audit history. New protected event design,
  authorized decoder, event integrity and retained historical evidence
  strategy are separately reviewed prerequisites. Audit write failure
  rolls its existing transaction back; don't remove immutable evidence
  to make a confirmation succeed.

These dependencies block changing payment/confirmation writers or strict
readers. No runtime writer or read integration in this candidate; exact
source proof only. The raw reference/dependent fallback, audit mirror and
partner reference remain named debt. No new payment actions or policy.

## Additive exact proof artifact

Migration 20261227060200 creates private FK shadow, no source rewrite or
new payment assertion. Invalidation deletes only derived row on changed
source/reference/confirmation bindings, including export, conflict reset,
status or time; no independent retention/deletion rule. Existing parent
FK cascade only; incompatible schema doesn't attach trigger.

Explicit wrapped payout DEK authenticates exact nullable source string
using typed bigint instruction/destination/cashout/batch IDs, subject UUID,
exact positive bigint amount_minor decimal string (not converted JS
number), original currency/country/purpose/status/failure/outcome/actor IDs
and exact recorded confirmation/create/update timestamp epochs. Unknown
owner/context/mismatched destination owner/country/currency, batch scope,
cashout owner, malformed or oversized evidence is a proof blocker.
Scope validates original owner/FKs/restrict and current linked records;
legitimate reissue can use different destination, no guessed historical
mapping. Empty and null distinct, no source/reference mutation.

Proof never queries payment_reference (may carry verification code),
idempotency key, canonical encrypted details/account/holder/fingerprint
or compliance audit JSONB values. Those independent evidence paths are
not asserted protected; preserve existing fallback precisely. Source schema/
FK/enabled trigger and read-only repeatable-read bounded census, counts
only, exact parent-lock and source+CAs for test-only missing/retired
repair. Invalid/mismatched existing cipher never overwritten. Owner
maintenance literal false; apply/rotate inaccessible in production.
coverageComplete only proves this exact source shadow; auditMirrorProtected,
settlementParityProven, activationReady permanently false. No generic
single-binding rotator, no original debt reduction or production proof.

## Synthetic verification

Actual canonical PostgreSQL/PGlite 763 and 20261027110100 instruction/
destination/batch DDL, actual 421+467 pgcrypto hash-chain audit writer.
Actual instruction create/replay and dual-admin confirmation service on
isolated fake rows only, no bank API/file/ledger/provider/funds. Cashout
settlement callback mocked to assert exact reference/fallback contract;
same-admin denial, disagreement resets only confirmation while preserving
reference, matching second follows exact existing settlement callback,
actual status reader distinguishes paid null reference. Old raw
first-confirmation immutable after_state and chain verification pass before
and after proof. Exact NULL/empty/raw and bigint >2^53, current/retired
CAS, scope mismatch and shadow invalidation/cascade; no source changes by
proof. No app money, confirmation or audit source code edited.
Registry at exact local base: 20,991 columns, 1,729 tables, 130 encrypted,
5,613 unchanged debt. No real accounts/payment/provider/production,
keys/config, activation, sweep, push or deployment.

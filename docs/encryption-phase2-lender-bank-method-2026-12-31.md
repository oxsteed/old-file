# Lender bank payment method: private source stage and response minimization

**Code and disposable synthetic native proof only.** Reviewed exact
default `ad3e332f6967dfc2757575e9f72e56b0db6f4e2b`. No production
database, data, key, provider request, credential, activation, readback,
or payout action was used. The five source flags remain frozen false.
Existing 5,613 plaintext-debt entries are retained. The new encrypted
registry entry means a defined ciphertext field, not live encryption.

## Exact gap and scope

`lender_profiles.stripe_bank_payment_method_id` is an explicitly
classified S2 payroll/payout debt field (VARCHAR255). The repository
has one direct product writer in `services/lender/bankLinkService.js`:
the Financial Connections session is retrieved, its customer checked
against the current lender, the bank method listed for that customer,
and the existing provider reference stored after Connect setup. The
source writer had no authenticated sidecar. Three owner-facing
`RETURNING *` response paths (bank-link completion, fallback bank label
link, and signing agreement) also returned this internal provider
payment-method identifier although the in-repo UI does not consume it;
dashboard and admin overview already use explicit projections.

The reviewed response boundary now omits only that internal raw payment
method and a storage-envelope field if present, preserving status, label,
last-four, existing owner response shape and all other established fields.
It does not claim all profile/provider fields are redacted or change any
authorization, provider session, payment, payout, ledger or financial
eligibility logic. The original customer/FC provider identity and linked
bank display remain independent existing contracts. No provider call is
made by the new helper or tests.

## Additive stage

`20261231003840_lender_bank_method_private.sql` creates a separate
UUID-keyed sidecar with FK to the exact lender profile and existing
ON DELETE CASCADE. The ciphertext is a bounded v2 envelope, not raw
provider data. A narrow security-definer trigger with fixed
`pg_catalog, pg_temp` search path and no public execute grants removes
only the old derived sidecar when the canonical owner/customer/FC/method
changes (exact byte comparison). A restricted parent-only older writer
can still update the canonical row while the stage is off; unrelated
profile changes do not invalidate the shadow. Actual current production
role/owner/default-grant/policy and immutable migration-order evidence
must be checked separately before rollout. No existing-row backfill,
plaintext column change or history rewrite.

`security/lenderBankMethodPrivate.js` preserves the original legacy SQL
and parameter order with no extra connection or key use while OFF.
The staged candidate uses the existing payout-purpose explicit wrapped
non-bootstrap DEK and canonical v2 full-tag envelope. Authenticated AAD
binds exact canonical lender UUID and static sidecar field; the encrypted
typed payload additionally binds the exact current provider customer,
Financial Connections account and payment-method IDs. It never guesses
an unknown old binding or overwrites an invalid existing sidecar.

After the existing independently authorized provider response (outside
the new transaction), the staged writer takes the exact canonical row lock,
checks the same previously authorized customer, locks the sidecar,
authenticates any prior copy, and preserves the same fully qualified
canonical update/returning behavior. The old-writer invalidation and new
sidecar upsert happen in the same transaction. The candidate proves exact
returned scope, canonical tuple, active-key ciphertext and persisted
readback before COMMIT. Stale customer, wrong owner, malformed legacy
non-null tuple, transplanted/invalid copy, failed row mutation or shadow
write refuse and roll back. No provider call is made inside this lock.
A lost COMMIT acknowledgement emits a sanitized reconciliation-required
error and discards the connection; no automatic replay or claimed rollback.
The current source does not implement a live reconciliation adapter,
owner census/apply or strict read; they remain blocked. Dual-write also
requires separately reviewed writer-coverage and owner-proof source gates.
No environment/request setting can enable them.

## Evidence and remaining gates

- Focused Node tests for hard-off exact original SQL, key/AAD/tuple/tag
  authentication, stale/unknown source, mocked actual provider-link service
  owner boundary, all three actual controller DTO boundaries, transaction
  rollback/unknown acknowledgement, frozen registry and scoped trigger.
- Native disposable socket-only PostgreSQL16 fixture executes the exact
  new migration and actual staged writer with synthetic UUIDs and provider
  references: concurrent parent-lock serialization, one sidecar, wrong
  owner/foreign ciphertext refusal, rollback of both parent and shadow,
  restricted parent-only old writer trigger compatibility, unrelated update
  preservation, direct sidecar and trigger grant denial, cascade cleanup.
  The fixture creates its own private cluster, no TCP listener, and
  removes it after verified stop.
- Registry regenerated from exact migration history: one additive table,
  two fields (one O1 operational FK, one S2 encrypted-classified field),
  existing 5,613 debt names unchanged. No debt retirement.
- Before any activation: independent current authoritative data and
  complete provider/lender writer/read/mirror census, exact active wrapped
  non-bootstrap payout key and recovery evidence, owner-approved bounded
  read-only proof and CAS repair stage, actual grants and old-origin/worker
  drain, provider/customer/session parity, unknown-commit reconciliation and
  retention/erasure proof. Separate release and approval for dual write,
  strict read, and any original-field retirement. Do not infer an actual
  provider customer from another user's profile or reconstruct absent
  historical references. The provider API and payout rail are untouched.

Run focused source tests:

```sh
node --test server/scripts/lenderBankMethodPrivate.test.cjs
node server/scripts/verifyDataClassificationRegistry.js
```

Optional native test uses only a new private local cluster; point to installed
PostgreSQL binaries (not a DSN). It imports the normal installed server
`pg` dependency, or an explicitly selected local module path for the fixture:

```sh
LENDER_BANK_METHOD_NATIVE_PG_BIN=/absolute/path/to/postgresql/bin \
  node --test server/scripts/lenderBankMethodPrivate.native.test.cjs
```

This custom typed sidecar is not enrolled in the generic
`encryptedColumns.js` rotation list; its future census must validate the
whole owner/provider tuple, not just a v2 prefix or generic row binding.
Do not use generic rotation counts as source-proof evidence for this family.

Follow-up: the separately reviewed exact PIN-salt classification
removes one unrelated non-secret KDF metadata debt entry (5,612 total);
all lender raw provider-reference debt remains. See
[PIN salt justification](encryption-phase2-pin-salt-classification-2026-12-31.md).

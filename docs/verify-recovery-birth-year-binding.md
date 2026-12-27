# Verify recovery: preserve birth-year owner binding

Code-only corrective change, independently tested using disposable
synthetic PostgreSQL. No production recovery, enrollment, identity,
biometric record, user data, key configuration, or provider call.

D-2507 stores a Verify birth year as owner-bound identity-purpose v2
ciphertext. Existing `decideRecovery` transfers the identity to the
requester by updating user_id, which is also that ciphertext's AAD.
An otherwise valid approved owner transfer could therefore leave the
year under the old binding. This is an existing storage consistency
defect, not an age or recovery eligibility decision.

The correction uses the existing transaction and scope:

1. Lock pending recovery request, apply existing expiry/method/
   evidence/trusted-person/station-operator/self-approval and current
   active identity checks. Lock actual identity, check target owner
   has no conflicting identity (the unique DB owner remains final
   concurrent guard).
2. Only when user_id actually changes, authenticate any existing
   present v2 birth-year envelope with full canonical GCM tag and the
   **current locked old owner**. The decrypted value must be exact
   four-digit decimal in the existing writer/storage range 1900–2100;
   any retained plaintext mirror must agree exactly. No legacy
   ciphertext fallback or prior-owner guess.
3. Re-encrypt the same stored year under the new owner using the
   existing birth-year writer/keyring; verify the roundtrip.
   The existing identity UPDATE now assigns the new encrypted field
   atomically with user_id. Same-owner, absent and legacy-only rows
   preserve their exact existing storage forms. No age recalculation,
   new attestation, identity change beyond the existing authorized
   owner transfer, or modification to retained legacy birth_year.
4. If binding/format/configuration/consistency cannot be established,
   reject generically before approval or ownership mutation. The
   transaction rolls back. Existing token/credential revocation,
   trusted-person clearing, PIN policy and audit remain unchanged
   on success. Approval evidence rules and authority are untouched.

Historical rows already moved under the old code may remain
undecryptable under their current owner. They are not automatically
rebound, recovered from logs or overwritten; the independent
source-disabled owner census identifies authentication failures for
separate verified evidence review.

## Verification

In the actual canonical migration fixture, the existing service
produced a successful approved owner transfer with unchanged old
ciphertext and incorrectly approved malformed/conflicting birth
evidence. New red regression: 7 failed, 2 passed against the old
service. After correction, actual PostgreSQL service/transaction
tests cover current and retired generation owner transfer, exact
legacy mirror, stale/wrong-owner/malformed/truncated/invalid evidence
rollback (approval/revocation/trusted/audit), same-owner and
legacy/absent compatibility, and unauthorized station rejection.

```sh
cd server
VERIFY_REBIND_PGLITE_MODULE=/path/to/@electric-sql/pglite \
NODE_OPTIONS=--experimental-vm-modules NODE_ENV=test \
  ./node_modules/.bin/jest --runInBand --no-coverage \
    __tests__/verifyBirthYearRecoveryRebind.test.js \
    __tests__/oxsteedVerify.test.js \
    __tests__/encryptionRemainder20261222.test.js \
    __tests__/oxsteedVerifyRoutes.test.js
```

Default test invocation also exercises the pure rebind primitive
without a PGlite dependency. The actual recovery fixture is opt-in
and uses only synthetic users, stations, identity rows and a
mocked/existing transaction adapter, no provider or actual recovery.

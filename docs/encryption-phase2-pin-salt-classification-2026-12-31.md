# PIN-salt exact registry justification

Source-only classification follow-up to the staged lender bank-method
candidate. No production PIN, salt, hash, row, credential, key, card
operation or provider was accessed by this review. No runtime or
cryptographic behavior, payment rail, lockout policy, or retention change.

`public.oxsteed_credit_cards.pin_salt` is a random 16-byte per-PIN
non-secret KDF salt, represented as hexadecimal in
`services/oxsteedCreditCardService.js`. It is generated independently
when setting a PIN and again when a successful legacy SHA256 PIN check
upgrades to the existing scrypt format. A salt separates hashes; it is
not a PIN, usable bearer token, secret pepper or authentication key. The
separate stored PIN hash stays classified hashed. This narrow evidence
justifies O1/plaintext-justified for this exact salt column, not plaintext
PINs or any other token, lease or hash. The existing allowlisted
`formatCard` DTO and logger's sensitive-key redaction still exclude it;
classification does not make it publicly visible.

The normal schema registry generator removes exactly
`public.oxsteed_credit_cards.pin_salt` from the frozen named plaintext
debt set (5,613 → 5,612). No other existing debt classification changes
in this follow-up. New lender method ciphertext remains a source-off
additive field from the previous commit with its original raw source
still debt. Existing fixed-inventory regression checks are adjusted for
the exact one salt justification and one staged lender ciphertext
addition, retaining every prior protection assertion.

This is not a claim that existing low-entropy PIN hashes, legacy hash
retention or offline guessing risk are resolved. Any change to PIN
KDF parameters, migration or pepper/key policy is separately reviewed and
authorized; no existing credential or PIN is rotated here.

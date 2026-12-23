# Encryption users contact leg 1 (D-3100..D-3104)

Writer-complete dual-write for `users.email` / `users.phone`. Quality and
long-term stability over speed; default ON; no flag.

## What landed

- `userContactColumns(userId, { email, phone })` in
  `server/security/contactFields.js` is the single writer path. It returns
  normalized plaintext plus `email_encrypted` / `phone_encrypted` (contact
  DEK, v2 envelope, AAD bound to `users.id`) and the HMAC blind indexes.
  INSERT writers generate the user id in the application
  (`generateUserId()`) so ciphertext binds to the row from birth.
- Migration `20261223093000_encryption_users_contact_leg1.sql` adds the two
  ciphertext columns and makes `email_blind_index` unique among active
  rows (`deleted_at IS NULL`). Phone blind indexes stay non-unique.
  The migration backfills nothing.
- All ten runtime INSERT writers and every UPDATE writer of email/phone
  (including the two dynamic admin builders and the COALESCE profile
  writers) dual-write in one statement. The seven INSERT writers that
  previously wrote no blind indexes are closed: agent onboarding,
  super-admin create, super-admin create-full, admin account request
  executor, credit station provisional, investor invitation, lender
  invitation.
- Phone semantics (D-3101): `users.phone` is canonical and is what
  `phone_encrypted` encrypts. `users.phone_number` is the last
  SMS-verified number; verification writers now set both together,
  profile writes leave `phone_number` until re-verification.
- Erasure (D-3103): tombstone writers null ciphertext and blind indexes
  instead of encrypting a synthetic address. The sweeper backfill surface
  (`userContactBlindIndexes`) now fills missing ciphertext and indexes
  through the same helper, guarded on the exact plaintext read, and skips
  deleted rows in both conversion and the remaining count.
- Fail closed (D-3104): a non-empty contact value with no usable keyring
  or blind-index key throws `user_contact_encryption_unavailable`;
  plaintext-only writes are refused. Clearing a value needs no key.
- Registry: encrypted columns 45 -> 47, plaintext debt unchanged at 5,621
  (plaintext email/phone stay named debt until reads move).
- Gate: `server/__tests__/encryptionUsersContactLeg1.test.js` scans every
  runtime writer, pins the exact writer inventory, and proves literal
  statements carry ciphertext and blind index beside plaintext. Tests,
  rehearsal scripts with synthetic fixtures, and migrations are out of
  scan scope by name.

## What leg 1 deliberately does not do

- No read migration: email is still read as plaintext across the product.
- No plaintext drop, no `phone_number` / `phone_e164` drop.
- No production sweep execution. Backfill runs through the existing
  encryption rotation sweeper when an operator runs it.

## Leg 2 needs

1. Run the sweeper in production (operator action) and prove the
   user-contact surface remaining count is zero for active rows.
2. Migrate reads surface by surface to `decryptUserContact()` (ciphertext
   wins, plaintext fallback, undecryptable ciphertext throws), starting
   with login/reset/OTP/notification resolution through the blind index,
   then admin masked views. Strip `email_encrypted` / `phone_encrypted`
   and blind indexes from any `RETURNING *` payload that reaches a client.
3. Decide per-surface phone read semantics (canonical `phone` vs last
   verified `phone_number`) and whether profile phone changes outside
   `authController.updateProfile` must reset `phone_verified`.
4. Only after dual-read counters reach zero: drop plaintext `email` /
   `phone`, then `phone_number` / `phone_e164`, move uniqueness fully to
   the blind index, and update the classification registry debt count.

## Operator keys (names only)

Writers need the existing keyring configuration on the host:
`OXSTEED_KEK` (preferred) or `ENCRYPTION_KEY` (bootstrap), plus
`OXSTEED_DEK_KEYRING` when an explicit wrapped keyring is used, and
`OXSTEED_BLIND_INDEX_KEY` for the dedicated blind-index key (derived
from `ENCRYPTION_KEY` until set, per the existing rotation path).

# Users OTP purpose boundary and encrypted email verification

Exact reviewed future source: `d335028206f2b851ebf7673a9e95487aeaea2b20`. This is a local source-only candidate. The new independent literal `ENABLED=false` remains off; existing strict recovery, signed/staff resend, primary-session and admin selections are unchanged. No schema migration, new key material, production delivery, provider call, role change, user modification or activation is part of this work.

## Actual current behavior and gap

- The primary VerifyEmailPage is shown to a signed-in email-unverified user. It POSTs the visible `user.email` and `type:'email_verification'` to `/api/auth/otp/request` and `/api/auth/otp/verify`. The older aliases `/request-otp` and `/verify-otp` invoke the same handlers. Both public routes have the existing account/IP limiter but no route-level authentication. The current controllers ignore purpose. Other exact client wrappers still export the older API aliases; untyped legacy client use must be considered even if the current main UI is typed.
- Strict recovery already performs canonical email blind-index lookup, authenticated ciphertext/AAD and generation CAS; signed/staff resend authenticates its selected recipient, and fresh delivery rechecks bind the exact hash, expiry and current contact. The current SMS path sends only to the stored verified matching international alias on an already-email-verified account. A change from email_verified true to false invalidates the users credential generation, and phone/alias/proof changes likewise invalidate old OTP/reset credentials. Do not claim SMS currently verifies a new unverified email.
- All users-slot issuers still store the same generic six-digit-code HMAC, without channel/purpose distinction. Even an already-verified account's SMS challenge is accepted by verifyOTP, which unconditionally sets email_verified and mints account.verified + exact email invite grants. This is authority/provenance confusion, not proof of a new login or money movement. Current native tests deliberately exercise this verified SMS behavior. Pending registration/helper OTP and password-reset bearer slots are separate; do not change them.
- Current global shared authentication/optional parser remains legacy; /auth/me formats req.user. Do not assume canonical primary-session login means every refreshUser response or old device UI displays canonical email.

## Complete users-slot issuance/consumption matrix under the independent selected gate

| Current issuer | Purpose when selected | Recipient/authority |
| --- | --- | --- |
| `requestOTP` via either alias, exact `type:'email_verification'` | ev1.e | existing real authenticate, ordinary current owner UUID, matching exact canonical email (unique index plus explicit no-other-owner check), unverified active/nonerased eligible account; email only. Any supplied phone or SMS/unknown channel refuses. |
| `resendVerification` | ev1.e | actual authenticated ordinary self only; unverified eligible current canonical email. |
| `issueEmailVerificationCode` | ev1.e | existing actual staff route and current TOTP/role/global permission/target admission recheck; unverified eligible current canonical email. Selected mode also refuses newly restricted/suspended/erased actor. |
| `requestOTP` via either alias, no type | vc1.e or vc1.s | verified active eligible account only; existing canonical email or verified enrolled matching international SMS, never a caller-provided destination. No email verification/grant authority. |
| unknown type or untyped unverified issuer | none | uniform refusal; no claim/delivery. |
| `verifyOTP` via either alias, typed | ev1.e only | genuine route-authenticated ordinary signed exact owner, current canonical email pair, unverified state, HMAC owner/generation/purpose/channel, expiry, lockout, exact observed slot and DB CAS. Current verification and exact invite claim/mint commit together. |
| `verifyOTP` via either alias, no type | vc1.e or vc1.s only | verified eligible state and exact current contact/generation. Consumes only the low-privilege challenge and existing attempt state; no email_verified update, account.verified event, invite claim/grant, login token or money side effect. Returns OTP verified. |
| old untagged hash or wrong purpose/type | none | no selected-mode redemption and no charging another purpose's attempt budget. Existing wrong-code attempt and cooldown behavior retained for the exact current labelled slot. |

The already-landed migration 067 converted users.otp_code to TEXT. The purpose codec stores a prefix and domain-separated HMAC over `['oxsteed-users-otp-v1',purpose,channel,ownerUuid,canonicalCredentialGeneration,otp]` under the existing OTP_HMAC_SECRET/JWT fallback, with no raw OTP, no new key, and no DDL. Prefix authentication is part of the HMAC; owner/gen/intent/channel transplant fails. Verified-contact and verification delivery rechecks independently require the right prefix and current state, exact ciphertext/index, active eligibility and exact stored expiration/hash. No lock is held across provider traffic. The real race after the last read and before provider delivery remains explicit; a later contact change must invalidate the signed OTP even if a message arrives. Ordinary auth is checked at route admission; do not claim that session revocation is transactionally synchronized after that check.

The verified-email purpose is account-level, not bound to one particular login session; staff can issue before the recipient signs in. Any current authorized ordinary session for the same owner can consume; another owner, impersonation, internal-access or practice context cannot. In selected mode no public unauthenticated alias can consume an email-verification token. The main existing route already sends exact type and credentials; no UI change was required for this staged source. Browser cookie precedence still uses actual authenticate; production CSRF validation remains globally mounted after parseAuthIdentity, including these POSTs. The selected mounted tests exercise ordinary bearer/cookie identity, not a claim that production CSRF is newly enabled.

## Required deployment decisions and private preflight (no execution here)

1. Obtain separate owner approval for the behavior changes: old untyped unverified clients must upgrade to typed signed verification; verified-contact responses no longer imply a new email verification or silently mint grants; currently restricted/suspended/internal and practice sessions will not use this ordinary selected path. Confirm supported Android/old mobile callers and legitimate verified-SMS use. Preserve legacy OFF until that review. Explicitly prove the current canonical email shown by primary login, ordinary auth/refresh/getMe and the VerifyEmailPage, including a decoy/legacy alias case. Current shared legacy read is a blocker to claiming a general encrypted-only verification journey; fix its actual route cohort or prove exact canonical response/strict scope before selecting this gate, not by accepting the retained alias as authority.
2. Require exact source CI green for both hard-OFF rollback and selected synthetic tests (actual hosted mounted route/auth/limiter with only provider stub; complete real native credential/claim/atomic grant tests). Validate exact current migration catalog, owner/current key continuity, recent authenticated encrypted restore and safe image rollback. Independently prove users.otp_code type TEXT and valid/ready unique canonical email BI index (uq_users_email_blind_index_active), credential generation trigger, actual classification and complete eligible contact ciphertext/BI congruence; no raw values in output. No attempt to backfill/repair ciphertext or hashes during this cohort.
3. Under a verified ingress/old-writer fence, enumerate every current issuer above, stop admission on all aliases and signed/staff paths (or full controlled maintenance), drain old requests/workers/old app instances, wait until every valid legacy users-slot OTP has naturally expired (current longest 15-minute issuance; measure from last actual writer) before selecting the new source. Recheck under that same fence with a read-only aggregate, no hash returned:

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT
 count(*) FILTER (WHERE otp_code IS NOT NULL) AS stored_slots,
 count(*) FILTER (WHERE otp_code IS NOT NULL AND otp_expires_at IS NULL) AS missing_expiry,
 count(*) FILTER (WHERE otp_code IS NOT NULL AND otp_expires_at > clock_timestamp()) AS valid_slots,
 count(*) FILTER (WHERE otp_code IS NOT NULL AND otp_expires_at > clock_timestamp()
   AND otp_code ~ '^[0-9a-f]{64}$') AS valid_legacy,
 count(*) FILTER (WHERE otp_code IS NOT NULL AND otp_expires_at > clock_timestamp()
   AND otp_code ~ '^(ev1\.e\.|vc1\.[es]\.)[0-9a-f]{64}$') AS valid_labelled,
 count(*) FILTER (WHERE otp_code IS NOT NULL AND otp_expires_at > clock_timestamp()
   AND otp_code !~ '^[0-9a-f]{64}$'
   AND otp_code !~ '^(ev1\.e\.|vc1\.[es]\.)[0-9a-f]{64}$') AS valid_unknown
FROM public.users;
ROLLBACK;
```

All valid slots including legacy/labelled/unknown must be zero (and missing_expiry reviewed). Do not reset attempts/lockouts/cooldown, rewrite old hashes, or erase old data to achieve the gate. Separate pending registration and password reset bearer expiry is unchanged by this particular codec; source compatibility proven separately.
4. Select the literal in a separate exact reviewed release, not a config/owner override. Verify only new source running, full migration/key/ACL continuity, healthy ready/worker/site/backup; test with approved synthetic accounts exclusively and provider policy approved separately. Monitor privacy-safe count-only proof and no grant on verified-contact path. Ensure no stale old process can still write/consume generic hashes. Reopen only after independent current runtime and recovery proof.
5. Rollback to legacy source requires its own credential drain (new labelled valid slots must be zero or explicitly owner-authorized expired cleanup with preserved fraud budget), or old clients would treat the new hash as a wrong guess. Never reinterpret labelled hashes as generic. No plaintext contact/verification alias removal, old key drop, real invitation grants, provider activation or DDL is authorized by this patch.

## Evidence status

Exact-source pure/static and private synthetic native PostgreSQL proof were executed against current historical contact/credential/feature migration SQL, actual controller bodies, actual purpose codec/rechecks and canonical crypto. Synthetic authentication/provider adapters allow no real external traffic; concurrent consume claimed one real synthetic grant, verified SMS and email challenges granted none, generation/slot/purpose/owner transplant, wrong attempts, locked resend and fresh pre-delivery eligibility checks were exercised. Literal-OFF previous verification semantics passed and the existing restricted native SQL rollback suite passed. Full existing pg-driver native extension and actual mounted Express test are prepared for protected CI and remain required; a local node pg dependency import stalled before fixture creation, so do not claim the full mounted suite ran locally.

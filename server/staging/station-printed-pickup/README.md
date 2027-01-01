# D06 narrow printed identity/pickup witness — detached proof, never release

Exact review anchor 14726e2adbb7547b24f74c22307eb7b62cf6badf.
No runtime route, activation, active migration, public grants, live records,
payment or provider, and no tracker edits. Production factory literally refuses.

## Existing source boundary and D02

The current logistics service allows only a named authenticated recipient to
issue/rotate its parcel pickup code, and destination owner/assigned driver/admin
to use it under funding, storage fee, claim, handoff and state rules. Its six-digit
hash is not bound to an issued credential or expiration; it does not by itself
establish a current holder. Existing delivered-state replay must stay idempotent.
Existing lookup/reference and business receipt are not identity authority.
D02 one-Station product is still a fixture: quote/rate/funding/return/claim
policy and direct canonical same-site deposit→shelf→pickup state do not exist;
no fictitious transport or invented local price introduced here.
W06 depositor return is separate custody, not a recipient or cash/payment proof.

Existing Verify printed credentials use actual Ed25519 signatures, current
`verify_credentials` and `verify_identities` records, and exact
`verify_print_jobs` paid/free/waived printed status. Verify recovery needs
authenticated requester/in-person station decider or designated proof; it
revokes prior cards/identity credential mapping. Credit printed-card assisted
enrollment/recovery has holder authentication/step-up and financial PIN/hold
semantics. This proof **never** accepts Credit card PIN, wallet ticket, recovery
PIN, raw OxSteed ID, photo, tracking ref, street address, SMS or depositor
receipt as a parcel recipient secret. Do not use financial or recovery
credentials across purposes.

## Narrow synthetic proof

A previously authenticated named recipient can obtain a single private paper
challenge ID + freshly generated six-digit *parcel-specific* PIN on a future
shared kiosk, with no mobile phone/address needed. A current signed printed
Verify credential plus the challenge and PIN may then be verified by the
active exact destination's approved owner, under native canonical scope.
Possession of printed credential + PIN proves possession of those artifacts,
not physical identity on its own: actual in-person holder match/consent and
approved accessible private input on staffed equipment remain required.
No anonymous issuance, offline bypass, delegated clerk scope, driver/admin
override or replacement of existing release logic.

Fixture-only TTL 10 min, five failures then revoke, one active challenge per
shipment; authenticated reissue revokes prior generation, explicit revoke
erases verifier, expiry clears verifier on scoped attempt, successful
one-time consume clears verifier, no PIN or raw token retained. Future
expiry sweep, approved cumulative issue/attempt policy and shared terminal
privacy (print spool/local history/clipboard/session/logout) need separate
review. PIN verifier HMAC uses a synthetic dedicated random key, not any
existing recovery, payment, signing or encryption key. Actual key setup,
purpose separation and custody must be independently approved. No output
to operator except verified boolean and explicit releaseAuthorized:false.

Canonical shipment/credential/recipient/print-job/station and user rows
are locked; DB-clock checks, current identity ownership/revocation/tier,
printed paid/free status and no pending handoff. Foreign participant/site,
sender-as-recipient, wrong identity/credential, invalid token, stale
challenge/recovery transfer, suspension, expiry/retry/replay or exhausted
attempts refuse. No money/sale/order/inventory or parcel status mutation.

Socket-only native PG16 restricted synthetic LOGINs with owner-definer
functions fixed search path/PUBLIC revoke: actor mapping by session_user.
Canonical tables use selected exact projected source columns, not full
migration replay. Actual verifyCrypto signs/verifies synthetic Ed25519
keys; only unrelated HTTP AppError plumbing is mocked. Database role is
trusted app transport, never a browser/terminal credential; signature
verification occurs in JS before SQL, not in SQL. Neither restricted
fixture role has direct source or proof table SELECT/UPDATE.
The native test proves source status, escrow and legacy pickup hash
unchanged; direct source writes/read, foreign/sender issue, foreign/other
site, token tamper, credential revocation/current-owner transfer, tier
downgrade, pending handoff, staff deactivation, unpaid print, replacement,
revoke, expiry, five failures and concurrent one-shot verification.
Actual source route must not call this fixture function or expose LOGINs.

## Remaining production decisions

No actual release authority exists. Before a scoped pilot, approved
no-phone identity/recovery procedure and staff duties/site/device grant
must be bound to verified current person and issuance via authenticated
recipient step-up on private shared equipment, without password/PIN
capture by staff. For lost card or inaccessible account use existing
Verify station recovery; after current owner recovery independently
reissue a new printed credential and explicit pickup authority, never
transfer a shipment just from account credential recovery. No auto
transfer or guessed consent. Current recipient ID must still match exact
canonical shipment; alternate claimant migration needs approved policy.

Future runtime must consume proof *inside* the existing canonical
authorized/funded custody transaction with the real carrier/site/owner/
inventory/order controls; if any condition fails roll back proof and
release together, keeping failed attempt budgets durable. Current detached
consume records only a synthetic terminal witness, not a release.
Obsolete/expired proof retained only under reviewed minimal audit policy;
no standalone proof replay, no plaintext PIN/token logs. Production
policy must decide approved TTL/issue limit and safe credential/key
generation, recovery, retention and no-phone in-person verification.
D02 local fees/custody and W06 separate depositor return stay open.

Native invocation: from server with PG16_BIN_DIR, NODE_ENV=test and no
actual deployment env, `node --test staging/station-printed-pickup/proof.native.test.cjs`.
Mac local native 1/1 passed, no skips.

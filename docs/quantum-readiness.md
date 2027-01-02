# Quantum readiness: compatibility-first remediation

This source change is not a statement that production is quantum-safe. It does
not generate or activate keys, deploy certificates, change the proxy, or change
the credential or offline queue wire formats.

## Priorities and disposition

| Finding | This PR | Remaining admission requirement |
| --- | --- | --- |
| Outbound ECDHE/X25519 (harvest-now-decrypt-later) | Production build stages pin Node 24 LTS with OpenSSL 3.5+, main CI uses the same version, and the final image fails its build if the default ClientHello does not prefer and offer X25519MLKEM768. No curve list is configured. | Native ARM64 image, full CI, then an owner-approved deployment. Measure handshake negotiation to each actual outbound service; a classical-only peer still negotiates classical TLS. The application's runtime change does not establish the ingress/CDN TLS posture. |
| Internal CA and PostgreSQL/Redis certificates | New CA/leaf issuance uses RSA-3072 for classical margin; rotation under a retained RSA-2048 CA remains supported and tested. | RSA-3072 is **not** post-quantum. Actual PKI rotation and strict TLS admission follow the existing [runbook](postgres-redis-tls-runbook.md), and PQ certificate authentication must wait for tested interoperability across actual server, client, and operator tools. |
| Long-lived Verify Ed25519 credentials | Reject non-Ed25519 configuration and mismatched configured signing/verification pairs before issuance; existing valid two-segment credentials and public-only verification continue. | Versioned dual-signature migration below. No ML-DSA claim until all required verifiers can enforce it. |
| Browser queue ECDSA P-256 | Retain the existing v1 signature and hash-chain contract. | Rotate device enrollment only through acknowledged, lossless migration; migrate separately when supported by browsers and the server. |
| Android queue secp256r1 | Retain Android Keystore custody and interoperable v1 contract. | Validate actual minimum-supported Android devices and key custody before making a PQ algorithm required. |
| Google Wallet RS256 | Refuse non-RSA, RSA-PSS and sub-2048-bit configured keys instead of falsely advertising RS256. Tested two synthetic RSA signing keys. | Provider-controlled format; quarterly rotation and real test-issuer acceptance are operator tasks. |

AES-256-GCM and HMAC-SHA256 remain unchanged. The access JWT algorithm is
not replaced by an asymmetric or experimental algorithm. Web Push/VAPID and
Wallet algorithms governed by external protocols remain compatibility constraints.

## Verify credential migration (owned signatures, highest signature priority)

1. Inventory every issuer, server verification route, printed card, QR scanner,
   Wallet embedding, pinning client and offline trust-bundle update path. The
   current credential TTL defaults to 90 days (configurable 1–365); earlier
   issued credentials may still exist. Count unexpired credentials and deployed
   verifier versions without collecting private data or exporting keys.
2. Define a versioned canonical envelope with an explicit algorithm suite,
   independently generated Ed25519 and ML-DSA-65 signing keys, two independent
   key identifiers, issuer, expiry, credential ID and domain separation.
   Both signatures must cover the same canonical claims and bound suite/key
   identifiers. Use the standardized ML-DSA algorithm ([NIST FIPS 204](https://csrc.nist.gov/pubs/fips/204/final)),
   not a custom concatenation accepted by an any-signature verifier.
3. Prepare version-pinned test vectors, authenticated trust-bundle updates and
   key generation, secure custody, backup/restore, revocation and rollback.
   Measure QR size, scanning, print quality, Wallet limitations and Haiti
   low-connectivity/mobile performance. A reference/online lookup may be
   needed if the new envelope cannot fit a usable QR; do not claim offline
   coverage for an online-only fallback.
4. Ship readers first. A new reader rejects any v2 envelope unless **both**
   signatures verify against separately trusted keys. Reject unknown suites,
   duplicate fields, wrong key IDs, substituted claims/signatures, missing
   signatures, expired or revoked credentials, and downgrade from v2 to v1.
   Legacy-only readers must not misinterpret or silently accept the v2 format.
   Keep v1 validation in a separately bounded legacy path during migration.
5. Only after actual reader and key-recovery proof, issue v2 for a limited
   pilot, then broader issuance. Preserve legacy validation through the
   measured maximum remaining lifetime/reissue window. Retire v1 issuance
   first and v1 validation only after an explicit owner-reviewed census and
   successful recovery test. An Ed25519-only credential remains classically
   signed even when a new verifier understands ML-DSA.

## Device queues: preserve work and chain continuity

Runner/portal queues already bound late automated application to 72 hours,
route chain/replay/future-clock conflicts to human review, and apply server-side
actor, scope, state and financial controls. These are valuable controls, not a
post-quantum signature guarantee.

Before replacing a registered device key: authenticate the actual actor and
scope, sync/reconcile pending events against the server chain, preserve
unresolved conflicts and receipts, register a fresh device ID and key as a
distinct enrollment, confirm the server has acknowledged the new key, then
retire/revoke the old enrollment under the same scope. Never overwrite the
public key associated with a historical device ID or erase a browser queue or
Android Keystore alias just to rotate a key. Verify the old enrollment cannot
submit new events and historical evidence remains verifiable. If the necessary
retirement controls are not exposed for a surface, build and test them before
claiming rotation is operational.

Keep P-256 on browser and Android until supported audited implementations can
maintain the same device-private-key custody, server-side canonical signing
and downgrade rejection. Add versioned algorithm registration and negative
signature tests before any dual migration. Do not use extractable software PQ
keys as a silent replacement for verified hardware-backed keys. Browser key storage
hardening (non-extractable IndexedDB CryptoKey) is a separate migration and
must preserve queued work. The legacy browser implementation persists JWK
material in localStorage; that is not a hardware-backed or non-extractable key.

## PKI and outbound TLS operations

OpenSSL 3.5's automatic TLS group selection permits modern hybrid key exchange
without an app-specific group list. See [Node 22 to 24 migration guidance](https://nodejs.org/en/blog/migrations/v22-to-v24).
Do not set a legacy curve list or lower TLS verification/security settings to
work around interoperability. Test the checked-in image probe in the actual
container, inspect negotiated protocol/group on controlled endpoints and
record service-by-service results after deployment. Classical ECDHE is not
a PQ confidentiality guarantee, including when the server certificate itself
has a longer RSA key. Keep CA private material offline and prefer shorter
leaf lifetimes (for example 180 days) only with a tested renewal cadence;
the current provisioning defaults remain unchanged for compatibility.
New certs remain X.509/RSA; test actual Postgres and Redis handshakes before a
CA change and follow separate overlap/rollback/recovery approval.

## Google Wallet signing-key rotation

Google's [server-side save-link contract](https://developers.google.com/wallet/generic/web)
uses service-account signing, with the [official RS256 example](https://developers.google.com/wallet/generic/use-cases/save-multiple-passes).
Follow Google's [90-day service-account key rotation guidance](https://docs.cloud.google.com/iam/docs/key-rotation):
inventory the active key ID and creation date, notify before the deadline,
create a replacement for the same dedicated issuer identity, install only in
the secret store, verify a newly issued synthetic/demo link against the
provider and inspect already-issued pass and unsaved-link behavior. Preserve a
short controlled overlap for rollback, then disable the old key and observe
before deleting it with owner authorization. Do not print key material, expose
the signing credential to clients, alter the JWT algorithm, or automatically
revoke outstanding links without an explicit continuity decision. A provider
key rotation is not PQ authentication.

## Evidence

Run `node --test server/scripts/quantum-readiness.native.test.cjs` under
Node 24 and `node --test scripts/provision-internal-tls.test.cjs`.
The first captures a local ClientHello, negotiates verified TLS 1.3 against
hybrid-only and classical-only synthetic peers, and exercises existing Verify
and Wallet entry points with generated test keys. The second covers SANs,
classical key strength, legacy-CA compatibility and existing TLS posture checks.
The Dockerfile runs the dependency-free ClientHello probe as the final image's
unprivileged user; hosted native ARM64 image and full CI remain mandatory
before deployment. No provider calls or production data are required.

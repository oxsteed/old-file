# Phase 4 IP pseudonymization inventory and Discover checkpoint

Source inspection: protected default `0dbad36d3a6bb7bfa0c53bf89a7b3fd4536b8327`.
This is code-only preparation, not a production key change or a claim that
existing IP data has been encrypted. IPs are low-entropy identifiers;
unkeyed SHA-256 is not a strong confidentiality boundary. HMAC creates
key-controlled pseudonyms, not anonymity or reversible encryption.

## Bounded selected family

Only `discover_search_log.ip_hash` (migration 087, VARCHAR(64)).
`discoverController.logDiscoverQuery` is its sole observed writer.
The Growth rollup selects user_id, query_normalized, result_count,
postal_ref (not ip_hash). Privacy access/export selects created_at,
query_normalized, result_count, and radius_miles by authorized user_id;
privacy erase deletes by user_id. Migration 919 adds a created_at
retention index, not evidence of an executed retention job. No app
equality search, grouping, authorization, money decision, or directly
exported IP hash was found for this family. This is a source inventory,
not a production-query audit. No search behavior, consent, geolocation,
retention, or other IP family changes.

`DISCOVER_IP_HMAC_ENABLED = false` is a literal source gate.
The existing SHA-256/IP mapped normalization behavior remains exact,
including empty stored string for absent IP. No environment flag can
activate it. The staged writer uses the existing optional analytics
logging path; a bad key or invalid IP observation rejects that analytics
insert generically, not the user search, and does not fall back to SHA.
No forwarding-header list or unexpected sentinel is accepted in the
enabled primitive; the actual writer uses req.ip only.

Future owner-reviewed activation would require independently generated
32-byte `OXSTEED_IP_HMAC_KEY` (64 hex) and stable
`OXSTEED_IP_HMAC_KEY_ID` (1–17 lower-case token characters, beginning
with a letter). No fallback to JWT, encryption, blind index, growth,
career or legacy key, and known reused 32-byte hex key material is
rejected. This is a dedicated role, not proof of custody/independence
of all keys beyond the available configuration. The versioned
`h1.<id>.<43-char canonical base64url SHA256 HMAC>` is 48–64
characters, includes version/domain/key ID in the HMAC message, and
fits the existing column exactly without truncation or a schema change.
Canonical IPv4, equivalent IPv6 and mapped IPv4 forms are treated as
the same real observation; malformed literals, scope IDs, hostnames,
ports and combined addresses fail closed.

No historical hash inversion, IP recovery, backfill, dual copies, or
new export endpoint. Old SHA rows and future HMAC rows can coexist
because this table has no observed correlation reader. Old rows remain
legacy until existing authorized retention/erasure; verify actual
retention and operational writer coverage before declaring any debt
reduced. Keep the key ID stable for each generation, use a new ID with
fresh key material when rotating, and retain it under owner-controlled
custody as applicable. Do not introduce cross-purpose correlations or
a general hash-to-IP lookup.

## Explicitly excluded correlation families and release blockers

| Family | Current storage / consumers | Required before any future switch |
|---|---|---|
| User signup/login last-known hash | userModel create/update writes `users.last_known_ip_hash VARCHAR(64)`; OneTruth groups equal nonempty hashes | A mixed-version grouping plan preserving authorized duplicate detection (hash-only rows cannot be re-derived); assess retention and separate raw-IP policy |
| Raw login IP / sessions | `users.last_login_ip INET` written by auth, passkeys (user/admin), internal logistics login; OneTruth raw grouping/pair comparisons and affiliate anti-fraud compare it | Separate authorization/retention/data minimization decision. Do not repurpose raw IP to recover old hashes or remove a fraud signal without reviewed replacement. Session metadata is separate debt |
| Signup terms hash | pending registration and users/helper registration `terms_acceptance_ip VARCHAR(45)`, current truncated legacy digest; referralController same referrer and cross-referrer ring equality within seven days | Exact compatibility plan for both money-release fraud checks; cannot fit this 64-char format. Persisted equality has no request IP on reward evaluation. No blind change, synthetic mixed-generation tests and separately reviewed policy required |
| Consent/legal evidence | authController user_consents, userModel recordConsent, loginAgreementService, legalDocumentsController and consent route; legacy SHA variants, typical VARCHAR64. Rental terms accept hash IP and UA in legal record | Preserve acceptance scope/version/timestamp/retention and evidentiary meaning. Immutable historical records must not get rewritten automatically |
| Device anomaly | restaurant_app_devices.last_seen_ip_hash VARCHAR64; compares prior digest to observed digest on heartbeat, warning only, then overwrites | Authenticated current device only; exact current request observation could compare current HMAC, known retired HMAC and existing legacy digest, then transition atomically. Avoid spurious warnings or losing detections during rolling deploy/unknown generation. No policy change |
| 2FA/admin/financial audit | authController and twoFactorController two_factor_audit_log ip_address (migration 521 VARCHAR64), adminSearchController ip_address, logistics_fresh_auth_events ip_hash VARCHAR128; other independent audit writers use SHA in fee config, pricing, quotes, chat agreements, QR and waitlist | Review per-table length, audit retention and approved investigator use. 2FA failure counts currently user/action/time based, not IP. No silent audit schema or semantics changes |
| Careers | common.js already uses required CAREERS_IP_PEPPER HMAC, guest requests CHAR64 by-IP trailing 24h limit, reports TEXT unique active anonymous report + distinct reporter count | Dedicated independent current/retired strategy preserving rate limits and uniqueness; cannot simply rotate pepper or change grouping |
| Growth consent | growth/identity.js uses GROWTH_SUBJECT_PEPPER HMAC with domain; tracking consent IP hash CHAR64 | Do not couple it to new IP key; determine lifecycle, legal and dedup requirements separately |
| Site visits | siteVisitService hashIp uses SHA256 with IP_HASH_SALT, including a public default; siteVisitController counts DISTINCT ip_hash | Mixed-generation unique visitors would double count; need owner-approved retention/window attribution and migration semantics |
| Other independent hashes | QR, waitlist, shared carts, business quote response evidence, pricing and fee changes, profile-share records and other locally derived pseudonyms | Inventory exact independent writer/reader/audit semantics; no global string replacement |

Where a legitimate comparison already has the current request IP, a
future bounded helper may compute candidate digests for the authorized
scope using current/retired keys and **exact existing legacy
normalization**. It cannot transform stored old one-way digests into
new digests without the original observation. For stored-only grouping
or retries across versions, don't guess, merge unrelated groups or
issue a fresh authorization based on absent correlation. Prefer a
tested overlap/window proof and separately approved retention schedule;
data minimization and fraud controls both matter.

## Synthetic verification

Focused Jest coverage verifies literal source-off behavior under env,
full key/version/domain HMAC, canonical address forms, invalid inputs,
dedicated key rejection, longest ID VARCHAR64 fit, actual Discover
controller logging behavior, no truncation, and no SHA fallback on
staged analytics configuration failure. Existing visibility and
privacy exports/erasure regressions run unchanged.

The embedded PostgreSQL fixture applies actual migrations 087 and 919 on
a fresh synthetic database, confirms legacy/full tagged HMAC coexist
within VARCHAR(64), and confirms oversized values are rejected:
```sh
DISCOVER_IP_PGLITE_MODULE=/path/to/@electric-sql/pglite \
  node server/scripts/discover-ip-hmac-sql-check.cjs
```
No production DB/config/keys or real IPs were accessed.

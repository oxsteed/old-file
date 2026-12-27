# Phase 4 access-gate IP and user-agent audit checkpoint

Source inventory at protected default
`7c56a1a25a060191677c543fc0287df7e64c1f38`.
Migration 278 is the actual schema. No production read, key setting,
retention execution, recovery request, email delivery or lockout change
has been performed. Registry classifications and debt counts are unchanged.

## Six tagged fields

| Column | Existing storage and behavior | This checkpoint |
|---|---|---|
| access_gate_recovery_tokens.requested_ip | VARCHAR(64), written at allowlisted recovery issuance; not selected, joined, filtered, indexed or exported by observed application code | Source-disabled HMAC writer |
| access_gate_recovery_tokens.used_ip | VARCHAR(64), written during token consumption; not selected, joined, filtered, indexed or exported by observed application code | Source-disabled HMAC writer |
| access_gate_recovery_tokens.scope_ip | VARCHAR(64); issuing normalized IP selects exact pair with scope_normalized_name on recovery. Unscoped fallback uses consuming IP | Unchanged, semantic correlation blocker |
| access_gate_attempts.ip | VARCHAR(64) raw normalized observation; append-only audit; window count on ip + normalized_name; super-admin exact IP filter/read | Unchanged, rolling window/admin correlation blocker |
| access_gate_attempts.user_agent | TEXT raw optional; explicitly returned in super-admin attempt audit UI | Unchanged; owner review required for masking/hash-vs-encrypted audit display |
| access_gate_lockouts.ip | VARCHAR(64); active partial unique index (ip, normalized_name); check/update/lift/auto-expiry and super-admin list | Unchanged, security policy/uniqueness blocker |

The scope and rate-limit families must be migrated in one reviewed
correlation design. Legacy normalization takes the first comma-separated
entry, trims, strips IPv6 brackets, truncates to 64 chars and uses
"unknown" if absent. It does not canonicalize all equivalent addresses
and is not a proof that an observation is trusted. Do not silently
change this normalization, group identities or uniqueness during a
hashing release.

## Bounded audit-only writer

Only the request and consumption SQL parameters for requested_ip and
used_ip call `recoveryAuditIp`. Literal source gate
`RECOVERY_AUDIT_IP_HMAC_ENABLED = false` preserves exact existing values.
Environment settings alone cannot activate this release. The current
normalizer still supplies the exact observed value including the
"unknown" sentinel. The staged primitive HMACs that bounded observation
as-is, rejects invalid type/length/NUL, and never asserts a canonical,
trusted or true source IP.

A later reviewed owner activation requires separate dedicated
`OXSTEED_ACCESS_GATE_IP_HMAC_KEY` (32 random bytes, 64 hex) and stable
`OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID` (1–17 character lowercase token
starting with a letter). Key material is not derived or accepted from
other roles; known duplicate 32-byte hex key configuration is rejected.
Separate versioned field domains prevent linking requested vs used
audit digests by equality outside a specifically authorized protocol.
Full HMAC-SHA256 is `h1.<id>.<43 base64url chars>` (48–64 chars),
no schema changes or truncation. A missing/bad key fails closed before
issuance insert or consumption update; the latter is inside the
existing transaction. No plaintext fallback or alternate scope lookup.

The two existing fields have no observed application correlation reader;
legacy plaintext and future HMAC rows may coexist. Existing token
verification and scope continue unchanged, even for a token issued
before an eventual stage cutover. No historical rehash, raw IP
reconstitution, copy, provider changes, audit/retention policy changes
or old-row deletion. Owner must verify actual retention and writer
coverage separately.

The recovery token itself is already a high-entropy bearer: UUID plus
24 random bytes, SHA-256 stored under unique index, 30-minute expiry,
FOR UPDATE consumed once. Its registry tag is already S1 hashed. It
is not a low-entropy PIN/code and no new hash format is justified for
this isolated checkpoint. Internal access security keys are stored
under bcrypt (cost 12 on credential setup). Token/credential validation,
allowlist, email content and delivery, replay and expiry remain unchanged.

## Separate blockers and findings (not edits)

- Preserve attempt/lockout equality, active partial uniqueness, exact
  super-admin filters and audit display, and recovery scope during
  rotation. A valid current request observation could support
  authorized exact candidates under current/retired keys and legacy
  normalization in a future coordinated release, but an already stored
  one-way digest cannot reveal the original. Do not use this audit hash
  as a security scope value. No claim that raw IP has been removed from
  other columns, recovery email body, logs, or backups.
- The source directly reads first X-Forwarded-For before socket/req.ip.
  Actual proxy sanitization and trust configuration require independent
  deployment verification; an untrusted-header exploit is not established
  by source inspection alone.
- Verified logic mismatch by source: checkLockout returns locked=true
  for a not-yet-lifted row even with locked_until NULL, while recordFailure
  inserts that state before the configured threshold; separately test and
  review intended policy rather than altering it inside an IP stage.
- Verified existing ordering: recovery token is marked used and committed
  before the subsequent scope lift, so a failed lift can consume the
  token without recovery. Requires separate transactional/policy review.
  The current scoped/unscoped recovery authority and all money/security
  behavior are intentionally preserved here.

## Synthetic verification

The test imports the actual controller and rate limiter with mocked
database/email providers. An opt-in isolated embedded PostgreSQL fixture
applies canonical migration 278 and runs the actual request/consume
controller against synthetic rows, verifying tagged VARCHAR64 values,
exact scope/other-name isolation, unscoped consuming-IP fallback,
expiry, replay rejection and plaintext-era token compatibility.

```sh
cd server
ACCESS_GATE_RECOVERY_PGLITE_MODULE=/path/to/@electric-sql/pglite \
NODE_OPTIONS=--experimental-vm-modules NODE_ENV=test \
  ./node_modules/.bin/jest --runInBand --no-coverage \
    __tests__/accessGateRecoveryAuditIp.test.js \
    __tests__/accessGateRateLimit.test.js \
    __tests__/logisticsInternalAccessDeletedGuard.test.js
```

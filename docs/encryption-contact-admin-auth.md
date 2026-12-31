# Admin actor contact read (source-only)

- `adminAuthReads:false` is an independent source gate. It also honors eventual `encryptedReads`; does not activate shared auth, ordinary user impersonation, admin search audits or any downstream contact read. Disabled branches retain existing SQL and behavior.
- Applies to the existing `requireAdmin` and `requireSuperAdmin` middleware. Strict mode clears optional/stale request identity, while leaving CSRF identity intact. It accepts only signed access credentials with the exact canonical UUID subject, checks revocation, requires exactly one matching active/current non-deleted account, checks current database role (not JWT claims) and TOTP, and authenticates the email ciphertext and blind index against that signed subject. No contact metadata enters req.user. Strict mode rejects malformed or duplicate explicit Authorization fields before accepting a cookie; valid explicit Bearer and cookie-only sessions retain their intended precedence.
- Admin impersonation is never an administrator login. Existing middleware assumes impersonation target lacks admin role, but a target promoted after session issuance could otherwise pass the current role check. Strict mode denies any impersonation marker before querying or hydrating actor/target, even if the original non-admin ceremony was legitimate. Native proof promotes a synthetic target after issuance and verifies ordinary signed login can succeed while that target's impersonation token cannot. Ordinary customer impersonation retains its separate shared-auth ceremony gate. Practice credentials/runtime similarly cannot establish platform-admin identity; practice has no platform-admin persona.
- Revocation/role/TOTP/deactivation/deletion is re-evaluated on each guarded request. This is a request-time authorization snapshot, not an atomic lock across every downstream mutation/provider action. Existing grant scopes, downstream step-up/dual-control/impersonation guards remain independently required. Existing suspension/stricter device restrictions on all alternative admin entry points, including shared-auth + requireAdminTotp, require a separate authority review; this candidate does not silently change their behavior.
- The narrow disposable native PostgreSQL 16 actor fixture exercises both existing protected route/guard pairs: super-admin search stats and admin self-settings GET (both downstream contact readers intentionally stay legacy). It captures the middleware's exact identity independently of the returned profile, includes stale prior request identity, actual database role/active/deleted/TOTP changes using the same access credential, revocation outage denial, promoted target and malformed scope denial before DB, plus row substitution/ambiguity and AAD failure. Actual SQL on the isolated native PG16 and exact source body passes under explicit local direct fixture mode. Default protected CI uses mounted Express/supertest and real JWT package with exact actual route/guard source and synthetic signer/revocation dependencies; no automatic fallback. Ceremony/provider/production identities, keys or data are never used.
- Prior to owner-approved activation: full mounted/protected suite, current native crypto/index/census proof, separate active admin authentication/role policy review and recovery/backup verification. No source contact column drops, no real session issuance or enrollment.


## Independent narrow extraction aligned to 07ea800e

The already reviewed adminAuth middleware source from 88965634 is retained except for the strict-only explicit credential refusal. Its grant/permission/TOTP helper code is unchanged
from the previous source. New adminAuthReads literal remains false, and
the already-selected recovery/resend/primary-session literals in the exact merged parent 07ea800e are unchanged. No new search controller reader, audit writer,
DDL or provider change. The two existing admin guards have a broad reach;
actual mounted protected CI and review of legitimate admin TOTP/session,
device, suspension, restriction and alternate route authority policies
are required before selecting the literal. Strict credential admission is
bound to the selected signed credential; a denied explicit bearer cannot
fall back to another valid cookie. The strict-only path additionally
refuses malformed and duplicate Authorization fields even with a valid
cookie present, and tests valid cookie-only plus unchanged literal-OFF
legacy behavior. Raw duplicate field count supplements Node parsed headers. Native fixture also proves literal-OFF
legacy profile recipient and role/TOTP denials. Current actual entity
grant predicate remains unchanged; existing grant CI must pass.
The scope does not claim atomic role/grant revocation across downstream
actions or alter unrelated admin contact projections.

### Entity search intentionally not included

Exact prior separately staged entity reader 75c020c8 covered normalized
full email/phone blind-index search, stable tie pagination, real related
join and direct/delegated/global-grant tests; default protected fixture
rehearse-admin-search-audit-contact.native.test.cjs remains the future
reference. It cannot safely be selected yet: migration 049
admin_search_log.ip_address is INET and the existing hashIP returns
SHA256 hex. The actual prior native SQL proof reproduced 22P02, so its
nonblocking audit write can omit the row even when a search succeeds.
Partial arbitrary contact queries also enter the legacy free-text audit
value; exact query redaction alone is not full minimization. This is
source/catalog-derived synthetic evidence, not a claim about live data.

The separately staged keyed audit writer 1e03874a needs owner review of
whether IP fingerprints are necessary, query class-only retention,
dedicated key continuity, and mandatory-audit failure semantics; its
additive schema and migration/old-image/operator recovery proof would
be a distinct release. Do not activate entity search, add raw IP storage,
pretend logging succeeded, or repurpose the actor gate as search authority.
No audit schema or policy is changed here.

### Current authorized route scope and sequencing

- Actor scope only: requireAdmin and requireSuperAdmin in the existing admin middleware. Exact actor email, not arbitrary user search or downstream controller projections. The fixture independently captures the middleware's DTO before the protected response; it purposely shows that /api/admin/settings/me still returns the legacy self-profile projection while the actor is canonical. This is necessary to prove the separate gate.
- Alternate admin entry paths use authenticate/role checks/requireAdminTotp (marketplace synchronization, pricing config, logistics admin, agent-credit adjustment queue, careers HR). They do not use either actor hydrator unless explicitly composed. Shared identity remains on its hard-off cohort; don't claim that admin-auth activation covers these paths. Admin role, suspension/restriction/device and TOTP enforcement must be compared across these boundaries before a broader cutover, including revocation and impersonation policy.
- Subsequent small contact cohort: admin self GET profile and its PUT return projection share a canonical reader/dual-writer already present under the global gate, but are not included. For a separate independent scope, bind both reads to the authenticated actor, check current active/deleted/admin/TOTP policy at the relevant transaction, keep exact optional phone semantics and current successor writer, prove wrong row/cipher/BI, concurrency with role/contact change, and preserve live legacy behavior while off. No change to that controller in this release.
- Cross-entity admin search, search history and downstream recipient resolutions in other admin controllers need explicit site-specific actor and grant/target proof. Do not route them through the actor gate; search audit schema/policy blocker above remains. No raw query or IP workaround.
- Full protected mounted Express/JWT plus exact legacy/strict PostgreSQL fixtures remain the release evidence. A further owner decision and current authenticated production admin contact census, key continuity, backup and rollback verification must precede any literal true change. This source-only candidate does not select it.

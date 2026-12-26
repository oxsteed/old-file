# Support case journey acceptance

Scope: the existing single support door, signed-in case list and detail, guest
case-token route, support-agent portal, and embedded support workspace. The
global navbar/footer, role/route guards, server authorization, escalation links,
financial/warranty rules and existing case APIs are unchanged.

| Route / shared consumer | Disposition |
| --- | --- |
| /support | Compact search/intake with real staffing state, named recent-case read failure, validated area presets and contextual handoff intact |
| /support/cases | Account/epoch-scoped list, explicit unavailable vs empty vs current, actual 50-result cap labelled |
| /support/cases/:caseId | Exact ID and auth epoch keyed read, no prior case content or draft during route/load failure, existing reply/resolve/reopen |
| /support/guest/cases/:caseId?t=... | Exact token/ID scope; missing/invalid link displays existing fallback; no prior thread remains visible |
| SupportTicketForm + widget fallback | Shared intake remains the same endpoint; identical retry preserves request ID, changed attempt gets new ID, synchronous lock, locked signed-in identity and confirmed case receipt |
| SupportCaseThread | Semantic panels, logical RTL bubble alignment, 44px controls, status menu focus/Escape/click-outside, exact message replay ID and mutually exclusive reply/status actions |
| /support/agent | Current actor scoped portal, degraded/malformed reads are not empty/zero, active employment required for availability, existing hiring/application actions guarded and dialog focus managed |
| /support/agent/workspace | Tenant/actor scope, exact selected conversation detail before enabling actions, no old detail on denied/new scope, named detail failures, actual count/partial-page semantics and logical layout; shared admin consumer styles unchanged |

Verified architecture concerns (not modified on server):
- `server/controllers/supportController.js:426–486`: the guest access token is
  generated and hashed, and the case-link email is dispatched asynchronously
  with nonfatal failure. A successful case receipt is not a confirmed sent
  email. The original token cannot be reconstructed by an idempotent replay;
  a separately scoped secure resend/recovery flow would be needed. The receipt
  now asks guests to check email and contact support with the reference if
  missing.
- `server/controllers/supportCasesController.js:listMyCases` returns a fixed
  latest 50 records and no total/offset contract. The UI accurately labels a
  full returned list as latest 50 rather than claiming complete history.
- Customer case API supports reply to any existing nonterminal status. Known
  persisted states remain actionable; unsupported/unknown status is shown
  unavailable, not advertised as open. Server remains authoritative.

Verification uses local HTTP, actual React page and shared components, synthetic
auth/context/chrome and API responses only. No real support case, reply,
assignment, hiring submission, account, payment, email or record was created.
Fixtures exercise same-payload retry, named errors, signed-in and guest receipts,
current ID/token/account isolation, status menu keyboard, status transitions,
zero and degraded availability, operator tenant isolation, and responsive dark
Arabic (320/390) and desktop 1280. Existing support destination/chat/unavailable,
async read honesty and support reply idempotency static suites pass. Eighteen new
keys and existing amended receipt wording are present in all five legacy
catalogs (support keys are not duplicated in namespace files).

Limitations: fixture mocks unchanged chrome, socket transport, and authorization
responses; it does not re-test a live support account, long-running queue
realtime, every operator secondary/admin mutation or the independent regulated
access/restaurant support surfaces. The shared operator read-scope fixes apply
to both consumers; only embedded user body styling was opted in.

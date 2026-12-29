# Store assignment pay rate — partial staged writer and exact proof

Canonical 968 assignment has BIGSERIAL stable row, restaurant/location
composite FK, business_members FK, tenant validation trigger, role/status/
created_by timestamps. 99912 adds nullable INTEGER nonnegative pay_rate_cents
and nullable hour/week/month/year period; NULL is unknown, actual zero is
zero. No stored currency column here. Effective store/restaurant currency
comes from independent current operational configuration; no guessed,
copied or converted currency, rate normalization, period change or new
currency interpretation introduced.

## Actual runtime write and read census

Exactly two runtime INSERT producers:
- restaurantLocationAccessController.replace (settings.manage, restaurant
  scope/rank/owner membership/store validation) revokes old active
  assignments, creates new active rows with default NULL pay rate/period,
  returns only existing access DTO, bumps projection and audits in original
  transaction. clear only revokes; no pay-rate input or output. Existing
  revoked historical rate remains intact, no wage copy/overwrite/role change.
- careers/onboardingRun.handlers.location inserts default-null assignment
  in existing per-step transaction/savepoint, ON CONFLICT DO NOTHING
  preserves existing assignment/rate, no additional consent/grant. Other
  membership/rate creation is separate business_members subject. No
  production non-null store-rate setter identified in runtime source.
  Test fixture and external/operator SQL may set rate/period; actual
  writer coverage and drain are unresolved, not assumed absent.

Pay SQL readers still plaintext:
- restaurantPayrollService.getRoster: active eligible single-store hourly
  override, business hourly wage, hourly invite pay rate. Nonhourly store
  rate does not override hourly calculation. Scope, rate fallback and
  missing vs zero semantics unchanged; other correction, pay-run,
  currency, tip and ledger projections remain untouched.
- scheduleForecast.computeScheduleForecast and businessStaffScheduleController
  premium pricing use exact canonical SQL precedence and existing
  per-employee pay visibility, aggregate scope, overtime/timezone/rule
  math. No reinterpretation or application-only arithmetic substitution.
- canonical capture_business_staff_shift_version trigger and labeled
  backfill select exact same precedence and freeze an immutable wage
  snapshot, currency and rules; cannot replace this DB trigger with
  app crypto without reviewing all shift writes. Independent immutable
  wage checkpoint separately tracked.
- Access/roster/store boundary references across restaurantLocationAccessService,
  restaurantReviewScope/WorkforceScope, restaurantPersona, businessOwner/teamCommon,
  restaurantMerchantHomeService, storeHubService, restaurantHQService,
  restaurantLaborBorrowService, runnerWorkspace, businessMessaging,
  restaurantReports, careers access/notify, financeStanding, accessService,
  needsAttention/attention use assignment scope/status/roles, not store
  wage fields. No store rate search or independent rate export endpoint
  identified here. Existing payroll and forecast outputs/grants remain.
  Prior business-member and pay-run wage stages do not cover this independent
  override; no broader payroll coverage claim.

## Additive bounded stage

Migration 20261227055200 creates private FK sidecar with one typed
exact nullable INTEGER ciphertext, explicit wrapped payroll DEK, binding
exact assignment/restaurant/location/membership bigint IDs, derived business
int id, employee UUID and recorded nullable period. No lossy amount/ID
conversion. Current scope proof verifies membership/restaurant business
link, actual store tenant and non-null existing member user; unknown/
ownerless or inconsistent links block verification, not guessed. A
later changed linked subject/business prevents current-context proof even
if parent assignment itself did not change; no history inference. Source
rate/period or parent binding change invalidates only sidecar; status-only
revocation does not invalidate/erase retained wage. Parent FK cascade
preserved, no retention rule change.

One shared helper keeps both old SQL/params exactly when dualWrite OFF;
hypothetical default-null stage checks actual inserted row and both
NULL amount/period before sidecar write, refuses unexpected new non-null
setter. Existing transaction/savepoint rolls back if shadow fails; conflict
no-op doesn't mint fresh evidence. No output API, strict reader, rate
editor, payroll provider or other money change. Gates literal OFF;
owner apply/rotate inaccessible, test-only bounded parent-lock/source and
old-shadow CAS repair. Repeatable-read read-only schema/FK/trigger and
complete aggregate current/retired proof; ciphertext mismatch never
overwritten. coverageComplete is only local shadow proof;
knownWriterCoverageComplete:false and activationReady:false permanently.
Non-null source inventory and all payroll SQL consumers must be mapped and
rehearsed before any strict read or source removal. Original named debt
unchanged; no generic one-binding rotator claim.

Synthetic canonical PostgreSQL/PGlite uses actual 062/319/963/968/99912
relevant DDL, actual restaurant replace controller (fixture scope grants/
audit/projection) and actual career location handler in transaction.
Exact old historical 2800/hour, zero/hour, 12345/month rows retained;
grant/foreign store/tenant denial, staged shadow rollback (including
revocation), default-null new rows, conflict no-op, original scope DTO,
current/retired proof, external edit invalidation, ownerless block and
parent cascade. Existing forecast/payroll/portal and registry tests:
99/99 across seven suites. Registry: 20,981 columns, 1,724 tables, 125
encrypted, 5,613 named debt on this exact base. No provider, real payroll,
currency, real users, production, keys, activation, sweep or push.

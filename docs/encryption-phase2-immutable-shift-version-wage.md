# Immutable published shift wage — bounded proof-only stage

Canonical 20261222210000_portal_schedule_versions defines private
hourly_wage_cents nullable nonnegative INTEGER and independent currency,
jurisdiction and rule snapshot on immutable business_staff_shift_versions.
NULL is unknown, zero is real zero; no numeric coercion, conversion,
currency guessing, new premium/payroll policy or historical recomputation.

## Source and reader census, permanent activation blocker

Canonical capture_business_staff_shift_version is an AFTER INSERT OR UPDATE
database trigger on business_staff_shifts. It captures published, edited,
cancelled and reassigned terms, with exact existing SQL precedence:
active store hourly pay_rate_cents, business hourly_wage_cents, business
hourly pay_rate_cents; a nonhourly override stays ignored, unknown stays
NULL. It captures store/restaurant currency fallback, location
jurisdiction and labor rules and immutable fingerprint. Original migration
also inserts pre-existing published shifts as labeled backfill with rate in
force at that migration, not reconstructed original publish terms.
reject_shift_version_update is the existing BEFORE UPDATE immutable guard;
neither function or trigger is changed in this checkpoint.

Application shift mutations: businessStaffScheduleController creates and
updates shifts, cancels, approves swap/reassign, publishes; scheduleCopy
and careers/onboardingRun insert drafts; businessOwner/workCommsService
claims/reassigns pickup, staffOffboarding cancels; restaurantPunchCloseout
updates closeout fields. Existing trigger conditions, actual caller
transactions, idempotency and all authorization remain. Some changes are
draft/noncontract and trigger returns without capture. The database trigger
home intentionally covers every caller; replacing it with an application
key writer would require independently proving all these sources, including
external/administrative/legacy writes and future publish/edit/cancel/reassign.
Do not distribute application payroll keys to database trigger or remove its
immutable guard. This is the precise writer/activation blocker.

restaurantPortalSchedulePay.getMySchedule reads only current employee's
published, noncancelled shifts in authorized business/restaurant/store/date
scope and joins latest stored version, not today's membership/store rates.
It exposes exact version wage, currency/jurisdiction and acknowledgement.
Acknowledging own shift binds actual version fingerprint/id and assignee;
assertShiftVersionCurrent protects swap/claim; manager acknowledgement
queue is scoped and does not need wage. Those readers, conditional
authorization, stale-version protection, publication metadata, payroll
estimates/final calculations and access/premium/timezone/overtime logic
are unchanged. No IP/contact or wage equality/search on this column is
found. Prior store and business wages and pay-run lines are independent
sources/mirrors; no broader payroll read or encryption claim.

## Stage and limitations

Migration 20261227055400 adds only private FK shadow, no new source trigger,
source UPDATE/DELETE/backfill, alteration or relaxation of immutable guard.
The exact typed nullable INTEGER wage is authenticated under explicit
wrapped payroll DEK. AAD binds immutable recorded version bigint, business
int, nullable restaurant/store bigint, original shift bigint, original user
UUID, positive version/source/fingerprint, shift date and exact time-of-day
strings, nullable role/currency/jurisdiction, canonical JSONB text of the
recorded rule snapshot (not parsed into lossy JS numbers), published/
cancelled/captured timestamp epoch at database precision. No wage amount,
currency, rule, historical evidence or current profile recomputation.
Unknown or oversized bound evidence fails closed, rather than truncation.
A proof authenticating NULL wage/currency does not assert a price or
currency exists.

Recorded original user must exist; historical ownerless rows explicitly
block proof (no assigned guess). Business link and restaurant/store link
when recorded must remain consistent with authoritative parent scope;
store without restaurant, missing location, cross-tenant or unknown source
link is a blocker. A prior version can legitimately have different
assignee/location than *current* shift after reassignment; do not bind it
to current active membership, reassign its original signer or erase
former-staff history. Parent FK cascade follows existing retention.
The original user_id FK uses ON DELETE SET NULL while the immutable
update guard may reject FK-driven UPDATE; this potential pre-existing
retention interaction is left explicitly unresolved, not bypassed by
shadow migration or trigger change.

Production ownerMaintenance source literal false. No runtime writer or
strict reader, production apply/rotate unavailable. Test-only bounded
repair locks source and exact source/context CAS, prior ciphertext CAS for
authenticated retired rotation; existing source rows never modified,
invalid or mismatched shadow never overwritten. Read-only repeatable-read
complete census verifies source schema/FKs plus enabled capture and
immutable trigger identities and exact canonical SQL body digests; body
drift blocks proof pending review. CoverageComplete is only one sidecar
proof; activationReady false unconditionally even on complete current
generation. No generic one-binding rotator. Original plaintext debt
unchanged; SQL capture/read parity and immutable history policy remain
review prerequisites.

## Verification

Synthetic actual PostgreSQL/PGlite ordered canonical source DDL and actual
20261222210000 capture/backfill: labeled backfill/store 2800 USD, then
published store 2800 USD, edited zero business wage HTG (nonhourly store
ignored), edited hourly invite 1900 HTG; exact frozen rule threshold
40→35, currency and original rows untouched. Real employee-scoped
getMySchedule retains latest historical wage and hides other employee;
reassignment appends 2200 HTG new subject while all earlier versions
and proof retained. Immutable direct UPDATE rejected by original trigger;
source ownerless publication refuses backfill, deletion follows parent FK.
Typed exact currency/period/time/rule/source AAD, retired generation CAS,
date style/timezone stable proof, disabled/changed same-name immutable
guard synthetic refusal. Existing payroll, overtime, forecast, portal
acknowledgement, store access and registry tests 119/119 across 10 suites.
Registry 20,983 columns, 1,725 tables, 126 encrypted, 5,613 named debt at
exact cumulative base. No real wage, employee, payroll, scheduling,
provider, production, key, activation, sweep, push or deployment.

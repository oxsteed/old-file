# User-contact successor writer coverage contract (source-only, OFF)

Exact protected default reviewed:
`40abf628d7e9ac7b527e0607470189f4d3d5d5f2`. The existing conservative
source inventories have 275 blind-index lexical files and 597 reviewed
users-contact reader dispositions. Neither certifies a full transaction
call graph, dynamic SQL, views, migration DDL, deployed worker revisions
or key provenance. No production data, keys, census or sweep were used.

## Canonical product writer accounting

The current canonical contact helper has **21 logical product sites across
16 files, of which 20 have source-disabled staged successor hooks**. This
does not mean 20 enabled or completely verified product writers. The precise
test contract accounts for lexical occurrences separately, including the
legacy and staged candidate OTP bodies and the sweeper's comment reference.

| Source | Logical sites | Staged hook sites | Scope |
|---|---:|---:|---|
| adminSelfSettingsController | 1 | 1 | Self profile phone, legacy autocommit boundary candidate |
| agentOnboardingController | 1 | 1 | New employer-scoped user only |
| authController | 3 | 3 | Verified registration, profile phone, two-token email change |
| helperRegistrationController | 2 | 2 | Verified create, authorized helper phone |
| mobileController | 1 | 1 | Canonical phone mutation |
| superAdminController | 2 | 2 | Admin creation, dynamic profile |
| superAdminUserController | 2 | 2 | Account creation, dynamic email/phone edit |
| userModel | 1 | 1 | Ordinary user create |
| userContactRestoration | 1 | 1 | Strict-mode-only retained restoration candidate |
| adminAccountRequestService | 1 | 1 | Approved admin account |
| adminPhoneVerificationService | 1 | 1 | Legacy and candidate OTP bodies, one logical site |
| creditStationsService | 1 | 1 | Provisional account/PIN |
| encryptionRotationSweeper | 1 | 0 | Broad missing-only writer; still blocked |
| investorInvitationService | 1 | 1 | New invitee |
| lender/inviteService | 1 | 1 | New invitee |
| smsNotificationService | 1 | 1 | Legacy and candidate OTP bodies, one logical site |
| **Total** | **21** | **20** | **Current operational successor coverage: unproven** |

The new `userContactMissingPairRepair` canonical helper occurrence belongs
to an isolated synthetic-only apply seam, not an additional active product
writer. Its production repair entrypoint unconditionally refuses. It cannot
replace the legacy broad sweeper or make the remaining writer count zero.
The separately staged count-only census performs no repair. Source
definitions/comments and named synthetic scripts are not product writers.

The test compares exact reviewed lexical per-file counts with the real
source and the conservative inventory, rejects new unreviewed canonical
helper consumers, and proves fabricated zero-missing-pair results cannot
enable source readiness or owner proof/apply. It deliberately does NOT assert
that hook placement establishes real transaction ordering or complete
writer coverage. Actual protected active-candidate tests and deployed fleet
proof remain necessary.

## Successor field families and outstanding dependencies

| Legacy table and fields | Staged successor |
|---|---|
| users email_blind_index, phone_blind_index | user_contact_successor_indexes email_blind_index, phone_blind_index |
| pending_registrations email_blind_index, phone_blind_index | pending_registration_successor_indexes email_blind_index, phone_blind_index |
| booking_link_update_emails email_blind_index | booking_update_email_successor_indexes email_blind_index |
| businesses ein_blind_index | business_ein_successor_indexes ein_blind_index |
| delivery_vehicles plate_blind_index | vehicle_plate_successor_indexes plate_blind_index |
| background_checks checkr_candidate_id_blind_index | background_candidate_successor_indexes checkr_candidate_id_blind_index |
| booking_link_deliveries delivered_to_email_blind_index | None; retained HMAC-only evidence cannot be reconstructed from today's contact |

These are nine original legacy-root columns across seven tables, eight
staged candidate columns, and one independent support-AI cache candidate
index. Outside users, no product successor writer or reader is activated.
Pending registration retains plaintext-only historical source; booking
email AAD binds booking rather than unique booking recipient/kind; business
EIN/vehicle plate have unresolved owner/row provenance; background provider
integrity depends on the existing root even while strict reads stay off.
The support-AI candidate cache is a distinct generation-bound dependency,
not a reason to activate candidate generation or make provider calls.

Clinic #1617 is included in this reconciled source candidate, not the
original deployed baseline. The exact reviewed registry now includes two
additional legacy-root columns: **11 across 9 tables** (8 existing staged
successor columns and 1 independent support cache unchanged). The
canonical users product counts remain **21 logical sites, 20 staged**.
The separate clinic inventory pins exactly five HMAC sites: staff email
resolution reads the legacy users email index (no write), patient
registration/update/merge write the clinic-scoped patient phone index,
and exact patient lookup reads it. No clinic successor reader, writer or
generation flag exists. Facility phone HMAC remains nullable and has no
runtime writer, reader or reconstructable source. Require proof of an
unused NULL facility column or a separately reviewed retirement; never
infer source from patient data. Patient primary phone is recoverable only
from authenticated row-bound identity JSON; prove key generation, tenant
scope, merge/update/deletion/restore and fleet fences before rotation.
The new structured demographics envelope does not add a blind index or
change canonical contact writers. See the missing-pair repair document.
Clinic operations, rotation and legacy key retirement stay OFF.

## Exact operational blockers retained

- The current wrapped bootstrap contact DEK identity may remain the exact
  historical ID by design. Successor proof requires an active non-bootstrap
  contact DEK ID: do not relabel or replace bytes to pass it. A separate
  approved generation/retained-decrypt/authenticated re-encryption or
  explicitly reviewed successor policy is required.
- Active successor dual-write is OFF and the public writer/precondition/
  proof/apply dispatchers refuse activation without reviewed owner proof;
  source-off behavior preserves original legacy paths. The broad sweep
  still overwrites both pairs on partial absence, which cannot be treated
  as proof of prior generation; narrow missing-pair repair source is not a
  substitute full audit receipt. Legacy restoration remains unresolved. The legacy OTP bodies still execute without successor coverage while the source gate is off; staged candidate bodies are not proof of active atomic verification/rollback/replay on the full fleet.
- Prove each runtime writer's transaction/row/tenant/role scope, atomic
  invalidation plus exact candidate insert, rejection/rollback, replay and
  downstream effects; direct migration/privacy-retention/erasure SQL and
  both origins plus sole worker revision/gates remain part of the proof.
- Separate authenticated owner/fleet/schema proof and authorization for
  actual census, source repair, successor provisioning/dual-write, final
  full backfill and post-fence census, then reader cutover. No existing
  lookup/fee/rail/provider/role semantics change. Retain legacy root for
  unconvertible evidence, and never drop plaintext solely because a
  missing-pair census reaches zero.

All source and owner authorization gates remain OFF. No new runtime code,
keys, migrations, actual proof receipt or operational entrypoint has been
introduced.

## Reconciliation with disabled practice-account candidate

When integrating the independently accepted practice source with protected
default `415abfea0f85e53a2869f3e40ce7b083d6891d22`, the exact shared
conservative inventories contain 279 blind-index lexical files and 602
reviewed users-contact reader dispositions. Default's updated narrow
missing-pair repair and synthetic proof helper occurrences are preserved.
The ordinary product table above remains **21 logical sites, 20 staged**
across the same 16 files; the broad sweeper remains the sole uncovered
logical site in that named accounting.

The separate `services/practiceWorldService.js` has exactly one canonical
`userContactColumns` site and one source-disabled successor hook, both in
synthetic practice persona provisioning. Its creation/seed entrypoints
refuse ordinary standard mode; the practice database and keys are separate.
Account for it explicitly in an isolated-practice category, not as an
ordinary production writer or proof of active successor coverage. The
aggregate source report is therefore **22 known / 21 staged** (ordinary
21/20 plus isolated practice 1/1). The lexical test asserts each category
separately and their exact aggregate, preserving every prior ordinary
per-file check, uncovered sweeper check, and OFF/owner-evidence blocker.
Definitions, comments and the owner-disabled missing-pair synthetic apply
seam remain nonproduct; no source gate, runtime writer, reader, migration,
key or production authorization changed in this contract-only reconciliation.

The later combined default `f6e28b9a8c5f9ad5dced4d019c3c498385abba5f`
adds the clinic family inventory described above. After merging practice,
there are 282 blind-index lexical files and 603 reviewed users-contact
reader dispositions. The clinic two additional legacy columns remain a
separately blocked family (9 legacy tables / 11 columns aggregate); ordinary
21/20, isolated practice 1/1, and aggregate users-contact 22/21 stay exact.
The combined classification registry preserves 1,800 tables, 21,601
columns, 554 JSONB columns, 154 encrypted, 281 hashed, and the unchanged
5,613 plaintext-debt baseline. Neither practice nor clinic is activated by
this source-only reconciliation.

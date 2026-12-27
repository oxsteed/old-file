# Vehicle plate successor generation (additive, source OFF)

Exact base `2dc21e9d6665ffc20da9e220398921102ba3d8d8`.
Migration `20261227053000_vehicle_plate_successor_indexes.sql`
adds a private derivative table. No source data backfill, plate or
label rewrite, driver/fleet eligibility/ownership change, old root
or reader/writer switch. All proof/apply/dual-write/read/coverage
gates remain literal OFF.

## Actual source and scope

`delivery_vehicles.id` is signed BIGSERIAL; driver-enrolment added
nullable owner_user_id FK with ON DELETE CASCADE. Ops fleet rows
deliberately have NULL owner. Plate envelope uses v2
**background-purpose owner_user_id AAD**, not vehicle ID. The original
plate HMAC uses vehicle-plate purpose / identifier normalizer; last-four
is exact case-sensitive display metadata. Old plate BI is nonunique
and no live product lookup using it was identified. Same plate
HMAC can occur on different vehicle rows, even different owners:
no new uniqueness, dedupe, eligibility or identity inference.

Current source readers/writers:
- `localDeliveryController.createDriverVehicle` verifies existing
  admitted-driver policy, stores owner-scoped ciphertext/old HMAC/
  last-four, never inserts plaintext plate. Label defaults to make/
  model/vehicle type, but user-provided free-text label may contain
  a plate mirror. No inference or deletion of any mirror here.
- `updateDriverVehicle` verifies driver admission and loads the
  caller's own active vehicle, then replaces/clears supplied plate or
  re-encrypts the omitted plate from the existing dual-read source;
  plaintext is nulled. The existing standalone UPDATE predicates
  by previously loaded ID. A future candidate writer must recheck
  owner/active state in the same pinned transaction and authenticate
  all existing old-root evidence before touching it, including on
  omitted plate; never overwrite unknown old HMAC or infer absent
  owner. No authorization or mutation semantics changed here.
- `deleteDriverVehicle` soft-disables its own vehicle and clears
  active profile selection separately; the candidate invalidates on
  active-state change. Actual owner/fleet physical deletion cascades.
- `listDriverVehicles` and driver profile/activation use original
  owner-scoped full plate serializer; `internalVehicles` uses ops
  serializer, returning at most last-four/on-file and never plate
  plaintext or ciphertext. Ops `createVehicle` inserts fleet
  fields without plate or owner, remains legitimate all-null
  absence. Existing role/capability driver admission, profile
  activity and ops route authorization are unchanged.
- Old `encryptionRotationSweeper` and separate inactive
  `vehiclePlateCoverage` CAS planner are source repair/rotation
  mechanisms; they cannot certify historic old BI provenance or
  unique vehicle binding. They are unchanged and not invoked.

## Additive sidecar and explicit limitations

Candidate stores only source vehicle BIGINT PK/FK, owner UUID, public
generation ID, and candidate HMAC. Its index is **nonunique**
(generation/HMAC); no normalized or owner-level uniqueness added.
Separate table and revoked public access prevent legacy SELECT *
serializers from automatically carrying candidate hashes. Parent
guard requires matching actual vehicle/owner UUID with existing
user FK row and present original cipher/HMAC/last-four. Narrow
definer AFTER UPDATE trigger invalidates on actual vehicle ID, owner,
legacy plate, cipher, old HMAC, last-four, label or active change
(including indirect BEFORE triggers). Physical source/owner
FK cascade deletes derivative without keys. No new retention,
vehicle policy or access grant.

Ownerless ops vehicle with all four plate-source fields SQL NULL is
legitimate absence and expects no candidate. A retained ownerless
vehicle with any plate evidence is a blocker, not a source to
reconstruct an owner or infer identity from another record. A missing
non-null owner FK row is a blocker. Existing ciphertext is
authenticated using actual owner UUID and current background DEK,
but two vehicle rows with the same owner cannot distinguish a
same-owner transplanted ciphertext using existing AAD. Exact vehicle
row and source/owner scope CAS are DB scope, not a new historical
vehicle AAD claim. Proof explicitly reports
`sameOwnerTransplantDetectable:false`.

Known plate copied into the free-text label (exact or original
identifier-normalized substring) blocks successor staging. Legacy
plaintext-only, blank retained plate, orphaned last-four/index,
wrong owner AAD, retired/noncurrent DEK, malformed source,
nonindexable punctuation-only plate, mismatching retained legacy
text, old-root HMAC or exact last-four mismatch all block. Source
plate normalization uses original trim and length contract; no
new plate jurisdiction policy. No reconstruction from label,
make/model, ownerless records, other vehicles or unknown historic
HMAC. No label scan can identify an arbitrary unknown plate from
an unclassified string (including a label where all plate fields
are NULL), and other free-text/mirrors remain unproven; report
`labelScan:known-plate-only`, `arbitraryLabelCoverage:false`.
Existing owner/ops reader behavior remains intact.

## Bounded proof and absent-only candidate CAS

Proof pins independently expected public legacy/candidate root
probes and explicit wrapped current background DEK/KEK identity
(proven original fallback root supported without changing it).
One repeatable-read read-only snapshot with row_security OFF
scans bounded signed BIGINT keyset using exact strings/BigInt
(including historical zero/negative values and IDs above
JavaScript safe integer), validates full physical and sidecar count,
owner FK, existing and candidate nonunique indexes and structural
trigger/constraint guards. Includes inactive vehicles and ownerless
absence in separate aggregate counts. Current-root equality or
legitimate absence and complete sidecar coverage are distinct
from writer completeness and future activation. Report includes
aggregate counts, guard bits and fixed public probes; no owner,
vehicle ID, plate, label, last-four, hash, ciphertext or key.

Only isolated test-only absent-sidecar CAS exists: validate exact
current authentic source then lock the actual vehicle and recheck
owner, legacy/cipher/old HMAC/last-four, label and active state
against prior row, reauthenticate and insert absent candidate.
Already verified concurrent candidate is not replaced; unknown
generation, owner/hash mismatch, stale snapshot or label mirror
refuses. All source changes remain external, and stale old
writers invalidate candidate immediately. Production apply throws,
owner proof gate OFF and no product hook/writer/reader change.
A separate reviewed full proof provider/fleet/source writer
coverage and owner reauthorization under lock must precede
activation. Existing old sweeper/planner cannot repair unknown
nonnull HMAC as successor provenance.

## Verification

Disposable PostgreSQL 16 native SQL verifies additive idempotence
with unchanged source, signed/large BIGINT keyset, ownerless
all-null ops absence vs real plate refusal, duplicate nonunique
plate HMAC, incorrect owner binding, same-owner transplant
limitation, nonindexable/mirror/legacy/current-root/metadata/DEK
blockers, stale label CAS, owner/active invalidation and cascade,
scope guard and unknown candidate, rollback after downstream
constraint failure, restricted legacy role invalidation and native
separate-connection CAS/source-change race. Actual driver
list/create/update/delete and internal fleet read handlers are
executed with sidecar installed; driver gate, owner scope/foreign
denial, owner/full versus ops/redacted plate display, source-OFF
writer behavior and candidate invalidation remain intact.
No real driver, provider, production DB, key, configuration,
sweep, activation or push.

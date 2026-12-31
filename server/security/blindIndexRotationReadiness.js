'use strict';

// Source-only inventory. No route/startup/owner job imports this module.
// It is deliberately NOT an operational proof evaluator or activation API.
// A request, env flag, successful synthetic census or supplied attestation
// cannot authorize production. Future release must independently review
// all listed evidence and change source in a separate protected PR.
const ROTATION_CUTOVER_APPROVED=false;
const LEGACY_ROOT_RETIREMENT_APPROVED=false;
const generation=require('./blindIndexGenerationActivation');
const user=require('./userContactSuccessorActivation');
const pending=require('./pendingRegistrationSuccessorActivation');
const booking=require('./bookingUpdateEmailSuccessorActivation');
const ein=require('./businessEinSuccessorActivation');
const plate=require('./vehiclePlateSuccessorActivation');
const background=require('./backgroundCandidateSuccessorActivation');
const strictUser=require('./userContactReadActivation');
const strictBackground=require('./backgroundCheckReadActivation');

const FAMILIES=Object.freeze([
  Object.freeze({name:'users-contact',legacy:['public.users.email_blind_index','public.users.phone_blind_index'],
    successor:['public.user_contact_successor_indexes.email_blind_index','public.user_contact_successor_indexes.phone_blind_index'],
    migration:'20261227051400',gates:user,stagedLogicalWriters:21,knownLogicalWriters:22,
    readers:'legacy-contact-readers-active; strict leg2 separate and OFF; no successor reader',
    blockers:['missing-only-sweeper','legacy-restore','owner-proof-provider','exact-successor-active-entrypoint-tests','direct-sql-and-fleet-coverage','strict-reader-release']}),
  Object.freeze({name:'pending-registration',legacy:['public.pending_registrations.email_blind_index','public.pending_registrations.phone_blind_index'],
    successor:['public.pending_registration_successor_indexes.email_blind_index','public.pending_registration_successor_indexes.phone_blind_index'],
    migration:'20261227051800',gates:pending,stagedLogicalWriters:0,
    readers:'legacy exact plaintext OR old HMAC; no successor reader',
    blockers:['plaintext-only-historical-source','general-upsert-race','helper-replacement-lockout','expired-consumed-draft-scope','legacy-sweeper']}),
  Object.freeze({name:'booking-update-email',legacy:['public.booking_link_update_emails.email_blind_index'],
    successor:['public.booking_update_email_successor_indexes.email_blind_index'],
    migration:'20261227052200',gates:booking,stagedLogicalWriters:0,
    readers:'legacy booking-kind HMAC dedupe and remove OR plaintext; no successor reader',
    blockers:['booking-scope-lock-and-reauthorize','full-booking-conflict-proof','booking-id-not-row-or-kind-AAD','legacy-sweeper']}),
  Object.freeze({name:'business-ein',legacy:['public.businesses.ein_blind_index'],successor:['public.business_ein_successor_indexes.ein_blind_index'],
    migration:'20261227052800',gates:ein,stagedLogicalWriters:0,
    readers:'no live HMAC search identified; last-four status only; no successor reader',
    blockers:['pin-owner-authorized-create-update','ownerless-historical-row','legacy-mirror-and-repair','legacy-sweeper']}),
  Object.freeze({name:'vehicle-plate',legacy:['public.delivery_vehicles.plate_blind_index'],successor:['public.vehicle_plate_successor_indexes.plate_blind_index'],
    migration:'20261227053000',gates:plate,stagedLogicalWriters:0,
    readers:'owner-only decrypted display, no live HMAC search identified; no successor reader',
    blockers:['pin-owner-and-active-authorized-create-update','owner-not-unique-vehicle-AAD','same-owner-transplant-unprovable','ownerless-source','label-and-arbitrary-mirror-review','legacy-sweeper']}),
  Object.freeze({name:'background-candidate',legacy:['public.background_checks.checkr_candidate_id_blind_index'],
    successor:['public.background_candidate_successor_indexes.checkr_candidate_id_blind_index'],
    migration:'20261227053600',gates:background,stagedLogicalWriters:0,
    readers:'legacy plaintext exact lookup AND active old-HMAC integrity; strict old-HMAC reader separately OFF; no successor reader',
    blockers:['post-provider-insert-atomicity','legacy-marker-backfill','other-provider-field-integrity','webhook-replay-watermark-and-fleet']}),
  Object.freeze({name:'booking-delivery-evidence',legacy:['public.booking_link_deliveries.delivered_to_email_blind_index'],successor:[],
    migration:null,gates:null,stagedLogicalWriters:0,
    readers:'historical HMAC-only evidence; independent bearer token unaffected',
    blockers:['historical-address-unreconstructible','unknown-historical-root-provenance','retain-authoritative-keys-for-retention']}),
  Object.freeze({name:'clinic-patient-phone',legacy:['public.clinic_patients.phone_blind_index','public.clinics.phone_blind_index'],successor:[],
    migration:null,gates:null,stagedLogicalWriters:0,
    readers:'clinic-patient phone exact clinic-scoped lookup; facility phone blind-index column nullable and currently has no runtime reader or writer; staff email resolution reads legacy users index, not a clinic writer',
    blockers:['unproven-clinic-facility-unused-null-invariant','clinic-patient-register-update-merge-generation-and-tenant-proof','clinic-deletion-restore-retention-and-fleet-fence','retain-authoritative-keys-for-retention']}),
].map(f=>Object.freeze({...f,legacy:Object.freeze(f.legacy),successor:Object.freeze(f.successor),blockers:Object.freeze(f.blockers)})));
const CANDIDATE_CACHE=Object.freeze({column:'public.support_ai_reply_drafts.source_content_blind_index',migration:'20261227052000',
  sourceGates:Object.freeze(['STAGE_SUPPORT_AI_DRAFT_BODIES','READ_SUPPORT_AI_DRAFT_BODIES','SUPPORT_AI_DRAFT_CUTOVER_APPROVED']),
  blockers:Object.freeze(['candidate-generation-dependency','retained-generation-and-probe','full-scope-proof','old-generation-cache-hit-and-apply-compatibility','no-provider-call-on-unknown-generation'])});
const REQUIRED_OWNER_EVIDENCE=Object.freeze([
  'independently-pinned-active-and-historical-root-generation-and-fixed-public-probes',
  'independently-pinned-candidate-generation-and-probe-distinct-from-all-other-key-material',
  'explicit-wrapped-current-purpose-DEKs-with-retired-DEK-custody',
  'fresh-encrypted-backup-and-authenticated-restore-proven-for-the-exact-target-environment-and-fenced-release',
  'protected-source-review-of-all-runtime-writers-readers-erasure-and-rollback',
  'complete-bounded-current-root-and-candidate-census-with-schema-ACL-trigger-uniqueness-proofs',
  'deployment-fleet-revision-and-legacy-writer-fence-with-fresh-repeat-proof',
  'authenticated-HMAC-only-delivery-provenance-and-authoritative-old-root-retention',
  'support-AI-candidate-cache-generation-compatibility-and-independent-gate-proof',
  'independent-source-gate-change-and-required-protected-checks-before-activation',
]);
function sourceReport(){
  // Do not accept caller evidence, environment flags or report input.
  // Counts describe source only, not production state. The reviewed
  // inventory is independently pinned against the classification registry.
  const legacy=FAMILIES.flatMap(f=>f.legacy);
  const successor=FAMILIES.flatMap(f=>f.successor);
  return Object.freeze({
    ready:false,rotationAuthorized:false,legacyRootRetirementAuthorized:false,
    sourceCutoverApproved:ROTATION_CUTOVER_APPROVED,sourceRetirementApproved:LEGACY_ROOT_RETIREMENT_APPROVED,
    candidateGenerationEnabled:generation.candidateGenerationEnabled,
    strictUserReadsEnabled:strictUser.encryptedReads,strictPrimarySessionReadsEnabled:strictUser.primarySessionReads===true,strictBackgroundReadsEnabled:strictBackground.BACKGROUND_CHECK_STRICT_READ,
    ownerEvidenceVerified:false,freshEncryptedRestoreVerified:false,
    legacyTables:new Set(legacy.map(c=>c.split('.').slice(0,2).join('.'))).size,
    legacyColumns:legacy.length,stagedSuccessorColumns:successor.length,candidateCacheColumns:1,
    usersStagedLogicalWriters:21,usersKnownLogicalWriters:22,
    allFamilyWriterCoverageComplete:false,allSuccessorReadersComplete:false,
    requiredOwnerEvidence:REQUIRED_OWNER_EVIDENCE,
  });
}
module.exports=Object.freeze({FAMILIES,CANDIDATE_CACHE,REQUIRED_OWNER_EVIDENCE,sourceReport});

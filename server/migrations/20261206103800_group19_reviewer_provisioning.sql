BEGIN;

-- Group 19 second half, reviewer provisioning (items 951-960; D-1391..).
--
-- The provisioning request row gains the structured intake the reviewer
-- actually decides on (951/953/954), the approved scope manifest the
-- reviewer records before anything is issued (957), and the owner-side
-- close-out of the loop: the applicant's acknowledgment of receipt (959)
-- and the activation verification (960).
--
-- All columns are nullable and additive: rows created before this
-- migration (signup-created requests with kind/intent only) keep working,
-- and the applicant completes the intake afterwards while the request is
-- still pending. No value is invented: environment stays NULL until
-- declared, the manifest stays NULL until a reviewer records it, and the
-- owner/verification stamps stay NULL until the applicant (or the issuing
-- team) records them.

ALTER TABLE signup_provisioning_requests
  ADD COLUMN IF NOT EXISTS use_case TEXT,
  ADD COLUMN IF NOT EXISTS target_system TEXT
    CHECK (target_system IS NULL OR char_length(target_system) BETWEEN 1 AND 200),
  ADD COLUMN IF NOT EXISTS data_accessed TEXT,
  ADD COLUMN IF NOT EXISTS justification TEXT,
  ADD COLUMN IF NOT EXISTS capability_summary TEXT,
  ADD COLUMN IF NOT EXISTS environment TEXT
    CHECK (environment IS NULL OR environment IN ('test', 'production')),
  ADD COLUMN IF NOT EXISTS approved_scope JSONB,
  ADD COLUMN IF NOT EXISTS owner_acknowledged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS owner_acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_acknowledgement_note TEXT,
  ADD COLUMN IF NOT EXISTS activation_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS activation_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activation_verification_method TEXT
    CHECK (activation_verification_method IS NULL
           OR activation_verification_method IN ('applicant_attestation', 'team_attestation')),
  ADD COLUMN IF NOT EXISTS activation_verification_note TEXT;

COMMIT;

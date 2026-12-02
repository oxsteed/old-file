-- Group 17 slice 6 (Protect evidence, D-1054..D-1058).
--
-- review_case_private_notes (D-1055): one private note per case, shared
-- by the access and provisioning halves. The note is reviewer-only and is
-- never selected by an applicant endpoint. No foreign key to either case
-- table: case_id is a bigint-as-text for access cases and a UUID for
-- provisioning cases, so a single FK cannot cover both halves; the
-- services enforce the case exists and the caller is in scope before
-- writing. updated_by/updated_at is the audit trail: a note edit writes
-- no history row, because both history tables carry
-- UNIQUE (request_id, request_version) and a history row would force a
-- case version bump on every note save.
CREATE TABLE IF NOT EXISTS review_case_private_notes (
  case_kind   VARCHAR(20)  NOT NULL CHECK (case_kind IN ('access', 'provisioning')),
  case_id     TEXT         NOT NULL,
  note        VARCHAR(2000) NOT NULL,
  updated_by  UUID         NOT NULL,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  PRIMARY KEY (case_kind, case_id)
);

-- D-1056: a reviewer can mark an attachment restricted. Restricted files
-- download only for the assigned reviewer and super_admins; the columns
-- record who restricted it and when.
ALTER TABLE access_request_attachments
  ADD COLUMN IF NOT EXISTS restricted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS restricted_by UUID,
  ADD COLUMN IF NOT EXISTS restricted_at TIMESTAMPTZ;

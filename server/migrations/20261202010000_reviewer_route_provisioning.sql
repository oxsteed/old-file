-- Group 17 slice 7 (D-1059..D-1063): Route provisioning.
--
-- D-1059/D-1060 (881/882): an approved provisioning request is handed off
-- to an owning team. The team is a code from the registry in
-- server/services/access/provisioningTeams.js; the current team, handoff
-- time/by/note live on the request row, and every handoff is a history
-- row in signup_provisioning_decisions (action 'handoff').
-- D-1061 (883): the issuance status is tracked, never executed:
-- not_started until handed off, pending while the owning team works,
-- issued or failed when the team reports back. Reporting issued records
-- when, by whom, and an optional reference (the account or credential id
-- the team reports); reporting failed auto-opens an exception. The system
-- mints no credential and creates no account (G-4 still holds: issuance
-- stays out of band; this slice only routes and records).
-- D-1062 (884): once issuance is reported issued, a reviewer
-- acknowledges completion (who, when, optional note); once only.
-- D-1063 (885): provisioning exceptions are their own table, with their
-- own reported/resolved audit. They write no history row and bump no
-- request version, so filing one never invalidates an in-progress
-- decision (same reasoning as the private note in D-1055).
ALTER TABLE signup_provisioning_requests
  ADD COLUMN IF NOT EXISTS owning_team TEXT CHECK (owning_team IS NULL OR owning_team IN (
    'admin_accounts', 'platform_credentials', 'partnerships', 'operations'
  )),
  ADD COLUMN IF NOT EXISTS handoff_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS handoff_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS handoff_note TEXT,
  ADD COLUMN IF NOT EXISTS issuance_status TEXT NOT NULL DEFAULT 'not_started' CHECK (issuance_status IN (
    'not_started', 'pending', 'issued', 'failed'
  )),
  ADD COLUMN IF NOT EXISTS issued_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS issued_reference TEXT,
  ADD COLUMN IF NOT EXISTS acknowledged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS acknowledgement_note TEXT;

CREATE TABLE IF NOT EXISTS provisioning_exceptions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id   UUID NOT NULL REFERENCES signup_provisioning_requests(id) ON DELETE CASCADE,
  reason       TEXT NOT NULL CHECK (char_length(reason) BETWEEN 1 AND 200),
  detail       TEXT,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  reported_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  reported_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at  TIMESTAMPTZ,
  resolution   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS provisioning_exceptions_request_idx
  ON provisioning_exceptions (request_id, reported_at);
CREATE INDEX IF NOT EXISTS provisioning_exceptions_open_idx
  ON provisioning_exceptions (status, reported_at) WHERE status = 'open';

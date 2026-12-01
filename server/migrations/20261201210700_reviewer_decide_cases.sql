-- Group 17 slice 5 (D-1049..D-1053): Decide cases.
--
-- D-1052 (874): provisioning gains the immutable decision history the
-- access half already has (access_request_decisions, migration
-- 20261116131500). Every provisioning mutation writes one history row in
-- the same transaction: create, claim, transfer, escalate, approve,
-- decline, link, unlink. The table is append-only: the trigger below
-- refuses UPDATE and DELETE, exactly like the access half's trigger.
-- Rows created before this table have no history rows; the reviewer
-- timeline falls back to the row columns for those (see
-- signupProvisioningService.provisioningTimeline).
-- D-1051 (873): provisioning rows gain a version, bumped on every
-- mutation, so a decide against a stale read 409s with the current row
-- instead of silently winning a race.
CREATE TABLE IF NOT EXISTS signup_provisioning_decisions (
  id              BIGSERIAL    PRIMARY KEY,
  request_id      UUID         NOT NULL REFERENCES signup_provisioning_requests(id) ON DELETE CASCADE,
  action          VARCHAR(40)  NOT NULL,
  from_status     VARCHAR(30),
  to_status       VARCHAR(30)  NOT NULL,
  request_version INTEGER      NOT NULL,
  actor_id        UUID         REFERENCES users(id) ON DELETE SET NULL,
  actor_type      VARCHAR(20)  NOT NULL CHECK (actor_type IN ('applicant','reviewer','system')),
  decision_note   VARCHAR(2000),
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT signup_provisioning_decisions_version_unique UNIQUE (request_id, request_version)
);

CREATE INDEX IF NOT EXISTS signup_provisioning_decisions_request_idx
  ON signup_provisioning_decisions (request_id, created_at);

CREATE OR REPLACE FUNCTION signup_provisioning_decisions_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'signup_provisioning_decisions is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_signup_provisioning_decisions_immutable ON signup_provisioning_decisions;
CREATE TRIGGER trg_signup_provisioning_decisions_immutable
  BEFORE UPDATE OR DELETE ON signup_provisioning_decisions
  FOR EACH ROW
  WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION signup_provisioning_decisions_immutable();

ALTER TABLE signup_provisioning_requests
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

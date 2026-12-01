-- Group 17 slice 4 (Request information; D-1044..D-1048): one row per
-- information round on an access request. A round is the reviewer's
-- question (template key + final text), the due date, the answers as
-- they stood when asked, and the answers as resubmitted, plus the
-- reminder count. At most one round is open per request; answering it
-- is what a same-case resubmission does (D-1048).
CREATE TABLE IF NOT EXISTS access_information_requests (
  id                  BIGSERIAL    PRIMARY KEY,
  request_id          BIGINT       NOT NULL REFERENCES access_requests(id) ON DELETE CASCADE,
  round               INTEGER      NOT NULL CHECK (round >= 1),
  template_key        VARCHAR(60),
  question            TEXT         NOT NULL CHECK (char_length(question) BETWEEN 1 AND 1000),
  asked_by            UUID         REFERENCES users(id) ON DELETE SET NULL,
  asked_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  due_at              TIMESTAMPTZ,
  answers_at_ask      JSONB        NOT NULL DEFAULT '{}'::jsonb,
  responded_at        TIMESTAMPTZ,
  answers_at_response JSONB,
  reminder_count      INTEGER      NOT NULL DEFAULT 0 CHECK (reminder_count >= 0),
  last_reminder_at    TIMESTAMPTZ,
  status              VARCHAR(20)  NOT NULL DEFAULT 'open'
                      CHECK (status IN ('open','answered','superseded')),
  CONSTRAINT access_information_requests_round_unique UNIQUE (request_id, round),
  CONSTRAINT access_information_requests_response_shape CHECK (
    (status <> 'answered') OR (responded_at IS NOT NULL AND answers_at_response IS NOT NULL)
  )
);

-- At most one open round per request: a new question can only be asked
-- once the previous round is answered (the case is submitted again first).
CREATE UNIQUE INDEX IF NOT EXISTS access_information_requests_one_open_idx
  ON access_information_requests (request_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS access_information_requests_request_idx
  ON access_information_requests (request_id, round DESC);

-- No backfill: pre-slice cases keep their stored information_request
-- text on the access_requests row, and their first round under this
-- table is the next question a reviewer asks.

-- Station assistance is a time-limited consent/audit record, never an
-- authentication credential, a paper PIN, or authority to operate a wallet.
CREATE TABLE credit_print_assisted_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES credit_stations(id) ON DELETE CASCADE,
  operator_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  holder_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK(purpose IN ('enrollment','lost_card')),
  invitation_hash bytea UNIQUE CHECK(invitation_hash IS NULL OR octet_length(invitation_hash)=32),
  invited_at timestamptz NOT NULL DEFAULT now(),
  invitation_expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
  claimed_at timestamptz,
  session_expires_at timestamptz,
  consent_version smallint CHECK(consent_version=1),
  retired_edition_id uuid REFERENCES credit_print_editions(id) ON DELETE CASCADE,
  retired_at timestamptz,
  completed_edition_id uuid REFERENCES credit_print_editions(id) ON DELETE CASCADE,
  completed_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK(holder_user_id IS DISTINCT FROM operator_user_id),
  CHECK((holder_user_id IS NOT NULL)=(claimed_at IS NOT NULL)),
  CHECK((claimed_at IS NOT NULL)=(session_expires_at IS NOT NULL)),
  CHECK((claimed_at IS NOT NULL)=(consent_version IS NOT NULL)),
  CHECK(invitation_hash IS NULL OR (claimed_at IS NULL AND revoked_at IS NULL)),
  CHECK((retired_edition_id IS NOT NULL)=(retired_at IS NOT NULL)),
  CHECK(retired_at IS NULL OR (purpose='lost_card' AND claimed_at IS NOT NULL)),
  CHECK((completed_edition_id IS NOT NULL)=(completed_at IS NOT NULL)),
  CHECK(completed_at IS NULL OR (claimed_at IS NOT NULL AND (purpose='enrollment' OR retired_at IS NOT NULL))),
  CHECK(completed_edition_id IS NULL OR completed_edition_id IS DISTINCT FROM retired_edition_id)
);
CREATE INDEX credit_print_assisted_operator ON credit_print_assisted_sessions(operator_user_id,invited_at DESC);
CREATE INDEX credit_print_assisted_holder ON credit_print_assisted_sessions(holder_user_id,claimed_at DESC);

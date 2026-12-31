-- Payment references never carry a balance. Monetary writes remain in Credit.
CREATE TABLE credit_print_editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES oxsteed_credit_cards(id),
  identity_id uuid NOT NULL REFERENCES verify_identities(id),
  station_id uuid NOT NULL REFERENCES credit_stations(id),
  version integer NOT NULL CHECK (version > 0),
  state text NOT NULL CHECK (state IN ('review','ready','active','retired')),
  profile_cipher text,
  pin_hash text,
  pin_failures integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  CHECK (state <> 'active' OR pin_hash IS NOT NULL),
  station_print boolean NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  printed_at timestamptz,
  activated_at timestamptz,
  expires_at timestamptz NOT NULL,
  retired_at timestamptz,
  UNIQUE(card_id,version),
  CHECK ((state='retired') = (retired_at IS NOT NULL)),
  CHECK ((state='retired') = (profile_cipher IS NULL)),
  CHECK (state NOT IN ('ready','active') OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
  CHECK (state <> 'active' OR (activated_at IS NOT NULL AND printed_at IS NOT NULL))
);
CREATE UNIQUE INDEX credit_print_current ON credit_print_editions(card_id) WHERE state <> 'retired';
CREATE INDEX credit_print_queue ON credit_print_editions(station_id,consent_at) WHERE state IN ('review','ready');

CREATE TABLE credit_print_sales (
  id uuid PRIMARY KEY,
  edition_id uuid NOT NULL REFERENCES credit_print_editions(id),
  participant_id uuid NOT NULL REFERENCES credit_participants(id),
  cashier_id uuid NOT NULL REFERENCES users(id),
  terminal_id text NOT NULL,
  merchant_name text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 2147483647),
  currency_code text NOT NULL CHECK (currency_code IN ('USD','HTG')),
  state text NOT NULL CHECK (state IN ('photo','confirm','cancelled','mismatch','expired','paid','refunded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '3 minutes',
  matched_at timestamptz,
  paid_at timestamptz,
  refunded_at timestamptz,
  approval_method text CHECK (approval_method IN ('holder','pad','offline_pad')),
  purchase_id text UNIQUE,
  refund_id text UNIQUE,
  CHECK (state NOT IN ('confirm','paid','refunded') OR matched_at IS NOT NULL),
  CHECK ((state IN ('paid','refunded')) = (purchase_id IS NOT NULL)),
  CHECK ((purchase_id IS NOT NULL) = (paid_at IS NOT NULL)),
  CHECK ((purchase_id IS NOT NULL) = (approval_method IS NOT NULL)),
  CHECK ((state='refunded') = (refund_id IS NOT NULL)),
  CHECK ((refund_id IS NOT NULL) = (refunded_at IS NOT NULL))
);
CREATE INDEX credit_print_counter ON credit_print_sales(cashier_id,terminal_id,created_at DESC);
CREATE INDEX credit_print_history ON credit_print_sales(edition_id,created_at DESC);

CREATE TABLE credit_print_events (
  id bigserial PRIMARY KEY,
  edition_id uuid NOT NULL REFERENCES credit_print_editions(id),
  sale_id uuid REFERENCES credit_print_sales(id),
  actor_id uuid REFERENCES users(id),
  terminal_id text,
  event text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_print_audit ON credit_print_events(edition_id,created_at);

-- Administrative registry. Existing deployment-configured terminals remain
-- usable only until a durable row overrides their ID. A revoked ID is never reused.
CREATE TABLE credit_print_terminals (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{1,48}$'),
  cashier_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  participant_id uuid NOT NULL REFERENCES credit_participants(id) ON DELETE RESTRICT,
  merchant_name text NOT NULL CHECK (length(merchant_name) BETWEEN 1 AND 80),
  refund_allowed boolean NOT NULL DEFAULT false,
  reserve_caps jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(reserve_caps)='object'),
  pad_hash text UNIQUE CHECK (pad_hash IS NULL OR pad_hash ~ '^[a-f0-9]{64}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','revoked')),
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK ((state='revoked')=(revoked_at IS NOT NULL)),
  CHECK (state<>'revoked' OR pad_hash IS NULL)
);
-- Retain only a digest of every accepted pad credential, including old
-- rotations, so a lost/revoked pad hash can never be paired again.
CREATE TABLE credit_print_terminal_pad_digests (
  pad_hash text PRIMARY KEY CHECK (pad_hash ~ '^[a-f0-9]{64}$'),
  terminal_id text NOT NULL REFERENCES credit_print_terminals(id) ON DELETE RESTRICT,
  registered_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX credit_print_terminals_cashier ON credit_print_terminals(cashier_id,state);

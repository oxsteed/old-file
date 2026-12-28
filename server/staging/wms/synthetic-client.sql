-- Disposable upstream shape for Phase 4 fixtures only. No contract seeds.
ALTER TABLE businesses ADD COLUMN user_id uuid REFERENCES users(id);
ALTER TABLE users ADD COLUMN is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN role text NOT NULL DEFAULT 'customer',
  ADD COLUMN totp_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE pricing_rules (
  id bigserial PRIMARY KEY,channel varchar(64) NOT NULL,status varchar(16) NOT NULL,
  version integer NOT NULL,country varchar(2),currency varchar(3),
  effective_from timestamptz NOT NULL,effective_to timestamptz
);

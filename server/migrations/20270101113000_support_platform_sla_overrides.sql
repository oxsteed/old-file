-- Platform policy overrides only; no starter rates are activated by this migration.
-- Business-specific promises remain governed by support_sla_targets.
CREATE TABLE IF NOT EXISTS support_platform_sla_overrides (
  area text NOT NULL CHECK (area IN ('money_credit','jobs_bookings','food_restaurant','business','account_verification','logistics_stations','technical','safety','other')),
  priority text NOT NULL CHECK (priority IN ('urgent','high','normal','low')),
  claim_minutes integer NOT NULL CHECK (claim_minutes BETWEEN 1 AND 10080),
  first_response_minutes integer NOT NULL CHECK (first_response_minutes BETWEEN 1 AND 10080),
  resolution_hours integer NOT NULL CHECK (resolution_hours BETWEEN 1 AND 8760),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(area,priority),
  CHECK (claim_minutes<=first_response_minutes AND first_response_minutes<=resolution_hours*60),
  CHECK (area<>'safety' OR (claim_minutes<=120
    AND (priority<>'urgent' OR first_response_minutes<=60)
    AND (priority<>'high' OR first_response_minutes<=120)))
);

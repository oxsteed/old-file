-- Immutable historical proof-only sidecar. No source trigger, update
-- guard, capture SQL, money/rule arithmetic, row or retention changes.
CREATE TABLE IF NOT EXISTS public.business_shift_version_wage_private (
  version_id BIGINT PRIMARY KEY REFERENCES public.business_staff_shift_versions(id) ON DELETE CASCADE,
  hourly_wage_cents_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.business_shift_version_wage_private FROM PUBLIC;

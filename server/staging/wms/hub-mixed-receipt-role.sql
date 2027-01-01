-- STAGED ONLY, after exact schema and separate operator approval.
-- No new LOGIN or merchant grants; group reads/appends only for existing
-- exact Hub operator role while candidate runtime allowlist is active.
GRANT SELECT,INSERT ON public.hub_ops_mixed_receipts TO oxsteed_hub_operator;

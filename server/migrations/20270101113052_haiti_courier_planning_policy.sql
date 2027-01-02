-- Add a separately reviewed Haiti courier planning policy. This is not a
-- tariff activation, and there is no default rate/zone or payment mutation.
ALTER TABLE pricing_operational_policies DROP CONSTRAINT pricing_operational_policies_policy_key_check;
ALTER TABLE pricing_operational_policies ADD CONSTRAINT pricing_operational_policies_policy_key_check
 CHECK(policy_key IN ('local_delivery','local_delivery_haiti','retail_shipping','retail_return_allocation','job_cancellation','qr_export','restaurant_reserve'));

-- Diagnostic field-name + digests only; excludes identity/contact/password,
-- token, credential, network and other sensitive-looking field names.
-- Full stable user projection still checks all other exact source fields.
WITH safe AS (
 SELECT t.id,j.key,j.value FROM public.users t
 CROSS JOIN LATERAL jsonb_each(to_jsonb(t)) j
 WHERE j.key !~* '(email|phone|password|token|secret|address|name|ip|fingerprint|cipher|encrypted|blind_index|photo|bio|zip|latitude|longitude|tax_id|backup_codes|didit|background_check_id|background_check_report_id|stripe_identity|created_at|updated_at|trial_started_at|trial_ends_at|last_login)'
), grouped AS (
 SELECT key,encode(sha256(convert_to(string_agg(value::text,E'\n' ORDER BY id),'UTF8')),'hex') AS sha256 FROM safe GROUP BY key
)
SELECT coalesce(jsonb_agg(jsonb_build_object('field',key,'sha256',sha256) ORDER BY key),'[]'::jsonb) FROM grouped;

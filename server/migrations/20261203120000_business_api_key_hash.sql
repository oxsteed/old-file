-- BO-4: business API keys were stored in plaintext in
-- business_integrations.config_json. Nothing accepts them today, so keep only
-- a SHA-256 digest and the last four characters; the key itself is shown once
-- at (re)generation and cannot be read back.
UPDATE business_integrations
   SET config_json = (config_json - 'api_key') || jsonb_build_object(
         'api_key_hash', encode(sha256(convert_to(config_json ->> 'api_key', 'UTF8')), 'hex'),
         'api_key_last4', right(config_json ->> 'api_key', 4)
       ),
       updated_at = NOW()
 WHERE integration_type = 'api_access'
   AND config_json ? 'api_key'
   AND NULLIF(config_json ->> 'api_key', '') IS NOT NULL;

UPDATE business_integrations
   SET config_json = config_json - 'api_key',
       updated_at = NOW()
 WHERE integration_type = 'api_access'
   AND config_json ? 'api_key';

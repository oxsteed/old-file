-- The historical sanitizer references seller_response, a column never
-- created. Keep the same sanitization on the actual stored response.
CREATE OR REPLACE FUNCTION sanitize_review_response()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.seller_response_sanitized IS NOT NULL THEN
    NEW.seller_response_sanitized := SUBSTRING(REGEXP_REPLACE(
      NEW.seller_response_sanitized,
      '<[^>]*>|javascript:|on[a-z]+\s*=',
      '', 'gi'
    ), 1, 1000);
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Eligibility is verified in the existing trigger before a review is
-- accepted. Stamp both historical flags in that same authority boundary.
CREATE OR REPLACE FUNCTION validate_review_eligibility()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS(
    SELECT 1 FROM marketplace_orders mo
    JOIN marketplace_order_items moi ON mo.id=moi.order_id
    WHERE moi.product_id=NEW.product_id AND mo.customer_id=NEW.helper_id
      AND mo.status='completed' AND mo.created_at < NOW()-INTERVAL '1 day'
  ) THEN
    RAISE EXCEPTION 'Only verified purchasers can review products';
  END IF;
  NEW.is_verified_purchase := TRUE;
  NEW.verified_purchase := TRUE;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
UPDATE product_reviews pr SET is_verified_purchase=TRUE,verified_purchase=TRUE
WHERE (pr.is_verified_purchase IS NOT TRUE OR pr.verified_purchase IS NOT TRUE)
  AND EXISTS(SELECT 1 FROM marketplace_orders mo JOIN marketplace_order_items moi ON moi.order_id=mo.id
    WHERE moi.product_id=pr.product_id AND mo.customer_id=pr.helper_id AND mo.status='completed' AND mo.created_at<NOW()-INTERVAL '1 day');

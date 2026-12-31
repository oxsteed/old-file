ALTER TABLE delivery_job_stops ADD COLUMN IF NOT EXISTS window_closing_notice_recipient_id UUID;
ALTER TABLE delivery_job_stops ADD COLUMN IF NOT EXISTS window_expired_notice_recipient_id UUID;
UPDATE delivery_job_stops s SET window_closing_notice_recipient_id=COALESCE(j.helper_user_id,j.internal_driver_user_id)
FROM delivery_jobs j WHERE j.id=s.delivery_job_id AND s.window_closing_notice_sent_at IS NOT NULL AND s.window_closing_notice_recipient_id IS NULL;
UPDATE delivery_job_stops s SET window_expired_notice_recipient_id=COALESCE(j.helper_user_id,j.internal_driver_user_id)
FROM delivery_jobs j WHERE j.id=s.delivery_job_id AND s.window_expired_notice_sent_at IS NOT NULL AND s.window_expired_notice_recipient_id IS NULL;

-- Additive source-off private career_job_alert title + data.params.alertName.
-- No historical writes or deletion of existing notification text.
CREATE TABLE public.career_job_alert_notification_private (
  notification_id BIGINT PRIMARY KEY REFERENCES public.notifications(id) ON DELETE CASCADE,
  alert_name_encrypted TEXT NOT NULL CHECK(alert_name_encrypted LIKE 'v2.%' AND octet_length(alert_name_encrypted) BETWEEN 45 AND 8192),
  title_encrypted TEXT NOT NULL CHECK(title_encrypted LIKE 'v2.%' AND octet_length(title_encrypted) BETWEEN 45 AND 8192)
);
REVOKE ALL ON TABLE public.career_job_alert_notification_private FROM PUBLIC;
CREATE FUNCTION public.invalidate_career_job_alert_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.type IS DISTINCT FROM OLD.type
    OR convert_to(NEW.title,'UTF8') IS DISTINCT FROM convert_to(OLD.title,'UTF8')
    OR convert_to(NEW.delivery_key,'UTF8') IS DISTINCT FROM convert_to(OLD.delivery_key,'UTF8')
    OR convert_to(NEW.action_url,'UTF8') IS DISTINCT FROM convert_to(OLD.action_url,'UTF8')
    OR convert_to(NEW.data::text,'UTF8') IS DISTINCT FROM convert_to(OLD.data::text,'UTF8') THEN
    DELETE FROM public.career_job_alert_notification_private WHERE notification_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_career_job_alert_private() FROM PUBLIC;
CREATE TRIGGER trg_career_job_alert_private_invalidate
BEFORE UPDATE OF id,user_id,type,title,delivery_key,action_url,data ON public.notifications
FOR EACH ROW WHEN (OLD.type='career_job_alert' OR NEW.type='career_job_alert') EXECUTE FUNCTION public.invalidate_career_job_alert_private();

-- Erasure/deactivation privacy: remove only the additive private copy. The
-- original notification retention policy is unchanged, and remains debt.
CREATE FUNCTION public.erase_career_job_alert_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF (NEW.deleted_at IS NOT NULL OR NEW.pseudonymized_at IS NOT NULL)
    AND (NEW.deleted_at IS DISTINCT FROM OLD.deleted_at OR NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at) THEN
    DELETE FROM public.career_job_alert_notification_private p USING public.notifications n
      WHERE p.notification_id=n.id AND n.user_id=OLD.id AND n.type='career_job_alert';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.erase_career_job_alert_private() FROM PUBLIC;
CREATE TRIGGER trg_career_job_alert_private_erase
AFTER UPDATE OF deleted_at,pseudonymized_at ON public.users
FOR EACH ROW EXECUTE FUNCTION public.erase_career_job_alert_private();

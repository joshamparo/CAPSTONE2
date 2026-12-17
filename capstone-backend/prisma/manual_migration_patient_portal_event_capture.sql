-- Apply explicitly: captures updates from the mobile app and all backend routes.
-- Only public-facing status/schedule fields are copied; never clinical notes.
CREATE OR REPLACE FUNCTION public.capture_patient_portal_event() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  value jsonb := to_jsonb(NEW);
  previous jsonb;
  entry_prefix text;
  date_key text;
  time_key text;
  kind text;
BEGIN
  IF TG_TABLE_NAME='appointments' THEN
    entry_prefix := 'appointment:'; date_key := 'appointment_date'; time_key := 'appointment_time';
  ELSE
    entry_prefix := 'request:'; date_key := 'requested_date'; time_key := 'requested_time';
  END IF;
  IF TG_OP='INSERT' THEN kind := 'created';
  ELSE
    previous := to_jsonb(OLD);
    IF value->>'status' IS DISTINCT FROM previous->>'status' THEN kind := 'status';
    ELSIF value->>date_key IS DISTINCT FROM previous->>date_key OR value->>time_key IS DISTINCT FROM previous->>time_key THEN kind := 'schedule';
    ELSE RETURN NEW;
    END IF;
  END IF;
  INSERT INTO public.patient_portal_events(entry_id,event_type,status,scheduled_date,scheduled_time)
  VALUES(entry_prefix || (value->>'id'),kind,value->>'status',value->>date_key,value->>time_key);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_patient_portal_event() FROM PUBLIC;
CREATE OR REPLACE TRIGGER capture_patient_appointment_event AFTER INSERT OR UPDATE ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.capture_patient_portal_event();
CREATE OR REPLACE TRIGGER capture_patient_request_event AFTER INSERT OR UPDATE ON public.appointment_approval_requests
FOR EACH ROW EXECUTE FUNCTION public.capture_patient_portal_event();

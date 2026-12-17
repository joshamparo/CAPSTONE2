-- Explicit migration: preserve retired overrides before removing them from live availability.
CREATE TABLE IF NOT EXISTS public.doctor_availability_override_archive (
  source_table text NOT NULL,
  source_id text NOT NULL,
  record jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_table, source_id)
);
ALTER TABLE public.doctor_availability_override_archive ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.doctor_availability_override_archive FROM PUBLIC, anon, authenticated;

INSERT INTO public.doctor_availability_override_archive(source_table, source_id, record)
SELECT 'doctor_availability', id::text, to_jsonb(b) FROM public.doctor_availability b WHERE is_available = false
ON CONFLICT DO NOTHING;
DELETE FROM public.doctor_availability WHERE is_available = false;

DO $$
DECLARE source text;
BEGIN
  FOREACH source IN ARRAY ARRAY['doctor_availability_exceptions', 'doctor_availability_day_offs', 'doctor_availability_date_windows'] LOOP
    EXECUTE format('INSERT INTO public.doctor_availability_override_archive(source_table, source_id, record) SELECT %L, id::text, to_jsonb(b) FROM public.%I b ON CONFLICT DO NOTHING', source, source);
    EXECUTE format('DELETE FROM public.%I', source);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.reject_retired_availability_override() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME <> 'doctor_availability' OR (to_jsonb(NEW)->>'is_available')::boolean = false THEN
    RAISE EXCEPTION 'Date overrides have been retired. Manage weekly clinic hours instead.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE source text;
BEGIN
  FOREACH source IN ARRAY ARRAY['doctor_availability', 'doctor_availability_exceptions', 'doctor_availability_day_offs', 'doctor_availability_date_windows'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS reject_retired_override ON public.%I', source);
    EXECUTE format('CREATE TRIGGER reject_retired_override BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_retired_availability_override()', source);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.guard_weekly_doctor_rule() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.doctor_id::text, 0));
  IF NEW.mode NOT IN ('onsite', 'teleconsult') OR NEW.day_of_week NOT BETWEEN 0 AND 6
    OR NEW.end_time <= NEW.start_time OR NEW.slot_minutes NOT BETWEEN 5 AND 180
    OR NEW.max_per_slot NOT BETWEEN 1 AND 20
    OR extract(epoch FROM (NEW.end_time - NEW.start_time)) < NEW.slot_minutes * 60 THEN
    RAISE EXCEPTION 'Invalid weekly clinic hours.' USING ERRCODE = '23514';
  END IF;
  IF NEW.active AND EXISTS (SELECT 1 FROM public.doctor_availability_rules r
    WHERE r.doctor_id = NEW.doctor_id AND r.id <> NEW.id AND r.active
    AND r.day_of_week = NEW.day_of_week AND r.start_time < NEW.end_time AND NEW.start_time < r.end_time) THEN
    RAISE EXCEPTION 'Weekly clinic hours overlap for this doctor.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_weekly_rule ON public.doctor_availability_rules;
CREATE TRIGGER guard_weekly_rule BEFORE INSERT OR UPDATE ON public.doctor_availability_rules
FOR EACH ROW EXECUTE FUNCTION public.guard_weekly_doctor_rule();
REVOKE INSERT, UPDATE, DELETE ON public.doctor_availability_rules FROM anon, authenticated;

-- Serialize new/rescheduled bookings against schedule saves, including direct app writes.
-- Status-only updates to existing bookings are deliberately left intact.
CREATE OR REPLACE FUNCTION public.guard_booking_weekly_hours() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE doc uuid; day date; at_time time; mode_name text; old_record jsonb; item jsonb;
BEGIN
  item := to_jsonb(NEW);
  IF TG_OP = 'UPDATE' THEN
    old_record := to_jsonb(OLD);
    IF (item->>'doctor_uuid', item->>'doctor_id', item->>'appointment_date', item->>'appointment_time',
        item->>'requested_date', item->>'requested_time', item->>'slot_date', item->>'slot_time', item->>'consultation_mode')
       IS NOT DISTINCT FROM
       (old_record->>'doctor_uuid', old_record->>'doctor_id', old_record->>'appointment_date', old_record->>'appointment_time',
        old_record->>'requested_date', old_record->>'requested_time', old_record->>'slot_date', old_record->>'slot_time', old_record->>'consultation_mode') THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'appointments' THEN
    doc := (item->>'doctor_uuid')::uuid;
    day := (item->>'appointment_date')::date;
    at_time := (item->>'appointment_time')::time;
    mode_name := lower(coalesce(item->>'consultation_mode', 'onsite'));
  ELSIF TG_TABLE_NAME = 'appointment_approval_requests' THEN
    doc := (item->>'doctor_id')::uuid;
    day := (item->>'requested_date')::date;
    at_time := (item->>'requested_time')::time;
    mode_name := CASE WHEN item->>'booking_ref' IS NOT NULL OR lower(item->>'nurse_name') = 'online consultation'
      THEN 'teleconsult' ELSE lower(coalesce(item->>'consultation_mode', 'onsite')) END;
  ELSE
    doc := (item->>'doctor_id')::uuid;
    day := (item->>'slot_date')::date;
    at_time := (item->>'slot_time')::time;
    mode_name := 'teleconsult';
  END IF;
  IF doc IS NULL OR day IS NULL OR day < (now() AT TIME ZONE 'Asia/Manila')::date
    OR mode_name NOT IN ('onsite', 'teleconsult') OR NOT EXISTS (SELECT 1 FROM public.doctors WHERE id = doc)
    THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(doc::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.doctor_availability_rules r
    WHERE r.doctor_id = doc AND lower(r.mode) = mode_name AND r.active
    AND r.day_of_week = extract(dow FROM day)::int
    AND (at_time IS NULL OR (at_time >= r.start_time AND extract(epoch FROM (r.end_time - at_time)) >= r.slot_minutes * 60
      AND mod(extract(epoch FROM (at_time - r.start_time))::int, r.slot_minutes * 60) = 0))) THEN
    RAISE EXCEPTION 'Selected time is outside the doctor weekly schedule. Refresh availability.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE source text;
BEGIN
  FOREACH source IN ARRAY ARRAY['appointments', 'appointment_approval_requests', 'video_booking_holds'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_booking_weekly_hours ON public.%I', source);
    EXECUTE format('CREATE TRIGGER guard_booking_weekly_hours BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_booking_weekly_hours()', source);
  END LOOP;
END $$;

INSERT INTO public.activity_logs(actor_name, role, action, target, details)
VALUES ('System migration', 'system', 'Retire Blocked Dates', 'Doctor Availability',
  'Retired date overrides archived; weekly schedules now determine availability. Existing appointments preserved.');

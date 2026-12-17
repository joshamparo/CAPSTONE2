-- Onsite is the canonical storage key for both consultation types.
-- Keep any superseded per-mode rows in the existing restricted archive.
INSERT INTO public.doctor_availability_override_archive(source_table, source_id, record)
SELECT 'doctor_availability_rules_per_mode', r.id::text, to_jsonb(r)
FROM public.doctor_availability_rules r WHERE lower(r.mode) = 'teleconsult'
ON CONFLICT DO NOTHING;
-- A doctor who only had teleconsult hours keeps those hours as the shared schedule.
UPDATE public.doctor_availability_rules r SET mode = 'onsite'
WHERE lower(r.mode) = 'teleconsult' AND NOT EXISTS (
  SELECT 1 FROM public.doctor_availability_rules x WHERE x.doctor_id = r.doctor_id AND lower(x.mode) = 'onsite'
);
DELETE FROM public.doctor_availability_rules WHERE lower(mode) = 'teleconsult';
CREATE OR REPLACE FUNCTION public.guard_booking_weekly_hours() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE doc uuid; day date; at_time time; mode_name text; old_record jsonb; item jsonb; capacity integer; occupied integer; converting_request bigint; converting_ref text;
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
    OR mode_name NOT IN ('onsite', 'teleconsult', 'online', 'video') OR NOT EXISTS (SELECT 1 FROM public.doctors WHERE id = doc)
    THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(doc::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.doctor_availability_rules r
    WHERE r.doctor_id = doc AND lower(r.mode) = 'onsite' AND r.active
    AND r.day_of_week = extract(dow FROM day)::int
    AND (at_time IS NULL OR (at_time >= r.start_time AND extract(epoch FROM (r.end_time - at_time)) >= r.slot_minutes * 60
      AND mod(extract(epoch FROM (at_time - r.start_time))::int, r.slot_minutes * 60) = 0))) THEN
    RAISE EXCEPTION 'Selected time is outside the doctor weekly schedule. Refresh availability.' USING ERRCODE = '23514';
  END IF;

  -- One capacity pool across onsite, online, pending requests and payment holds.
  -- Replacing a pending request/hold with its appointment consumes the same place.
  IF at_time IS NOT NULL AND lower(coalesce(item->>'status', 'pending')) !~ 'cancel|reject|no.?show|complete|expired|failed' THEN
    SELECT r.max_per_slot INTO capacity FROM public.doctor_availability_rules r
    WHERE r.doctor_id = doc AND lower(r.mode) = 'onsite' AND r.active
      AND r.day_of_week = extract(dow FROM day)::int AND at_time >= r.start_time
      AND extract(epoch FROM (r.end_time - at_time)) >= r.slot_minutes * 60
      AND mod(extract(epoch FROM (at_time - r.start_time))::int, r.slot_minutes * 60) = 0 LIMIT 1;
    IF TG_TABLE_NAME = 'appointments' THEN
      SELECT r.id, r.booking_ref INTO converting_request, converting_ref
      FROM public.appointment_approval_requests r
      WHERE r.doctor_id = doc AND r.patient_id = (item->>'patient_id')::uuid
        AND r.requested_date = day AND r.requested_time = at_time
        AND r.appointment_id IS NULL AND lower(coalesce(r.status, 'pending')) !~ 'cancel|reject|complete'
      ORDER BY r.id LIMIT 1;
    ELSE
      converting_ref := item->>'booking_ref';
    END IF;
    SELECT count(*) INTO occupied FROM (
      SELECT a.id FROM public.appointments a
      WHERE a.doctor_uuid = doc AND a.appointment_date = day AND a.appointment_time = at_time
        AND lower(coalesce(a.consultation_mode, 'onsite')) IN ('onsite', 'teleconsult', 'online', 'video')
        AND lower(coalesce(a.status, 'pending')) !~ 'cancel|reject|no.?show|complete'
        AND (TG_TABLE_NAME <> 'appointments' OR a.id::text <> coalesce(item->>'id', ''))
      UNION ALL
      SELECT r.id FROM public.appointment_approval_requests r
      WHERE r.doctor_id = doc AND r.requested_date = day AND r.requested_time = at_time
        AND r.appointment_id IS NULL AND lower(coalesce(r.status, 'pending')) !~ 'cancel|reject|complete'
        AND lower(coalesce(r.consultation_mode, 'onsite')) IN ('onsite', 'teleconsult', 'online', 'video')
        AND (converting_request IS NULL OR r.id <> converting_request)
        AND (TG_TABLE_NAME <> 'appointment_approval_requests' OR r.id::text <> coalesce(item->>'id', ''))
      UNION ALL
      SELECT h.id FROM public.video_booking_holds h
      WHERE h.doctor_id = doc AND h.slot_date = day AND h.slot_time = at_time
        AND upper(h.status) IN ('HOLD', 'CHECKOUT_CREATED', 'PAYMENT_PENDING') AND h.expires_at > now()
        AND (converting_ref IS NULL OR h.booking_ref <> converting_ref)
        AND (TG_TABLE_NAME <> 'video_booking_holds' OR h.id::text <> coalesce(item->>'id', ''))
        AND NOT EXISTS (SELECT 1 FROM public.appointment_approval_requests r WHERE r.booking_ref = h.booking_ref)
    ) booked;
    IF occupied >= capacity THEN
      RAISE EXCEPTION 'Selected slot is full across onsite and online consultations. Refresh availability.' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
INSERT INTO public.activity_logs(actor_name, role, action, target, details)
VALUES ('System migration', 'system', 'Unify Doctor Schedule', 'Doctor Availability',
  'Onsite and online consultations now use one weekly schedule and shared slot capacity.');

function conflict(message) {
  return Object.assign(new Error(message), { statusCode: 409 });
}

async function lockReceptionPatient(tx, payload, normalizedEmail) {
  const existingId = String(payload.existingPatientId || '').trim();
  // Lock patient identity before editing the patient row or checking appointments.
  if (existingId) {
    await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${`reception-patient:${existingId}`}, 0))`;
  }
  const existing = existingId ? await tx.patients.findUnique({ where: { id: existingId }, select: { email: true } }) : null;
  const emails = [...new Set([normalizedEmail, existing?.email].map(v => String(v || '').trim().toLowerCase()).filter(Boolean))].sort();
  for (const email of emails) {
    await tx.$queryRaw`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${`reception-email:${email}`}, 0))`;
  }
}

async function assertReceptionPatientAvailable(tx, { patient, doctorId, date, time }) {
  const dateKey = date.toISOString().slice(0, 10);
  const timeKey = time.toISOString().slice(11, 19);
  const rules = await tx.$queryRaw`
    SELECT slot_minutes FROM public.doctor_availability_rules
    WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = 'onsite' AND active
      AND day_of_week = extract(dow FROM ${dateKey}::date)::int
      AND ${timeKey}::time >= start_time
      AND extract(epoch FROM (end_time - ${timeKey}::time)) >= slot_minutes * 60
      AND mod(extract(epoch FROM (${timeKey}::time - start_time))::int, slot_minutes * 60) = 0
  `;
  if (rules.length !== 1) throw conflict('Selected time is unavailable. Refresh the doctor schedule and choose another slot.');
  const duration = Number(rules[0].slot_minutes);
  const email = String(patient.email || '').trim().toLowerCase();
  // Read both confirmed appointments and pending reservations. Historical slots
  // without a matching rule conservatively use the existing 30-minute default.
  const overlaps = await tx.$queryRaw`
    WITH bookings AS (
      SELECT a.doctor_uuid AS doctor, a.appointment_time AS starts
      FROM public.appointments a
      WHERE a.appointment_date = ${dateKey}::date
        AND (a.patient_id = ${patient.id}::uuid OR (${email} <> '' AND lower(trim(a.email)) = ${email}))
        AND lower(coalesce(a.status, 'pending')) !~ 'cancel|reject|no.?show|complete|done'
      UNION ALL
      SELECT r.doctor_id, r.requested_time FROM public.appointment_approval_requests r
      WHERE r.patient_id = ${patient.id}::uuid AND r.requested_date = ${dateKey}::date
        AND r.appointment_id IS NULL AND lower(coalesce(r.status, 'pending')) !~ 'cancel|reject|no.?show|complete|done'
      UNION ALL
      SELECT h.doctor_id, h.slot_time FROM public.video_booking_holds h
      WHERE h.patient_id = ${patient.id}::uuid AND h.slot_date = ${dateKey}::date
        AND upper(h.status) IN ('HOLD', 'CHECKOUT_CREATED', 'PAYMENT_PENDING') AND h.expires_at > now()
        AND NOT EXISTS (SELECT 1 FROM public.appointment_approval_requests r WHERE r.booking_ref = h.booking_ref)
    )
    SELECT 1 FROM bookings b
    LEFT JOIN LATERAL (
      SELECT max(r.slot_minutes) AS minutes FROM public.doctor_availability_rules r
      WHERE r.doctor_id = b.doctor AND lower(r.mode) = 'onsite' AND r.active
        AND r.day_of_week = extract(dow FROM ${dateKey}::date)::int
        AND b.starts >= r.start_time AND b.starts < r.end_time
    ) rule ON true
    WHERE b.starts IS NOT NULL
      AND extract(epoch FROM b.starts) < extract(epoch FROM ${timeKey}::time) + ${duration} * 60
      AND extract(epoch FROM b.starts) + coalesce(rule.minutes, 30) * 60 > extract(epoch FROM ${timeKey}::time)
    LIMIT 1
  `;
  if (overlaps.length) throw conflict('Patient already has an overlapping appointment or pending booking. Choose another time.');
}

module.exports = { lockReceptionPatient, assertReceptionPatientAvailable };

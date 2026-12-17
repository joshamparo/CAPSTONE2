const { Prisma } = require('@prisma/client');
const prisma = require('./prisma');
const minutes = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || ''))
  ? Number(String(value).slice(0, 2)) * 60 + Number(String(value).slice(3)) : null;
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
function normalizeRules(input) {
  if (!Array.isArray(input) || input.length > 56) throw fail('Supply a weekly schedule with at most 56 rules.');
  return input.map((r, i) => {
    if (!r || typeof r !== 'object') throw fail(`Rule ${i + 1}: invalid schedule.`);
    const dayOfWeek = Number(r.dayOfWeek), start = minutes(r.startTime), end = minutes(r.endTime);
    const slotMinutes = Number(r.slotMinutes), maxPerSlot = Number(r.maxPerSlot);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6 || start === null || end === null || end <= start)
      throw fail(`Rule ${i + 1}: select a valid day and start/end time.`);
    if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 180 || end - start < slotMinutes)
      throw fail(`Rule ${i + 1}: slot length must be 5–180 minutes and fit inside the hours.`);
    if (!Number.isInteger(maxPerSlot) || maxPerSlot < 1 || maxPerSlot > 20)
      throw fail(`Rule ${i + 1}: capacity must be 1–20 patients.`);
    if (r.active !== undefined && typeof r.active !== 'boolean') throw fail(`Rule ${i + 1}: active must be true or false.`);
    return { dayOfWeek, startTime: r.startTime, endTime: r.endTime, slotMinutes, maxPerSlot, active: r.active !== false };
  });
}
function matchingRule(rules, day, time) {
  const t = minutes(time);
  return rules.find(r => r.active !== false && Number(r.dayOfWeek) === day && t !== null &&
    t >= minutes(r.startTime) && t + Number(r.slotMinutes) <= minutes(r.endTime) &&
    (t - minutes(r.startTime)) % Number(r.slotMinutes) === 0);
}
async function readRules(doctorId, mode, db = prisma) {
  return db.$queryRaw(Prisma.sql`SELECT id::text AS id, day_of_week AS "dayOfWeek",
    to_char(start_time, 'HH24:MI') AS "startTime", to_char(end_time, 'HH24:MI') AS "endTime",
    slot_minutes AS "slotMinutes", max_per_slot AS "maxPerSlot", active, mode
    FROM public.doctor_availability_rules WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = ${mode}
    ORDER BY day_of_week, start_time, id`);
}
async function enforceWeekly({ doctorId, dateKey, mode = 'onsite', requestedMin }) {
  const rules = await readRules(doctorId, mode);
  const time = `${String(Math.floor(requestedMin / 60)).padStart(2, '0')}:${String(requestedMin % 60).padStart(2, '0')}`;
  const rule = matchingRule(rules, new Date(`${dateKey}T00:00:00Z`).getUTCDay(), time);
  return rule ? { blocked: false, rule } : { blocked: true, reason: 'Selected time is outside the doctor’s weekly schedule.' };
}
async function saveRules({ doctorId, mode, input, expectedIds, actor }) {
  if (!['onsite', 'teleconsult'].includes(mode)) throw fail('Invalid consultation mode.');
  const rules = normalizeRules(input);
  if (mode === 'teleconsult' && rules.some(r => r.maxPerSlot !== 1)) throw fail('Teleconsult slots support one patient per slot.');
  if (!Array.isArray(expectedIds)) throw fail('Refresh the schedule before saving.', 409);
  return prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT true AS locked FROM pg_advisory_xact_lock(hashtextextended(${doctorId}, 0))`);
    const before = await readRules(doctorId, mode, tx);
    if (JSON.stringify(before.map(r => r.id).sort()) !== JSON.stringify(expectedIds.map(String).sort()))
      throw fail('This schedule was changed by someone else. Refresh before saving.', 409);
    const other = await readRules(doctorId, mode === 'onsite' ? 'teleconsult' : 'onsite', tx);
    const active = [...rules, ...other].filter(r => r.active !== false);
    for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) {
      const a = active[i], b = active[j];
      if (Number(a.dayOfWeek) === Number(b.dayOfWeek) && minutes(a.startTime) < minutes(b.endTime) && minutes(b.startTime) < minutes(a.endTime))
        throw fail('Weekly hours overlap for this doctor. Check both onsite and teleconsult schedules.', 409);
    }
    const bookings = await tx.$queryRaw(Prisma.sql`WITH occupied AS (
      SELECT appointment_date AS date, appointment_time AS time
      FROM public.appointments a JOIN public.doctors d ON d.id = ${doctorId}::uuid
      WHERE (a.doctor_uuid = d.id OR (a.doctor_uuid IS NULL AND
        lower(regexp_replace(trim(a.doctor_id), '^dr[.]?[ ]*', '', 'i')) = lower(trim(d.first_name || ' ' || d.last_name))))
      AND lower(coalesce(a.consultation_mode, 'onsite')) = ${mode}
      AND lower(coalesce(a.status, 'pending')) !~ 'cancel|reject|no.?show|complete'
      UNION ALL
      SELECT requested_date, requested_time FROM public.appointment_approval_requests r
      JOIN public.doctors d ON d.id = ${doctorId}::uuid
      WHERE (r.doctor_id = d.id OR (r.doctor_id IS NULL AND
        lower(regexp_replace(trim(r.doctor_name), '^dr[.]?[ ]*', '', 'i')) = lower(trim(d.first_name || ' ' || d.last_name))))
      AND r.appointment_id IS NULL AND lower(coalesce(r.status, 'pending')) !~ 'cancel|reject|complete'
      AND (CASE WHEN r.booking_ref IS NOT NULL OR lower(coalesce(r.nurse_name, '')) = 'online consultation'
        THEN 'teleconsult' ELSE lower(coalesce(r.consultation_mode, 'onsite')) END) = ${mode}
      UNION ALL
      SELECT slot_date, slot_time FROM public.video_booking_holds
      WHERE doctor_id = ${doctorId}::uuid AND ${mode} = 'teleconsult'
      AND upper(status) IN ('HOLD', 'CHECKOUT_CREATED', 'PAYMENT_PENDING') AND expires_at > now()
    ) SELECT date::text, to_char(time, 'HH24:MI') AS time, count(*)::int AS count
    FROM occupied WHERE date >= (now() AT TIME ZONE 'Asia/Manila')::date GROUP BY date, time`);
    const conflicts = bookings.filter(b => {
      const day = new Date(`${b.date}T00:00:00Z`).getUTCDay();
      if (!b.time) return !rules.some(r => r.active && r.dayOfWeek === day);
      const rule = matchingRule(rules, day, b.time);
      return !rule || b.count > rule.maxPerSlot;
    });
    if (conflicts.length) throw fail(`Cannot save: ${conflicts.length} booked slot(s) would fall outside these hours or exceed capacity. First: ${conflicts[0].date} ${conflicts[0].time}. Reschedule those appointments first.`, 409);
    await tx.$executeRaw(Prisma.sql`DELETE FROM public.doctor_availability_rules WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = ${mode}`);
    for (const r of rules) await tx.$executeRaw(Prisma.sql`INSERT INTO public.doctor_availability_rules
      (doctor_id, mode, day_of_week, start_time, end_time, slot_minutes, max_per_slot, active)
      VALUES (${doctorId}::uuid, ${mode}, ${r.dayOfWeek}, ${r.startTime}::time, ${r.endTime}::time, ${r.slotMinutes}, ${r.maxPerSlot}, ${r.active})`);
    await tx.activity_logs.create({ data: { actor_name: actor.email, role: actor.role,
      action: 'Update Doctor Availability', target: doctorId, details: JSON.stringify({ mode, before, after: rules }) } });
    return { ok: true };
  }, { timeout: 15000 });
}
async function listBookings({ doctorId, mode, from, to, excludeAppointmentId = null }) {
  return prisma.$queryRaw(Prisma.sql`WITH occupied AS (
    SELECT a.appointment_date, a.appointment_time, a.status
    FROM public.appointments a JOIN public.doctors d ON d.id = ${doctorId}::uuid
    WHERE (a.doctor_uuid = d.id OR (a.doctor_uuid IS NULL AND
      lower(regexp_replace(trim(a.doctor_id), '^dr[.]?[ ]*', '', 'i')) = lower(trim(d.first_name || ' ' || d.last_name))))
      AND lower(coalesce(a.consultation_mode, 'onsite')) = ${mode}
      AND (${excludeAppointmentId}::bigint IS NULL OR a.id <> ${excludeAppointmentId}::bigint)
    UNION ALL
    SELECT r.requested_date, r.requested_time, r.status
    FROM public.appointment_approval_requests r JOIN public.doctors d ON d.id = ${doctorId}::uuid
    WHERE r.appointment_id IS NULL AND (r.doctor_id = d.id OR (r.doctor_id IS NULL AND
      lower(regexp_replace(trim(r.doctor_name), '^dr[.]?[ ]*', '', 'i')) = lower(trim(d.first_name || ' ' || d.last_name))))
      AND (CASE WHEN r.booking_ref IS NOT NULL OR lower(coalesce(r.nurse_name, '')) = 'online consultation'
      THEN 'teleconsult' ELSE lower(coalesce(r.consultation_mode, 'onsite')) END) = ${mode}
    UNION ALL
    SELECT slot_date, slot_time, status FROM public.video_booking_holds WHERE doctor_id = ${doctorId}::uuid
      AND ${mode} = 'teleconsult' AND upper(status) IN ('HOLD', 'CHECKOUT_CREATED', 'PAYMENT_PENDING') AND expires_at > now()
  ) SELECT * FROM occupied WHERE appointment_date BETWEEN ${from}::date AND ${to}::date
    AND lower(coalesce(status, 'pending')) !~ 'cancel|reject|no.?show|complete'`);
}
module.exports = { minutes, matchingRule, readRules, enforceWeekly, saveRules, listBookings };

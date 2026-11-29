const { Prisma } = require('@prisma/client');
const prisma = require('./prisma');

const SLOT_BUSY_STATUSES = new Set(['HELD', 'CONFIRMED']);
const TERMINAL_BOOKING_STATUS = [
  'cancelled', 'canceled', 'rejected', 'declined', 'no-show', 'no show',
  'completed', 'complete', 'finished', 'fulfilled', 'payment_received_late', 'unlinked_payment_review'
];

function sharedBookingEnabled() {
  return String(process.env.SHARED_DOCTOR_BOOKING_ENABLED || '').trim().toLowerCase() === 'true';
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '').trim());
}

function parseDateOnly(value) {
  const raw = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw ? raw : null;
}

function parseTimeOnly(value) {
  const raw = String(value || '').trim();
  if (!/^\d{2}:\d{2}$/.test(raw)) return null;
  const [hour, minute] = raw.split(':').map(Number);
  if (hour > 23 || minute > 59) return null;
  return raw;
}

function timeMinutes(value) {
  const [hour, minute] = String(value || '').split(':').map(Number);
  return hour * 60 + minute;
}

function dateDayOfWeek(date) {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay();
}

function isAtLeastOneHourAhead(date, time, now = Date.now()) {
  const start = new Date(`${date}T${time}:00+08:00`).getTime();
  return Number.isFinite(start) && start >= now + 60 * 60 * 1000;
}

function isTerminalStatus(status) {
  const value = String(status || '').trim().toLowerCase();
  return TERMINAL_BOOKING_STATUS.some((part) => value.includes(part));
}

async function loadSharedSchedule(client, doctorId, date) {
  const dow = dateDayOfWeek(date);
  const [rules, dateWindows, dayOffs, exceptions, blocks] = await Promise.all([
    client.$queryRaw(Prisma.sql`
      SELECT to_char(start_time, 'HH24:MI') AS start_time,
             to_char(end_time, 'HH24:MI') AS end_time,
             slot_minutes, max_per_slot
      FROM public.doctor_availability_rules
      WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = 'onsite'
        AND day_of_week = ${dow} AND active = true
      ORDER BY start_time ASC
    `),
    client.$queryRaw(Prisma.sql`
      SELECT to_char(start_time, 'HH24:MI') AS start_time,
             to_char(end_time, 'HH24:MI') AS end_time,
             slot_minutes, max_per_slot
      FROM public.doctor_availability_date_windows
      WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = 'onsite'
        AND date = ${date}::date AND active = true
      ORDER BY start_time ASC
    `),
    client.$queryRaw(Prisma.sql`
      SELECT 1 FROM public.doctor_availability_day_offs
      WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = 'onsite'
        AND day_of_week = ${dow} AND active = true LIMIT 1
    `),
    client.$queryRaw(Prisma.sql`
      SELECT to_char(start_time, 'HH24:MI') AS start_time,
             to_char(end_time, 'HH24:MI') AS end_time, kind
      FROM public.doctor_availability_exceptions
      WHERE doctor_id = ${doctorId}::uuid AND lower(mode) = 'onsite'
        AND date = ${date}::date
    `),
    client.$queryRaw(Prisma.sql`
      SELECT to_char(start_time, 'HH24:MI') AS start_time,
             to_char(end_time, 'HH24:MI') AS end_time
      FROM public.doctor_availability
      WHERE doctor_id = ${doctorId}::uuid AND available_date = ${date}::date
        AND is_available = false
    `)
  ]);

  const ranges = [...(exceptions || []), ...(blocks || [])];
  const fullDayBlocked = ranges.some((row) => !row.start_time && !row.end_time);
  const sources = dateWindows?.length ? dateWindows : rules;
  if (dayOffs?.length || fullDayBlocked || !sources?.length) return { sources: [], ranges };
  return { sources, ranges };
}

async function loadBookedCounts(client, doctorId, date, { reservationRef = null, approvalRequestId = null, bookingRef = null } = {}) {
  const [appointments, requests, holds, reservations] = await Promise.all([
    client.$queryRaw(Prisma.sql`
      SELECT to_char(appointment_time, 'HH24:MI') AS slot_time, status
      FROM public.appointments a
      WHERE appointment_date = ${date}::date
        AND (a.doctor_uuid = ${doctorId}::uuid OR EXISTS (
          SELECT 1 FROM public.doctors d
          WHERE d.id = ${doctorId}::uuid
            AND lower(regexp_replace(trim(coalesce(a.doctor_id, '')), '^dr\\.?\\s*', '', 'i')) =
                lower(trim(coalesce(d.first_name, '') || ' ' || coalesce(d.last_name, '')))
        ))
    `),
    client.$queryRaw(Prisma.sql`
      SELECT to_char(requested_time, 'HH24:MI') AS slot_time, status
      FROM public.appointment_approval_requests r
      WHERE requested_date = ${date}::date
        AND (${/^\d+$/.test(String(approvalRequestId || '')) ? Prisma.sql`r.id <> ${BigInt(approvalRequestId)}` : Prisma.sql`true`})
        AND (r.doctor_id = ${doctorId}::uuid OR EXISTS (
          SELECT 1 FROM public.doctors d
          WHERE d.id = ${doctorId}::uuid
            AND lower(regexp_replace(trim(coalesce(r.doctor_name, '')), '^dr\\.?\\s*', '', 'i')) =
                lower(trim(coalesce(d.first_name, '') || ' ' || coalesce(d.last_name, '')))
        ))
    `),
    client.$queryRaw(Prisma.sql`
      SELECT to_char(slot_time, 'HH24:MI') AS slot_time, status, expires_at
      FROM public.video_booking_holds h
      WHERE slot_date = ${date}::date
        AND (${String(bookingRef || '').trim() ? Prisma.sql`h.booking_ref <> ${String(bookingRef).trim()}` : Prisma.sql`true`})
        AND (h.doctor_id = ${doctorId}::uuid OR EXISTS (
          SELECT 1 FROM public.doctors d
          WHERE d.id = ${doctorId}::uuid
            AND lower(regexp_replace(trim(coalesce(h.doctor_name, '')), '^dr\\.?\\s*', '', 'i')) =
                lower(trim(coalesce(d.first_name, '') || ' ' || coalesce(d.last_name, '')))
        ))
    `),
    client.$queryRaw(Prisma.sql`
      SELECT to_char(slot_time, 'HH24:MI') AS slot_time, status, expires_at
      FROM public.shared_doctor_slot_reservations
      WHERE doctor_id = ${doctorId}::uuid AND slot_date = ${date}::date
        AND status IN ('HELD', 'CONFIRMED')
        AND (${isUuid(reservationRef) ? Prisma.sql`reservation_ref <> ${reservationRef}::uuid` : Prisma.sql`true`})
    `)
  ]);

  const counts = new Map();
  const add = (time, status, expiresAt, source) => {
    if (!time || isTerminalStatus(status)) return;
    const upper = String(status || '').toUpperCase();
    if (source === 'hold') {
      if (['EXPIRED', 'CANCELLED', 'PAYMENT_FAILED', 'PAYMENT_RECEIVED_AFTER_EXPIRY'].includes(upper)) return;
      if (['HOLD', 'CHECKOUT_CREATED'].includes(upper) && expiresAt && new Date(expiresAt).getTime() <= Date.now()) return;
    }
    if (source === 'reservation') {
      if (upper !== 'CONFIRMED' && (!expiresAt || new Date(expiresAt).getTime() <= Date.now())) return;
    }
    counts.set(time, (counts.get(time) || 0) + 1);
  };
  (appointments || []).forEach((row) => add(row.slot_time, row.status, null, 'appointment'));
  (requests || []).forEach((row) => add(row.slot_time, row.status, null, 'request'));
  (holds || []).forEach((row) => add(row.slot_time, row.status, row.expires_at, 'hold'));
  (reservations || []).forEach((row) => add(row.slot_time, row.status, row.expires_at, 'reservation'));
  return counts;
}

async function getAvailableSlots({ client = prisma, doctorId, date, now = Date.now(), reservationRef = null, approvalRequestId = null, bookingRef = null }) {
  if (!isUuid(doctorId)) throw new Error('Invalid doctorId.');
  const day = parseDateOnly(date);
  if (!day) throw new Error('Invalid date.');
  const schedule = await loadSharedSchedule(client, doctorId, day);
  if (!schedule.sources.length) return [];
  const booked = await loadBookedCounts(client, doctorId, day, { reservationRef, approvalRequestId, bookingRef });
  const slots = new Map();
  for (const source of schedule.sources) {
    const start = timeMinutes(source.start_time);
    const end = timeMinutes(source.end_time);
    const step = Math.max(5, Math.min(240, Math.trunc(Number(source.slot_minutes || 30) || 30)));
    // Shared onsite/video booking policy treats any occupied slot as unavailable.
    // Current schedule audit found max_per_slot=1; enforce the same invariant if
    // a legacy schedule row is later configured with a larger capacity.
    const capacity = 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    for (let minute = start; minute + step <= end; minute += step) {
      const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      if (!isAtLeastOneHourAhead(day, time, now)) continue;
      const blocked = schedule.ranges.some((range) => {
        const from = range.start_time ? timeMinutes(range.start_time) : null;
        const to = range.end_time ? timeMinutes(range.end_time) : null;
        return from !== null && to !== null && to > from && minute >= from && minute < to;
      });
      if (blocked) continue;
      const remainingCapacity = Math.max(0, capacity - (booked.get(time) || 0));
      if (remainingCapacity <= 0) continue;
      const prior = slots.get(time);
      if (!prior || remainingCapacity > prior.remainingCapacity) slots.set(time, { date: day, time, remainingCapacity });
    }
  }
  return Array.from(slots.values()).sort((a, b) => a.time.localeCompare(b.time));
}

async function acquireSlotLock(tx, doctorId, date, time) {
  const key = `${String(doctorId).toLowerCase()}:${date}:${time}`;
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

async function reserveSlot({ doctorId, date, time, mode, patientId, ttlMinutes = 15 }) {
  if (!sharedBookingEnabled()) {
    const error = new Error('Shared doctor booking is not enabled.');
    error.statusCode = 503;
    throw error;
  }
  const day = parseDateOnly(date);
  const slotTime = parseTimeOnly(time);
  const consultationMode = String(mode || '').trim().toLowerCase();
  if (!isUuid(doctorId) || !day || !slotTime || !['onsite', 'video'].includes(consultationMode)) {
    const error = new Error('doctorId, date, time, and consultationType are required and must be valid.');
    error.statusCode = 400;
    throw error;
  }
  if (!isAtLeastOneHourAhead(day, slotTime)) {
    const error = new Error('Bookings must be made at least one hour in advance.');
    error.statusCode = 409;
    throw error;
  }
  const ref = require('crypto').randomUUID();
  const ttl = Math.max(5, Math.min(30, Number(ttlMinutes) || 15));
  const expiresAt = new Date(Date.now() + ttl * 60 * 1000);

  return prisma.$transaction(async (tx) => {
    await acquireSlotLock(tx, doctorId, day, slotTime);
    // Expired HELD rows no longer block availability, and must also leave the
    // partial unique index before a replacement reservation can be inserted.
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.shared_doctor_slot_reservations
      SET status = 'EXPIRED', updated_at = now()
      WHERE doctor_id = ${doctorId}::uuid AND slot_date = ${day}::date
        AND slot_time = ${slotTime}::time AND status = 'HELD'
        AND expires_at <= now()
    `);
    const available = await getAvailableSlots({ client: tx, doctorId, date: day });
    if (!available.some((slot) => slot.time === slotTime)) {
      const error = new Error('That doctor slot is no longer available. Refresh availability and choose another time.');
      error.statusCode = 409;
      throw error;
    }
    const rows = await tx.$queryRaw(Prisma.sql`
      INSERT INTO public.shared_doctor_slot_reservations (
        reservation_ref, doctor_id, slot_date, slot_time, consultation_mode,
        patient_id, status, expires_at, created_at, updated_at
      ) VALUES (
        ${ref}::uuid, ${doctorId}::uuid, ${day}::date, ${slotTime}::time,
        ${consultationMode}, ${isUuid(patientId) ? patientId : null}::uuid,
        'HELD', ${expiresAt}::timestamptz, now(), now()
      ) RETURNING reservation_ref::text AS reservation_ref, doctor_id::text AS doctor_id,
        slot_date::text AS slot_date, to_char(slot_time, 'HH24:MI') AS slot_time,
        consultation_mode, status, expires_at
    `);
    return rows[0];
  });
}

async function releaseReservation({ reservationRef, patientId = null }) {
  if (!isUuid(reservationRef)) return null;
  const rows = await prisma.$queryRaw(Prisma.sql`
    UPDATE public.shared_doctor_slot_reservations
    SET status = CASE WHEN expires_at <= now() THEN 'EXPIRED' ELSE 'RELEASED' END,
        updated_at = now()
    WHERE reservation_ref = ${reservationRef}::uuid
      AND status = 'HELD'
      AND (${isUuid(patientId) ? Prisma.sql`patient_id = ${patientId}::uuid` : Prisma.sql`true`})
    RETURNING reservation_ref::text AS reservation_ref, status
  `);
  return rows[0] || null;
}

async function getReservation(reservationRef, patientId = null) {
  if (!isUuid(reservationRef)) return null;
  const rows = await prisma.$queryRaw(Prisma.sql`
    SELECT reservation_ref::text AS reservation_ref, doctor_id::text AS doctor_id,
      slot_date::text AS slot_date, to_char(slot_time, 'HH24:MI') AS slot_time,
      consultation_mode, status, expires_at, payment_id, payment_event_id,
      payment_amount, payment_currency, paid_at, confirmed_at, patient_id::text AS patient_id
    FROM public.shared_doctor_slot_reservations
    WHERE reservation_ref = ${reservationRef}::uuid
      AND (${isUuid(patientId) ? Prisma.sql`patient_id = ${patientId}::uuid` : Prisma.sql`true`})
    LIMIT 1
  `);
  const row = rows[0] || null;
  if (row?.status === 'HELD' && row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    await prisma.$executeRaw(Prisma.sql`
      UPDATE public.shared_doctor_slot_reservations
      SET status = 'EXPIRED', updated_at = now()
      WHERE reservation_ref = ${reservationRef}::uuid AND status = 'HELD'
        AND expires_at <= now()
    `);
    row.status = 'EXPIRED';
  }
  return row;
}

async function confirmReservationPayment({ reservationRef, paymentId, paymentEventId, amount, currency, paidAt }) {
  if (!isUuid(reservationRef)) {
    const error = new Error('Invalid reservation reference.');
    error.statusCode = 400;
    throw error;
  }
  const payId = String(paymentId || '').trim();
  if (!payId) {
    const error = new Error('paymentId is required.');
    error.statusCode = 400;
    throw error;
  }
  return prisma.$transaction(async (tx) => {
    const selected = await tx.$queryRaw(Prisma.sql`
      SELECT reservation_ref::text AS reservation_ref, doctor_id::text AS doctor_id,
        slot_date::text AS slot_date, to_char(slot_time, 'HH24:MI') AS slot_time,
        consultation_mode, status, expires_at, payment_id
      FROM public.shared_doctor_slot_reservations
      WHERE reservation_ref = ${reservationRef}::uuid
      FOR UPDATE
    `);
    const row = selected[0];
    if (!row) return null;
    await acquireSlotLock(tx, row.doctor_id, row.slot_date, row.slot_time);
    if (row.status === 'CONFIRMED') {
      if (row.payment_id && row.payment_id !== payId) {
        const error = new Error('Reservation was already confirmed with a different payment.');
        error.statusCode = 409;
        throw error;
      }
      return { reservationRef, status: 'CONFIRMED', idempotent: true };
    }
    if (row.status === 'PAYMENT_RECEIVED_LATE') {
      if (row.payment_id && row.payment_id !== payId) {
        const error = new Error('A different payment was already recorded for this expired reservation.');
        error.statusCode = 409;
        throw error;
      }
      return { reservationRef, status: 'PAYMENT_RECEIVED_LATE', idempotent: true, refundReviewRequired: true };
    }
    if (row.status !== 'HELD') {
      if (row.status === 'EXPIRED' || row.status === 'RELEASED') {
        await tx.$executeRaw(Prisma.sql`
          UPDATE public.shared_doctor_slot_reservations
          SET status = 'PAYMENT_RECEIVED_LATE', payment_id = COALESCE(payment_id, ${payId}),
            payment_event_id = COALESCE(payment_event_id, ${paymentEventId || null}),
            payment_amount = COALESCE(payment_amount, ${Number.isFinite(Number(amount)) ? Math.trunc(Number(amount)) : null}),
            payment_currency = COALESCE(payment_currency, ${String(currency || '').trim().toUpperCase() || null}),
            paid_at = COALESCE(paid_at, ${paidAt ? new Date(paidAt) : new Date()}), updated_at = now()
          WHERE reservation_ref = ${reservationRef}::uuid
        `);
        return { reservationRef, status: 'PAYMENT_RECEIVED_LATE', refundReviewRequired: true };
      }
      const error = new Error(`Reservation cannot be confirmed from status ${row.status}.`);
      error.statusCode = 409;
      throw error;
    }
    if (!row.expires_at || new Date(row.expires_at).getTime() <= Date.now()) {
      await tx.$executeRaw(Prisma.sql`
        UPDATE public.shared_doctor_slot_reservations
        SET status = 'PAYMENT_RECEIVED_LATE', payment_id = ${payId},
          payment_event_id = ${paymentEventId || null},
          payment_amount = ${Number.isFinite(Number(amount)) ? Math.trunc(Number(amount)) : null},
          payment_currency = ${String(currency || '').trim().toUpperCase() || null},
          paid_at = ${paidAt ? new Date(paidAt) : new Date()}, updated_at = now()
        WHERE reservation_ref = ${reservationRef}::uuid
      `);
      return { reservationRef, status: 'PAYMENT_RECEIVED_LATE', refundReviewRequired: true };
    }
    await tx.$executeRaw(Prisma.sql`
      UPDATE public.shared_doctor_slot_reservations
      SET status = 'CONFIRMED', expires_at = NULL, payment_id = ${payId},
        payment_event_id = ${paymentEventId || null},
        payment_amount = ${Number.isFinite(Number(amount)) ? Math.trunc(Number(amount)) : null},
        payment_currency = ${String(currency || '').trim().toUpperCase() || null},
        paid_at = ${paidAt ? new Date(paidAt) : new Date()}, confirmed_at = now(), updated_at = now()
      WHERE reservation_ref = ${reservationRef}::uuid AND status = 'HELD'
    `);
    return { reservationRef, status: 'CONFIRMED', idempotent: false };
  });
}

async function rejectAppointmentIfReserved(tx, { doctorId, date, time, reservationRef = null, approvalRequestId = null, bookingRef = null }) {
  if (!sharedBookingEnabled()) return;
  const day = parseDateOnly(date);
  const slotTime = parseTimeOnly(time);
  if (!isUuid(doctorId) || !day || !slotTime) {
    const error = new Error('Shared booking requires a valid doctor, date, and time.');
    error.statusCode = 409;
    throw error;
  }
  await acquireSlotLock(tx, doctorId, day, slotTime);
  let confirmedReservationRef = null;
  if (isUuid(reservationRef)) {
    const ownReservation = await tx.$queryRaw(Prisma.sql`
      SELECT reservation_ref::text AS reservation_ref
      FROM public.shared_doctor_slot_reservations
      WHERE reservation_ref = ${reservationRef}::uuid
        AND doctor_id = ${doctorId}::uuid AND slot_date = ${day}::date
        AND slot_time = ${slotTime}::time AND status = 'CONFIRMED'
      LIMIT 1
    `);
    confirmedReservationRef = ownReservation[0]?.reservation_ref || null;
  }
  const available = await getAvailableSlots({ client: tx, doctorId, date: day, reservationRef: confirmedReservationRef, approvalRequestId, bookingRef });
  if (!available.some((slot) => slot.time === slotTime)) {
    const error = new Error('Selected slot is no longer available in the shared doctor schedule.');
    error.statusCode = 409;
    throw error;
  }
  const rows = await tx.$queryRaw(Prisma.sql`
    SELECT reservation_ref::text AS reservation_ref
    FROM public.shared_doctor_slot_reservations
    WHERE doctor_id = ${doctorId}::uuid AND slot_date = ${day}::date
      AND slot_time = ${slotTime}::time AND status IN ('HELD', 'CONFIRMED')
      AND (status = 'CONFIRMED' OR expires_at > now())
      AND (${isUuid(confirmedReservationRef) ? Prisma.sql`reservation_ref <> ${confirmedReservationRef}::uuid` : Prisma.sql`true`})
    LIMIT 1
  `);
  if (rows.length) {
    const error = new Error('Selected slot is currently reserved.');
    error.statusCode = 409;
    throw error;
  }
}

module.exports = {
  sharedBookingEnabled,
  isUuid,
  parseDateOnly,
  parseTimeOnly,
  getAvailableSlots,
  reserveSlot,
  releaseReservation,
  getReservation,
  confirmReservationPayment,
  rejectAppointmentIfReserved
};

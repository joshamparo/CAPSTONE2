const express = require('express');
const { Prisma } = require('@prisma/client');
const prisma = require('../utils/prisma');
const requireRole = require('../middleware/requireRole');

const router = express.Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TERMINAL = [
  'cancelled', 'canceled', 'rejected', 'declined', 'no show', 'completed', 'complete', 'done',
  'failed', 'failure', 'error', 'expired', 'timeout', 'timed out', 'abandoned',
  'payment failed', 'checkout failed'
];

function normalizeService(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
function validDate(value) {
  const raw = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
  const date = new Date(`${raw}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : '';
}
function validTime(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/^(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/);
  if (!match) return '';
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? `${match[1]}:${match[2]}` : '';
}

router.post('/consultation-request', requireRole(['patient']), async (req, res) => {
  const patientId = String(req.auth?.id || '').trim();
  const mode = String(req.body?.consultationMode || '').trim().toLowerCase();
  const date = validDate(req.body?.date);
  const time = validTime(req.body?.time);
  const category = String(req.body?.serviceCategory || '').trim().slice(0, 120);
  const procedure = String(req.body?.serviceName || '').trim().slice(0, 160);
  const serviceKey = normalizeService(`${category} ${procedure}`);
  const patientName = String(req.body?.patientName || '').trim().slice(0, 180);
  const doctorName = String(req.body?.doctorName || '').trim().slice(0, 180) || 'Doctor';
  const doctorIdValue = String(req.body?.doctorId || '').trim();
  const doctorId = UUID_RE.test(doctorIdValue) ? doctorIdValue : null;
  const notes = String(req.body?.notes || '').trim().slice(0, 2000);
  const isVideo = mode === 'video';
  const isOnsite = mode === 'onsite';

  if (!UUID_RE.test(patientId)) return res.status(401).json({ message: 'A verified patient session is required.' });
  if ((!isVideo && !isOnsite) || !date || !time || !category || !procedure || !serviceKey || !patientName) {
    return res.status(400).json({ message: 'consultationMode, date, time, serviceCategory, serviceName, and patientName are required.' });
  }

  const reason = `${isVideo ? 'Video Consultation - ' : 'Onsite Consultation - '}${category}: ${procedure}${notes ? ` | ${notes}` : ''}`;
  const suggestedNote = isOnsite
    ? JSON.stringify({ __appointmentMeta: { consultationType: 'onsite', department: category, preferredDoctor: null, assignmentStatus: 'PENDING_ASSIGNMENT', requestedDate: date, requestedTimeFrom: time, requestedTimeTo: time } })
    : (req.body?.suggestedNote ? String(req.body.suggestedNote).slice(0, 4000) : null);

  try {
    const row = await prisma.$transaction(async (tx) => {
      const lockKeys = [`consult-slot:${date}:${time}`, `patient-service:${patientId}:${serviceKey}`].sort();
      for (const key of lockKeys) {
        // Keep the lock call inside a materialized CTE, but expose only a supported
        // scalar to Prisma. pg_advisory_xact_lock itself returns PostgreSQL void.
        await tx.$queryRaw(Prisma.sql`
          WITH acquired_lock AS MATERIALIZED (
            SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))
          )
          SELECT 1::int AS locked FROM acquired_lock
        `);
      }

      const previous = await tx.$queryRaw(Prisma.sql`
        SELECT id, service_category, service_name, service_type, department_key, reason, status, created_at
        FROM public.appointment_approval_requests
        WHERE patient_id = ${patientId}::uuid
          AND lower(regexp_replace(trim(coalesce(status, '')), '[\\s_-]+', ' ', 'g')) NOT IN (${Prisma.join(TERMINAL)})
        ORDER BY created_at DESC
        LIMIT 300
      `);
      const sameService = (previous || []).filter((item) =>
        normalizeService(`${item.service_category || ''} ${item.service_name || ''} ${item.department_key || ''}`) === serviceKey
        || normalizeService(`${item.service_category || ''} ${item.service_name || ''}`) === serviceKey
        || normalizeService(item.reason).includes(serviceKey)
      );

      if (isOnsite && sameService.length) {
        const error = new Error('You already have an active booking for this service. You can book it again after the current request is cancelled, rejected, or completed.');
        error.statusCode = 409;
        throw error;
      }
      if (isVideo) {
        const recentVideo = sameService.find((item) => {
          const video = `${item.service_type || ''} ${item.reason || ''}`.toLowerCase().includes('video consultation');
          return video && item.created_at && new Date(item.created_at).getTime() > Date.now() - 60 * 60 * 1000;
        });
        if (recentVideo) {
          const retryAt = new Date(new Date(recentVideo.created_at).getTime() + 60 * 60 * 1000);
          const error = new Error(`Please wait before booking this service again. You can retry after ${retryAt.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' })}.`);
          error.statusCode = 429;
          throw error;
        }
      }

      const conflict = await tx.$queryRaw(Prisma.sql`
        SELECT 1 FROM public.appointments a
        WHERE a.appointment_date = ${date}::date AND a.appointment_time::time = ${time}::time
          AND lower(regexp_replace(trim(coalesce(a.status, '')), '[\\s_-]+', ' ', 'g')) NOT IN (${Prisma.join(TERMINAL)})
        UNION ALL
        SELECT 1 FROM public.appointment_approval_requests r
        WHERE r.requested_date = ${date}::date AND r.requested_time::time = ${time}::time
          AND lower(regexp_replace(trim(coalesce(r.status, '')), '[\\s_-]+', ' ', 'g')) NOT IN (${Prisma.join(TERMINAL)})
        LIMIT 1
      `);
      if (conflict.length) {
        const error = new Error('This time slot was just booked. Please choose another available time.');
        error.statusCode = 409;
        throw error;
      }

      const created = await tx.$queryRaw(Prisma.sql`
        INSERT INTO public.appointment_approval_requests (
          patient_id, patient_name, doctor_name, doctor_id, nurse_name, requested_date, requested_time,
          service_type, service_category, department_key, service_name, reason, suggested_note, status,
          payment_status, created_at, updated_at
        ) VALUES (
          ${patientId}::uuid, ${patientName}, ${doctorName}, ${doctorId}::uuid, 'Online Consultation',
          ${date}::date, ${time}::time, ${`${isVideo ? 'Video' : 'Onsite'} Consultation - ${category}: ${procedure}`},
          ${category}, ${normalizeService(category).replace(/ /g, '_')}, ${procedure}, ${reason}, ${suggestedNote},
          'Pending', ${isVideo ? 'not_required' : null}, now(), now()
        ) RETURNING id, status, requested_date, requested_time, created_at
      `);
      return created[0];
    }, {
      // The request performs two advisory-lock acquisitions plus the duplicate,
      // cooldown, slot-conflict checks, and insert. Prisma's 5s default can expire
      // while a concurrent booking is holding one of those locks.
      maxWait: 10000,
      timeout: 20000,
    });

    return res.status(201).json({
      id: String(row.id), status: row.status || 'Pending', requestedDate: date, requestedTime: time,
      consultationMode: mode, serviceCategory: category, serviceName: procedure,
      paymentStatus: isVideo ? 'not_required' : null, createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    });
  } catch (error) {
    const status = Number(error?.statusCode);
    if (status) return res.status(status).json({ message: error.message });
    console.error('[Patient consultation request] Failed to create request:', error?.message || error);
    return res.status(500).json({ message: 'We could not submit your request right now. Please try again.' });
  }
});

module.exports = router;

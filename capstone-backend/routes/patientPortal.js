const router = require('express').Router();
const prisma = require('../utils/prisma');
const requireRole = require('../middleware/requireRole');
const { resolveOwnedPatient } = require('../utils/patientOwnership');
const { sendError } = require('../utils/httpErrors');
const security = require('../utils/patientWebSecurity');
const { createRateLimiter } = require('../utils/rateLimit');

router.use(security.webOrigin);
router.post('/logout', security.logout);
router.use(requireRole(['patient']));
router.use(security.requireAppSession);
router.post('/otp/request', createRateLimiter({ max: 10 }), security.requestCode);
router.post('/otp/verify', createRateLimiter({ max: 30 }), security.verifyCode);
router.use(security.requireVerifiedWebSession);

router.get('/profile', async (req, res) => {
  try {
    const owned = await resolveOwnedPatient(prisma, req.auth);
    const profile = await prisma.patients.findUnique({
      where: { id: owned.id },
      select: { id: true, first_name: true, last_name: true, email: true, contact_number: true, date_of_birth: true, gender: true }
    });
    if (!profile) return res.status(404).json({ message: 'Your patient profile is unavailable. Please contact the clinic.' });
    res.json(profile);
  } catch (error) { sendError(res, error, 'Unable to load your profile. Please try again.'); }
});

// Only server-verified identity determines ownership. Requests never accept a
// patient ID or email from query parameters or identity headers.
router.get('/appointments', async (req, res) => {
  try {
    const patient = await resolveOwnedPatient(prisma, req.auth);
    const page = Math.min(10000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const filter = String(req.query.status || 'all');
    if (!['all', 'pending', 'confirmed', 'completed', 'cancelled'].includes(filter)) {
      return res.status(400).json({ message: 'Choose a valid appointment status.' });
    }
    const pageSize = 5;
    // Some app bookings retain the Supabase UUID while older clinical profiles
    // use a different UUID. Both IDs here come from verified server identity.
    const authUserId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(req.auth.authUserId || '')) ? req.auth.authUserId : null;
    const rows = await prisma.$queryRawUnsafe(`
      WITH owned_appointments AS (
        SELECT a.* FROM public.appointments a
        WHERE a.patient_id = $1::uuid OR a.patient_id = $6::uuid
          OR (a.patient_id IS NULL AND lower(a.email) = lower($2))
      ), entries AS (
        SELECT 'appointment:' || a.id::text AS id, a.id::text AS "appointmentId",
          a.appointment_date::text AS date, to_char(a.appointment_time, 'HH24:MI') AS time,
          COALESCE(NULLIF(trim(concat_ws(' ', d.first_name, d.last_name)), ''), NULLIF(a.doctor_id, ''), 'Doctor to be assigned') AS doctor,
          CASE WHEN a.consultation_mode = 'video' OR lower(coalesce(a.reason, '')) LIKE '%video consultation%' THEN 'video' ELSE 'onsite' END AS mode,
          'Consultation'::text AS service, a.status, a.created_at,
          NULL::text AS "suggestedDate", NULL::text AS "suggestedTime"
        FROM owned_appointments a LEFT JOIN public.doctors d ON d.id = a.doctor_uuid
        UNION ALL
        SELECT 'request:' || r.id::text, NULL::text,
          r.requested_date::text, to_char(r.requested_time, 'HH24:MI'),
          COALESCE(NULLIF(r.doctor_name, ''), 'Doctor to be assigned'),
          CASE WHEN lower(concat_ws(' ', r.service_type, r.reason)) LIKE '%video consultation%'
            OR lower(coalesce(r.reason, '')) LIKE '%(online)%' THEN 'video' ELSE 'onsite' END,
          COALESCE(NULLIF(r.service_name, ''), NULLIF(r.service_category, ''), 'Consultation'),
          r.status, r.created_at, r.suggested_date::text, to_char(r.suggested_time, 'HH24:MI')
        FROM public.appointment_approval_requests r
        WHERE (r.patient_id = $1::uuid OR r.patient_id = $6::uuid)
          AND NOT EXISTS (SELECT 1 FROM owned_appointments a WHERE a.id = r.appointment_id
            OR (NULLIF(trim(r.paymongo_payment_id), '') IS NOT NULL AND a.paymongo_payment_id = r.paymongo_payment_id))
      ), classified AS (
        SELECT *, CASE
          WHEN lower(trim(status)) IN ('approved', 'confirmed', 'scheduled', 'in progress', 'in_progress', 'arrived', 'waiting', 'ongoing') THEN 'confirmed'
          WHEN lower(trim(status)) IN ('completed', 'complete', 'done') THEN 'completed'
          WHEN lower(trim(status)) IN ('cancelled', 'canceled', 'rejected', 'declined', 'no-show', 'no show', 'expired') THEN 'cancelled'
          ELSE 'pending' END AS category FROM entries
      )
      SELECT id, "appointmentId", date, time, doctor, mode, service, status, category, "suggestedDate", "suggestedTime"
      FROM classified WHERE ($3 = 'all' OR category = $3)
      ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $4 OFFSET $5
    `, patient.id, String(req.auth.email || ''), filter, pageSize + 1, (page - 1) * pageSize, authUserId);
    res.json({ items: rows.slice(0, pageSize), page, hasMore: rows.length > pageSize });
  } catch (error) { sendError(res, error, 'Unable to load your appointments. Please try again.'); }
});

module.exports = router;

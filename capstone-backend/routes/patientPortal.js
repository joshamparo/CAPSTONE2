const router = require('express').Router();
const prisma = require('../utils/prisma');
const requireRole = require('../middleware/requireRole');
const { resolveOwnedPatient } = require('../utils/patientOwnership');
const { sendError } = require('../utils/httpErrors');
const security = require('../utils/patientWebSecurity');
const { createRateLimiter } = require('../utils/rateLimit');
const { listAppointments, getAppointment } = require('../utils/patientPortalData');

router.use(security.webOrigin);
router.post('/legacy/login', createRateLimiter({ max: 8, key: req => String(req.body?.email || '').trim().toLowerCase() }), require('../utils/legacyPatientSession').login);
router.post('/logout', security.logout);
router.use(requireRole(['patient']));
router.use(security.requireAppSession);
router.post('/otp/request', createRateLimiter({ max: 10 }), security.requestCode);
router.post('/otp/verify', createRateLimiter({ max: 30 }), security.verifyCode);
router.use(security.requireVerifiedWebSession);
router.post('/assistant/chat', createRateLimiter({ max: 30, key: req => req.auth.authUserId }), require('../utils/patientAssistant').chat);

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
    const page = Math.min(10000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const filter = String(req.query.status || 'all');
    if (!['all', 'pending', 'confirmed', 'completed', 'cancelled'].includes(filter)) {
      return res.status(400).json({ message: 'Choose a valid appointment status.' });
    }
    const pageSize = 5;
    const rows = await listAppointments(req.auth, filter, page);
    res.json({ items: rows.slice(0, pageSize), page, hasMore: rows.length > pageSize });
  } catch (error) { sendError(res, error, 'Unable to load your appointments. Please try again.'); }
});

router.get('/appointments/:entry', async (req, res) => {
  try {
    const appointment = await getAppointment(req.auth, req.params.entry);
    const entries = [appointment.id];
    if (appointment.id.startsWith('appointment:')) {
      const related = await prisma.$queryRawUnsafe(`SELECT 'request:' || r.id::text AS id
        FROM public.appointment_approval_requests r JOIN public.appointments a ON a.id=$1::bigint
        WHERE (r.patient_id=$2::uuid OR r.patient_id=$3::uuid)
        AND (r.appointment_id=a.id OR (NULLIF(trim(r.paymongo_payment_id),'') IS NOT NULL AND r.paymongo_payment_id=a.paymongo_payment_id))
        ORDER BY r.created_at LIMIT 20`, appointment.appointmentId, req.auth.id, req.auth.authUserId);
      entries.push(...related.map(row => row.id));
    }
    const events = await prisma.$queryRawUnsafe(`SELECT id::text, entry_id AS "entryId", event_type AS type,
      status, scheduled_date AS date, left(scheduled_time,5) AS time, recorded_at AS "recordedAt"
      FROM public.patient_portal_events WHERE entry_id=ANY($1::text[]) ORDER BY id DESC LIMIT 21`, entries);
    const patient = await resolveOwnedPatient(prisma, req.auth);
    res.json({ appointment, patientName: `${patient.first_name || ''} ${patient.last_name || ''}`.trim(),
      history: events.slice(0,20), hasEarlierHistory: events.length > 20, generatedAt: new Date().toISOString() });
  } catch (error) { sendError(res, error, 'Unable to load appointment details. Please try again.'); }
});

const corrections = require('../utils/patientProfileCorrections');
router.get('/profile-corrections', corrections.listMine);
router.post('/profile-corrections', createRateLimiter({ max: 10 }), corrections.submit);
router.post('/profile-corrections/:id/cancel', corrections.cancel);

module.exports = router;

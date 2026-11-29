const crypto = require('crypto');
const express = require('express');
const requireRole = require('../middleware/requireRole');
const {
  sharedBookingEnabled,
  isUuid,
  parseDateOnly,
  getAvailableSlots,
  reserveSlot,
  releaseReservation,
  getReservation,
  confirmReservationPayment
} = require('../utils/sharedDoctorBooking');

const router = express.Router();
const LEAD_TIME_MINUTES = 60;
const DEFAULT_HOLD_MINUTES = 15;

function flagOff(res) {
  return res.status(503).json({
    code: 'SHARED_BOOKING_DISABLED',
    message: 'Shared doctor booking is not enabled.',
    enabled: false
  });
}

function patientIdFromRequest(req) {
  const id = String(req.auth?.id || '').trim();
  return isUuid(id) ? id : null;
}

function safeReservation(row) {
  if (!row) return null;
  return {
    reservationRef: row.reservation_ref,
    doctorId: row.doctor_id,
    date: row.slot_date,
    time: row.slot_time,
    consultationType: String(row.consultation_mode || '').toLowerCase(),
    status: String(row.status || '').toLowerCase(),
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    paymentId: row.payment_id || null,
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    refundReviewRequired: row.status === 'PAYMENT_RECEIVED_LATE'
  };
}

function verifyPaymentWebhook(req) {
  const secret = String(process.env.SHARED_BOOKING_WEBHOOK_SECRET || '').trim();
  const timestamp = String(req.headers['x-shared-booking-timestamp'] || '').trim();
  const signature = String(req.headers['x-shared-booking-signature'] || '').trim();
  const rawBody = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(String(req.rawBody || ''));
  if (!secret || !/^\d{10}$/.test(timestamp) || !signature || !rawBody.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false;
  const supplied = signature.replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;
  const expected = crypto.createHmac('sha256', secret).update(timestamp).update('.').update(rawBody).digest();
  const actual = Buffer.from(supplied, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

router.get('/config', requireRole(['patient']), (_req, res) => {
  res.json({
    enabled: sharedBookingEnabled(),
    timezone: 'Asia/Manila',
    minimumLeadTimeMinutes: LEAD_TIME_MINUTES,
    reservationHoldMinutes: Math.max(5, Math.min(30, Number(process.env.SHARED_BOOKING_HOLD_MINUTES) || DEFAULT_HOLD_MINUTES)),
    paymentProvider: 'existing-mobile-qrph-edge-function'
  });
});

router.get('/doctors/:doctorId/calendar', requireRole(['patient']), async (req, res) => {
  if (!sharedBookingEnabled()) return flagOff(res);
  try {
    const doctorId = String(req.params.doctorId || '').trim();
    const from = parseDateOnly(req.query.from);
    const to = parseDateOnly(req.query.to);
    if (!isUuid(doctorId) || !from || !to) return res.status(400).json({ message: 'Valid doctorId, from, and to are required.' });
    const fromMs = Date.parse(`${from}T00:00:00Z`);
    const toMs = Date.parse(`${to}T00:00:00Z`);
    const diff = Math.floor((toMs - fromMs) / 86400000);
    if (diff < 0 || diff > 61) return res.status(400).json({ message: 'Calendar range must be between 0 and 62 days.' });
    const days = [];
    for (let offset = 0; offset <= diff; offset += 1) {
      const date = new Date(fromMs + offset * 86400000).toISOString().slice(0, 10);
      const slots = await getAvailableSlots({ doctorId, date });
      days.push({ date, isAvailable: slots.length > 0, availableSlots: slots.length });
    }
    res.json({ doctorId, timezone: 'Asia/Manila', minimumLeadTimeMinutes: LEAD_TIME_MINUTES, from, to, days });
  } catch (error) {
    res.status(error.statusCode || 503).json({ message: error.message || 'Unable to load shared availability.' });
  }
});

router.get('/doctors/:doctorId/slots', requireRole(['patient']), async (req, res) => {
  if (!sharedBookingEnabled()) return flagOff(res);
  try {
    const doctorId = String(req.params.doctorId || '').trim();
    const date = parseDateOnly(req.query.date);
    if (!isUuid(doctorId) || !date) return res.status(400).json({ message: 'Valid doctorId and date are required.' });
    const slots = await getAvailableSlots({ doctorId, date });
    res.json({ doctorId, date, timezone: 'Asia/Manila', minimumLeadTimeMinutes: LEAD_TIME_MINUTES, slots });
  } catch (error) {
    res.status(error.statusCode || 503).json({ message: error.message || 'Unable to load shared slots.' });
  }
});

router.post('/reservations', requireRole(['patient']), async (req, res) => {
  if (!sharedBookingEnabled()) return flagOff(res);
  const patientId = patientIdFromRequest(req);
  if (!patientId) return res.status(401).json({ message: 'A verified patient account is required.' });
  try {
    const row = await reserveSlot({
      doctorId: req.body?.doctorId,
      date: req.body?.date,
      time: req.body?.time,
      mode: req.body?.consultationType,
      patientId,
      ttlMinutes: Number(process.env.SHARED_BOOKING_HOLD_MINUTES) || DEFAULT_HOLD_MINUTES
    });
    res.status(201).json({
      reservationRef: row.reservation_ref,
      doctorId: row.doctor_id,
      date: row.slot_date,
      time: row.slot_time,
      consultationType: row.consultation_mode,
      status: 'held',
      expiresAt: new Date(row.expires_at).toISOString(),
      paymentReferenceField: 'reservationRef'
    });
  } catch (error) {
    res.status(error.statusCode || (error.code === 'P2002' || error.code === '23505' ? 409 : 503)).json({ message: error.message || 'Unable to reserve this slot.' });
  }
});

router.get('/reservations/:reservationRef', requireRole(['patient']), async (req, res) => {
  if (!sharedBookingEnabled()) return flagOff(res);
  const patientId = patientIdFromRequest(req);
  if (!patientId) return res.status(401).json({ message: 'A verified patient account is required.' });
  try {
    const row = await getReservation(String(req.params.reservationRef || ''), patientId);
    if (!row) return res.status(404).json({ message: 'Reservation not found.' });
    res.json(safeReservation(row));
  } catch (error) {
    res.status(503).json({ message: error.message || 'Unable to load reservation.' });
  }
});

router.delete('/reservations/:reservationRef', requireRole(['patient']), async (req, res) => {
  if (!sharedBookingEnabled()) return flagOff(res);
  const patientId = patientIdFromRequest(req);
  if (!patientId) return res.status(401).json({ message: 'A verified patient account is required.' });
  try {
    const row = await releaseReservation({ reservationRef: req.params.reservationRef, patientId });
    if (!row) return res.status(404).json({ message: 'Active reservation not found.' });
    res.json({ reservationRef: row.reservation_ref, status: String(row.status).toLowerCase() });
  } catch (error) {
    res.status(503).json({ message: error.message || 'Unable to release reservation.' });
  }
});

// The existing QRPh Edge Function calls this only after its verified payment
// webhook. It never creates checkout sessions or selects payment methods here.
router.post('/reservations/:reservationRef/payment-confirmed', async (req, res) => {
  if (!sharedBookingEnabled()) return flagOff(res);
  if (!verifyPaymentWebhook(req)) return res.status(401).json({ message: 'Invalid payment confirmation signature.' });
  try {
    const outcome = await confirmReservationPayment({
      reservationRef: req.params.reservationRef,
      paymentId: req.body?.paymentId,
      paymentEventId: req.body?.paymentEventId || null,
      amount: req.body?.amount,
      currency: req.body?.currency,
      paidAt: req.body?.paidAt || null
    });
    if (!outcome) return res.status(404).json({ message: 'Reservation not found.' });
    const status = outcome.status === 'PAYMENT_RECEIVED_LATE' ? 202 : 200;
    res.status(status).json({
      reservationRef: outcome.reservationRef,
      status: String(outcome.status).toLowerCase(),
      idempotent: Boolean(outcome.idempotent),
      refundReviewRequired: Boolean(outcome.refundReviewRequired)
    });
  } catch (error) {
    res.status(error.statusCode || 503).json({ message: error.message || 'Unable to confirm payment.' });
  }
});

module.exports = router;

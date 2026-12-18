const prisma = require('../utils/prisma');

const isReceptionBooking = (req) => ['consult', 'consultation', 'onsite', 'onsite_consult', 'doctor_consult'].includes(String(req.body?.routeType || '').trim().toLowerCase());

async function receptionBookingGuard(req, res, next) {
  if (!isReceptionBooking(req)) return next();
  const actor = `${req.auth.role}:${String(req.auth.email || req.auth.id || '').trim().toLowerCase()}`;
  try {
    // One atomic counter per staff account, shared by all server instances.
    // Idempotent replays return before this middleware and consume no new attempt.
    const rows = await prisma.$queryRaw`
      INSERT INTO public.reception_booking_limits(actor_key, window_start, attempts)
      VALUES (${actor}, clock_timestamp(), 1)
      ON CONFLICT (actor_key) DO UPDATE SET
        attempts = CASE WHEN reception_booking_limits.window_start <= clock_timestamp() - interval '60 seconds'
          THEN 1 ELSE reception_booking_limits.attempts + 1 END,
        window_start = CASE WHEN reception_booking_limits.window_start <= clock_timestamp() - interval '60 seconds'
          THEN clock_timestamp() ELSE reception_booking_limits.window_start END
      RETURNING attempts, greatest(1, ceil(extract(epoch FROM (window_start + interval '60 seconds' - clock_timestamp()))))::int AS retry
    `;
    if (Number(rows[0]?.attempts) > 10) {
      res.set('Retry-After', String(rows[0].retry));
      return res.status(429).json({ message: 'Too many booking submissions. Please wait a minute before submitting another appointment.' });
    }
    next();
  } catch (error) {
    console.error('[Reception booking] Rate guard unavailable:', error?.code);
    return res.status(503).json({ message: 'Booking protection is temporarily unavailable. Please retry shortly.' });
  }
}

module.exports = { isReceptionBooking, receptionBookingGuard };

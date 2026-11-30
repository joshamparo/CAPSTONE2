const router = require('express').Router();
const { createClient } = require('@supabase/supabase-js');
const prisma = require('../utils/prisma');
const { createRateLimiter } = require('../utils/rateLimit');

const profileRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, key: (req) => req.ip || 'unknown' });

// This small bridge is intentionally unavailable outside Railway's staging
// environment. Supabase Auth remains the authority for passwords, email OTPs,
// and access tokens; this router only provisions/returns the clinical profile.
function enabled(env = process.env) {
  return String(env.RAILWAY_ENVIRONMENT_NAME || '').trim().toLowerCase() === 'staging'
    && String(env.STAGING_PATIENT_AUTH_ENABLED || '').trim().toLowerCase() === 'true';
}

function getBearerToken(req) {
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

let cachedAdmin = null;
function getSupabaseAdmin(env = process.env) {
  const url = String(env.SUPABASE_URL || '').trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  if (!cachedAdmin || cachedAdmin.url !== url || cachedAdmin.key !== key) {
    cachedAdmin = {
      url,
      key,
      client: createClient(url, key, {
        auth: { autoRefreshToken: false, persistSession: false }
      })
    };
  }
  return cachedAdmin.client;
}

async function verifiedPatientUser(req, res) {
  if (!enabled()) {
    res.status(404).json({ message: 'Not found.' });
    return null;
  }
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    res.status(503).json({ message: 'Staging patient authentication is not configured.' });
    return null;
  }
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ message: 'A verified Supabase session is required.' });
    return null;
  }
  const { data, error } = await supabase.auth.getUser(token);
  const user = data?.user;
  if (error || !user?.id || !user.email || !user.email_confirmed_at || user.is_anonymous) {
    res.status(401).json({ message: 'Sign in and verify your email before continuing.' });
    return null;
  }
  return { user, email: String(user.email).trim().toLowerCase() };
}

async function matchingPatient(email) {
  const rows = await prisma.patients.findMany({
    where: { email: { equals: email, mode: 'insensitive' } },
    select: { id: true, email: true, first_name: true, last_name: true },
    take: 2
  });
  if (rows.length > 1) throw Object.assign(new Error('Multiple patient profiles match this verified email.'), { statusCode: 409 });
  return rows[0] || null;
}

function sendError(res, error) {
  const status = [400, 401, 403, 404, 409, 503].includes(error?.statusCode) ? error.statusCode : 500;
  if (status === 500) console.error('[Staging patient auth] Request failed:', error?.message || error);
  return res.status(status).json({ message: status === 500 ? 'Unable to process the patient profile right now.' : error.message });
}

// POST /api/patient-auth/profile
// Call only after Supabase Auth has returned a verified user session. The
// email and identity come from Auth's getUser(token), never from the payload.
router.post('/profile', profileRateLimit, async (req, res) => {
  try {
    const verified = await verifiedPatientUser(req, res);
    if (!verified) return;
    const firstName = String(req.body?.firstName || '').trim();
    const lastName = String(req.body?.lastName || '').trim();
    if (!firstName || !lastName || firstName.length > 80 || lastName.length > 80) {
      return res.status(400).json({ message: 'firstName and lastName are required (maximum 80 characters each).' });
    }

    const email = verified.email;
    const [existingPatient, existingAccount, existingStaff, existingNurse, existingDoctor] = await Promise.all([
      matchingPatient(email),
      prisma.accounts.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, roles: true } }),
      prisma.staff.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }),
      prisma.nurses.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } }),
      prisma.doctors.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true } })
    ]);
    const accountRole = String(existingAccount?.roles || '').trim().toLowerCase();
    const conflictsWithNonPatientAccount = existingAccount && accountRole !== 'patient';
    if (conflictsWithNonPatientAccount || existingStaff || existingNurse || existingDoctor) {
      return res.status(409).json({ message: 'A patient profile cannot be created for this email. Contact the clinic if this is your account.' });
    }

    const patient = existingPatient
      ? await prisma.patients.update({
        where: { id: existingPatient.id },
        data: { first_name: firstName, last_name: lastName },
        select: { id: true, email: true, first_name: true, last_name: true }
      })
      : await prisma.patients.create({
        data: {
          id: verified.user.id,
          email,
          first_name: firstName,
          last_name: lastName
        },
        select: { id: true, email: true, first_name: true, last_name: true }
      });
    return res.status(existingPatient ? 200 : 201).json({
      success: true,
      created: !existingPatient,
      user: {
        id: patient.id,
        patientId: patient.id,
        email: patient.email,
        role: 'patient',
        firstName: patient.first_name,
        lastName: patient.last_name
      }
    });
  } catch (error) {
    return sendError(res, error);
  }
});

// GET /api/patient-auth/session
// Confirms the app's current Supabase session with Auth and returns a
// server-derived role/profile for the mobile app.
router.get('/session', async (req, res) => {
  try {
    const verified = await verifiedPatientUser(req, res);
    if (!verified) return;
    const patient = await matchingPatient(verified.email);
    if (!patient) return res.status(409).json({ message: 'Patient profile is not set up yet.' });
    return res.json({
      user: {
        id: patient.id,
        patientId: patient.id,
        email: patient.email,
        role: 'patient',
        firstName: patient.first_name,
        lastName: patient.last_name
      }
    });
  } catch (error) {
    return sendError(res, error);
  }
});

module.exports = router;

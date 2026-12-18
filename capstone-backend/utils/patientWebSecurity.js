const crypto = require('crypto');
const prisma = require('./prisma');
const { sendEmail } = require('./mailer');
const { otpEmail } = require('./emailTemplates');
const { sendError } = require('./httpErrors');

const LOCAL = ['development', 'test'].includes(process.env.NODE_ENV);
const COOKIE = LOCAL ? 'patient_web' : '__Host-patient_web';
const COOKIE_OPTIONS = { httpOnly: true, secure: !LOCAL, sameSite: 'strict', path: '/' };
const SESSION_MS = 2 * 60 * 60 * 1000;
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const failure = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const digest = (id, code) => {
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('Patient OTP signing secret is not configured');
  return crypto.createHmac('sha256', secret).update(`patient-web:${id}:${code}`).digest('hex');
};
const cookieToken = req => {
  const value = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(value || '') ? value : null;
};

// Restrict credentialed portal requests to the actual web origins, never an
// arbitrary Vercel preview. Bearer authentication remains mandatory as well.
function webOrigin(req, res, next) {
  res.set('Cache-Control', 'no-store');
  const allowed = new Set(['https://pascualinga.com', 'https://www.pascualinga.com']);
  if (LOCAL) {
    allowed.add('http://localhost:3000'); allowed.add('http://localhost:5173');
  }
  if (req.headers.origin && !allowed.has(req.headers.origin)) return res.status(403).json({ message: 'Use the Pascualinga website to access the patient portal.' });
  if (req.method !== 'GET' && !allowed.has(req.headers.origin)) return res.status(403).json({ message: 'This request must come from the Pascualinga website.' });
  next();
}

function requireAppSession(req, res, next) {
  if (!uuid(req.auth?.authUserId) || !uuid(req.auth?.authSessionId)) return res.status(401).json({ message: 'Please sign in with your patient app account again.' });
  next();
}

async function requireVerifiedWebSession(req, res, next) {
  try {
    const token = cookieToken(req);
    const rows = token && req.auth?.authSessionId ? await prisma.$queryRawUnsafe(
      `SELECT token_hash FROM public.patient_web_sessions WHERE token_hash=$1
       AND patient_id=$2::uuid AND auth_user_id=$3::uuid AND auth_session_id=$4::uuid
       AND email=$5 AND expires_at > now()`, hash(token), req.auth.id, req.auth.authUserId, req.auth.authSessionId, req.auth.email
    ) : [];
    if (!rows.length) return res.status(403).json({ code: 'PATIENT_OTP_REQUIRED', message: 'Please sign in and verify your email to access the patient portal.' });
    next();
  } catch (error) { sendError(res, error, 'Unable to verify your web session. Please try again.', 503); }
}

async function requestCode(req, res) {
  try {
    const { id, authUserId, authSessionId, email } = req.auth;
    const challengeId = crypto.randomUUID();
    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = digest(challengeId, code);
    const expiresAt = new Date(Date.now() + 60 * 1000);
    const resendAt = new Date(Date.now() + 60 * 1000);
    await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe('SELECT true AS locked FROM pg_advisory_xact_lock(hashtext($1))', `patient-web:${authUserId}`);
      const [old] = await tx.$queryRawUnsafe('SELECT * FROM public.patient_web_otp WHERE auth_user_id=$1::uuid FOR UPDATE', authUserId);
      const now = Date.now();
      if (old?.locked_until && new Date(old.locked_until).getTime() > now) throw failure('Too many incorrect codes. Please wait 15 minutes before trying again.', 429);
      if (old && new Date(old.resend_after).getTime() > now) throw failure('Please wait 60 seconds before requesting another code.', 429);
      const sameWindow = old && now - new Date(old.window_start).getTime() < 60 * 60 * 1000;
      if (sameWindow && old.sends >= 5) throw failure('You have requested too many codes. Please try again in an hour.', 429);
      // Resending cannot reset the failed-code counter during an active window.
      const attempts = old && !old.consumed_at && sameWindow && (!old.locked_until || new Date(old.locked_until).getTime() > now) ? old.attempts : 0;
      await tx.$executeRawUnsafe(`INSERT INTO public.patient_web_otp
        (auth_user_id, challenge_id, patient_id, auth_session_id, email, code_hash, expires_at, resend_after, attempts, sends, window_start)
        VALUES ($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (auth_user_id) DO UPDATE SET challenge_id=EXCLUDED.challenge_id,
        patient_id=EXCLUDED.patient_id, auth_session_id=EXCLUDED.auth_session_id, email=EXCLUDED.email,
        code_hash=EXCLUDED.code_hash, expires_at=EXCLUDED.expires_at, resend_after=EXCLUDED.resend_after,
        attempts=EXCLUDED.attempts, sends=EXCLUDED.sends, window_start=EXCLUDED.window_start,
        consumed_at=NULL, locked_until=NULL`, authUserId, challengeId, id, authSessionId, email,
        codeHash, expiresAt, resendAt, attempts, sameWindow ? old.sends + 1 : 1, sameWindow ? old.window_start : new Date());
    });
    try {
      const expiry = expiresAt.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }) + ' Philippine time';
      await sendEmail({ to: email, subject: 'Your Pascualinga patient sign-in code',
        text: `Your patient web sign-in code is ${code}. Valid for 1 minute. Never share this code.`,
        html: otpEmail({ otp: code, expiresAt: expiry }), templateId: process.env.EMAILJS_TEMPLATE_ID || 'template_x8k19wl',
        templateParams: { otp_code: code, otp: code, code, passcode: code, time: expiry, expiration_time: expiry, from_name: 'Pascualinga Hospital' } });
    } catch (_) {
      await prisma.$executeRawUnsafe('UPDATE public.patient_web_otp SET consumed_at=now() WHERE challenge_id=$1::uuid', challengeId);
      return res.status(503).json({ message: 'We could not send the verification email. Please wait one minute and try again.' });
    }
    const [name, domain] = email.split('@');
    res.json({ challengeId, maskedEmail: name.slice(0, 2) + '***@' + domain, expiresAt, resendAt });
  } catch (error) { sendError(res, error, 'Unable to send a verification code. Please try again.', 503); }
}

async function verifyCode(req, res) {
  try {
    const { challengeId, code } = req.body || {};
    if (!uuid(challengeId) || !/^\d{6}$/.test(String(code || ''))) return res.status(400).json({ message: 'Enter the 6-digit code from your email.' });
    const token = crypto.randomBytes(32).toString('hex');
    const { id, authUserId, authSessionId, email } = req.auth;
    const result = await prisma.$transaction(async tx => {
      const [row] = await tx.$queryRawUnsafe('SELECT * FROM public.patient_web_otp WHERE auth_user_id=$1::uuid FOR UPDATE', authUserId);
      if (!row || row.challenge_id !== challengeId || row.auth_session_id !== authSessionId || row.patient_id !== id || row.email !== email || row.consumed_at) return { status: 400, message: 'This code is no longer valid. Request a new code.' };
      if (row.attempts >= 5) return { status: 429, message: 'Too many incorrect codes. Please wait 15 minutes before requesting a new code.' };
      if (new Date(row.expires_at).getTime() <= Date.now()) return { status: 400, message: 'Your code has expired. Request a new code.' };
      const expected = Buffer.from(row.code_hash, 'hex'), actual = Buffer.from(digest(challengeId, String(code)), 'hex');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
        await tx.$executeRawUnsafe(`UPDATE public.patient_web_otp SET attempts=attempts+1,
          locked_until=CASE WHEN attempts+1 >= 5 THEN now()+interval '15 minutes' ELSE locked_until END WHERE auth_user_id=$1::uuid`, authUserId);
        return { status: row.attempts >= 4 ? 429 : 400, message: row.attempts >= 4 ? 'Too many incorrect codes. Please wait 15 minutes.' : 'Incorrect code. Please check your email and try again.' };
      }
      await tx.$executeRawUnsafe('UPDATE public.patient_web_otp SET consumed_at=now() WHERE auth_user_id=$1::uuid', authUserId);
      await tx.$executeRawUnsafe('DELETE FROM public.patient_web_sessions WHERE expires_at <= now() OR (auth_user_id=$1::uuid AND auth_session_id=$2::uuid)', authUserId, authSessionId);
      await tx.$executeRawUnsafe(`INSERT INTO public.patient_web_sessions (token_hash,patient_id,auth_user_id,auth_session_id,email,expires_at)
        VALUES ($1,$2::uuid,$3::uuid,$4::uuid,$5,$6)`, hash(token), id, authUserId, authSessionId, email, new Date(Date.now() + SESSION_MS));
      return { status: 200 };
    });
    if (result.status !== 200) return res.status(result.status).json({ message: result.message });
    res.cookie(COOKIE, token, { ...COOKIE_OPTIONS, maxAge: SESSION_MS });
    const sessionToken = req.legacyPatientSession ? require('./legacyPatientSession').complete(req.legacyPatientSession) : undefined;
    res.json({ verified: true, patientId: id, email, ...(sessionToken ? { sessionToken } : {}) });
  } catch (error) { sendError(res, error, 'Unable to verify your code. Please try again.', 503); }
}

async function logout(req, res) {
  try {
    const token = cookieToken(req);
    if (token) await prisma.$executeRawUnsafe('DELETE FROM public.patient_web_sessions WHERE token_hash=$1', hash(token));
    res.clearCookie(COOKIE, COOKIE_OPTIONS);
    res.json({ ok: true });
  } catch (error) { sendError(res, error, 'Unable to sign out securely. Please try again.', 503); }
}

module.exports = { webOrigin, requireAppSession, requireVerifiedWebSession, requestCode, verifyCode, logout };

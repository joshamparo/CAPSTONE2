const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('./prisma');
const { resolveOwnedPatient } = require('./patientOwnership');
const { sendError } = require('./httpErrors');

const secret = () => {
  const value = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) throw new Error('Patient session signing is unavailable');
  return value;
};
const sign = value => crypto.createHmac('sha256', secret()).update('legacy-patient-web:' + value).digest('base64url');
const fingerprint = account => sign(JSON.stringify([String(account.id), account.email, account.password, account.session_version]));
const active = account => account && account.is_active !== false && !account.archived_at
  && String(account.roles || '').trim().toLowerCase() === 'patient'
  && !['inactive', 'disabled', 'suspended', 'archived'].includes(String(account.status || '').toLowerCase());
function mint(payload, verified = false) {
  const now = Math.floor(Date.now() / 1000);
  const encoded = Buffer.from(JSON.stringify({ ...payload, role: 'patient', scope: 'patient-web', verified, iat: now,
    exp: now + (verified ? 7200 : 600) })).toString('base64url');
  return `lp.${encoded}.${sign(encoded)}`;
}
async function verify(token) {
  const [prefix, encoded, signature, extra] = String(token || '').split('.');
  if (prefix !== 'lp' || !encoded || !signature || extra) return null;
  const expected = Buffer.from(sign(encoded)), supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(encoded, 'base64url').toString()); } catch (_) { return null; }
  if (payload.scope !== 'patient-web' || payload.role !== 'patient' || !Number.isFinite(payload.exp)
    || payload.exp <= Date.now() / 1000 || !/^\d+$/.test(payload.accountId || '')) return null;
  const account = await prisma.accounts.findUnique({ where: { id: BigInt(payload.accountId) } });
  if (!active(account) || fingerprint(account) !== payload.fingerprint
    || String(account.email || '').trim().toLowerCase() !== payload.email) return null;
  return payload;
}
async function login(req, res) {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = req.body?.password;
    if (!email || email.length > 254 || typeof password !== 'string' || !password || password.length > 1024)
      return res.status(401).json({ message: 'Invalid email or password.' });
    const accounts = await prisma.accounts.findMany({ where: { email: { equals: email, mode: 'insensitive' } }, take: 2 });
    const account = accounts.length === 1 ? accounts[0] : null;
    const stored = String(account?.password || '');
    const matches = stored.startsWith('$2') ? await bcrypt.compare(password, stored) :
      Boolean(stored) && crypto.timingSafeEqual(crypto.createHash('sha256').update(password).digest(), crypto.createHash('sha256').update(stored).digest());
    if (!active(account) || !matches) return res.status(401).json({ message: 'Invalid email or password.' });
    const patient = await resolveOwnedPatient(prisma, { role: 'patient', email });
    const identity = crypto.createHash('sha256').update(`legacy-patient:${account.id}`).digest('hex');
    const authUserId = `${identity.slice(0,8)}-${identity.slice(8,12)}-5${identity.slice(13,16)}-a${identity.slice(17,20)}-${identity.slice(20,32)}`;
    const sessionToken = mint({ sub: patient.id, email, accountId: String(account.id), fingerprint: fingerprint(account),
      authUserId, authSessionId: crypto.randomUUID(), sv: account.session_version });
    res.json({ sessionToken, authUserId, authProvider: 'legacy-patient' });
  } catch (error) { sendError(res, error, 'Unable to sign in right now. Please try again.', 503); }
}

module.exports = { login, verify, complete: payload => mint(payload, true) };

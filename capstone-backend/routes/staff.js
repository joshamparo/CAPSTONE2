const registrationCatalog = require('../utils/staffRegistrationCatalog');
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { nonAdminProfileFieldError } = require('../utils/profileUpdateAccess');
const crypto = require('crypto');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const { Prisma } = require('@prisma/client');
const prisma = require('../utils/prisma');
const { recordActivity } = require('../utils/activityAudit');

const requireRole = require('../middleware/requireRole');
const { normalizeEmail, normalizeRole } = require('../utils/normalize');
const { createSessionToken } = require('../utils/sessionToken');
const { createPasswordResetToken, hashResetToken, resetTokenIsValid } = require('../utils/passwordReset');
const { createRateLimiter } = require('../utils/rateLimit');
const { sendError } = require('../utils/httpErrors');
const { sendRecoveryEmail } = require('../utils/recoveryMailer');
const { sendStaffInvitationEmail } = require('../utils/staffInvitationMailer');
const { selectCanonicalAccount } = require('../utils/accountMatch');
const { sendEmail } = require('../utils/mailer');
const { otpEmail } = require('../utils/emailTemplates');
const { adminDeactivationBlock } = require('../utils/adminAccountSafety');
const { normalizeNurseDepartment } = require('../middleware/requireNurseDepartment');
const { isValidResetPassword } = require('../utils/passwordPolicy');

const publicWebOrigin = () => String(process.env.PUBLIC_WEB_ORIGIN || 'https://pascualinga.com').replace(/\/+$/, '');

function safeAccountResponse(record) {
    const result = JSON.parse(JSON.stringify(record, (key, value) => typeof value === 'bigint' ? value.toString() : value));
    result.activationStatus = result.must_change_password ? 'pending' : 'active';
    result.invitationExpiresAt = result.must_change_password && result.reset_password_expires
        ? result.reset_password_expires
        : null;
    delete result.password;
    delete result.reset_password_token;
    delete result.reset_password_expires;
    delete result.session_version;
    return result;
}

function accountPhoneForResponse(value) {
    const digits = String(value ?? '').replace(/\D/g, '');
    if (digits.length === 10 && digits.startsWith('9')) return `0${digits}`;
    if (digits.length === 12 && digits.startsWith('639')) return `+${digits}`;
    return digits;
}

async function deliverStaffInvitation({ name, email, rawToken }) {
    try {
        await sendStaffInvitationEmail({
            email,
            name,
            setupLink: `${publicWebOrigin()}/reset-password?token=${encodeURIComponent(rawToken)}`
        });
        return { invitationSent: true, invitationMessage: 'Secure account setup email sent.' };
    } catch (error) {
        console.error('[Staff invitation] Delivery failed:', error?.message || error);
        return { invitationSent: false, invitationMessage: 'Account created, but the setup email could not be delivered. Check email configuration, then resend the invitation.' };
    }
}

function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '').trim());
}

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});

let supabaseAdmin = null;
let storageReady = false;

function getSupabaseAdmin() {
    if (supabaseAdmin) return supabaseAdmin;
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) return null;
    supabaseAdmin = createClient(url, key, { auth: { persistSession: false } });
    return supabaseAdmin;
}

async function ensurePresenceSchema() {
    const tables = ['staff', 'nurses', 'doctors', 'accounts'];
    for (const t of tables) {
        try {
            await prisma.$executeRawUnsafe(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS status text;`);
        } catch (_) {}
        try {
            await prisma.$executeRawUnsafe(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS last_active timestamptz;`);
        } catch (_) {}
        try {
            await prisma.$executeRawUnsafe(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS avatar_url text;`);
        } catch (_) {}
        // Some environments don't have these timestamps; keep it backward compatible.
        try {
            await prisma.$executeRawUnsafe(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();`);
        } catch (_) {}
        try {
            await prisma.$executeRawUnsafe(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();`);
        } catch (_) {}
        try {
            await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS ${t}_presence_idx ON ${t}(status, last_active);`);
        } catch (_) {}
        if (String(process.env.ENABLE_REALTIME_PUBLICATION || '').trim().toLowerCase() === 'true') {
            try {
                await prisma.$executeRawUnsafe(`ALTER PUBLICATION supabase_realtime ADD TABLE ${t};`);
            } catch (_) {}
        }
    }
}

let inventoryTimestampSchemaPromise = null;
function ensureInventoryTimestampSchemaOnce() {
    if (!inventoryTimestampSchemaPromise) {
        inventoryTimestampSchemaPromise = (async () => {
            await prisma.$executeRawUnsafe(`ALTER TABLE public.medicines ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();`).catch(() => {});
            await prisma.$executeRawUnsafe(`ALTER TABLE public.medicines ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();`).catch(() => {});
            await prisma.$executeRawUnsafe(`ALTER TABLE public.supplies ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();`).catch(() => {});
            await prisma.$executeRawUnsafe(`ALTER TABLE public.supplies ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();`).catch(() => {});
        })().catch((err) => {
            inventoryTimestampSchemaPromise = null;
            throw err;
        });
    }
    return inventoryTimestampSchemaPromise;
}

let presenceSchemaPromise = null;
function ensurePresenceSchemaOnce() {
    if (!presenceSchemaPromise) presenceSchemaPromise = ensurePresenceSchema();
    return presenceSchemaPromise;
}

async function ensureAccountsDoctorLinkSchema() {
    try {
        await prisma.$executeRawUnsafe(`ALTER TABLE accounts ADD COLUMN IF NOT EXISTS linked_doctor_id uuid;`);
    } catch (_) {}
    try {
        await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS accounts_linked_doctor_idx ON accounts(linked_doctor_id);`);
    } catch (_) {}
}

let staffActivationSchemaPromise = null;
function ensureStaffActivationSchemaOnce() {
    if (!staffActivationSchemaPromise) {
        staffActivationSchemaPromise = (async () => {
            await prisma.$executeRawUnsafe(`ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;`);
            await prisma.$executeRawUnsafe(`ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS reset_password_token TEXT;`);
            await prisma.$executeRawUnsafe(`ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS reset_password_expires TIMESTAMPTZ;`);
            await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS accounts_reset_password_token_idx ON public.accounts(reset_password_token);`);
            for (const table of ['staff', 'nurses', 'doctors', 'accounts']) {
                await prisma.$executeRawUnsafe(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;`);
                await prisma.$executeRawUnsafe(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;`);
                await prisma.$executeRawUnsafe(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS archived_by TEXT;`);
                await prisma.$executeRawUnsafe(`ALTER TABLE public.${table} ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;`);
            }
        })().catch((error) => {
            staffActivationSchemaPromise = null;
            throw error;
        });
    }
    return staffActivationSchemaPromise;
}

async function ensureUserSettingsSchema() {
    try {
        await prisma.$executeRawUnsafe(`
            CREATE TABLE IF NOT EXISTS user_settings (
                id BIGSERIAL PRIMARY KEY,
                user_email TEXT NOT NULL,
                user_role TEXT NOT NULL,
                prefs JSONB NOT NULL DEFAULT '{}'::jsonb,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                UNIQUE (user_email, user_role)
            );
        `);
        await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS user_settings_user_idx ON user_settings(user_email, user_role);`);
    } catch (_) {}
}

async function ensureStorage() {
    if (storageReady) return;
    const sb = getSupabaseAdmin();
    if (!sb) return;

    const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'avatars';
    const existing = await sb.storage.listBuckets().catch(() => null);
    const hasBucket = Array.isArray(existing?.data) && existing.data.some((b) => b.name === bucket);
    if (!hasBucket) {
        await sb.storage.createBucket(bucket, { public: true }).catch(() => {});
    }
    storageReady = true;
}

ensureStorage().catch(() => {});

const STAFF_ACCOUNT_TYPES = [
    'admin',
    'staff',
    'patient',
    'nurse',
    'doctor',
    'pharmacist',
    'cashier',
    'doctor_secretary',
    'medtech',
    'radiographer',
    'ecg_operator',
    'physical_therapist'
];

let staffAccountTypeConstraintEnsured = false;
let staffAccountTypeConstraintPromise = null;

async function ensureStaffAccountTypeConstraint() {
    if (staffAccountTypeConstraintEnsured) return;
    if (staffAccountTypeConstraintPromise) return staffAccountTypeConstraintPromise;

    staffAccountTypeConstraintPromise = (async () => {
        try {
            const allowed = STAFF_ACCOUNT_TYPES.map((v) => `'${v}'`).join(', ');
            await prisma.$executeRawUnsafe(`ALTER TABLE public.staff DROP CONSTRAINT IF EXISTS staff_account_type_check;`);
            await prisma.$executeRawUnsafe(`ALTER TABLE public.staff ADD CONSTRAINT staff_account_type_check CHECK (account_type IS NULL OR account_type IN (${allowed}));`);
        } catch (_) {
        } finally {
            staffAccountTypeConstraintEnsured = true;
        }
    })();

    return staffAccountTypeConstraintPromise;
}

async function setPresenceOnline(modelType, id) {
    const t = modelType === 'nurses' ? 'nurses' : modelType === 'doctors' ? 'doctors' : modelType === 'accounts' ? 'accounts' : 'staff';
    try {
        if (t === 'accounts') {
            await prisma.$executeRawUnsafe(`UPDATE ${t} SET status = 'Online', last_active = now() WHERE id = $1`, Number(id));
        } else {
            await prisma.$executeRawUnsafe(`UPDATE ${t} SET status = 'Online', last_active = now() WHERE id = $1::uuid`, id);
        }
    } catch (_) {
        // Backward compatibility: some tables may not have last_active yet.
        if (t === 'accounts') {
            await prisma.$executeRawUnsafe(`UPDATE ${t} SET status = 'Online' WHERE id = $1`, Number(id)).catch(() => {});
        } else {
            await prisma.$executeRawUnsafe(`UPDATE ${t} SET status = 'Online' WHERE id = $1::uuid`, id).catch(() => {});
        }
    }
}

async function setPresenceOffline(modelType, id) {
    const t = modelType === 'nurses' ? 'nurses' : modelType === 'doctors' ? 'doctors' : modelType === 'accounts' ? 'accounts' : 'staff';
    if (t === 'accounts') {
        await prisma.$executeRawUnsafe(`UPDATE ${t} SET status = 'Offline' WHERE id = $1`, Number(id)).catch(() => {});
    } else {
        await prisma.$executeRawUnsafe(`UPDATE ${t} SET status = 'Offline' WHERE id = $1::uuid`, id).catch(() => {});
    }
}

async function getAvatarUrl(modelType, id) {
    const t = modelType === 'nurses' ? 'nurses' : modelType === 'doctors' ? 'doctors' : modelType === 'accounts' ? 'accounts' : 'staff';
    let rows;
    if (t === 'accounts') {
        rows = await prisma.$queryRawUnsafe(`SELECT avatar_url FROM ${t} WHERE id = $1 LIMIT 1`, Number(id)).catch(() => null);
    } else {
        rows = await prisma.$queryRawUnsafe(`SELECT avatar_url FROM ${t} WHERE id = $1::uuid LIMIT 1`, id).catch(() => null);
    }
    const row = Array.isArray(rows) ? rows[0] : null;
    return row?.avatar_url || null;
}

// Helper to find document across collections
async function findUserById(id) {
    try {
        // These collections are independent, so resolve them concurrently instead
        // of making every account action wait for up to four database round trips.
        const [staff, nurse, doctor, account] = await Promise.all([
            prisma.staff.findUnique({ where: { id } }).catch(() => null),
            prisma.nurses.findUnique({ where: { id } }).catch(() => null),
            prisma.doctors.findUnique({ where: { id } }).catch(() => null),
            !isNaN(Number(id))
                ? prisma.accounts.findUnique({ where: { id: Number(id) } }).catch(() => null)
                : Promise.resolve(null)
        ]);
        if (staff) return { user: staff, model: 'staff' };
        if (nurse) return { user: nurse, model: 'nurses' };
        if (doctor) return { user: doctor, model: 'doctors' };
        if (account) return { user: account, model: 'accounts' };
        return null;
    } catch (e) {
        return null;
    }
}

async function findUserByEmail(email) {
    if (!email) return null;
    const normalized = normalizeEmail(email);
    if (!normalized) return null;

    let user = await prisma.staff.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' } } }).catch(() => null);
    if (user) return { user, model: 'staff' };

    user = await prisma.nurses.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' } } }).catch(() => null);
    if (user) return { user, model: 'nurses' };

    user = await prisma.doctors.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' } } }).catch(() => null);
    if (user) return { user, model: 'doctors' };

    user = await prisma.accounts.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' } } }).catch(() => null);
    if (user) return { user, model: 'accounts' };

    return null;
}

async function findAllUsersByEmail(email) {
    const normalized = normalizeEmail(email);
    if (!normalized) return [];
    const [staff, nurse, doctor, account] = await Promise.all([
        prisma.staff.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' }, is_active: true } }).catch(() => null),
        prisma.nurses.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' }, is_active: true } }).catch(() => null),
        prisma.doctors.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' }, is_active: true } }).catch(() => null),
        prisma.accounts.findFirst({ where: { email: { equals: normalized, mode: 'insensitive' }, is_active: true } }).catch(() => null)
    ]);
    return [
        staff ? { user: staff, model: 'staff' } : null,
        nurse ? { user: nurse, model: 'nurses' } : null,
        doctor ? { user: doctor, model: 'doctors' } : null,
        account ? { user: account, model: 'accounts' } : null
    ].filter(Boolean);
}

const emailRateKey = (req) => normalizeEmail(req.body?.email || '');
const tokenRateKey = (req) => hashResetToken(req.body?.token || '').slice(0, 16);
const loginRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 8, key: emailRateKey });
const otpVerifyRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20, key: (req) => String(req.body?.challengeId || req.ip || '') });
const otpResendRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 6, key: (req) => String(req.body?.challengeId || req.ip || '') });
const recoveryCooldownLimit = createRateLimiter({ windowMs: 60 * 1000, max: 1, key: emailRateKey });
const recoveryRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 4, key: emailRateKey });
const tokenVerifyRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, key: tokenRateKey });
const passwordResetRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 8, key: tokenRateKey });
const invitationRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 4, key: emailRateKey });
const reactivationRateLimit = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 6,
    key: (req) => `${normalizeEmail(req.auth?.email || '') || req.ip || 'admin'}:${String(req.params?.id || '')}`
});
const permanentDeleteRateLimit = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 4,
    key: (req) => `${normalizeEmail(req.auth?.email || '') || req.ip || 'admin'}:${String(req.params?.id || '')}`
});

function inferRequester(req) {
    const role = normalizeRole(req.headers['x-user-role'] || '');
    const email = normalizeEmail(req.headers['x-user-email'] || '');
    // Display identity is resolved from the signed email, never from a client header.
    const explicitName = '';
    const patientId = String(req.headers['x-patient-id'] || '').trim();
    return { role, email, explicitName, patientId };
}

function inferDisplayNameFromUser(found, emailFallback) {
    const u = found?.user || {};
    const model = found?.model || '';

    if (model === 'accounts') {
        const n = String(u.name || '').trim();
        if (n) return n;
    }

    const first = String(u.first_name || u.firstName || '').trim();
    const last = String(u.last_name || u.lastName || '').trim();
    const full = `${first} ${last}`.trim();
    if (full) return full;

    const email = String(u.email || emailFallback || '').trim();
    if (email) return email.split('@')[0];
    return 'User';
}

let loginOtpSchemaPromise = null;
function ensureLoginOtpSchema() {
    if (!loginOtpSchemaPromise) {
        loginOtpSchemaPromise = (async () => {
            await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS public.login_otp_challenges (
                id UUID PRIMARY KEY,
                user_id TEXT NOT NULL,
                user_model TEXT NOT NULL,
                email TEXT NOT NULL,
                role TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                expires_at TIMESTAMPTZ NOT NULL,
                resend_after TIMESTAMPTZ NOT NULL,
                consumed_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ NOT NULL DEFAULT now()
            )`);
            await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS login_otp_challenges_lookup_idx
                ON public.login_otp_challenges (id, consumed_at, expires_at)`);
        })().catch((error) => {
            loginOtpSchemaPromise = null;
            throw error;
        });
    }
    return loginOtpSchemaPromise;
}

function otpHash(challengeId, otp) {
    const secret = String(process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.DATABASE_URL || '').trim();
    if (!secret) throw new Error('SESSION_SECRET is not configured.');
    return crypto.createHmac('sha256', secret).update(`${challengeId}:${otp}`).digest('hex');
}

function secureOtp() {
    return String(crypto.randomInt(100000, 1000000));
}

async function deliverLoginOtp(email, otp, expiresAt) {
    const expiry = expiresAt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    return sendEmail({
        to: email,
        subject: 'Your Pascualinga verification code',
        text: `Your Pascualinga verification code is ${otp}. It expires at ${expiry}. Do not share this code.`,
        html: otpEmail({ otp, expiresAt: expiry }),
        templateId: process.env.EMAILJS_TEMPLATE_ID || 'template_x8k19wl',
        templateParams: { otp_code: otp, otp, code: otp, passcode: otp, time: expiry, expiration_time: expiry, from_name: 'Pascualinga Hospital' }
    });
}

async function findUserByModelAndId(model, id) {
    if (model === 'accounts') return prisma.accounts.findUnique({ where: { id: Number(id) } });
    if (!['staff', 'nurses', 'doctors'].includes(model) || !isUuid(id)) return null;
    return prisma[model].findUnique({ where: { id } });
}

async function authenticatedUserResponse(user, modelType) {
    const { password: _password, reset_password_token: _resetToken, reset_password_expires: _resetExpiry, ...userData } = user;
    // findUserByModelAndId already returns these columns. Reading them again
    // added one or two cross-service database round trips to every login.
    const avatarUrl = user.avatar_url || null;
    const role = String(user.account_type || user.roles || (modelType === 'doctors' ? 'doctor' : modelType === 'nurses' ? 'nurse' : 'staff')).trim().toLowerCase();
    const sessionToken = createSessionToken({ id: user.id, email: user.email, role, sessionVersion: user.session_version });
    if (modelType !== 'accounts') return { ...userData, avatarUrl, sessionToken };
    const linkedDoctorId = user.linked_doctor_id ? String(user.linked_doctor_id) : null;
    const firstName = user.name || '';
    return { id: String(user.id), email: user.email, name: user.name, firstName, first_name: firstName, last_name: '', roles: user.roles,
        account_type: user.roles || 'staff', linkedDoctorId, linked_doctor_id: linkedDoctorId, avatarUrl, sessionToken };
}

// LOGIN Route
router.post('/login', loginRateLimit, async (req, res) => {
    try {
        let { email, password } = req.body;
        
        // Trim inputs
        if (email) email = normalizeEmail(email);
        if (password) password = password.trim();
        if (!email || !password) return res.status(400).json({ message: 'Invalid email or password.' });

        // Note: Supabase handles auth natively. If you use Supabase Auth, you don't need this.
        // But assuming we stick to the custom implementation for now using the new tables.
        
        const matches = await findAllUsersByEmail(email);
        const accountMatch = selectCanonicalAccount(matches);
        if (accountMatch.conflicting) console.error(`[Auth] Conflicting account roles detected across ${matches.map((match) => match.model).join(', ')}`);
        const selected = accountMatch.selected;
        const user = selected?.user || null;
        const modelType = selected?.model || null;
        
        // Patient credentials must be verified by the app's Supabase Auth,
        // never by a legacy patient row in the staff/account tables. The generic
        // credential response makes the web client use its patient auth flow.
        if (!user || normalizeRole(user.account_type || user.roles || '') === 'patient') {
            return res.status(400).json({ message: 'Invalid email or password.' });
        }
        if (user.is_active === false) {
            return res.status(403).json({ message: 'This account has been deactivated. Contact an administrator.' });
        }

        let isMatch = false;
        const storedPassword = user.password;
        const looksBcrypt = typeof storedPassword === 'string' && storedPassword.startsWith('$2');

        if (modelType === 'accounts') {
            if (looksBcrypt) {
                isMatch = await bcrypt.compare(password, storedPassword);
            } else {
                isMatch = password === storedPassword;
                if (isMatch) {
                    const salt = await bcrypt.genSalt(10);
                    const hashedPassword = await bcrypt.hash(password, salt);
                    prisma.accounts.update({
                        where: { id: user.id },
                        data: { password: hashedPassword }
                    }).catch(() => {});
                }
            }
        } else {
            isMatch = looksBcrypt ? await bcrypt.compare(password, storedPassword) : password === storedPassword;
            if (isMatch && !looksBcrypt) {
                const hashedPassword = await bcrypt.hash(password, 10);
                await prisma[modelType].update({
                    where: { id: user.id },
                    data: { password: hashedPassword }
                });
            }
        }

        if (!isMatch) {
            return res.status(400).json({ message: 'Invalid email or password.' });
        }

        const challengeId = crypto.randomUUID();
        const otp = secureOtp();
        const expiresAt = new Date(Date.now() + 60 * 1000);
        const resendAfter = new Date();
        const role = String(user.account_type || user.roles || (modelType === 'doctors' ? 'doctor' : modelType === 'nurses' ? 'nurse' : 'staff')).trim().toLowerCase();
        await prisma.$executeRawUnsafe(
            `UPDATE public.login_otp_challenges SET consumed_at = now() WHERE email = $1 AND consumed_at IS NULL`,
            email
        );
        await prisma.$executeRawUnsafe(
            `INSERT INTO public.login_otp_challenges
                (id, user_id, user_model, email, role, otp_hash, expires_at, resend_after)
             VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8)`,
            challengeId, String(user.id), modelType, email, role, otpHash(challengeId, otp), expiresAt, resendAfter
        );
        try {
            await deliverLoginOtp(email, otp, expiresAt);
        } catch (mailError) {
            await prisma.$executeRawUnsafe(`DELETE FROM public.login_otp_challenges WHERE id = $1::uuid`, challengeId).catch(() => {});
            console.error('[OTP] Delivery failed:', mailError?.message || mailError);
            return res.status(502).json({ message: 'Unable to send the verification code right now. Please try again.' });
        }
        return res.json({ otpRequired: true, challengeId, email, role, expiresInSeconds: 60, resendAfterSeconds: 0 });
        
    } catch (err) {
        res.status(500).json({ message: "Server Error" });
    }
});

// LOGOUT Route
router.post('/logout', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        // Never trust a caller-supplied account ID or role for session revocation.
        // requireRole has already verified both values from the signed token.
        const id = req.auth?.id;
        const accountType = req.auth?.role;
        if (!id || !accountType) return res.status(401).json({ message: 'Authentication required. Please sign in again.' });
        
        let modelType;
        const normalized = String(accountType).toLowerCase();
        if (normalized === 'nurse') modelType = 'nurses';
        else if (normalized === 'doctor') modelType = 'doctors';
        else if (normalized === 'admin' || normalized === 'cashier' || normalized === 'doctor_secretary') modelType = 'accounts';
        else modelType = 'staff';

        await prisma.$transaction(async tx => {
            const where = modelType === 'accounts' ? {id: Number(id)} : {id};
            await tx[modelType].update({
                where,
                data: {session_version: {increment: 1}, ...(modelType === 'accounts' ? {} : {status: 'Offline'})}
            });
            await recordActivity(tx,req.auth,{action:'Logout',target:'System',details:'User logged out.'});
        });
        try {
            await setPresenceOffline(modelType, id);
        } catch (_) {}

        res.json({ message: "Logged out successfully" });
    } catch (err) {
        sendError(res, err, 'Unable to sign in.');
    }
});

// HEARTBEAT Route
router.post('/heartbeat', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const { id, email, accountType } = req.body;
        if (!id && !email) return res.status(400).json({ message: "Missing parameters" });

        let modelType = null;
        const normalized = String(accountType || '').toLowerCase();
        if (normalized === 'nurse') modelType = 'nurses';
        else if (normalized === 'doctor') modelType = 'doctors';
        else if (normalized === 'admin') modelType = 'accounts';
        else if (normalized) modelType = 'staff';

        let targetId = id;
        if (!targetId && email) {
            const e = normalizeEmail(email);
            let found = null;
            if (modelType === 'accounts') {
                const u = await prisma.accounts.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }).catch(() => null);
                if (u) found = { user: u, model: 'accounts' };
            } else if (modelType) {
                const u = await prisma[modelType].findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }).catch(() => null);
                if (u) found = { user: u, model: modelType };
            }
            if (!found) found = await findUserByEmail(e);
            if (found?.user?.id) {
                targetId = found.user.id;
                modelType = found.model;
            }
        }

        if (targetId && !modelType) {
            const found = await findUserById(targetId);
            if (found?.user?.id) {
                targetId = found.user.id;
                modelType = found.model;
            }
        }
        if (!targetId || !modelType) return res.status(404).json({ message: "User not found" });

        await setPresenceOnline(modelType, targetId);
        res.json({ message: "Heartbeat received" });
    } catch (err) {
        sendError(res, err, 'Unable to verify sign-in.');
    }
});

router.get('/by-email', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const email = normalizeEmail(req.query.email || '');
        if (!email) return res.status(400).json({ message: 'email is required' });
        const requesterRole = normalizeRole(req.auth?.role || '');
        const requesterEmail = normalizeEmail(req.auth?.email || '');
        if (requesterRole !== 'admin' && requesterEmail !== email) {
            return res.status(403).json({ message: 'You can only view your own staff profile.' });
        }

        let user = await prisma.staff.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
        let modelType = 'staff';
        if (!user) {
            user = await prisma.nurses.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            modelType = 'nurses';
        }
        if (!user) {
            user = await prisma.doctors.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            modelType = 'doctors';
        }
        if (!user) {
            user = await prisma.accounts.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            modelType = 'accounts';
        }
        if (!user) return res.status(404).json({ message: 'User not found' });

        const userData = safeAccountResponse(user);
        const avatarUrl = await getAvatarUrl(modelType, user.id).catch(() => null);
        await ensureUserSettingsSchema();
        const preferenceRows = await prisma.$queryRawUnsafe(
            `SELECT prefs FROM public.user_settings WHERE lower(user_email) = lower($1) AND user_role = $2 LIMIT 1`,
            email,
            normalizeRole(user.account_type || user.roles || modelType)
        ).catch(() => []);
        const prefs = preferenceRows?.[0]?.prefs && typeof preferenceRows[0].prefs === 'object' ? preferenceRows[0].prefs : {};
        res.json({
            ...userData,
            id: user.id ? user.id.toString() : undefined,
            avatarUrl,
            department: user.department || prefs.profileDepartment || '',
            phone: user.phone || accountPhoneForResponse(user.contact_number),
            account_type: user.account_type || user.roles || modelType
        });
    } catch (err) {
        res.status(500).json({ message: "Server Error" });
    }
});

router.post('/avatar', requireRole(STAFF_ACCOUNT_TYPES), upload.single('avatar'), async (req, res) => {
    try {
        const file = req.file;
        const id = String(req.body.id || '').trim();
        const email = normalizeEmail(req.body.email || '');
        const role = normalizeRole(req.body.accountType || req.body.role || '');

        if (!file) return res.status(400).json({ message: 'avatar file is required' });
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(String(file.mimetype || '').toLowerCase())) {
            return res.status(400).json({ message: 'Avatar must be a JPG, PNG, or WebP image.' });
        }

        await ensureStorage().catch(() => {});

        const sb = getSupabaseAdmin();
        if (!sb) {
            return res.status(500).json({ message: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in backend .env' });
        }

        let target = null;
        let modelType = null;

        if (id) {
            const found = await findUserById(id);
            if (found) {
                target = found.user;
                modelType = found.model;
            }
        }

        if (!target && email) {
            const hinted = role === 'doctor' ? 'doctors' : role === 'nurse' ? 'nurses' : role ? 'staff' : null;
            if (hinted) {
                target = await prisma[hinted].findFirst({ where: { email: { equals: email, mode: 'insensitive' } } }).catch(() => null);
                if (target) modelType = hinted;
            }
            if (!target) {
                target = await prisma.staff.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
                modelType = target ? 'staff' : modelType;
            }
            if (!target) {
                target = await prisma.nurses.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
                modelType = target ? 'nurses' : modelType;
            }
            if (!target) {
                target = await prisma.doctors.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
                modelType = target ? 'doctors' : modelType;
            }
            if (!target) {
                target = await prisma.accounts.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
                modelType = target ? 'accounts' : modelType;
            }
        }

        if (!target || !modelType) return res.status(404).json({ message: 'User not found' });

        const requesterRole = normalizeRole(req.headers['x-user-role'] || '');
        const requesterEmail = normalizeEmail(req.headers['x-user-email'] || '');
        const requesterId = String(req.auth?.id || '').trim();
        if (requesterRole !== 'admin' && (!requesterId || requesterId !== String(target.id))) {
            return res.status(403).json({ message: 'You can only update your own profile photo.' });
        }
        if (requesterRole !== 'admin' && (!requesterEmail || requesterEmail !== normalizeEmail(target.email || ''))) {
            return res.status(403).json({ message: 'You can only update your own profile photo.' });
        }

        const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'avatars';
        const mime = String(file.mimetype || '').toLowerCase();
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        const path = `${modelType}/${target.id}.${ext}`;

        const uploadRes = await sb.storage.from(bucket).upload(path, file.buffer, {
            contentType: file.mimetype,
            upsert: true,
            cacheControl: '3600'
        });

        if (uploadRes?.error) {
            return sendError(res, uploadRes.error, 'Unable to upload profile image.');
        }

        const publicUrl = sb.storage.from(bucket).getPublicUrl(path)?.data?.publicUrl || null;
        if (!publicUrl) return res.status(500).json({ message: 'Unable to generate avatar URL' });
        // The storage object path is intentionally stable. Version the persisted
        // URL so an upsert cannot be hidden by a stale browser or CDN response.
        const versionedPublicUrl = `${publicUrl}${publicUrl.includes('?') ? '&' : '?'}v=${Date.now()}`;

        const updateWhere = modelType === 'accounts' ? { id: Number(target.id) } : { id: String(target.id) };
        await prisma.$transaction(async tx => {
            await tx[modelType].update({where: updateWhere,data: {avatar_url: versionedPublicUrl}});
            await recordActivity(tx,req.auth,{action:'Update Profile Photo',target:`${modelType}:${target.id}`,details:'Updated profile photo.'});
        });

        res.json({ avatarUrl: versionedPublicUrl });
    } catch (err) {
        res.status(500).json({ message: "Server Error" });
    }
});

// CREATE Staff/Nurse/Doctor
router.post('/', requireRole(['admin']), async (req, res) => {
    try {
        const classification = await registrationCatalog.resolve(req.body);
        const {
            firstName,
            lastName,
            middleName,
            dateOfBirth,
            gender,
            civilStatus,
            nationality,
            employeeId,
            medicalLicenseNumber,
            specialization,
            department,
            dateHired,
            email,
            phone,
            streetAddress,
            city,
            province,
            postalCode,
            country,
            accountType,
            linkedDoctorId
        } = req.body;

        const normalizedAccountType = classification?.accessTemplate || String(accountType || 'staff').trim().toLowerCase();

        // ---- Backend required + format validations (belt-and-suspenders against direct API calls) ----
        const errors = [];
        const cleanStr = (v) => String(v || "").trim();
        const isValidPHPhone = (v) => /^(\+?63\s?|0)9\d{9}$/.test(String(cleanStr(v)).replace(/[\s\-()]/g, ''));
        const isValidEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanStr(v));
        const isValidName = (v) => { const s = cleanStr(v); return !!s && /^\p{L}[\p{L}' .\-]*$/u.test(s); };

        const firstNameClean = cleanStr(firstName);
        const lastNameClean = cleanStr(lastName);
        const middleNameClean = cleanStr(middleName);
        const emailClean = email ? normalizeEmail(email) : '';
        const phoneClean = cleanStr(phone);
        const roleClean = normalizedAccountType;

        if (!firstNameClean || firstNameClean.length < 2) errors.push("First Name is required (at least 2 characters).");
        else if (!isValidName(firstNameClean)) errors.push("First Name contains invalid characters.");
        if (!lastNameClean || lastNameClean.length < 2) errors.push("Last Name is required (at least 2 characters).");
        else if (!isValidName(lastNameClean)) errors.push("Last Name contains invalid characters.");
        if (middleNameClean && !isValidName(middleNameClean)) errors.push("Middle Name contains invalid characters.");
        if (!roleClean) errors.push("Role / accountType is required.");

        if (!emailClean) {
            errors.push("Email is required.");
        } else if (!isValidEmail(emailClean)) {
            errors.push("Invalid email address format.");
        }
        if (!phoneClean) {
            errors.push("Phone number is required.");
        } else if (!isValidPHPhone(phoneClean)) {
            errors.push("Invalid PH phone number. Use format: 09XX XXX XXXX or +63 9XX XXX XXXX.");
        }
        if (cleanStr(streetAddress).length > 0 && cleanStr(streetAddress).length < 5) errors.push("Street Address, if provided, must be at least 5 characters.");
        if (cleanStr(city) && /\d/.test(cleanStr(city))) errors.push("City / Municipality must not contain digits.");

        const medicalRoles = ['doctor', 'nurse', 'pharmacist'];
        if (medicalRoles.includes(normalizedAccountType)) {
            const lic = cleanStr(medicalLicenseNumber);
            if (!/^\d{7}$/.test(lic)) errors.push("Medical License Number must be exactly 7 digits for Doctor/Nurse/Pharmacist.");
            if (!cleanStr(specialization)) errors.push("Specialization is required for this role.");
        }

        if (normalizedAccountType === 'nurse' && !cleanStr(specialization)) errors.push("Nurse department / specialization is required.");

        const isMedDoctor = normalizedAccountType === 'doctor' && cleanStr(specialization).toLowerCase() === 'medicine';
        if (isMedDoctor && !cleanStr(department)) errors.push("Department is required for Medicine doctors (ER or OPD/Medicine).");

        const isDocSec = normalizedAccountType === 'doctor_secretary';
        if (isDocSec && !cleanStr(linkedDoctorId)) errors.push("Linked Doctor is required for Doctor Secretary.");

        if (errors.length > 0) {
            return res.status(400).json({ message: errors.join(" | "), field: errors[0].includes("Email") ? "email" : errors[0].includes("Phone") ? "phone" : undefined });
        }
        
        // 1. Check for Duplicate Email across ALL collections
        if (emailClean) {
            const e = emailClean;
            const [existingStaff, existingNurse, existingDoctor, existingAccount, existingPatient] = await Promise.all([
                prisma.staff.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.nurses.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.doctors.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.accounts.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.patients.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } })
            ]);
            
            if (existingStaff || existingNurse || existingDoctor || existingAccount || existingPatient) {
                const conflicts = [
                    existingStaff ? { source: 'staff', role: normalizeRole(existingStaff.account_type || 'staff'), active: existingStaff.is_active !== false } : null,
                    existingNurse ? { source: 'nurses', role: 'nurse', active: existingNurse.is_active !== false } : null,
                    existingDoctor ? { source: 'doctors', role: 'doctor', active: existingDoctor.is_active !== false } : null,
                    existingAccount ? { source: 'accounts', role: normalizeRole(existingAccount.roles || 'staff'), active: existingAccount.is_active !== false } : null,
                    existingPatient ? { source: 'patients', role: 'patient', active: true } : null
                ].filter(Boolean);
                const labels = conflicts.map((conflict) => {
                    if (conflict.source === 'patients') return 'a patient record';
                    const state = conflict.active ? 'active' : 'deactivated';
                    const legacy = conflict.source === 'accounts' && !['admin', 'cashier', 'doctor_secretary'].includes(conflict.role) ? 'legacy ' : '';
                    return `an ${state} ${legacy}${conflict.role || 'staff'} account`;
                });
                const uniqueLabels = Array.from(new Set(labels));
                const where = uniqueLabels.length > 1
                    ? `${uniqueLabels.slice(0, -1).join(', ')} and ${uniqueLabels[uniqueLabels.length - 1]}`
                    : uniqueLabels[0];
                const hasPatient = conflicts.some((conflict) => conflict.source === 'patients');
                const hasDeactivated = conflicts.some((conflict) => conflict.active === false);
                const resolution = hasPatient
                    ? 'Update the patient email first if it is incorrect; patient identities are not deleted from Staff Records.'
                    : hasDeactivated
                        ? 'Open Deactivated Staff and reactivate or permanently delete the archived account.'
                        : 'Open Active Staff and resolve the existing account instead of creating a duplicate.';
                return res.status(409).json({
                    field: 'email',
                    conflictType: hasPatient ? 'patient_email' : 'staff_email',
                    conflicts,
                    message: `Email "${e}" is already used by ${where}. ${resolution}`
                });
            }
        }
        
        // Backend Date Validation
        if (dateOfBirth) {
            const dob = new Date(dateOfBirth);
            const today = new Date();
            let age = today.getFullYear() - dob.getFullYear();
            const m = today.getMonth() - dob.getMonth();
            if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
                age--;
            }
            
            if (age < 18) {
                return res.status(400).json({ field: "dateOfBirth", message: "Must be at least 18 years old." });
            }
            
            if (dob.getFullYear() >= today.getFullYear()) {
                 return res.status(400).json({ field: "dateOfBirth", message: "Date of Birth cannot be in the current or future year." });
            }
        }

        if (dateOfBirth && dateHired) {
            const dob = new Date(dateOfBirth);
            const hired = new Date(dateHired);
            if (!Number.isNaN(dob.getTime()) && !Number.isNaN(hired.getTime())) {
                let ageAtHire = hired.getFullYear() - dob.getFullYear();
                const monthDiff = hired.getMonth() - dob.getMonth();
                if (monthDiff < 0 || (monthDiff === 0 && hired.getDate() < dob.getDate())) ageAtHire--;
                if (ageAtHire < 18) {
                    return res.status(400).json({
                        field: "dateHired",
                        message: "Staff must be at least 18 years old on the Date Hired."
                    });
                }
            }
        }
        
        // Select Model based on accountType
        let modelType;
        if (normalizedAccountType === 'nurse') modelType = 'nurses';
        else if (normalizedAccountType === 'doctor') modelType = 'doctors';
        else if (normalizedAccountType === 'admin' || normalizedAccountType === 'cashier' || normalizedAccountType === 'doctor_secretary') modelType = 'accounts';
        else modelType = 'staff';

        // Initial credentials are backend-owned. The random placeholder is
        // never returned or emailed; only the one-time setup link can replace it.
        const hashedPassword = await bcrypt.hash(crypto.randomBytes(48).toString('base64url'), 10);
        const invitation = createPasswordResetToken();

        const accountName = `${String(firstName || '').trim()} ${String(lastName || '').trim()}`.trim()
            || (email ? String(email).split('@')[0] : normalizedAccountType)
            || `${normalizedAccountType}_${Date.now().toString(36)}`;

        if (modelType === 'accounts') {
            const name = accountName
                || (normalizedAccountType === 'doctor_secretary' ? 'Doctor Secretary' : 'Cashier');

            const linkedDoctorIdRaw = String(linkedDoctorId || '').trim();
            if (normalizedAccountType === 'doctor_secretary') {
                if (!linkedDoctorIdRaw) {
                    return res.status(400).json({ field: "linkedDoctorId", message: "Linked Doctor is required for Doctor Secretary." });
                }
                const doctorExists = await prisma.doctors.findUnique({ where: { id: linkedDoctorIdRaw }, select: { id: true } }).catch(() => null);
                if (!doctorExists) {
                    return res.status(400).json({ field: "linkedDoctorId", message: "Selected doctor does not exist." });
                }
            }

            const savedAcc = await registrationCatalog.create(prisma, 'accounts', {
                data: {
                    name,
                    email: emailClean || null,
                    password: hashedPassword,
                    roles: normalizedAccountType,
                    must_change_password: true,
                    reset_password_token: invitation.tokenHash,
                    reset_password_expires: invitation.expiresAt
                }
            }, classification, req.auth, linkedDoctorIdRaw);

            if (normalizedAccountType === 'doctor_secretary' && linkedDoctorIdRaw) {
                await prisma.$executeRawUnsafe(
                    `UPDATE accounts SET linked_doctor_id = $1::uuid WHERE id = $2`,
                    linkedDoctorIdRaw,
                    savedAcc.id
                ).catch(() => {});
            }

            const responseData = safeAccountResponse(savedAcc);
            if (normalizedAccountType === 'doctor_secretary') {
                responseData.linkedDoctorId = linkedDoctorIdRaw || null;
                responseData.linked_doctor_id = linkedDoctorIdRaw || null;
            }
            const delivery = await deliverStaffInvitation({ name, email: emailClean, rawToken: invitation.token });
            return res.status(201).json({ ...responseData, ...delivery, requiresActivation: true });
        }

        const baseData = {
            first_name: firstName,
            last_name: lastName,
            email: emailClean || null,
            account_type: normalizedAccountType,
            password: hashedPassword,
            must_change_password: true,
            reset_password_token: invitation.tokenHash,
            reset_password_expires: invitation.expiresAt
        };

        if (modelType === 'staff') {
            await ensureStaffAccountTypeConstraint();
            const data = {
                ...baseData,
                employee_id: employeeId || undefined,
                status: 'Offline'
            };
            try {
                const savedDoc = await registrationCatalog.create(prisma, 'staff', { data }, classification, req.auth);
                const delivery = await deliverStaffInvitation({ name: accountName, email: emailClean, rawToken: invitation.token });
                return res.status(201).json({ ...safeAccountResponse(savedDoc), ...delivery, requiresActivation: true });
            } catch (e) {
                const msg = String(e?.message || '');
                if (msg.includes('staff_account_type_check') || msg.includes('23514')) {
                    staffAccountTypeConstraintEnsured = false;
                    staffAccountTypeConstraintPromise = null;
                    await ensureStaffAccountTypeConstraint();
                    const savedDoc = await registrationCatalog.create(prisma, 'staff', { data }, classification, req.auth);
                    const delivery = await deliverStaffInvitation({ name: accountName, email: emailClean, rawToken: invitation.token });
                    return res.status(201).json({ ...safeAccountResponse(savedDoc), ...delivery, requiresActivation: true });
                }
                throw e;
            }
        }

        const data = {
            ...baseData,
            middle_name: middleName || undefined,
            gender: gender || undefined,
            civil_status: civilStatus || undefined,
            nationality: nationality || undefined,
            employee_id: employeeId || undefined,
            medical_license_number: medicalLicenseNumber || undefined,
            specialization: specialization || undefined,
            department: department || undefined,
            phone: phone || undefined,
            street_address: streetAddress || undefined,
            city: city || undefined,
            province: province || undefined,
            postal_code: postalCode || undefined,
            country: country || undefined,
            status: 'Offline'
        };

        if (modelType === 'nurses') {
            data.department = classification?.routingDepartment || department || specialization || undefined;
            if (classification?.routingDepartment) data.specialization = classification.routingDepartment;
        }

        if (modelType === 'doctors') {
            data.id = crypto.randomUUID();
        }

        if (dateOfBirth) data.date_of_birth = new Date(dateOfBirth);
        if (dateHired) data.date_hired = new Date(dateHired);

        const savedDoc = await registrationCatalog.create(prisma, modelType, { data }, classification, req.auth);
        
        const delivery = await deliverStaffInvitation({ name: accountName, email: emailClean, rawToken: invitation.token });
        return res.status(201).json({ ...safeAccountResponse(savedDoc), ...delivery, requiresActivation: true });
    } catch (err) {
        if (err.code === 'P2002') {
            const target = Array.isArray(err?.meta?.target) ? err.meta.target.join(', ') : (String(err.meta?.target || '') || '');
            const msg = target ? `Duplicate ${target} — record already exists.` : 'Duplicate entry — email/employee ID/medical license may already be registered.';
            return res.status(400).json({ message: msg, prismaCode: err.code, field: target ? target.split(',')[0] : undefined });
        }
        if (err.code === 'P2008' || err.code === 'P2007' || /23514|check constraint|staff_account_type_check/i.test(String(err?.message || ''))) {
            return res.status(400).json({ message: `Account type is not allowed for the staff table — try selecting a different role or specialization. (${err.code || '23514'})` });
        }
        if (String(err?.message || '').includes('invalid input syntax') || String(err?.message || '').includes('uuid')) {
            return res.status(400).json({ message: 'The selected staff details contain an invalid identifier. Refresh and try again.' });
        }
        console.error("STAFF CREATE ERROR:", err?.code || 'NO_CODE', err?.message || 'NO_MESSAGE', err?.meta || 'NO_META');
        sendError(res, err, 'Unable to create the staff account.');
    }
});

router.post('/resend-invitation', requireRole(['admin']), invitationRateLimit, async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email || '');
        if (!email) return res.status(400).json({ message: 'A valid email is required.' });

        const matches = [];
        for (const model of ['staff', 'nurses', 'doctors', 'accounts']) {
            const user = await prisma[model].findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            if (user) matches.push({ model, user });
        }
        const choice = selectCanonicalAccount(matches);
        if (!choice.selected || choice.conflicting) {
            return res.status(choice.conflicting ? 409 : 404).json({ message: choice.conflicting ? 'Conflicting account records must be resolved before an invitation can be sent.' : 'Staff account not found.' });
        }

        const { model, user } = choice.selected;
        if (user.must_change_password === false && !user.reset_password_token) {
            return res.status(409).json({ message: 'This account is already activated. Use password recovery if access was lost.' });
        }
        const invitation = createPasswordResetToken();
        await prisma.$transaction(async tx => {
            await tx[model].update({
                where: { id: user.id },
                data: { must_change_password: true, reset_password_token: invitation.tokenHash, reset_password_expires: invitation.expiresAt }
            });
            await recordActivity(tx,req.auth,{action:'Update Staff Invitation',target:email,details:'Renewed setup invitation. Email delivery is handled separately.'});
        });
        const name = String(user.name || `${user.first_name || ''} ${user.last_name || ''}`).trim() || 'Staff member';
        const delivery = await deliverStaffInvitation({ name, email, rawToken: invitation.token });
        if (!delivery.invitationSent) return res.status(502).json(delivery);
        router._staffListCache = null;
        return res.json({ ...delivery, invitationExpiresAt: invitation.expiresAt.toISOString() });
    } catch (error) {
        console.error('[Staff invitation] Resend failed:', error?.message || error);
        return res.status(500).json({ message: 'Unable to resend the invitation right now.' });
    }
});

router.post('/login/otp/verify', otpVerifyRateLimit, async (req, res) => {
    const verifyStartedAt = Date.now();
    try {
        const challengeId = String(req.body?.challengeId || '').trim();
        const code = String(req.body?.code || '').trim();
        if (!isUuid(challengeId) || !/^\d{6}$/.test(code)) return res.status(400).json({ message: 'Enter a valid 6-digit verification code.' });
        const rows = await prisma.$queryRawUnsafe(`SELECT * FROM public.login_otp_challenges WHERE id = $1::uuid LIMIT 1`, challengeId);
        const challenge = Array.isArray(rows) ? rows[0] : null;
        if (!challenge || challenge.consumed_at) return res.status(400).json({ message: 'This verification request is no longer valid. Please sign in again.' });
        if (new Date(challenge.expires_at).getTime() <= Date.now()) return res.status(400).json({ message: 'The verification code has expired. Please sign in again.' });
        if (Number(challenge.attempts) >= 5) return res.status(429).json({ message: 'Too many incorrect attempts. Please sign in again.' });
        const supplied = Buffer.from(otpHash(challengeId, code), 'hex');
        const expected = Buffer.from(String(challenge.otp_hash), 'hex');
        if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
            const updated = await prisma.$queryRawUnsafe(
                `UPDATE public.login_otp_challenges SET attempts = attempts + 1
                 WHERE id = $1::uuid AND consumed_at IS NULL RETURNING attempts`, challengeId
            );
            const attempts = Number(updated?.[0]?.attempts || 5);
            return res.status(attempts >= 5 ? 429 : 400).json({ message: attempts >= 5
                ? 'Too many incorrect attempts. Please sign in again.'
                : `Invalid verification code. ${5 - attempts} attempt${5 - attempts === 1 ? '' : 's'} remaining.` });
        }
        const user = await findUserByModelAndId(challenge.user_model, challenge.user_id);
        // Reject patient challenges issued by an older server before this fix.
        if (normalizeRole(challenge.role) === 'patient' || normalizeRole(user?.account_type || user?.roles || '') === 'patient') {
            return res.status(400).json({ message: 'Please sign in again to verify your patient app account.' });
        }
        if (!user || user.is_active === false) return res.status(403).json({ message: 'This account is unavailable. Contact an administrator.' });
        const consumed = await prisma.$transaction(async tx => {
            const rows = await tx.$queryRawUnsafe(
            `UPDATE public.login_otp_challenges SET consumed_at = now()
             WHERE id = $1::uuid AND consumed_at IS NULL AND expires_at > now() AND attempts < 5 RETURNING user_id, user_model`, challengeId
        );
            if (rows?.[0]) await recordActivity(tx,{email:challenge.email,role:challenge.role},{action:'Login',target:'System',details:'Signed in using a one-time password.'});
            return rows;
        });
        if (!consumed?.[0]) return res.status(400).json({ message: 'This verification request is no longer valid. Please sign in again.' });
        const responseBody = await authenticatedUserResponse(user, challenge.user_model);
        res.json(responseBody);
        void setPresenceOnline(challenge.user_model, user.id).catch(error => console.error('Login presence update failed:', error.message));
        console.log('[OTP timing]', { status: 200, durationMs: Date.now() - verifyStartedAt });
        return;
    } catch (error) {
        console.error('[OTP] Verification failed:', error?.message || error);
        return res.status(500).json({ message: 'Unable to verify the code right now. Please try again.' });
    }
});

router.post('/login/otp/resend', otpResendRateLimit, async (req, res) => {
    try {
        const challengeId = String(req.body?.challengeId || '').trim();
        if (!isUuid(challengeId)) return res.status(400).json({ message: 'Invalid verification request. Please sign in again.' });
        const rows = await prisma.$queryRawUnsafe(`SELECT * FROM public.login_otp_challenges WHERE id = $1::uuid LIMIT 1`, challengeId);
        const challenge = Array.isArray(rows) ? rows[0] : null;
        if (!challenge || challenge.consumed_at) return res.status(400).json({ message: 'This verification request is no longer valid. Please sign in again.' });
        const otp = secureOtp();
        const expiresAt = new Date(Date.now() + 60 * 1000);
        const nextHash = otpHash(challengeId, otp);
        const updated = await prisma.$queryRawUnsafe(
            `UPDATE public.login_otp_challenges SET otp_hash = $2, attempts = 0, expires_at = $3, resend_after = now()
             WHERE id = $1::uuid AND consumed_at IS NULL RETURNING id`,
            challengeId, nextHash, expiresAt
        );
        if (!updated?.[0]) return res.status(400).json({ message: 'This verification request is no longer valid. Please sign in again.' });
        try {
            await deliverLoginOtp(challenge.email, otp, expiresAt);
        } catch (deliveryError) {
            await prisma.$executeRawUnsafe(
                `UPDATE public.login_otp_challenges SET otp_hash = $2, attempts = $3, expires_at = $4, resend_after = now()
                 WHERE id = $1::uuid AND otp_hash = $5 AND consumed_at IS NULL`,
                challengeId, challenge.otp_hash, Number(challenge.attempts || 0), challenge.expires_at, nextHash
            ).catch(() => {});
            throw deliveryError;
        }
        return res.json({ success: true, expiresInSeconds: 60, resendAfterSeconds: 0 });
    } catch (error) {
        console.error('[OTP] Resend failed:', error?.message || error);
        return res.status(502).json({ message: 'Unable to resend the verification code right now. Please try again.' });
    }
});

// READ All (Combine Staff, Nurses, Doctors, Accounts)
router.get('/', requireRole(['admin']), async (req, res) => {
    try {
        const take = Math.min(Math.max(parseInt(req.query.take, 10) || 100, 1), 200);
        const skip = Math.max(parseInt(req.query.skip, 10) || 0, 0);
        const recordScope = String(req.query.scope || 'active').trim().toLowerCase() === 'deactivated' ? 'deactivated' : 'active';
        const isActive = recordScope === 'active';

        // Small cache to avoid hammering the DB on dashboard polling.
        if (!router._staffListCache) router._staffListCache = { key: '', fetchedAt: 0, payload: null, promise: null };
        // Keep a stable reference for this request. A concurrent create/update/
        // delete may invalidate the router cache while this query is in flight.
        const staffListCache = router._staffListCache;
        const cacheKey = JSON.stringify({ take, skip, recordScope });
        const now = Date.now();
        if (isActive && staffListCache.payload && staffListCache.key === cacheKey && now - staffListCache.fetchedAt < 15000) {
            return res.json(staffListCache.payload);
        }
        if (isActive && staffListCache.promise && staffListCache.key === cacheKey) {
            const payload = await staffListCache.promise;
            return res.json(payload);
        }
        if (isActive) staffListCache.key = cacheKey;

        // Not all Prisma models expose created_at/updated_at. Order by id for stability.
        const listPromise = (async () => {
            const [staff, nurses, doctors, accounts] = await Promise.all([
                prisma.staff.findMany({ where: { is_active: isActive }, take, skip, orderBy: { id: 'desc' } }).catch(() => []),
                prisma.nurses.findMany({ where: { is_active: isActive }, take, skip, orderBy: { id: 'desc' } }).catch(() => []),
                prisma.doctors.findMany({ where: { is_active: isActive }, take, skip, orderBy: { id: 'desc' } }).catch(() => []),
                prisma.accounts.findMany({
                    where: { is_active: isActive },
                    take,
                    skip,
                    orderBy: { id: 'desc' }
                }).catch(() => [])
            ]);

            await registrationCatalog.decorate([['staff', staff], ['nurses', nurses], ['doctors', doctors], ['accounts', accounts]]);

            const linkedIds = Array.from(new Set((accounts || []).map((a) => String(a.linked_doctor_id || '')).filter(Boolean)));
            const linkedDocs = linkedIds.length
                ? await prisma.doctors.findMany({
                    where: { id: { in: linkedIds } },
                    select: { id: true, first_name: true, last_name: true, specialization: true }
                }).catch(() => [])
                : [];
            const linkedDocMap = new Map((Array.isArray(linkedDocs) ? linkedDocs : []).map((d) => {
                const name = `Dr. ${String(d.first_name || '').trim()} ${String(d.last_name || '').trim()}`.trim();
                return [String(d.id), { id: String(d.id), name, specialization: d.specialization || null }];
            }));

            const clinicalEmails = new Set(
                [...(staff || []), ...(nurses || []), ...(doctors || [])]
                    .map((row) => normalizeEmail(row?.email || ''))
                    .filter(Boolean)
            );
            const formattedAccounts = (Array.isArray(accounts) ? accounts : [])
              .filter((acc) => {
                const role = normalizeRole(acc?.roles || '');
                if (role === 'patient') return false;
                const email = normalizeEmail(acc?.email || '');
                return !email || !clinicalEmails.has(email);
              })
              .map((acc) => ({
                ...acc,
                id: acc.id != null ? acc.id.toString() : acc.id,
                first_name: acc.name,
                last_name: '',
                account_type: String(acc.roles || 'admin').trim().toLowerCase(),
                contact_number: acc.contact_number ? acc.contact_number.toString() : null,
                linked_doctor_id: acc.linked_doctor_id ? String(acc.linked_doctor_id) : null,
                linkedDoctorId: acc.linked_doctor_id ? String(acc.linked_doctor_id) : null,
                linkedDoctor: acc.linked_doctor_id ? (linkedDocMap.get(String(acc.linked_doctor_id)) || null) : null
              }));

            const isNotPatient = (u) =>
                String(u && (u.account_type || u.roles) ? (u.account_type || u.roles) : '')
                    .trim()
                    .toLowerCase() !== 'patient';

            const allUsers = [...staff, ...nurses, ...doctors, ...formattedAccounts]
                .filter(isNotPatient)
                .map(safeAccountResponse)
                .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));

            if (isActive) {
                staffListCache.fetchedAt = Date.now();
                staffListCache.payload = allUsers;
            }
            return allUsers;
        })().finally(() => {
            if (isActive) staffListCache.promise = null;
        });
        if (isActive) staffListCache.promise = listPromise;

        const payload = await listPromise;
        return res.json(payload);
    } catch (err) {
        console.error('[Staff list] Failed:', err?.message || err);
        res.status(500).json({ message: 'Unable to load staff records right now. Please try again.' });
    }
});

router.get('/doctor-secretaries', requireRole(['admin', 'nurse', 'doctor_secretary']), async (req, res) => {
    try {
        const specRaw = String(req.query.specialization || req.query.spec || '').trim();
        if (!specRaw) return res.json([]);

        const canonicalSpecialization = (value) => {
            const normalized = String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
            if (!normalized) return '';
            if (/^(obgyn|obstetricsgynecology|obstetricsandgynecology|gynecology)$/.test(normalized)) return 'obgyn';
            if (/^(ent|otolaryngology|otorhinolaryngology)$/.test(normalized)) return 'ent';
            if (/^(pediatric|pediatrics|pedia)$/.test(normalized)) return 'pediatrics';
            if (/^(orthopedic|orthopedics|orthopedrics|ortho)$/.test(normalized)) return 'orthopedics';
            if (/^(dental|dentalmedicine|dentistry)$/.test(normalized)) return 'dental';
            return normalized;
        };
        const requestedSpec = canonicalSpecialization(specRaw);

        const doctorRows = await prisma.doctors
            .findMany({
                select: { id: true, first_name: true, last_name: true, specialization: true },
                take: 500
            });
        const matchingDoctors = (Array.isArray(doctorRows) ? doctorRows : [])
            .filter((doctor) => canonicalSpecialization(doctor?.specialization) === requestedSpec);
        const doctorIds = matchingDoctors.map((d) => String(d?.id || '').trim()).filter(Boolean);
        if (!doctorIds.length) return res.json([]);

        const accounts = await prisma.accounts
            .findMany({
                where: {
                    roles: { equals: 'doctor_secretary', mode: 'insensitive' },
                    linked_doctor_id: { in: doctorIds }
                },
                select: { id: true, name: true, email: true, linked_doctor_id: true, status: true }
            });

        const docMap = new Map(matchingDoctors.map((d) => {
            const id = String(d.id);
            const name = `Dr. ${String(d.first_name || '').trim()} ${String(d.last_name || '').trim()}`.trim();
            return [id, { id, name, specialization: d.specialization || null }];
        }));

        res.json(
            (Array.isArray(accounts) ? accounts : [])
                .filter((acc) => !['inactive', 'disabled', 'suspended'].includes(String(acc.status || '').trim().toLowerCase()))
                .map((acc) => ({
                    id: acc.id != null ? acc.id.toString() : String(acc.id),
                    name: String(acc.name || '').trim() || 'Doctor Secretary',
                    email: acc.email || null,
                    linkedDoctorId: acc.linked_doctor_id ? String(acc.linked_doctor_id) : null,
                    linkedDoctor: acc.linked_doctor_id ? docMap.get(String(acc.linked_doctor_id)) || null : null
                }))
                .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        );
    } catch (err) {
        sendError(res, err, 'Unable to load staff records.');
    }
});

router.get('/settings', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const { role, email } = inferRequester(req);
        if (!role || !email) return res.status(401).json({ message: 'Unauthorized' });

        const rows = await prisma.$queryRawUnsafe(
            `SELECT prefs, updated_at FROM user_settings WHERE lower(user_email) = lower($1) AND lower(user_role) = lower($2) LIMIT 1`,
            email,
            role
        ).catch(() => null);

        const row = Array.isArray(rows) ? rows[0] : null;
        res.json({
            prefs: row?.prefs || {},
            updatedAt: row?.updated_at || null
        });
    } catch (err) {
        sendError(res, err, 'Unable to load staff record.');
    }
});

router.put('/settings', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const { role, email } = inferRequester(req);
        if (!role || !email) return res.status(401).json({ message: 'Unauthorized' });

        const incoming = req.body && typeof req.body === 'object' ? req.body : {};
        const prefs = incoming.prefs && typeof incoming.prefs === 'object' ? incoming.prefs : incoming;
        const payload = JSON.stringify(prefs || {});

        const rows = await prisma.$transaction(async tx => {
            const saved = await tx.$queryRawUnsafe(
                `
                    INSERT INTO user_settings (user_email, user_role, prefs, created_at, updated_at)
                    VALUES ($1, $2, $3::jsonb, now(), now())
                    ON CONFLICT (user_email, user_role)
                    DO UPDATE SET prefs = user_settings.prefs || EXCLUDED.prefs, updated_at = now()
                    RETURNING prefs, updated_at
                `,
                email,
                role,
                payload
            );
            await recordActivity(tx,req.auth,{action:'Update Account Settings',target:email,details:'Updated account preferences.'});
            return saved;
        });

        const row = Array.isArray(rows) ? rows[0] : null;
        res.json({ prefs: row?.prefs || {}, updatedAt: row?.updated_at || null });
    } catch (err) {
        sendError(res, err, 'Unable to update staff record.');
    }
});

router.get('/notifications', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const { role, email, explicitName, patientId } = inferRequester(req);
        if (!role) return res.status(401).json({ message: 'Unauthorized' });
        const canIdentifyPatient = role === 'patient' && isUuid(patientId);
        if (!email && !canIdentifyPatient) return res.status(401).json({ message: 'Unauthorized' });

        const found = email ? await findUserByEmail(email) : null;
        const displayName = explicitName || inferDisplayNameFromUser(found, email);

        const prefsRows = email
            ? await prisma.$queryRawUnsafe(
                `SELECT prefs FROM user_settings WHERE user_email = $1 AND user_role = $2 LIMIT 1`,
                email,
                role
              ).catch(() => [])
            : [];
        const prefs = Array.isArray(prefsRows) && prefsRows.length ? (prefsRows[0]?.prefs || {}) : {};
        const lastReadRaw = prefs && typeof prefs === 'object' ? prefs.notificationsLastReadAt : null;
        const lastReadAt = lastReadRaw ? new Date(lastReadRaw) : null;
        const lastReadMs = lastReadAt && Number.isFinite(lastReadAt.getTime()) ? lastReadAt.getTime() : 0;

        const items = [];

        if (role === 'doctor' || role === 'nurse') {
            const filterField = role === 'doctor' ? 'doctor_name' : 'nurse_name';
            const readField = role === 'doctor' ? 'doctor_last_read_at' : 'nurse_last_read_at';
            const otherRole = role === 'doctor' ? 'doctor' : 'nurse';

            const rows = await prisma.$queryRawUnsafe(
                `
                    WITH base AS (
                        SELECT r.*
                        FROM appointment_approval_requests r
                        WHERE regexp_replace(regexp_replace(lower(coalesce(r.${filterField}, '')), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
                            = regexp_replace(regexp_replace(lower($1), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
                        ORDER BY r.updated_at DESC, r.created_at DESC
                        LIMIT 50
                    ),
                    last_msg AS (
                        SELECT DISTINCT ON (m.request_id) m.request_id, m.body, m.created_at
                        FROM appointment_messages m
                        JOIN base b ON b.id = m.request_id
                        ORDER BY m.request_id, m.created_at DESC
                    ),
                    unread AS (
                        SELECT b.id AS request_id, COUNT(*)::int AS unread_count
                        FROM base b
                        JOIN appointment_messages m ON m.request_id = b.id
                        WHERE m.created_at > COALESCE(b.${readField}, to_timestamp(0))
                            AND m.sender_role <> $2
                        GROUP BY b.id
                    )
                    SELECT
                        b.id,
                        b.patient_name,
                        b.status,
                        b.created_at,
                        b.updated_at,
                        lm.body AS last_body,
                        lm.created_at AS last_at,
                        COALESCE(u.unread_count, 0) AS unread_count
                    FROM base b
                    LEFT JOIN last_msg lm ON lm.request_id = b.id
                    LEFT JOIN unread u ON u.request_id = b.id
                    ORDER BY COALESCE(lm.created_at, b.created_at) DESC
                `,
                displayName,
                otherRole
            ).catch(() => []);

            (Array.isArray(rows) ? rows : []).forEach((r) => {
                const requestId = r.id?.toString?.() ? r.id.toString() : String(r.id);
                const unreadCount = Number(r.unread_count || 0) || 0;
                const createdAt = r.last_at || r.updated_at || r.created_at || null;
                const patientName = String(r.patient_name || 'Patient');
                const status = String(r.status || 'Pending');
                const lastBody = String(r.last_body || '').trim();
                const message = lastBody ? `${patientName} • ${status} • ${lastBody}` : `${patientName} • ${status}`;
                items.push({
                    id: `approval:${requestId}`,
                    type: 'approval',
                    title: 'Appointment Approval',
                    message,
                    createdAt,
                    unreadCount,
                    meta: { requestId }
                });
            });
        }

        if (role === 'doctor_secretary' || role === 'medtech' || role === 'radiographer' || role === 'ecg_operator' || role === 'physical_therapist') {
            const serviceExpr = `
                lower(
                    coalesce(
                        nullif(r.department_key, ''),
                        nullif(r.service_type, ''),
                        nullif(split_part(coalesce(r.reason, ''), ':', 1), '')
                    )
                )
            `.trim();
            const readField = 'nurse_last_read_at';

            const allowed = (() => {
                if (role === 'medtech') return ['laboratory'];
                if (role === 'radiographer') return ['radiology'];
                if (role === 'ecg_operator') return ['ecg'];
                if (role === 'physical_therapist') return ['physical therapy'];
                const nameKey = String(displayName || '').toLowerCase();
                if (nameKey.includes('dental')) return ['dental clinic', 'dental'];
                if (nameKey.includes('surgery')) return ['surgery (minor)', 'surgery'];
                return ['consultation'];
            })();

            const params = [];
            let i = 1;
            const clause = allowed.map((_, idx) => `${serviceExpr} = $${i + idx}`).join(' OR ');
            params.push(...allowed);
            i += allowed.length;
            params.push(role);

            const rows = await prisma.$queryRawUnsafe(
                `
                    WITH base AS (
                        SELECT r.*
                        FROM appointment_approval_requests r
                        WHERE (${clause})
                        ORDER BY r.updated_at DESC, r.created_at DESC
                        LIMIT 50
                    ),
                    last_msg AS (
                        SELECT DISTINCT ON (m.request_id) m.request_id, m.body, m.created_at
                        FROM appointment_messages m
                        JOIN base b ON b.id = m.request_id
                        ORDER BY m.request_id, m.created_at DESC
                    ),
                    unread AS (
                        SELECT b.id AS request_id, COUNT(*)::int AS unread_count
                        FROM base b
                        JOIN appointment_messages m ON m.request_id = b.id
                        WHERE m.created_at > COALESCE(b.${readField}, to_timestamp(0))
                            AND m.sender_role <> $${i}
                        GROUP BY b.id
                    )
                    SELECT
                        b.id,
                        b.patient_name,
                        b.status,
                        b.created_at,
                        b.updated_at,
                        lm.body AS last_body,
                        lm.created_at AS last_at,
                        COALESCE(u.unread_count, 0) AS unread_count
                    FROM base b
                    LEFT JOIN last_msg lm ON lm.request_id = b.id
                    LEFT JOIN unread u ON u.request_id = b.id
                    ORDER BY COALESCE(lm.created_at, b.created_at) DESC
                `,
                ...params
            ).catch(() => []);

            (Array.isArray(rows) ? rows : []).forEach((r) => {
                const requestId = r.id?.toString?.() ? r.id.toString() : String(r.id);
                const createdAt = r.last_at || r.updated_at || r.created_at || null;
                const createdMs = createdAt ? new Date(createdAt).getTime() : 0;
                // These staff roles persist read state in user_settings instead of the nurse read column.
                const unreadCount = Number.isFinite(createdMs) && createdMs > lastReadMs ? 1 : 0;
                const patientName = String(r.patient_name || 'Patient');
                const status = String(r.status || 'Pending');
                const lastBody = String(r.last_body || '').trim();
                const message = lastBody ? `${patientName} • ${status} • ${lastBody}` : `${patientName} • ${status}`;
                items.push({
                    id: `approval:${requestId}`,
                    type: 'approval',
                    title: 'Appointment Approval',
                    message,
                    createdAt,
                    unreadCount,
                    meta: { requestId }
                });
            });
        }

        if (role === 'admin') {
            const now = new Date();
            const todayKey = now.toISOString().slice(0, 10);
            const lastActiveRaw = found?.user?.last_active || found?.user?.lastActive || null;
            const greetAtCandidate = lastActiveRaw ? new Date(lastActiveRaw) : now;
            const greetAt = greetAtCandidate && Number.isFinite(greetAtCandidate.getTime()) ? greetAtCandidate : now;
            const greetMs = greetAt.getTime();
            const greetUnread = greetMs > lastReadMs ? 1 : 0;
            items.unshift({
                id: `greet:${todayKey}`,
                type: 'greeting',
                title: 'Welcome',
                message: `Hi ${displayName}, welcome back.`,
                createdAt: greetAt.toISOString(),
                unreadCount: greetUnread
            });

            if (prefs && typeof prefs === 'object' && prefs.emailSummaries) {
                const apptCountsRows = await prisma.$queryRawUnsafe(
                    `
                        SELECT
                            COUNT(*)::int AS total,
                            SUM(CASE WHEN lower(coalesce(status, '')) = 'pending' THEN 1 ELSE 0 END)::int AS pending,
                            SUM(CASE WHEN lower(coalesce(status, '')) = 'approved' THEN 1 ELSE 0 END)::int AS approved,
                            SUM(CASE WHEN lower(coalesce(status, '')) = 'completed' THEN 1 ELSE 0 END)::int AS completed,
                            SUM(CASE WHEN lower(coalesce(status, '')) IN ('cancelled', 'canceled', 'rejected') THEN 1 ELSE 0 END)::int AS cancelled
                        FROM appointments
                        WHERE appointment_date = CURRENT_DATE
                    `
                ).catch(() => []);
                const apptCounts = Array.isArray(apptCountsRows) && apptCountsRows.length ? apptCountsRows[0] : {};

                const incidentCountRows = await prisma.$queryRawUnsafe(
                    `
                        SELECT COUNT(*)::int AS count
                        FROM incidents
                        WHERE incident_date = CURRENT_DATE
                    `
                ).catch(() => []);
                const incidentCount = Array.isArray(incidentCountRows) && incidentCountRows.length ? Number(incidentCountRows[0]?.count || 0) || 0 : 0;

                const lowMedsRows = await prisma.$queryRawUnsafe(
                    `
                        SELECT COUNT(*)::int AS count
                        FROM medicines
                        WHERE COALESCE(stock, 0) = 0 OR COALESCE(stock, 0) <= COALESCE(min_level, 5)
                    `
                ).catch(() => []);
                const lowMeds = Array.isArray(lowMedsRows) && lowMedsRows.length ? Number(lowMedsRows[0]?.count || 0) || 0 : 0;

                const lowSuppliesRows = await prisma.$queryRawUnsafe(
                    `
                        SELECT COUNT(*)::int AS count
                        FROM supplies
                        WHERE COALESCE(stock, 0) = 0 OR COALESCE(stock, 0) <= COALESCE(min_level, 10)
                    `
                ).catch(() => []);
                const lowSupplies = Array.isArray(lowSuppliesRows) && lowSuppliesRows.length ? Number(lowSuppliesRows[0]?.count || 0) || 0 : 0;

                const restockRows = await prisma.$queryRawUnsafe(
                    `
                        SELECT COUNT(*)::int AS count
                        FROM restock_requests
                        WHERE lower(coalesce(status, 'pending')) = 'pending'
                    `
                ).catch(() => []);
                const restockPending = Array.isArray(restockRows) && restockRows.length ? Number(restockRows[0]?.count || 0) || 0 : 0;

                const dailyAt = greetAt;
                const dailyMs = dailyAt && Number.isFinite(dailyAt.getTime()) ? dailyAt.getTime() : Date.now();
                const dailyUnread = dailyMs > lastReadMs ? 1 : 0;
                const total = Number(apptCounts?.total || 0) || 0;
                const pending = Number(apptCounts?.pending || 0) || 0;
                const approved = Number(apptCounts?.approved || 0) || 0;
                const completed = Number(apptCounts?.completed || 0) || 0;
                const cancelled = Number(apptCounts?.cancelled || 0) || 0;
                const message = `Today: Appointments ${total} (Pending ${pending}, Approved ${approved}, Completed ${completed}${cancelled ? `, Cancelled ${cancelled}` : ''}). Incidents ${incidentCount}. Low stock: Medicines ${lowMeds}, Supplies ${lowSupplies}. Restock pending ${restockPending}.`;

                items.unshift({
                    id: `daily:${todayKey}`,
                    type: 'daily_summary',
                    title: 'Daily Summary',
                    message,
                    createdAt: dailyAt.toISOString(),
                    unreadCount: dailyUnread,
                    meta: {
                        appointments: { total, pending, approved, completed, cancelled },
                        incidents: incidentCount,
                        lowStock: { medicines: lowMeds, supplies: lowSupplies },
                        restockPending
                    }
                });
            }


            const medsRows = await prisma.$queryRaw`
                SELECT id, name, stock, min_level, created_at, updated_at
                FROM public.medicines
                WHERE COALESCE(stock, 0) = 0 OR COALESCE(stock, 0) <= COALESCE(min_level, 5)
                ORDER BY COALESCE(stock, 0) ASC, updated_at DESC NULLS LAST, created_at DESC NULLS LAST
                LIMIT 8
            `.catch(() => []);
            const suppliesRows = await prisma.$queryRaw`
                SELECT id, item_name, stock, min_level, created_at, updated_at
                FROM public.supplies
                WHERE COALESCE(stock, 0) = 0 OR COALESCE(stock, 0) <= COALESCE(min_level, 10)
                ORDER BY COALESCE(stock, 0) ASC, updated_at DESC NULLS LAST, created_at DESC NULLS LAST
                LIMIT 8
            `.catch(() => []);

            const invItems = [];
            (Array.isArray(medsRows) ? medsRows : []).forEach((r) => {
                const id = r.id?.toString?.() ? r.id.toString() : String(r.id);
                const name = String(r.name || 'Medicine');
                const stock = Number(r.stock ?? 0) || 0;
                const minLevel = Number(r.min_level ?? 5) || 5;
                const status = stock === 0 ? 'Out of Stock' : stock <= minLevel ? 'Low Stock' : 'In Stock';
                const when = r.updated_at || r.created_at || null;
                const ms = when ? new Date(when).getTime() : 0;
                const unreadCount = ms > lastReadMs ? 1 : 0;
                invItems.push({
                    id: `inv:med:${id}`,
                    type: 'inventory',
                    title: 'Inventory Alert',
                    message: `${name} is ${status.toLowerCase()}`,
                    createdAt: when,
                    unreadCount,
                    meta: { source: 'medicines', itemId: id }
                });
            });
            (Array.isArray(suppliesRows) ? suppliesRows : []).forEach((r) => {
                const id = r.id?.toString?.() ? r.id.toString() : String(r.id);
                const name = String(r.item_name || 'Supply');
                const stock = Number(r.stock ?? 0) || 0;
                const minLevel = Number(r.min_level ?? 10) || 10;
                const status = stock === 0 ? 'Out of Stock' : stock <= minLevel ? 'Low Stock' : 'In Stock';
                const when = r.updated_at || r.created_at || null;
                const ms = when ? new Date(when).getTime() : 0;
                const unreadCount = ms > lastReadMs ? 1 : 0;
                invItems.push({
                    id: `inv:supply:${id}`,
                    type: 'inventory',
                    title: 'Inventory Alert',
                    message: `${name} is ${status.toLowerCase()}`,
                    createdAt: when,
                    unreadCount,
                    meta: { source: 'supplies', itemId: id }
                });
            });

            invItems.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
            items.push(...invItems.slice(0, 8));
        }

        // Pharmacists need the same server-backed notification behavior as the
        // Admin header, but with pharmacy-specific operational events.
        if (role === 'pharmacist') {
            const pharmacyItems = [];

            const prescriptionRows = await prisma.$queryRawUnsafe(
                `
                    SELECT p.id::text AS id,
                           p.doctor_name,
                           p.diagnosis,
                           p.created_at,
                           COALESCE(p.pharmacy_status, 'Pending') AS pharmacy_status,
                           pt.first_name AS patient_first_name,
                           pt.last_name AS patient_last_name
                    FROM public.prescriptions p
                    LEFT JOIN public.patients pt ON pt.id = p.patient_id
                    WHERE p.is_sent_to_pharmacy = true
                      AND lower(COALESCE(p.pharmacy_status, 'pending')) NOT IN ('dispensed', 'bought outside', 'cancelled', 'canceled')
                    ORDER BY p.created_at DESC NULLS LAST
                    LIMIT 12
                `
            ).catch(() => []);

            (Array.isArray(prescriptionRows) ? prescriptionRows : []).forEach((r) => {
                const when = r.created_at || null;
                const ms = when ? new Date(when).getTime() : 0;
                const patientName = `${String(r.patient_first_name || '')} ${String(r.patient_last_name || '')}`.trim() || 'Patient';
                const status = String(r.pharmacy_status || 'Pending').trim();
                pharmacyItems.push({
                    id: `pharmacy:rx:${String(r.id)}`,
                    type: 'prescription',
                    title: 'Prescription Ready for Review',
                    message: `${patientName} • ${String(r.diagnosis || 'Prescription')} • ${status}`,
                    createdAt: when,
                    unreadCount: ms > lastReadMs ? 1 : 0,
                    meta: { prescriptionId: String(r.id), severity: 'info', doctorName: r.doctor_name || null }
                });
            });

            const restockRows = await prisma.$queryRawUnsafe(
                `
                    SELECT id::text AS id, item_type, item_id::text AS item_id, item_name,
                           requested_qty, priority, status, updated_at, created_at
                    FROM public.restock_requests
                    WHERE lower(COALESCE(status, 'pending')) IN ('approved', 'in progress')
                    ORDER BY COALESCE(updated_at, created_at) DESC NULLS LAST
                    LIMIT 12
                `
            ).catch(() => []);

            (Array.isArray(restockRows) ? restockRows : []).forEach((r) => {
                const when = r.updated_at || r.created_at || null;
                const ms = when ? new Date(when).getTime() : 0;
                pharmacyItems.push({
                    id: `pharmacy:restock:${String(r.id)}`,
                    type: 'restock',
                    title: String(r.status || '').toLowerCase() === 'approved' ? 'Restock Request Approved' : 'Restock In Progress',
                    message: `${String(r.item_name || 'Inventory item')} • Qty ${Number(r.requested_qty || 0)} • ${String(r.priority || 'Normal')} priority`,
                    createdAt: when,
                    unreadCount: ms > lastReadMs ? 1 : 0,
                    meta: { requestId: String(r.id), itemId: String(r.item_id || ''), itemType: r.item_type || null, severity: 'success' }
                });
            });

            const medicineRows = await prisma.$queryRawUnsafe(
                `
                    SELECT id::text AS id, name, stock, min_level, expiry_date, updated_at
                    FROM public.medicines
                    WHERE COALESCE(stock, 0) <= COALESCE(min_level, 5)
                       OR (expiry_date IS NOT NULL AND expiry_date <= CURRENT_DATE + INTERVAL '30 days')
                    ORDER BY
                        CASE WHEN COALESCE(stock, 0) = 0 THEN 0 ELSE 1 END,
                        expiry_date ASC NULLS LAST,
                        updated_at DESC NULLS LAST
                    LIMIT 12
                `
            ).catch(() => []);

            (Array.isArray(medicineRows) ? medicineRows : []).forEach((r) => {
                const stock = Number(r.stock || 0);
                const minLevel = Number(r.min_level || 5);
                const expiry = r.expiry_date ? new Date(r.expiry_date) : null;
                const expired = expiry && Number.isFinite(expiry.getTime()) && expiry.getTime() < Date.now();
                const lowStock = stock <= minLevel;
                const when = r.updated_at || r.expiry_date || null;
                const ms = when ? new Date(when).getTime() : 0;
                const status = stock === 0
                    ? 'out of stock'
                    : expired
                        ? 'expired'
                        : lowStock
                            ? `low stock (${stock} remaining)`
                            : `expiring on ${expiry.toLocaleDateString('en-PH')}`;
                pharmacyItems.push({
                    id: `pharmacy:medicine:${String(r.id)}:${stock}:${expiry ? expiry.toISOString().slice(0, 10) : 'none'}`,
                    type: expired ? 'expiry' : 'inventory',
                    title: expired ? 'Expired Medicine' : lowStock ? 'Medicine Stock Alert' : 'Medicine Expiry Alert',
                    message: `${String(r.name || 'Medicine')} is ${status}.`,
                    createdAt: when,
                    unreadCount: ms > lastReadMs ? 1 : 0,
                    meta: { itemId: String(r.id), itemType: 'medicine', stock, minLevel, expiryDate: r.expiry_date || null, severity: stock === 0 || expired ? 'alert' : 'info' }
                });
            });

            const supplyRows = await prisma.$queryRawUnsafe(
                `
                    SELECT id::text AS id, item_name, stock, min_level, created_at
                    FROM public.supplies
                    WHERE COALESCE(stock, 0) <= COALESCE(min_level, 10)
                    ORDER BY COALESCE(stock, 0) ASC, created_at DESC NULLS LAST
                    LIMIT 8
                `
            ).catch(() => []);

            (Array.isArray(supplyRows) ? supplyRows : []).forEach((r) => {
                const stock = Number(r.stock || 0);
                const minLevel = Number(r.min_level || 10);
                const when = r.created_at || null;
                const ms = when ? new Date(when).getTime() : 0;
                pharmacyItems.push({
                    id: `pharmacy:supply:${String(r.id)}:${stock}`,
                    type: 'inventory',
                    title: 'Supply Stock Alert',
                    message: `${String(r.item_name || 'Supply')} is ${stock === 0 ? 'out of stock' : `low stock (${stock} remaining)`}.`,
                    createdAt: when,
                    unreadCount: ms > lastReadMs ? 1 : 0,
                    meta: { itemId: String(r.id), itemType: 'supply', stock, minLevel, severity: stock === 0 ? 'alert' : 'info' }
                });
            });

            pharmacyItems.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
            items.push(...pharmacyItems.slice(0, 24));
        }

        if (role === 'patient') {
            let patient = null;
            if (isUuid(patientId)) {
                patient = await prisma.patients.findFirst({
                    where: { id: patientId },
                    select: { id: true, email: true }
                }).catch(() => null);
                if (patient?.id && email) {
                    const stored = normalizeEmail(String(patient.email || ''));
                    if (stored && stored !== email) {
                        patient = null;
                    }
                }
            }
            if (!patient?.id && email) {
                patient = await prisma.patients.findFirst({
                    where: { email: { equals: email, mode: 'insensitive' } },
                    select: { id: true }
                }).catch(() => null);
            }
            if (patient?.id) {
                const rows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT r.id::text AS id,
                               r.type,
                               r.title,
                               r.url,
                               r.created_at AS "createdAt",
                               r.verified_at AS "verifiedAt",
                               r.verification_status AS "verificationStatus"
                        FROM lab_results r
                        WHERE r.patient_id = ${String(patient.id)}::uuid
                        ORDER BY COALESCE(r.verified_at, r.created_at) DESC
                        LIMIT 25
                    `
                ).catch(() => []);

                (Array.isArray(rows) ? rows : []).forEach((r) => {
                    const when = r.verifiedAt || r.createdAt || null;
                    const ms = when ? new Date(when).getTime() : 0;
                    const unreadCount = ms > lastReadMs ? 1 : 0;
                    const label = String(r.title || '').trim() || `${String(r.type || 'Test')} Result`;
                    const status = String(r.verificationStatus || 'pending').trim().toLowerCase() || 'pending';

                    let title = 'New Test Result';
                    let message = `${label} is now available.`;
                    let severity = 'success';
                    if (status === 'pending') {
                        title = 'Result Received';
                        message = `${label} was uploaded. Verification is in progress.`;
                        severity = 'info';
                    } else if (status === 'flagged') {
                        title = 'Result Needs Review';
                        message = `${label} needs review before final verification.`;
                        severity = 'info';
                    } else if (status === 'rejected') {
                        title = 'Result Rejected';
                        message = `${label} was rejected as invalid. Please contact the hospital if needed.`;
                        severity = 'alert';
                    }
                    items.push({
                        id: `lab:${String(r.id)}`,
                        type: 'lab_result',
                        title,
                        message,
                        createdAt: when,
                        unreadCount,
                        url: r.url || null,
                        pdfUrl: r.url || null,
                        fileUrl: r.url || null,
                        meta: { labResultId: String(r.id), verificationStatus: status, severity, url: r.url || null, pdfUrl: r.url || null, fileUrl: r.url || null }
                    });
                });

                const approvalRows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT
                            r.id::text AS id,
                            r.status,
                            r.requested_date AS "requestedDate",
                            r.requested_time AS "requestedTime",
                            r.service_name AS "serviceName",
                            r.service_type AS "serviceType",
                            r.reason,
                            r.appointment_id AS "appointmentId",
                            r.updated_at AS "updatedAt",
                            r.created_at AS "createdAt"
                        FROM appointment_approval_requests r
                        WHERE r.patient_id = ${String(patient.id)}::uuid
                        ORDER BY r.updated_at DESC, r.created_at DESC
                        LIMIT 25
                    `
                ).catch(() => []);

                (Array.isArray(approvalRows) ? approvalRows : []).forEach((r) => {
                    const when = r.updatedAt || r.createdAt || null;
                    const ms = when ? new Date(when).getTime() : 0;
                    const unreadCount = ms > lastReadMs ? 1 : 0;
                    const status = String(r.status || 'Pending').trim();
                    const serviceLabel = String(r.serviceName || r.serviceType || r.reason || 'Appointment').trim();
                    const title = status === 'Approved'
                        ? 'Appointment Approved'
                        : status === 'Rejected'
                            ? 'Appointment Rejected'
                            : status === 'Suggested'
                                ? 'Schedule Suggested'
                                : 'Appointment Update';
                    const message = status === 'Suggested'
                        ? `New schedule suggested for: ${serviceLabel}`
                        : `${serviceLabel} • ${status}`;
                    items.push({
                        id: `approval_patient:${String(r.id)}`,
                        type: 'approval_update',
                        title,
                        message,
                        createdAt: when,
                        unreadCount,
                        meta: { requestId: String(r.id), appointmentId: r.appointmentId ? String(r.appointmentId) : null, severity: status === 'Rejected' ? 'alert' : status === 'Approved' ? 'success' : 'info' }
                    });
                });

                const invoiceRows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT
                            i.id::text AS id,
                            i.status,
                            i.total_amount AS "totalAmount",
                            i.appointment_id AS "appointmentId",
                            i.updated_at AS "updatedAt",
                            i.created_at AS "createdAt",
                            COALESCE((SELECT max(p.created_at) FROM billing_payments p WHERE p.invoice_id = i.id), to_timestamp(0)) AS "lastPaymentAt"
                        FROM billing_invoices i
                        WHERE i.patient_id = ${String(patient.id)}::uuid
                        ORDER BY GREATEST(COALESCE(i.updated_at, to_timestamp(0)), COALESCE((SELECT max(p.created_at) FROM billing_payments p WHERE p.invoice_id = i.id), to_timestamp(0))) DESC
                        LIMIT 25
                    `
                ).catch(() => []);

                (Array.isArray(invoiceRows) ? invoiceRows : []).forEach((r) => {
                    const status = String(r.status || '').trim();
                    if (!status) return;
                    const when = r.lastPaymentAt && new Date(r.lastPaymentAt).getTime() > 0 ? r.lastPaymentAt : (r.updatedAt || r.createdAt || null);
                    const ms = when ? new Date(when).getTime() : 0;
                    const unreadCount = ms > lastReadMs ? 1 : 0;
                    const title = status === 'Paid'
                        ? 'Payment Received'
                        : status === 'Ready'
                            ? 'Payment Needed'
                            : status === 'Cancelled'
                                ? 'Invoice Cancelled'
                                : 'Billing Update';
                    const message = status === 'Paid'
                        ? 'Your payment has been recorded.'
                        : status === 'Ready'
                            ? 'Please proceed to cashier for payment.'
                            : `Invoice status: ${status}`;
                    items.push({
                        id: `invoice:${String(r.id)}`,
                        type: 'billing',
                        title,
                        message,
                        createdAt: when,
                        unreadCount,
                        meta: { invoiceId: String(r.id), appointmentId: r.appointmentId ? String(r.appointmentId) : null, severity: status === 'Paid' ? 'success' : status === 'Ready' ? 'alert' : 'info' }
                    });
                });
            }
        } else {
            const filters = [];
            if (displayName) filters.push(displayName);
            if (email) filters.push(email);
            if (filters.length) {
                const rows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT r.id::text AS id,
                               r.patient_id AS "patientId",
                               r.type,
                               r.title,
                               r.created_at AS "createdAt",
                               r.verified_at AS "verifiedAt",
                               r.verification_status AS "verificationStatus",
                               p.first_name AS "patientFirstName",
                               p.last_name AS "patientLastName"
                        FROM public.lab_results r
                        LEFT JOIN public.patients p ON p.id = r.patient_id
                        WHERE r.uploaded_by IN (${Prisma.join(filters)})
                        ORDER BY COALESCE(r.verified_at, r.created_at) DESC
                        LIMIT 25
                    `
                ).catch(() => []);

                (Array.isArray(rows) ? rows : []).forEach((r) => {
                    const patientName = `${String(r.patientFirstName || '')} ${String(r.patientLastName || '')}`.trim() || 'the patient';
                    const status = String(r.verificationStatus || 'pending').trim().toLowerCase() || 'pending';
                    const when = r.verifiedAt || r.createdAt || null;
                    const ms = when ? new Date(when).getTime() : 0;
                    const unreadCount = ms > lastReadMs ? 1 : 0;

                    let title = 'Result Uploaded';
                    let message = `Test result uploaded for ${patientName}`;
                    let severity = 'info';
                    if (status === 'rejected') {
                        title = 'Verification Failed';
                        message = `The file you sent to ${patientName} is not real or invalid.`;
                        severity = 'alert';
                    } else if (status === 'flagged') {
                        title = 'Verification Needs Review';
                        message = `The file you sent to ${patientName} needs review.`;
                        severity = 'info';
                    } else if (status === 'verified') {
                        title = 'Result Verified';
                        message = `Test result verified for ${patientName}`;
                        severity = 'success';
                    }

                    items.push({
                        id: `lab:${String(r.id)}`,
                        type: 'lab_result',
                        title,
                        message,
                        createdAt: when,
                        unreadCount,
                        meta: { labResultId: String(r.id), patientId: r.patientId ? String(r.patientId) : null, verificationStatus: status, severity }
                    });
                });
            }
        }

        const bucket = role === 'doctor' || role === 'nurse' || role === 'patient' || role === 'admin' ? role : 'staff';
        const annRows = await prisma.$queryRawUnsafe(
            `
                SELECT id, title, content, priority, target, author, pinned, expires_at, created_at
                FROM announcements
                WHERE (expires_at IS NULL OR expires_at > NOW())
                  AND (lower(coalesce(target, 'all')) = 'all' OR lower(coalesce(target, 'all')) = $1)
                ORDER BY pinned DESC, created_at DESC
                LIMIT 20
            `,
            bucket
        ).catch(() => []);

        (Array.isArray(annRows) ? annRows : []).forEach((a) => {
            const id = a.id?.toString?.() ? a.id.toString() : String(a.id);
            const when = a.created_at || null;
            const ms = when ? new Date(when).getTime() : 0;
            const unreadCount = ms > lastReadMs ? 1 : 0;
            const pri = String(a.priority || 'Normal').trim().toLowerCase();
            const severity = pri === 'urgent' ? 'alert' : pri === 'normal' ? 'success' : 'info';
            items.push({
                id: `ann:${id}`,
                type: 'announcement',
                title: String(a.title || 'Announcement'),
                message: String(a.content || ''),
                createdAt: when,
                unreadCount,
                meta: { severity, author: a.author || 'Admin', priority: a.priority || 'Normal', target: a.target || 'All' }
            });
        });

        items.sort((a, b) => {
            const ap = a?.type === 'greeting' ? 1 : 0;
            const bp = b?.type === 'greeting' ? 1 : 0;
            if (ap !== bp) return bp - ap;
            return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
        });
        const totalUnread = items.reduce((acc, it) => acc + (Number(it.unreadCount || 0) || 0), 0);
        res.json({ unreadCount: totalUnread, items });
    } catch (err) {
        sendError(res, err, 'Unable to update staff record.');
    }
});

router.get('/notifications/stream', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    const role = normalizeRole(req.auth?.role || '');
    const email = normalizeEmail(req.auth?.email || '');
    const explicitName = '';
    if (!role || !email) return res.status(401).json({ message: 'Unauthorized' });

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const safeSend = (event, data) => {
        try {
            if (event) res.write(`event: ${event}\n`);
            res.write(`data: ${JSON.stringify(data)}\n\n`);
        } catch (_) {}
    };

    let closed = false;
    let timer = null;
    let keepAlive = null;
    const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        if (keepAlive) clearInterval(keepAlive);
        try {
            res.end();
        } catch (_) {}
    };

    req.on('close', close);
    req.on('end', close);
    req.on('error', close);

    safeSend('hello', { ok: true });

    const found = await findUserByEmail(email).catch(() => null);
    const displayName = explicitName || inferDisplayNameFromUser(found, email);
    let lastSig = '';
    let tickRunning = false;

    const computeSig = async () => {
        try {
            const computeLabMsForUploader = async () => {
                const by = [];
                if (displayName) by.push(Prisma.sql`r.uploaded_by = ${displayName}`);
                if (email) by.push(Prisma.sql`r.uploaded_by = ${email}`);
                if (!by.length) return 0;
                const whereClause = Prisma.sql`WHERE (${Prisma.join(by, ' OR ')})`;
                const rows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT max(COALESCE(r.verified_at, r.created_at)) AS max_ts
                        FROM lab_results r
                        ${whereClause}
                    `
                ).catch(() => []);
                const row = Array.isArray(rows) ? rows[0] : null;
                const ms = row?.max_ts ? new Date(row.max_ts).getTime() : 0;
                return Number.isFinite(ms) ? ms : 0;
            };

            const computeLabMsForPatient = async () => {
                const patient = await prisma.patients.findFirst({
                    where: { email: { equals: email, mode: 'insensitive' } },
                    select: { id: true }
                }).catch(() => null);
                if (!patient?.id) return 0;
                const rows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT max(COALESCE(r.verified_at, r.created_at)) AS max_ts
                        FROM lab_results r
                        WHERE r.patient_id = ${String(patient.id)}::uuid
                    `
                ).catch(() => []);
                const row = Array.isArray(rows) ? rows[0] : null;
                const ms = row?.max_ts ? new Date(row.max_ts).getTime() : 0;
                return Number.isFinite(ms) ? ms : 0;
            };

            const computeAnnMs = async (bucket) => {
                const b = String(bucket || '').trim().toLowerCase() || 'all';
                const rows = await prisma.$queryRawUnsafe(
                    `
                        SELECT max(created_at) AS max_ts
                        FROM announcements
                        WHERE (expires_at IS NULL OR expires_at > NOW())
                          AND (lower(coalesce(target, 'all')) = 'all' OR lower(coalesce(target, 'all')) = $1)
                    `,
                    b
                ).catch(() => []);
                const row = Array.isArray(rows) ? rows[0] : null;
                const ms = row?.max_ts ? new Date(row.max_ts).getTime() : 0;
                return Number.isFinite(ms) ? ms : 0;
            };

            if (role === 'admin') {
                const rows = await prisma.$queryRaw`
                    SELECT GREATEST(
                        COALESCE((SELECT max(updated_at) FROM public.medicines), to_timestamp(0)),
                        COALESCE((SELECT max(updated_at) FROM public.supplies), to_timestamp(0)),
                        COALESCE((SELECT max(updated_at) FROM restock_requests), to_timestamp(0))
                    ) AS max_ts
                `.catch(() => []);
                const row = Array.isArray(rows) ? rows[0] : null;
                const ms = row?.max_ts ? new Date(row.max_ts).getTime() : 0;
                return `admin:${ms}`;
            }

            if (role === 'patient') {
                const labMs = await computeLabMsForPatient();
                const annMs = await computeAnnMs('patient');
                const approvalRows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT max(r.updated_at) AS max_ts
                        FROM appointment_approval_requests r
                        JOIN patients p ON p.id = r.patient_id
                        WHERE lower(coalesce(p.email,'')) = lower(${email})
                    `
                ).catch(() => []);
                const approvalRow = Array.isArray(approvalRows) ? approvalRows[0] : null;
                const approvalMs = approvalRow?.max_ts ? new Date(approvalRow.max_ts).getTime() : 0;
                const billRows = await prisma.$queryRaw(
                    Prisma.sql`
                        SELECT GREATEST(
                            COALESCE((SELECT max(updated_at) FROM billing_invoices WHERE patient_id = p.id), to_timestamp(0)),
                            COALESCE((SELECT max(created_at) FROM billing_payments WHERE invoice_id IN (SELECT id FROM billing_invoices WHERE patient_id = p.id)), to_timestamp(0))
                        ) AS max_ts
                        FROM patients p
                        WHERE lower(coalesce(p.email,'')) = lower(${email})
                        LIMIT 1
                    `
                ).catch(() => []);
                const billRow = Array.isArray(billRows) ? billRows[0] : null;
                const billMs = billRow?.max_ts ? new Date(billRow.max_ts).getTime() : 0;
                const merged = Math.max(labMs, annMs, Number.isFinite(approvalMs) ? approvalMs : 0, Number.isFinite(billMs) ? billMs : 0);
                return `patient:${merged}`;
            }

            if (role === 'doctor' || role === 'nurse') {
                const filterField = role === 'doctor' ? 'doctor_name' : 'nurse_name';
                const rows = await prisma.$queryRawUnsafe(
                    `
                        WITH base AS (
                            SELECT id, updated_at
                            FROM appointment_approval_requests
                            WHERE regexp_replace(regexp_replace(lower(coalesce(${filterField}, '')), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
                                = regexp_replace(regexp_replace(lower($1), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
                        ),
                        rmax AS (SELECT max(updated_at) AS rmax FROM base),
                        mmax AS (
                            SELECT max(m.created_at) AS mmax
                            FROM appointment_messages m
                            JOIN base b ON b.id = m.request_id
                        )
                        SELECT GREATEST(COALESCE(rmax, to_timestamp(0)), COALESCE(mmax, to_timestamp(0))) AS max_ts
                        FROM rmax, mmax
                    `,
                    displayName
                ).catch(() => []);
                const row = Array.isArray(rows) ? rows[0] : null;
                const approvalMs = row?.max_ts ? new Date(row.max_ts).getTime() : 0;
                const labMs = await computeLabMsForUploader();
                const annMs = await computeAnnMs(role);
                const merged = Math.max(Number.isFinite(approvalMs) ? approvalMs : 0, Number.isFinite(labMs) ? labMs : 0, annMs);
                return `${role}:${merged}`;
            }

            const labMs = await computeLabMsForUploader();
            const annMs = await computeAnnMs('staff');
            return `${role}:${Math.max(labMs, annMs)}`;
        } catch (_) {
            return '';
        }
    };

    const tick = async () => {
        if (closed || tickRunning) return;
        tickRunning = true;
        try {
            const sig = await computeSig();
            if (!sig || sig === lastSig) return;
            lastSig = sig;
            safeSend('notif', { sig });
        } finally {
            tickRunning = false;
        }
    };

    keepAlive = setInterval(() => {
        if (closed) return;
        try {
            res.write(`:keep-alive ${Date.now()}\n\n`);
        } catch (_) {
            close();
        }
    }, 25000);

    await tick();
    // This is a recovery signal, not clinical telemetry. A slower single-flight
    // check prevents one slow Nano query from piling up behind the next tick.
    timer = setInterval(tick, 30000);
});

router.post('/notifications/mark-all-read', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const { role, email, explicitName } = inferRequester(req);
        if (!role || !email) return res.status(401).json({ message: 'Unauthorized' });

        const nowIso = new Date().toISOString();

        if (role !== 'doctor' && role !== 'nurse') {
            const payload = JSON.stringify({ notificationsLastReadAt: nowIso });
            await prisma.$queryRawUnsafe(
                `
                    INSERT INTO user_settings (user_email, user_role, prefs, created_at, updated_at)
                    VALUES ($1, $2, $3::jsonb, now(), now())
                    ON CONFLICT (user_email, user_role)
                    DO UPDATE SET prefs = user_settings.prefs || EXCLUDED.prefs, updated_at = now()
                `,
                email,
                role,
                payload
            ).catch(() => null);
            return res.json({ ok: true });
        }

        const found = await findUserByEmail(email);
        const displayName = explicitName || inferDisplayNameFromUser(found, email);

        const filterField = role === 'doctor' ? 'doctor_name' : 'nurse_name';
        const readField = role === 'doctor' ? 'doctor_last_read_at' : 'nurse_last_read_at';

        await prisma.$executeRawUnsafe(
            `
                UPDATE appointment_approval_requests
                SET ${readField} = now(), updated_at = now()
                WHERE regexp_replace(regexp_replace(lower(coalesce(${filterField}, '')), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
                    = regexp_replace(regexp_replace(lower($1), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
            `,
            displayName
        );

        const payload = JSON.stringify({ notificationsLastReadAt: nowIso });
        await prisma.$queryRawUnsafe(
            `
                INSERT INTO user_settings (user_email, user_role, prefs, created_at, updated_at)
                VALUES ($1, $2, $3::jsonb, now(), now())
                ON CONFLICT (user_email, user_role)
                DO UPDATE SET prefs = user_settings.prefs || EXCLUDED.prefs, updated_at = now()
            `,
            email,
            role,
            payload
        ).catch(() => null);

        res.json({ ok: true });
    } catch (err) {
        sendError(res, err, 'Unable to update staff account.');
    }
});

router.post('/notifications/mark-read', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const { role, email, explicitName } = inferRequester(req);
        if (!role || !email) return res.status(401).json({ message: 'Unauthorized' });

        const nowIso = new Date().toISOString();

        if (role !== 'doctor' && role !== 'nurse') {
            const payload = JSON.stringify({ notificationsLastReadAt: nowIso });
            await prisma.$queryRawUnsafe(
                `
                    INSERT INTO user_settings (user_email, user_role, prefs, created_at, updated_at)
                    VALUES ($1, $2, $3::jsonb, now(), now())
                    ON CONFLICT (user_email, user_role)
                    DO UPDATE SET prefs = user_settings.prefs || EXCLUDED.prefs, updated_at = now()
                `,
                email,
                role,
                payload
            ).catch(() => null);
            return res.json({ ok: true });
        }

        const rawId = String(req.body?.id || '').trim();
        const requestId = rawId.startsWith('approval:') ? rawId.slice('approval:'.length) : rawId;
        if (!requestId) return res.status(400).json({ message: 'id is required' });

        const found = await findUserByEmail(email);
        const displayName = explicitName || inferDisplayNameFromUser(found, email);

        const filterField = role === 'doctor' ? 'doctor_name' : 'nurse_name';
        const readField = role === 'doctor' ? 'doctor_last_read_at' : 'nurse_last_read_at';

        await prisma.$executeRawUnsafe(
            `
                UPDATE appointment_approval_requests
                SET ${readField} = now(), updated_at = now()
                WHERE id = $1::bigint
                  AND regexp_replace(regexp_replace(lower(coalesce(${filterField}, '')), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
                    = regexp_replace(regexp_replace(lower($2), '^(dr\\.?\\s*|nurse\\s*)', ''), '\\s+', ' ', 'g')
            `,
            BigInt(requestId),
            displayName
        );

        const payload = JSON.stringify({ notificationsLastReadAt: nowIso });
        await prisma.$queryRawUnsafe(
            `
                INSERT INTO user_settings (user_email, user_role, prefs, created_at, updated_at)
                VALUES ($1, $2, $3::jsonb, now(), now())
                ON CONFLICT (user_email, user_role)
                DO UPDATE SET prefs = user_settings.prefs || EXCLUDED.prefs, updated_at = now()
            `,
            email,
            role,
            payload
        ).catch(() => null);

        res.json({ ok: true });
    } catch (err) {
        sendError(res, err, 'Unable to update staff account.');
    }
});

// READ One
router.get('/:id', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const result = await findUserById(req.params.id);
        if (result) {
            const requesterRole = normalizeRole(req.auth?.role || '');
            const requesterEmail = normalizeEmail(req.auth?.email || '');
            const targetEmail = normalizeEmail(result.user?.email || '');
            if (requesterRole !== 'admin' && (!requesterEmail || requesterEmail !== targetEmail)) {
                return res.status(403).json({ message: 'You can only view your own staff profile.' });
            }
            const user = { ...safeAccountResponse(result.user), id: result.user.id ? result.user.id.toString() : undefined };
            if (user.contact_number) user.contact_number = user.contact_number.toString();
            res.json(user);
        }
        else res.status(404).json({ message: "User not found" });
    } catch (err) {
        res.status(500).json(err);
    }
});

router.delete('/by-email', requireRole(['admin']), async (req, res) => {
    return res.status(410).json({ message: 'Force deletion by email has been retired. Deactivate the staff account from Staff Management instead.' });
});

// UPDATE
router.put('/:id', requireRole(STAFF_ACCOUNT_TYPES), async (req, res) => {
    try {
        const result = await findUserById(req.params.id);
        if (!result) return res.status(404).json({ message: "User not found" });
        
        const { user, model } = result;
        const originalRole = normalizeRole(user.account_type || user.roles || (model === 'doctors' ? 'doctor' : model === 'nurses' ? 'nurse' : 'staff'));
        const explicitRole = req.body?.accountType ?? req.body?.account_type;
        if (explicitRole !== undefined && normalizeRole(explicitRole) !== originalRole) {
            return res.status(409).json({ message: 'Changing an account to a different role requires a controlled migration and is not allowed from profile editing.' });
        }

        const profileRequesterRole = normalizeRole(req.headers['x-user-role'] || '');
        const profileRequesterEmail = normalizeEmail(req.headers['x-user-email'] || '');
        if (profileRequesterRole !== 'admin' && (!profileRequesterEmail || profileRequesterEmail !== normalizeEmail(user.email || ''))) {
            return res.status(403).json({ message: 'You can only update your own profile.' });
        }
        if (profileRequesterRole !== 'admin') {
            const restrictedFieldError = nonAdminProfileFieldError(req.body);
            if (restrictedFieldError) return res.status(403).json({ message: restrictedFieldError });
        }
        if (profileRequesterRole === 'nurse' && originalRole === 'nurse') {
            const assignedDepartment = normalizeNurseDepartment(user.specialization || user.department);
            const requestedDepartment = normalizeNurseDepartment(req.body?.specialization ?? req.body?.department ?? assignedDepartment);
            if (!assignedDepartment || !requestedDepartment || requestedDepartment !== assignedDepartment) {
                return res.status(403).json({ message: 'Only an administrator can change a nurse department or specialization.' });
            }
        }

        // ---- Backend update validation (required fields + email/phone format) ----
        const bodyErrors = [];
        const cleanStr = (v) => String(v || "").trim();
        const isValidPHPhone = (v) => /^(\+?63\s?|0)9\d{9}$/.test(String(cleanStr(v)).replace(/[\s\-()]/g, ''));
        const isValidEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanStr(v));
        const isValidName = (v) => { const s = cleanStr(v); return !!s && /^[A-Za-zÑñ][A-Za-zÑñ' .\-]*$/.test(s); };

        const firstNameIn = req.body?.firstName ?? req.body?.first_name ?? (model === 'accounts' ? undefined : user?.first_name);
        const lastNameIn = req.body?.lastName ?? req.body?.last_name ?? (model === 'accounts' ? undefined : user?.last_name);
        const middleNameIn = req.body?.middleName ?? req.body?.middle_name ?? (model === 'accounts' ? undefined : user?.middle_name);
        const phoneIn = req.body?.phone ?? user?.phone ?? user?.contact_number;
        const emailIn = req.body?.email ?? user?.email;

        const firstNameClean = cleanStr(firstNameIn);
        const lastNameClean = cleanStr(lastNameIn);
        const middleNameClean = cleanStr(middleNameIn);
        const phoneClean = cleanStr(phoneIn);
        const emailClean = emailIn ? normalizeEmail(emailIn) : '';

        if (model !== 'accounts') {
            if (!firstNameClean || firstNameClean.length < 2) bodyErrors.push("First Name is required (at least 2 characters).");
            else if (firstNameClean.length > 80) bodyErrors.push("First Name must be 80 characters or fewer.");
            else if (!isValidName(firstNameClean)) bodyErrors.push("First Name contains invalid characters.");
            if (!lastNameClean || lastNameClean.length < 2) bodyErrors.push("Last Name is required (at least 2 characters).");
            else if (lastNameClean.length > 80) bodyErrors.push("Last Name must be 80 characters or fewer.");
            else if (!isValidName(lastNameClean)) bodyErrors.push("Last Name contains invalid characters.");
            if (middleNameClean && !isValidName(middleNameClean)) bodyErrors.push("Middle Name contains invalid characters.");
        }
        if (!emailClean) bodyErrors.push("Email is required.");
        else if (emailClean.length > 254) bodyErrors.push("Email must be 254 characters or fewer.");
        else if (!isValidEmail(emailClean)) bodyErrors.push("Invalid email address format.");

        if (model === 'accounts') {
            // accounts model: phone maps to contact_number BigInt string; required to be 11-digit PH 09xxxxxxxxx if provided
            if (phoneClean) {
                if (!isValidPHPhone(phoneClean)) bodyErrors.push("Invalid PH phone number. Use format: 09XX XXX XXXX or +63 9XX XXX XXXX.");
            }
        } else if (model === 'nurses' || model === 'doctors') {
            if (!phoneClean) bodyErrors.push("Phone number is required.");
            else if (!isValidPHPhone(phoneClean)) bodyErrors.push("Invalid PH phone number. Use format: 09XX XXX XXXX or +63 9XX XXX XXXX.");
        }
        if (req.body?.streetAddress !== undefined && cleanStr(req.body.streetAddress).length > 0 && cleanStr(req.body.streetAddress).length < 5) {
            bodyErrors.push("Street Address, if provided, must be at least 5 characters.");
        }
        if (req.body?.city !== undefined && cleanStr(req.body.city) && /\d/.test(cleanStr(req.body.city))) {
            bodyErrors.push("City / Municipality must not contain digits.");
        }
        if (bodyErrors.length > 0) {
            return res.status(400).json({
                message: bodyErrors.join(" | "),
                field: bodyErrors.some((m) => m.includes("Email")) ? "email" : bodyErrors.some((m) => m.includes("Phone")) ? "phone" : bodyErrors.some((m) => m.includes("First")) ? "firstName" : bodyErrors.some((m) => m.includes("Last")) ? "lastName" : undefined
            });
        }
        // If email is being changed, enforce unique across ALL models (admin self-edit + admin → staff edit)
        const currentEmail = user?.email ? normalizeEmail(user.email) : '';
        if (emailClean && emailClean !== currentEmail) {
            const e = emailClean;
            const [existingStaff, existingNurse, existingDoctor, existingAccount, existingPatient] = await Promise.all([
                prisma.staff.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.nurses.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.doctors.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.accounts.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } }),
                prisma.patients.findFirst({ where: { email: { equals: e, mode: 'insensitive' } } })
            ]);
            if (existingStaff || existingNurse || existingDoctor || existingAccount || existingPatient) {
                return res.status(400).json({ field: "email", message: `Email "${e}" is already registered.` });
            }
        }

        const updateWhere = model === 'accounts' ? { id: Number(req.params.id) } : { id: req.params.id };

        const hasPasswordUpdate = Boolean(req.body.password);
        const providedCurrentPassword = typeof req.body.currentPassword === 'string' ? req.body.currentPassword : '';

        if (hasPasswordUpdate && !user?.password) {
            return res.status(400).json({ message: "Cannot update password for this account type" });
        }

        // Admins may update staff profile fields without knowing the staff
        // member's password. Non-admin self-service changes still require the
        // account's current password.
        const requesterRole = normalizeRole(req.headers['x-user-role'] || '');
        const requesterIsAdmin = requesterRole === 'admin';
        const hasAnyDataChange = Object.keys(req.body || {}).some(k => !['id', '_id', 'requiresPasswordAuth', 'currentPassword'].includes(k));
        const needsCurrentPassword = !requesterIsAdmin && Boolean(hasPasswordUpdate || hasAnyDataChange || (typeof req.body.requiresPasswordAuth !== 'undefined' && req.body.requiresPasswordAuth) || providedCurrentPassword);

        if (needsCurrentPassword) {
            if (!providedCurrentPassword) {
                return res.status(400).json({ message: "Current password is required to save profile changes." });
            }
            if (user?.password) {
                let isMatch = false;
                try {
                    if (/^\$2[aby]\$/.test(String(user.password || ''))) {
                        isMatch = await bcrypt.compare(providedCurrentPassword, String(user.password));
                    } else {
                        isMatch = String(providedCurrentPassword) === String(user.password);
                        if (isMatch) {
                            try {
                                const salt = await bcrypt.genSalt(10);
                                await prisma[model].update({ where: updateWhere, data: { password: await bcrypt.hash(String(user.password), salt) } });
                            } catch (_ignore) { /* ignore */ }
                        }
                    }
                } catch (_bcErr) { /* ignore */ }
                if (!isMatch) {
                    return res.status(400).json({ message: "Incorrect current password." });
                }
            }
        }
        if (providedCurrentPassword) {
            delete req.body.currentPassword;
        }

        // If password is being updated (new password), use save() to trigger hashing
        if (req.body.password) {
            // Trim the password to avoid accidental whitespace issues
            const trimmedPassword = req.body.password.trim();
            req.body.password = trimmedPassword;

            const pwErrors = [];
            // Validate password strength (11 chars, special char, number)
            if (trimmedPassword.length < 11) pwErrors.push("11 characters");
            if (trimmedPassword.length > 128) pwErrors.push("no more than 128 characters");
            if (!/[A-Z]/.test(trimmedPassword)) pwErrors.push("uppercase letter");
            if (!/[a-z]/.test(trimmedPassword)) pwErrors.push("lowercase letter");
            if (!/[^A-Za-z0-9]/.test(trimmedPassword)) pwErrors.push("special character");
            if (!/[0-9]/.test(trimmedPassword)) pwErrors.push("number");
            if (trimmedPassword === providedCurrentPassword) pwErrors.push("a value different from the current password");
            if (pwErrors.length > 0) {
                 return res.status(400).json({ message: `Password must contain at least: ${pwErrors.join(", ")}.` });
            }
            
            const salt = await bcrypt.genSalt(10);
            req.body.password = await bcrypt.hash(trimmedPassword, salt);
        }

        const { currentPassword, requiresPasswordAuth, _id, id, newPassword, confirmNewPassword, profilePicture, avatarUrl, avatar_url, department, phone, role, accountType, account_type, specialization, linkedDoctorId, linked_doctor_id, ...restData } = req.body;
        
        let updateData = { ...restData };
        if (hasPasswordUpdate) updateData.session_version = { increment: 1 };
        if (emailClean && updateData.email !== undefined) updateData.email = emailClean;
        if (model !== 'accounts') {
            // The API accepts the frontend's camelCase fields, while Prisma uses
            // snake_case columns for staff/nurse/doctor records.
            if (firstNameClean) updateData.first_name = firstNameClean;
            if (lastNameClean) updateData.last_name = lastNameClean;
            delete updateData.firstName;
            delete updateData.lastName;
        } else {
            // Accounts has a single `name` column, not firstName/lastName.
            if (req.body?.firstName !== undefined || req.body?.lastName !== undefined) {
                updateData.name = `${firstNameClean} ${lastNameClean}`.trim() || user.name;
            }
            delete updateData.firstName;
            delete updateData.lastName;
        }
        
        if (model === 'accounts') {
            if (phoneClean) {
                // contact_number is BigInt in prisma schema
                const sanitizedPhone = phoneClean.replace(/\D/g, '');
                updateData.contact_number = sanitizedPhone ? BigInt(sanitizedPhone) : null;
            }
            delete updateData.department;
            delete updateData.phone;
        } else if (model === 'doctors') {
            if (phoneClean) {
                updateData.phone = phoneClean;
            }
            delete updateData.department;
        } else if (model === 'nurses') {
            if (phoneClean) {
                updateData.phone = phoneClean;
            }
            if (department !== undefined) {
                updateData.department = department;
            }
        } else if (model === 'staff') {
            // staff model DOES NOT have phone or department in prisma schema
            delete updateData.phone;
            delete updateData.department;
        }

        if (model === 'accounts' && department !== undefined) await ensureUserSettingsSchema();
        const updatedUser = await prisma.$transaction(async tx => {
            const updatedUser = await tx[model].update({
                where: updateWhere,
                data: updateData
            });

            if (model === 'accounts' && department !== undefined) {
                const payload = JSON.stringify({ profileDepartment: String(department || '').trim() });
                await tx.$executeRawUnsafe(
                    `INSERT INTO public.user_settings (user_email, user_role, prefs, created_at, updated_at)
                     VALUES ($1, $2, $3::jsonb, now(), now())
                     ON CONFLICT (user_email, user_role)
                     DO UPDATE SET prefs = user_settings.prefs || EXCLUDED.prefs, updated_at = now()`,
                    normalizeEmail(updatedUser.email || emailClean),
                    originalRole,
                    payload
                );
            }

            const auditFields = ['name', 'first_name', 'last_name', 'email', 'phone', 'contact_number', 'department', 'specialization', 'status'];
            const before = Object.fromEntries(auditFields.filter((key) => user[key] !== undefined).map((key) => [key, typeof user[key] === 'bigint' ? user[key].toString() : user[key]]));
            const after = Object.fromEntries(auditFields.filter((key) => updatedUser[key] !== undefined).map((key) => [key, typeof updatedUser[key] === 'bigint' ? updatedUser[key].toString() : updatedUser[key]]));
            await tx.activity_logs.create({
                data: {
                    actor_name: normalizeEmail(req.auth?.email || req.headers['x-user-email'] || '') || 'staff',
                    role: requesterRole || 'staff',
                    action: 'Update Staff',
                    target: emailClean || String(req.params.id),
                    details: JSON.stringify({ model, before, after }).slice(0, 3000)
                }
            });
            return updatedUser;
        });
        router._staffListCache = null;
        
        const { password: _password, reset_password_token: _resetToken, reset_password_expires: _resetExpiry, ...safeUpdatedUser } = updatedUser;
        const sessionToken = createSessionToken({
            id: updatedUser.id,
            email: updatedUser.email,
            role: originalRole,
            sessionVersion: updatedUser.session_version
        });
        const resUser = { ...safeUpdatedUser, id: updatedUser.id ? updatedUser.id.toString() : undefined, sessionToken };
        if (resUser.contact_number) resUser.contact_number = resUser.contact_number.toString();
        resUser.phone = updatedUser.phone || accountPhoneForResponse(updatedUser.contact_number);
        resUser.department = updatedUser.department || String(department || '').trim();
        res.json(resUser);
    } catch (err) {
        console.error("Error in PUT /:id:", err);
        if (err.code === 'P2002') {
            return res.status(400).json({ message: `Duplicate field error: ${err.meta.target.join(', ')}` });
        }
        res.status(500).json({ message: "Internal Server Error" });
    }
});

// DELETE
router.delete('/:id', requireRole(['admin']), async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const result = await findUserById(id);
        if (!result) return res.status(404).json({ message: "User not found" });

        const email = (result.user && result.user.email) ? normalizeEmail(result.user.email) : '';
        const displayName = inferDisplayNameFromUser(result, email);
        const confirmation = String(req.body?.confirmation || '').trim();
        if (!confirmation || confirmation.localeCompare(displayName, undefined, { sensitivity: 'accent' }) !== 0) {
            return res.status(400).json({ message: `Type "${displayName}" exactly to deactivate this account.` });
        }

        const actorEmail = normalizeEmail(req.auth?.email || req.headers['x-user-email'] || '');
        const targetRole = normalizeRole(result.user.account_type || result.user.roles || '');
        let activeAdminCount = Number.POSITIVE_INFINITY;
        if (targetRole === 'admin') {
            const adminRows = await prisma.$queryRaw`
                SELECT COUNT(DISTINCT lower(email))::int AS count
                FROM (
                    SELECT email FROM public.staff WHERE lower(coalesce(account_type, '')) = 'admin' AND is_active = true
                    UNION ALL
                    SELECT email FROM public.accounts WHERE lower(coalesce(roles, '')) = 'admin' AND is_active = true
                ) active_admins
                WHERE email IS NOT NULL
            `;
            activeAdminCount = Number(Array.isArray(adminRows) ? adminRows[0]?.count : 0);
        }
        const safetyBlock = adminDeactivationBlock({ actorEmail, targetEmail: email, targetRole, activeAdminCount });
        if (safetyBlock) {
            return res.status(409).json({ message: safetyBlock });
        }

        const archivedBy = actorEmail || 'admin';
        const archiveData = {
            is_active: false,
            archived_at: new Date(),
            archived_by: archivedBy,
            status: 'Offline',
            reset_password_token: null,
            reset_password_expires: null,
            session_version: { increment: 1 }
        };
        const auditEntry = prisma.activity_logs.create({
            data: {
                actor_name: archivedBy,
                role: 'Admin',
                action: 'Deactivate User',
                details: `Deactivated ${displayName} (${targetRole || 'staff'}); login disabled and pending invitations revoked. Historical records retained.`,
                target: email || id
            }
        });
        if (email) {
            await prisma.$transaction([
                prisma.staff.updateMany({ where: { email: { equals: email, mode: 'insensitive' } }, data: archiveData }),
                prisma.nurses.updateMany({ where: { email: { equals: email, mode: 'insensitive' } }, data: archiveData }),
                prisma.doctors.updateMany({ where: { email: { equals: email, mode: 'insensitive' } }, data: archiveData }),
                prisma.accounts.updateMany({ where: { email: { equals: email, mode: 'insensitive' } }, data: archiveData }),
                auditEntry
            ]);
        } else {
            const archiveWhere = result.model === 'accounts' ? { id: Number(id) } : { id };
            await prisma.$transaction([
                prisma[result.model].update({ where: archiveWhere, data: archiveData }),
                auditEntry
            ]);
        }
        router._staffListCache = null;

        res.json({ success: true, message: "Staff account deactivated. Historical records were preserved.", email: email || null });
    } catch (err) {
        res.status(500).json({ message: "Server error" });
    }
});

router.post('/:id/reactivate', requireRole(['admin']), reactivationRateLimit, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const result = await findUserById(id);
        if (!result) return res.status(404).json({ message: 'Staff account not found.' });
        if (result.user.is_active !== false) return res.status(409).json({ message: 'This staff account is already active.' });

        const email = normalizeEmail(result.user.email || '');
        if (!email) return res.status(409).json({ message: 'This archived account has no valid email address and cannot be reactivated.' });

        const displayName = inferDisplayNameFromUser(result, email);
        const confirmation = String(req.body?.confirmation || '').trim();
        if (!confirmation || confirmation.localeCompare(displayName, undefined, { sensitivity: 'accent' }) !== 0) {
            return res.status(400).json({ message: `Type "${displayName}" exactly to reactivate this account.` });
        }

        const activeMatches = await findAllUsersByEmail(email);
        if (activeMatches.length > 0) {
            return res.status(409).json({ message: 'An active account already uses this email address. Resolve that account before reactivating this one.' });
        }

        const archivedMatches = [];
        for (const model of ['staff', 'nurses', 'doctors', 'accounts']) {
            const user = await prisma[model].findFirst({
                where: { email: { equals: email, mode: 'insensitive' }, is_active: false }
            }).catch(() => null);
            if (user) archivedMatches.push({ model, user });
        }
        const canonical = selectCanonicalAccount(archivedMatches);
        if (!canonical.selected || canonical.conflicting) {
            return res.status(409).json({ message: 'Conflicting archived account records must be resolved before this account can be reactivated.' });
        }

        const invitation = createPasswordResetToken();
        const lockedPassword = await bcrypt.hash(crypto.randomBytes(48).toString('base64url'), 10);
        const actorEmail = normalizeEmail(req.auth?.email || req.headers['x-user-email'] || '') || 'admin';
        const targetRole = normalizeRole(result.user.account_type || result.user.roles || (result.model === 'doctors' ? 'doctor' : result.model === 'nurses' ? 'nurse' : 'staff'));
        const reactivateData = {
            is_active: true,
            archived_at: null,
            archived_by: null,
            status: 'Offline',
            password: lockedPassword,
            must_change_password: true,
            reset_password_token: invitation.tokenHash,
            reset_password_expires: invitation.expiresAt,
            session_version: { increment: 1 }
        };

        await prisma.$transaction([
            prisma.staff.updateMany({ where: { email: { equals: email, mode: 'insensitive' }, is_active: false }, data: reactivateData }),
            prisma.nurses.updateMany({ where: { email: { equals: email, mode: 'insensitive' }, is_active: false }, data: reactivateData }),
            prisma.doctors.updateMany({ where: { email: { equals: email, mode: 'insensitive' }, is_active: false }, data: reactivateData }),
            prisma.accounts.updateMany({ where: { email: { equals: email, mode: 'insensitive' }, is_active: false }, data: reactivateData }),
            prisma.activity_logs.create({
                data: {
                    actor_name: actorEmail,
                    role: 'Admin',
                    action: 'Reactivate User',
                    details: `Reactivated ${displayName} (${targetRole}); old password invalidated and a new setup link issued.`,
                    target: email
                }
            })
        ]);

        router._staffListCache = null;
        const delivery = await deliverStaffInvitation({ name: displayName, email, rawToken: invitation.token });
        return res.status(delivery.invitationSent ? 200 : 202).json({
            success: true,
            reactivated: true,
            ...delivery,
            message: delivery.invitationSent
                ? 'Staff account reactivated. A new secure setup link was sent.'
                : 'Staff account reactivated, but the setup email could not be delivered. Use Resend setup from Active Staff.'
        });
    } catch (error) {
        console.error('[Staff reactivation] Failed:', error?.message || error);
        return res.status(500).json({ message: 'Unable to reactivate this staff account right now.' });
    }
});

router.delete('/:id/permanent', requireRole(['admin']), permanentDeleteRateLimit, async (req, res) => {
    try {
        const id = String(req.params.id || '').trim();
        const result = await findUserById(id);
        if (!result) return res.status(404).json({ message: 'Staff account not found.' });
        if (result.user.is_active !== false) {
            return res.status(409).json({ message: 'Active staff accounts must be deactivated before permanent deletion.' });
        }

        const email = normalizeEmail(result.user.email || '');
        const displayName = inferDisplayNameFromUser(result, email);
        const requiredConfirmation = `DELETE ${displayName}`;
        const confirmation = String(req.body?.confirmation || '').trim();
        if (confirmation !== requiredConfirmation) {
            return res.status(400).json({ message: `Type "${requiredConfirmation}" exactly to permanently delete this account.` });
        }

        let archivedMatches = [];
        if (email) {
            const models = ['staff', 'nurses', 'doctors', 'accounts'];
            const users = await Promise.all(models.map((model) =>
                prisma[model].findFirst({
                    where: { email: { equals: email, mode: 'insensitive' }, is_active: false }
                }).catch(() => null)
            ));
            archivedMatches = users
                .map((user, index) => user ? { model: models[index], user } : null)
                .filter(Boolean);
            const canonical = selectCanonicalAccount(archivedMatches);
            if (!canonical.selected || canonical.conflicting) {
                return res.status(409).json({ message: 'Conflicting archived account records must be resolved before permanent deletion.' });
            }
        }

        const actorEmail = normalizeEmail(req.auth?.email || '') || 'admin';
        const targetRole = normalizeRole(result.user.account_type || result.user.roles || (result.model === 'doctors' ? 'doctor' : result.model === 'nurses' ? 'nurse' : 'staff'));

        const deleteOperations = [];
        if (email) {
            const archivedEmailWhere = { email: { equals: email, mode: 'insensitive' }, is_active: false };
            // Compatibility account rows are removed first. Clinical tables
            // are never cascaded or modified by this operation.
            deleteOperations.push(
                prisma.accounts.deleteMany({ where: archivedEmailWhere }),
                prisma.staff.deleteMany({ where: archivedEmailWhere }),
                prisma.nurses.deleteMany({ where: archivedEmailWhere }),
                prisma.doctors.deleteMany({ where: archivedEmailWhere })
            );
        } else {
            const deleteWhere = result.model === 'accounts' ? { id: Number(id) } : { id };
            deleteOperations.push(prisma[result.model].delete({ where: deleteWhere }));
        }
        deleteOperations.push(
            prisma.activity_logs.create({
                data: {
                    actor_name: actorEmail,
                    role: 'Admin',
                    action: 'Permanently Delete User',
                    details: `Permanently deleted the deactivated ${targetRole || 'staff'} account for ${displayName}. Clinical and activity history was not deleted.`,
                    target: email || id
                }
            })
        );
        await prisma.$transaction(deleteOperations);

        router._staffListCache = null;
        return res.json({ success: true, message: 'Deactivated staff account permanently deleted. Historical records were preserved.' });
    } catch (error) {
        console.error('[Staff permanent deletion] Failed:', error?.message || error);
        if (error?.code === 'P2003' || /foreign key|constraint/i.test(String(error?.message || ''))) {
            return res.status(409).json({ message: 'This account is linked to historical hospital records and cannot be permanently deleted. Keep it deactivated instead.' });
        }
        return res.status(500).json({ message: 'Unable to permanently delete this staff account right now.' });
    }
});

router.post('/recovery-email-allowed', async (req, res) => {
    try {
        let { email } = req.body;
        if (!email || typeof email !== 'string') {
            return res.status(400).json({ message: "Email is required" });
        }

        email = normalizeEmail(email);
        if (!email) {
            return res.status(400).json({ message: "Email is required" });
        }

        const [staff, nurse, doctor, account] = await Promise.all([
            prisma.staff.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, account_type: true } }),
            prisma.nurses.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, account_type: true } }),
            prisma.doctors.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, account_type: true } }),
            // `accounts` model does not expose `account_type` in Prisma; use `roles`.
            prisma.accounts.findFirst({ where: { email: { equals: email, mode: 'insensitive' } }, select: { id: true, roles: true } })
        ]);

        const user = staff || nurse || doctor || account;
        if (!user) {
            return res.status(404).json({ allowed: false, message: "Email is not registered" });
        }

        const accountType = normalizeRole(user.account_type || user.roles || 'staff');
        const blockedRoles = new Set(['patient']);
        if (blockedRoles.has(accountType)) {
            return res.status(403).json({ allowed: false, message: "This account type is not authorized for recovery here." });
        }

        return res.json({ allowed: true, accountType: accountType || 'staff' });
    } catch (err) {
        return res.status(500).json({ message: "Server Error" });
    }
});

const requestPasswordReset = async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email || '');
        if (!email) return res.status(400).json({ message: "Email is required" });
        const matches = await findAllUsersByEmail(email);
        // Use one response for missing, disallowed, and duplicate accounts so
        // this endpoint cannot be used to enumerate hospital accounts.
        const accountMatch = selectCanonicalAccount(matches);
        if (!accountMatch.selected) {
            if (accountMatch.conflicting) console.error(`[Recovery] Conflicting account roles detected across ${matches.map((match) => match.model).join(', ')}`);
            return res.json({ ok: true, message: 'If the account is eligible, a password reset email will arrive shortly.' });
        }
        const { user, model: modelType } = accountMatch.selected;
        const accountType = normalizeRole(user.account_type || user.roles || 'staff');
        if (accountType === 'patient') return res.json({ ok: true, message: 'If the account is eligible, a password reset email will arrive shortly.' });
        const { token, tokenHash, expiresAt } = createPasswordResetToken();
        await prisma[modelType].update({
            where: { id: user.id },
            data: {
                reset_password_token: tokenHash,
                reset_password_expires: expiresAt
            }
        });
        const configuredOrigin = String(process.env.PUBLIC_WEB_ORIGIN || process.env.WEB_ORIGIN || 'https://pascualinga.com').trim().replace(/\/+$/, '');
        const webOrigin = /^https:\/\//i.test(configuredOrigin) || /^http:\/\/localhost(?::\d+)?$/i.test(configuredOrigin)
            ? configuredOrigin
            : 'https://pascualinga.com';
        const resetLink = `${webOrigin}/reset-password?token=${encodeURIComponent(token)}`;
        try {
            await sendRecoveryEmail({ email: user.email, resetLink });
        } catch (emailError) {
            await prisma[modelType].update({
                where: { id: user.id },
                data: { reset_password_token: null, reset_password_expires: null }
            }).catch(() => null);
            console.error('[Recovery] Email delivery failed:', String(emailError?.message || emailError));
            // Keep the public response identical to an unknown/ineligible email
            // so this endpoint cannot be used to enumerate hospital accounts.
            return res.json({ ok: true, message: 'If the account is eligible, a password reset email will arrive shortly.', resendAfterSeconds: 60 });
        }
        await prisma.activity_logs.create({
            data: {
                actor_name: 'Account Recovery',
                role: accountType || 'staff',
                action: 'Password Reset Email Requested',
                target: 'Protected staff account',
                details: 'A password reset email was requested and accepted for delivery.'
            }
        }).catch(() => null);
        return res.json({ ok: true, message: 'If the account is eligible, a password reset email will arrive shortly.', resendAfterSeconds: 60 });
    } catch (err) {
        console.error('[Recovery] Request failed:', String(err?.message || err));
        res.status(500).json({ message: "Server Error" });
    }
};

router.post('/request-password-reset', recoveryCooldownLimit, recoveryRateLimit, requestPasswordReset);
// Backward-compatible endpoint; no raw token is returned anymore.
router.post('/forgot-password', recoveryCooldownLimit, recoveryRateLimit, requestPasswordReset);

router.post('/verify-reset-token', tokenVerifyRateLimit, async (req, res) => {
    try {
        const token = String(req.body?.token || '').trim();
        if (!token) return res.status(400).json({ valid: false, message: 'Reset token is required' });
        const tokenHash = hashResetToken(token);
        let user = null;
        for (const candidate of ['staff', 'nurses', 'doctors', 'accounts']) {
            user = await prisma[candidate].findFirst({ where: { reset_password_token: tokenHash } });
            if (user) break;
        }
        const valid = Boolean(user && resetTokenIsValid({ providedToken: token, storedTokenHash: user.reset_password_token, expiresAt: user.reset_password_expires }));
        return res.status(valid ? 200 : 400).json({ valid, message: valid ? 'Reset link is valid' : 'This password reset link is invalid or has expired.' });
    } catch (err) {
        console.error('[Recovery] Token verification failed:', String(err?.message || err));
        res.status(500).json({ valid: false, message: 'Unable to verify password reset link' });
    }
});

// RESET PASSWORD Route
router.post('/reset-password', passwordResetRateLimit, async (req, res) => {
    try {
        const newPassword = String(req.body?.newPassword || '').trim();
        const token = String(req.body?.token || '').trim();
        
        if (!newPassword || !token) {
            return res.status(400).json({ message: "Reset token and new password are required" });
        }
        if (!isValidResetPassword(newPassword)) {
            return res.status(400).json({ message: "Password must be at least 11 characters and include an uppercase letter, number, and special character." });
        }

        const lookup = { reset_password_token: hashResetToken(token) };
        let user = null;
        let modelType = null;
        for (const candidate of ['staff', 'nurses', 'doctors', 'accounts']) {
            user = await prisma[candidate].findFirst({ where: lookup });
            if (user) {
                modelType = candidate;
                break;
            }
        }
        
        if (!user) {
            return res.status(400).json({ message: "This password reset link is invalid or has expired. Please request a new one." });
        }

        if (!resetTokenIsValid({
            providedToken: token,
            storedTokenHash: user.reset_password_token,
            expiresAt: user.reset_password_expires
        })) {
            return res.status(400).json({ message: "This password reset link is invalid or has expired. Please request a new one." });
        }

        const reusesCurrentPassword = Boolean(user.password) && await bcrypt.compare(newPassword, user.password);
        if (reusesCurrentPassword) {
            return res.status(409).json({ message: "Cannot use the old password." });
        }
        
        // Hash new password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);
        
        const consumed = await prisma[modelType].updateMany({
            where: { id: user.id, reset_password_token: lookup.reset_password_token },
            data: {
                password: hashedPassword,
                reset_password_token: null,
                reset_password_expires: null,
                must_change_password: false,
                session_version: { increment: 1 }
            }
        });
        if (consumed.count !== 1) {
            return res.status(400).json({ message: "This password reset link has already been used. Please request a new one." });
        }

        // Nurses and doctors have a legacy accounts-table mirror. Keep its
        // password synchronized so an old credential cannot become valid if
        // the clinical row is later archived or removed.
        if (modelType !== 'accounts') {
            const mirroredRole = normalizeRole(user.account_type || (modelType === 'nurses' ? 'nurse' : modelType === 'doctors' ? 'doctor' : 'staff'));
            await prisma.accounts.updateMany({
                where: {
                    email: { equals: user.email, mode: 'insensitive' },
                    roles: { equals: mirroredRole, mode: 'insensitive' }
                },
                data: {
                    password: hashedPassword,
                    reset_password_token: null,
                    reset_password_expires: null,
                    session_version: { increment: 1 }
                }
            }).catch((mirrorError) => console.warn('[Recovery] Could not synchronize legacy account mirror:', mirrorError?.message));
        }
        
        res.json({ message: "Password updated successfully" });
        
    } catch (err) {
        console.error("Reset password error:", err);
        res.status(500).json({ message: "Server Error" });
    }
});

router.get('/version', (_req, res) => {
    const commit = String(process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || 'unknown').trim();
    res.set('Cache-Control', 'no-store');
    res.json({ service: 'pascualinga-api', commit: commit === 'unknown' ? commit : commit.slice(0, 12), node: process.version });
});

// BACKGROUND JOB: Auto-offline inactive users
setInterval(async () => {
    try {
        // Mark offline if no heartbeat received in the last 2 minutes
        const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
        const models = ['staff', 'nurses', 'doctors'];
        
        for (const model of models) {
            try {
                await prisma.$executeRawUnsafe(
                    `UPDATE ${model} SET status = 'Offline' WHERE status = 'Online' AND (last_active IS NULL OR last_active < $1)`,
                    twoMinutesAgo
                );
            } catch (e) {
                // Ignore schema errors if last_active isn't migrated yet
            }
        }
    } catch (err) {
        console.error("Error in auto-offline job:", err);
    }
}, 60000); // Run every 60 seconds

// FIRST LOGIN CHANGE PASSWORD Route
router.post('/first-login-change-password', async (req, res) => {
    try {
        const email = normalizeEmail(req.body?.email || '');
        const tempPassword = String(req.body?.tempPassword || '').trim();
        const newPassword = String(req.body?.newPassword || '').trim();
        
        if (!email || !tempPassword || !newPassword) {
            return res.status(400).json({ message: "Email, temporary password, and new password are required" });
        }

        // Find user in any collection
        let user = await prisma.staff.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
        let modelType = 'staff';
        
        if (!user) {
            user = await prisma.nurses.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            modelType = 'nurses';
        }
        if (!user) {
            user = await prisma.doctors.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            modelType = 'doctors';
        }
        if (!user) {
            user = await prisma.accounts.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } });
            modelType = 'accounts';
        }
        
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Check if temporary password matches
        const isMatch = await bcrypt.compare(tempPassword, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: "Invalid temporary password" });
        }
        
        // Hash new password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);
        
        // Update password in DB and set must_change_password to false
        const updateData = { 
            password: hashedPassword,
            must_change_password: false,
            session_version: { increment: 1 }
        };

        if (modelType === 'accounts') {
            await prisma.accounts.update({
                where: { id: user.id },
                data: updateData
            });
        } else {
            await prisma[modelType].update({
                where: { id: user.id },
                data: updateData
            });
        }
        
        res.json({ success: true, message: "Password updated successfully. You can now login with your new password." });
        
    } catch (err) {
        console.error("First login change password error:", err);
        res.status(500).json({ message: "Server Error" });
    }
});

module.exports = router;


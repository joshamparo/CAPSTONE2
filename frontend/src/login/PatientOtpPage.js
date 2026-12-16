import React, { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { ArrowLeft, Mail, ShieldCheck } from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import { API_BASE, fetchJson } from '../utils/api';
import './PatientOtpPage.css';

function readChallenge() {
  try { return JSON.parse(sessionStorage.getItem('patientOtpChallenge') || 'null'); } catch (_) { return null; }
}

export default function PatientOtpPage() {
  const navigate = useNavigate();
  const [challenge, setChallenge] = useState(readChallenge);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verification, setVerification] = useState(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const remaining = Math.max(0, Math.ceil((new Date(challenge?.expiresAt).getTime() - now) / 1000) || 0);
  const resendWait = Math.max(0, Math.ceil((new Date(challenge?.resendAt).getTime() - now) / 1000) || 0);
  const session = async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !data.session || data.session.user.id !== challenge.authUserId) {
      sessionStorage.removeItem('patientOtpChallenge');
      navigate('/login', { replace: true });
      throw new Error('Your sign-in session has expired. Please sign in again.');
    }
    return data.session;
  };
  const call = (path, token, body) => fetchJson('/api/patient-portal/' + path, {
    apiBase: API_BASE, method: 'POST', credentials: 'include', timeoutMs: 20000,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
  });
  const verify = async event => {
    event.preventDefault();
    if (busy || (!verification && (code.length !== 6 || !remaining))) return;
    setBusy('verify'); setError(''); setNotice('');
    try {
      const current = await session();
      const verified = verification || await call('otp/verify', current.access_token, { challengeId: challenge.challengeId, code });
      setVerification(verified);
      const profile = await fetchJson('/api/patient-portal/profile', { apiBase: API_BASE, credentials: 'include', headers: { Authorization: `Bearer ${current.access_token}` } });
      localStorage.setItem('currentUser', JSON.stringify({ id: verified.patientId, patientId: verified.patientId,
        authUserId: current.user.id, authProvider: 'supabase', role: 'patient', email: verified.email,
        name: `${profile.first_name || ''} ${profile.last_name || ''}`.trim(), sessionToken: current.access_token }));
      sessionStorage.removeItem('patientOtpChallenge');
      navigate('/patient', { replace: true });
    } catch (err) { setError(err.message || 'Unable to verify your code. Please try again.'); }
    finally { setBusy(''); }
  };
  const resend = async () => {
    if (busy || resendWait) return;
    setBusy('resend'); setError(''); setNotice('');
    try {
      const current = await session();
      const next = { ...await call('otp/request', current.access_token), authUserId: current.user.id };
      sessionStorage.setItem('patientOtpChallenge', JSON.stringify(next)); setChallenge(next); setCode(''); setVerification(null); setNow(Date.now());
      setNotice('A new code has been sent. Use the latest email.');
    } catch (err) { setError(err.message || 'Unable to send a new code. Please try again.'); }
    finally { setBusy(''); }
  };
  const back = async () => {
    setBusy('back');
    try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) {} finally {
      sessionStorage.removeItem('patientOtpChallenge'); localStorage.removeItem('currentUser'); navigate('/login', { replace: true });
    }
  };
  if (!challenge?.challengeId || !supabase) return <Navigate to="/login" replace />;
  return <main className="patient-verification"><section className="patient-verification-card" aria-labelledby="patient-otp-title">
    <img src="/images/pgh%20logo.png" alt="Pascual General Hospital" width="64" height="64" />
    <p className="patient-verification-eyebrow">PATIENT SIGN IN</p>
    <div className="patient-verification-icon"><Mail size={26} /></div>
    <h1 id="patient-otp-title">Check your email</h1>
    <p>Enter the 6-digit verification code sent to<br /><strong>{challenge.maskedEmail}</strong>.</p>
    <form onSubmit={verify}>
      <label htmlFor="patient-otp-code">Verification code</label>
      <input id="patient-otp-code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} autoFocus required disabled={Boolean(busy)} aria-describedby="patient-code-expiry" />
      <p id="patient-code-expiry" className="patient-verification-expiry">{remaining ? `Code expires in ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : 'Code expired. Request a new code below.'}</p>
      {error && <p className="patient-verification-error" role="alert">{error}</p>}
      {notice && <p className="patient-verification-success" role="status">{notice}</p>}
      <button className="patient-verification-submit" disabled={Boolean(busy) || (!verification && (code.length !== 6 || !remaining))}>{busy === 'verify' ? 'Verifying…' : verification ? 'Continue to portal' : 'Verify and continue'}</button>
    </form>
    <button className="patient-verification-link" onClick={resend} disabled={Boolean(busy) || resendWait > 0}>{busy === 'resend' ? 'Sending…' : resendWait ? `Resend code in ${resendWait}s` : 'Resend code'}</button>
    <p className="patient-verification-tip"><ShieldCheck size={16} />Never share your verification code.</p>
    <button className="patient-verification-back" onClick={back} disabled={Boolean(busy)}><ArrowLeft size={16} />Back to login</button>
  </section></main>;
}

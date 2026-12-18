import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { API_BASE, fetchJson } from '../utils/api';
import './OtpPage.css';

function readChallenge() {
  try { return JSON.parse(sessionStorage.getItem('patientOtpChallenge') || 'null'); } catch (_) { return null; }
}

export default function PatientOtpPage() {
  const navigate = useNavigate();
  const [challenge, setChallenge] = useState(readChallenge);
  const [code, setCode] = useState(new Array(6).fill(''));
  const inputRefs = useRef([]);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [verification, setVerification] = useState(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const remaining = Math.max(0, Math.ceil((new Date(challenge?.expiresAt).getTime() - now) / 1000) || 0);
  const resendWait = Math.max(0, Math.ceil((new Date(challenge?.resendAt).getTime() - now) / 1000) || 0);
  const session = async () => {
    if (challenge.authProvider === 'legacy-patient' && challenge.loginToken) {
      return { access_token: challenge.loginToken, user: { id: challenge.authUserId } };
    }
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
  const verify = async (enteredCode) => {
    if (inFlight.current || busy || (!verification && (!/^\d{6}$/.test(enteredCode) || !remaining))) return;
    inFlight.current = true;
    setBusy('verify'); setError(''); setNotice('');
    try {
      const current = await session();
      const verified = verification || await call('otp/verify', current.access_token, { challengeId: challenge.challengeId, code: enteredCode });
      setVerification(verified);
      const portalToken = verified.sessionToken || current.access_token;
      const profile = await fetchJson('/api/patient-portal/profile', { apiBase: API_BASE, credentials: 'include', headers: { Authorization: `Bearer ${portalToken}` } });
      localStorage.setItem('currentUser', JSON.stringify({ id: verified.patientId, patientId: verified.patientId,
        authUserId: current.user.id, authProvider: challenge.authProvider || 'supabase', role: 'patient', email: verified.email,
        name: `${profile.first_name || ''} ${profile.last_name || ''}`.trim(), sessionToken: portalToken }));
      sessionStorage.removeItem('patientOtpChallenge');
      navigate('/patient', { replace: true });
    } catch (err) {
      setError(err.message || 'Unable to verify your code. Please try again.');
      setCode(new Array(6).fill(''));
      window.setTimeout(() => inputRefs.current[0]?.focus(), 0);
    } finally { inFlight.current = false; setBusy(''); }
  };
  const resend = async () => {
    if (busy || resendWait) return;
    setBusy('resend'); setError(''); setNotice('');
    try {
      const current = await session();
      const next = { ...challenge, ...await call('otp/request', current.access_token), authUserId: current.user.id };
      sessionStorage.setItem('patientOtpChallenge', JSON.stringify(next)); setChallenge(next); setCode(new Array(6).fill('')); inputRefs.current[0]?.focus(); setVerification(null); setNow(Date.now());
      setNotice('A new code has been sent. Use the latest email.');
    } catch (err) { setError(err.message || 'Unable to send a new code. Please try again.'); }
    finally { setBusy(''); }
  };
  const changeCode = (value, index) => {
    const digits = value.replace(/\D/g, '');
    const next = [...code];
    if (digits.length > 1) {
      digits.slice(0, 6 - index).split('').forEach((digit, offset) => { next[index + offset] = digit; });
    } else next[index] = digits;
    setCode(next);
    if (digits) inputRefs.current[Math.min(5, index + digits.length)]?.focus();
    if (next.every(Boolean)) verify(next.join(''));
  };
  if (!challenge?.challengeId || (!supabase && challenge.authProvider !== 'legacy-patient')) return <Navigate to="/login" replace />;
  return (
    <div className="background-container"><div className="login-card">
      <div className="logo-container"><img src={process.env.PUBLIC_URL + '/images/pgh logo.png'} alt="PGH Logo" className="logo" /></div>
      {error && <div className="error-card" role="alert"><p className="error-message">{error}</p></div>}
      {notice && <div className="success-card" role="status"><p className="success-message">{notice}</p></div>}
      <p className="email-display">{challenge.maskedEmail}</p>
      <h1 className="title">Approve Sign in Request</h1>
      <p className="instruction">An OTP code has been sent to your registered email. Check your inbox and spam folder, then enter the 6-digit code below.</p>
      <p className="entry-timer" style={{ textAlign: 'center', color: 'black', fontWeight: 'bold', marginBottom: '1rem' }}>
        {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
      </p>
      <div className="otp-inputs">{code.map((digit, index) => <input key={index} type="text" maxLength="1"
        ref={element => { inputRefs.current[index] = element; }} value={digit} disabled={Boolean(busy)}
        aria-label={'Verification digit ' + (index + 1)}
        onChange={event => changeCode(event.target.value, index)}
        onPaste={event => { event.preventDefault(); changeCode(event.clipboardData.getData('text'), index); }}
        onKeyDown={event => {
          if (event.key === 'Backspace' && !code[index] && index > 0) inputRefs.current[index - 1]?.focus();
          if (event.key === 'Enter') verify(code.join(''));
        }}
        inputMode="numeric" pattern="\d*" autoComplete={index === 0 ? 'one-time-code' : 'off'} />)}</div>
      <div className="otp-status" role="status" aria-live="polite">
        {busy === 'verify' ? 'Verifying code...' : !remaining ? 'Code expired. Request a new code below.' : ''}
        {verification && error && <button className="resend-link" disabled={Boolean(busy)} onClick={() => verify(code.join(''))}>Continue to portal</button>}
      </div>
      <div className="refresh-section"><p>Didn't receive a sign-in request?</p>
        <button className="resend-link" onClick={resend} disabled={Boolean(busy) || resendWait > 0}>{busy === 'resend' ? 'Sending new code...' : resendWait ? 'Resend Code in ' + resendWait + 's' : 'Resend Code'}</button>
      </div>
      <button className="reset-btn" onClick={() => navigate('/recovery')} disabled={Boolean(busy)}>Reset your password</button>
    </div></div>
  );
}

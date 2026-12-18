import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';
import { API_BASE, fetchJson } from '../utils/api';
import PatientProfileContext from './PatientProfileContext';

// Supabase keeps its refresh token in its own session store. Only the current
// access token is copied to the API session used by the rest of the website.
export default function PatientSessionBoundary({ children }) {
  const [state, setState] = useState('loading');
  const [profile, setProfile] = useState(null);
  const [revision, setRevision] = useState(0);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    let authEvent = false;
    let checkVersion = 0;
    const synchronize = (session) => {
      if (!active) return;
      const version = ++checkVersion;
      let stored;
      try { stored = JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (_) { stored = null; }
      if (!session?.access_token || !stored || stored.authProvider !== 'supabase'
        || session.user.id !== stored.authUserId) {
        if (stored?.authProvider === 'supabase') localStorage.removeItem('currentUser');
        setState('signed-out');
        return;
      }
      localStorage.setItem('currentUser', JSON.stringify({ ...stored, sessionToken: session.access_token }));
      fetchJson('/api/patient-portal/profile', { apiBase: API_BASE, credentials: 'include',
        headers: { Authorization: `Bearer ${session.access_token}` } }).then(data => {
        if (active && version === checkVersion) { setProfile(data); setRevision(n => n + 1); setState('ready'); }
      }).catch(error => {
        if (!active || version !== checkVersion) return;
        if (error.status === 401 || error.status === 403) {
          localStorage.removeItem('currentUser'); setState('signed-out');
        } else setState('error');
      });
    };
    let legacyUser;
    try { legacyUser = JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch (_) {}
    if (legacyUser?.authProvider === 'legacy-patient') {
      fetchJson('/api/patient-portal/profile', { apiBase: API_BASE, credentials: 'include',
        headers: { Authorization: 'Bearer ' + legacyUser.sessionToken } }).then(data => {
        if (active) { setProfile(data); setState('ready'); }
      }).catch(error => {
        if (!active) return;
        if ([401, 403].includes(error.status)) {
          localStorage.removeItem('currentUser'); setState('signed-out');
        } else setState('error');
      });
      return () => { active = false; };
    }
    if (!supabase) { setState('signed-out'); return undefined; }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      authEvent = true;
      synchronize(session);
    });
    supabase.auth.getSession().then(({ data: sessionData, error }) => {
      if (!authEvent) synchronize(error ? null : sessionData.session);
    }).catch(() => { if (!authEvent) synchronize(null); });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [retry]);
  if (state === 'loading') return <p role="status" style={{ padding: 24 }}>Restoring your session…</p>;
  if (state === 'signed-out') return <Navigate to="/login" replace />;
  if (state === 'error') return <div role="alert" style={{ padding: 24 }}>Unable to verify your session. <button onClick={() => { setState('loading'); setRetry(n => n + 1); }}>Try again</button></div>;
  // A new React element makes the protected route re-read the renewed token,
  // while preserving the patient's current page, filters and open dialog.
  return <PatientProfileContext.Provider value={profile}>{React.cloneElement(children, { patientSessionRevision: revision })}</PatientProfileContext.Provider>;
}

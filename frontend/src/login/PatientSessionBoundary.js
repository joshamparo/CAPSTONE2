import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { supabase } from '../lib/supabaseClient';

// Supabase keeps its refresh token in its own session store. Only the current
// access token is copied to the API session used by the rest of the website.
export default function PatientSessionBoundary({ children }) {
  const [state, setState] = useState('loading');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    let authEvent = false;
    const synchronize = (session) => {
      if (!active) return;
      const stored = JSON.parse(localStorage.getItem('currentUser') || 'null');
      if (!session?.access_token || !stored || stored.authProvider !== 'supabase'
        || session.user.id !== stored.authUserId) {
        if (stored?.authProvider === 'supabase') localStorage.removeItem('currentUser');
        setState('signed-out');
        return;
      }
      localStorage.setItem('currentUser', JSON.stringify({ ...stored, sessionToken: session.access_token }));
      setRevision(n => n + 1);
      setState('ready');
    };
    if (!supabase) { setState('signed-out'); return undefined; }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      authEvent = true;
      synchronize(session);
    });
    supabase.auth.getSession().then(({ data: sessionData, error }) => {
      if (!authEvent) synchronize(error ? null : sessionData.session);
    }).catch(() => { if (!authEvent) synchronize(null); });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, []);
  if (state === 'loading') return <p role="status" style={{ padding: 24 }}>Restoring your session…</p>;
  if (state === 'signed-out') return <Navigate to="/login" replace />;
  // A new React element makes the protected route re-read the renewed token,
  // while preserving the patient's current page, filters and open dialog.
  return React.cloneElement(children, { patientSessionRevision: revision });
}

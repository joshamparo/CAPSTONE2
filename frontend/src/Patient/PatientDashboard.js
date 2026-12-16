import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, LogOut, MapPin, RefreshCw, Smartphone, UserRound, Video, X } from 'lucide-react';
import { API_BASE, buildAuthHeaders, fetchJson, getCurrentUser } from '../utils/api';
import { supabase } from '../lib/supabaseClient';
import './PatientDashboard.css';

const filters = [['all', 'All appointments'], ['pending', 'Pending'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
const dateLabel = (value) => {
  if (!value) return 'Date to be confirmed';
  const date = new Date(String(value).slice(0, 10) + 'T12:00:00+08:00');
  return Number.isNaN(date.getTime()) ? 'Date to be confirmed' : date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });
};
const timeLabel = (value) => {
  const match = String(value || '').match(/^(\d{2}):(\d{2})/);
  if (!match) return 'Time to be confirmed';
  const hour = Number(match[1]);
  return (hour % 12 || 12) + ':' + match[2] + (hour >= 12 ? ' PM' : ' AM');
};
const statusLabel = (row) => {
  const raw = String(row.status || '').toLowerCase();
  if (['rejected', 'declined', 'no-show', 'no show', 'expired', 'rescheduled', 'reschedule requested'].includes(raw)) return raw.replace(/\b\w/g, c => c.toUpperCase());
  return { pending: 'Pending approval', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' }[row.category] || 'Pending approval';
};

function DetailDialog({ appointment, onClose }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="patient-dialog" aria-labelledby="appointment-detail-title" onClose={onClose}>
    <div className="patient-panel-heading"><h2 id="appointment-detail-title">Appointment details</h2><button className="patient-icon-button" onClick={() => dialog.current.close()} aria-label="Close appointment details"><X size={20} /></button></div>
    <span className={'patient-status patient-status--' + appointment.category}>{statusLabel(appointment)}</span>
    <dl className="patient-details">
      <div><dt>Service</dt><dd>{appointment.service}</dd></div>
      <div><dt>Doctor</dt><dd>{appointment.doctor}</dd></div>
      <div><dt>Date</dt><dd>{dateLabel(appointment.date)}</dd></div>
      <div><dt>Time (Philippine time)</dt><dd>{timeLabel(appointment.time)}</dd></div>
      <div><dt>Consultation</dt><dd>{appointment.mode === 'video' ? 'Video consultation' : 'At the hospital'}</dd></div>
    </dl>
    {appointment.suggestedDate && <p className="patient-note">Suggested schedule: {dateLabel(appointment.suggestedDate)}, {timeLabel(appointment.suggestedTime)}. Check the app for the latest instructions.</p>}
    <p className="patient-muted">For booking changes{appointment.mode === 'video' ? ' or to join your consultation' : ''}, please use the Pascualinga app.</p>
    <button className="patient-button patient-button--primary" onClick={() => dialog.current.close()}>Done</button>
  </dialog>;
}

function SignOutDialog({ busy, error, onConfirm, onClose }) {
  const dialog = useRef(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="patient-dialog patient-signout-dialog" aria-labelledby="patient-signout-title" aria-describedby="patient-signout-description" onCancel={e => { if (busy) e.preventDefault(); }} onClose={onClose}>
    <div className="patient-signout-icon"><LogOut size={25} /></div>
    <h2 id="patient-signout-title">Sign out?</h2>
    <p id="patient-signout-description" className="patient-muted">Are you sure you want to sign out?</p>
    {error && <p className="patient-signout-error" role="alert">{error}</p>}
    <div className="patient-signout-actions">
      <button autoFocus className="patient-button" disabled={busy} onClick={() => dialog.current.close()}>No</button>
      <button className="patient-button patient-button--primary" disabled={busy} onClick={onConfirm}>{busy ? 'Signing out…' : 'Yes'}</button>
    </div>
  </dialog>;
}

export default function PatientDashboard() {
  const navigate = useNavigate();
  const [view, setView] = useState('appointments');
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [profileLoading, setProfileLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [signingOut, setSigningOut] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const user = getCurrentUser();
  const request = useCallback((path) => fetchJson('/api/patient-portal/' + path, { apiBase: API_BASE, credentials: 'include', headers: buildAuthHeaders(getCurrentUser()) }), []);
  const handleError = useCallback((err, setMessage) => {
    if (err.status === 401 || err.data?.code === 'PATIENT_OTP_REQUIRED') {
      localStorage.removeItem('currentUser');
      navigate('/login', { replace: true });
    } else setMessage(err.message || 'Unable to load this information. Please try again.');
  }, [navigate]);

  useEffect(() => {
    let active = true;
    setProfileLoading(true);
    setProfileError('');
    request('profile').then(data => { if (active) setProfile(data); })
      .catch(err => { if (active) handleError(err, setProfileError); })
      .finally(() => { if (active) setProfileLoading(false); });
    return () => { active = false; };
  }, [request, refresh, handleError]);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    const load = async (silent = false) => {
      if (inFlight) return;
      inFlight = true;
      if (!silent) { setLoading(true); setItems([]); setHasMore(false); }
      try {
        const data = await request('appointments?status=' + status + '&page=' + page);
        if (active) { setItems(data.items || []); setHasMore(Boolean(data.hasMore)); setError(''); }
      } catch (err) { if (active) handleError(err, setError); }
      finally { inFlight = false; if (active) setLoading(false); }
    };
    load();
    const reload = () => { if (document.visibilityState === 'visible') load(true); };
    const timer = window.setInterval(reload, 30000);
    document.addEventListener('visibilitychange', reload);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', reload); };
  }, [request, status, page, refresh, handleError]);

  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      await fetchJson('/api/patient-portal/logout', { apiBase: API_BASE, method: 'POST', credentials: 'include', timeoutMs: 15000 });
      if (user?.authProvider === 'supabase' && supabase) await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      ['currentUser', 'tempLoginEmail', 'tempLoginRole', 'tempUserDetails', 'otpChallengeId'].forEach(key => localStorage.removeItem(key));
      sessionStorage.removeItem('patientOtpChallenge');
      navigate('/login', { replace: true });
    } catch (err) { setSignOutError(err.message || 'Unable to sign out. Please try again.'); }
    finally { setSigningOut(false); }
  };
  const fullName = profile ? (profile.first_name + ' ' + profile.last_name).trim() : user?.name || 'Patient';

  return <div className="patient-portal">
    <header className="patient-header"><div className="patient-header-inner">
      <Link to="/" className="patient-brand" aria-label="Pascualinga home"><img src="/images/pgh%20logo.png" alt="" /><span>PASCUALINGA<small>PATIENT PORTAL</small></span></Link>
      <button className="patient-button" onClick={() => { setSignOutError(''); setConfirmSignOut(true); }} disabled={signingOut}><LogOut size={17} />Sign out</button>
    </div></header>
    <main className="patient-main">
      <div className="patient-welcome"><div><p className="patient-eyebrow">YOUR CARE, IN ONE PLACE</p><h1>Hello, {profile?.first_name || 'welcome back'}.</h1><p className="patient-muted">Keep track of your appointments with Pascualinga.</p></div><div className="patient-account"><UserRound size={20} /><span>{fullName}<small>Patient account</small></span></div></div>
      <nav className="patient-nav" aria-label="Patient portal"><button aria-current={view === 'appointments' ? 'page' : undefined} onClick={() => setView('appointments')}><CalendarDays size={18} />My Appointments</button><button aria-current={view === 'profile' ? 'page' : undefined} onClick={() => setView('profile')}><UserRound size={18} />My Profile</button></nav>
      {view === 'appointments' ? <section className="patient-panel" aria-labelledby="appointments-title">
        <div className="patient-panel-heading"><div><h2 id="appointments-title">My Appointments</h2><p className="patient-muted">Your requests and confirmed appointments. All times are in Philippine time.</p></div><button className="patient-button" disabled={loading} onClick={() => setRefresh(n => n + 1)}><RefreshCw size={16} />{loading ? 'Loading…' : 'Refresh'}</button></div>
        <div className="patient-filters" aria-label="Filter appointments">{filters.map(([key, label]) => <button key={key} aria-pressed={status === key} onClick={() => { setStatus(key); setPage(1); }}>{label}</button>)}</div>
        {error && <div className="patient-error" role="alert">{error} Your latest appointment status could not be retrieved.<button className="patient-button" onClick={() => setRefresh(n => n + 1)} disabled={loading}>Try again</button></div>}
        <div aria-live="polite" aria-busy={loading}>
          {loading ? <div className="patient-empty"><Clock3 size={28} /><p>Loading your appointments…</p></div> : !items.length && !error ? <div className="patient-empty"><CalendarDays size={32} /><h3>{status === 'all' ? 'No appointments yet' : 'No appointments in this view'}</h3><p>{status === 'all' ? 'Appointments booked in the Pascualinga app will appear here.' : 'Choose another status to see your other appointments.'}</p></div> : <div className="patient-list">{items.map(appointment => <article className="patient-appointment" key={appointment.id}>
            <div className="patient-date"><CalendarDays size={18} /><strong>{dateLabel(appointment.date)}</strong><span>{timeLabel(appointment.time)}</span></div>
            <div className="patient-appointment-info"><h3>{appointment.service}</h3><p>{appointment.doctor}</p><span className="patient-mode">{appointment.mode === 'video' ? <Video size={14} /> : <MapPin size={14} />}{appointment.mode === 'video' ? 'Video consultation' : 'At the hospital'}</span></div>
            <span className={'patient-status patient-status--' + appointment.category}>{statusLabel(appointment)}</span>
            <button className="patient-button" onClick={() => setSelected(appointment)} aria-label={'View details for ' + appointment.service + ' on ' + dateLabel(appointment.date)}>View details<ChevronRight size={15} /></button>
          </article>)}</div>}
        </div>
        <nav className="patient-pagination" aria-label="Appointment pages"><div className="patient-page-summary"><strong aria-live="polite">Page {page}</strong><small>5 appointments per page</small></div><div className="patient-page-controls"><button className="patient-button" disabled={page === 1 || loading} onClick={() => setPage(n => n - 1)}><ChevronLeft size={16} />Previous</button><button className="patient-button" disabled={!hasMore || loading} onClick={() => setPage(n => n + 1)}>Next<ChevronRight size={16} /></button></div></nav>
      </section> : <section className="patient-panel patient-profile" aria-labelledby="profile-title">
        <div className="patient-panel-heading"><div><h2 id="profile-title">My Profile</h2><p className="patient-muted">Your patient information on file.</p></div></div>
        {profileLoading ? <p role="status">Loading your profile…</p> : profileError ? <div className="patient-error" role="alert">{profileError}<button className="patient-button" onClick={() => setRefresh(n => n + 1)}>Try again</button></div> : <dl className="patient-details"><div><dt>Full name</dt><dd>{fullName}</dd></div><div><dt>Email address</dt><dd>{profile?.email || user?.email || 'Not provided'}</dd></div><div><dt>Contact number</dt><dd>{profile?.contact_number || 'Not provided'}</dd></div><div><dt>Date of birth</dt><dd>{profile?.date_of_birth ? dateLabel(profile.date_of_birth) : 'Not provided'}</dd></div><div><dt>Gender</dt><dd>{profile?.gender || 'Not provided'}</dd></div></dl>}
        <p className="patient-note">Need to correct your information? Please contact the clinic so your patient record stays accurate.</p>
      </section>}
      <aside className="patient-app-note"><Smartphone size={23} /><div><strong>Book through the Pascualinga app</strong><p>Use the app to book or manage a consultation. You can follow its status here.</p></div></aside>
      <footer className="patient-footer">Pascualinga · Pascual General Hospital</footer>
    </main>
    {selected && <DetailDialog appointment={selected} onClose={() => setSelected(null)} />}
    {confirmSignOut && <SignOutDialog busy={signingOut} error={signOutError} onConfirm={signOut} onClose={() => setConfirmSignOut(false)} />}
  </div>;
}

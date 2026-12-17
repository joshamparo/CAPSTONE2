import React, { useEffect, useState } from 'react';

export const profileFields = { first_name: 'First name', last_name: 'Last name', contact_number: 'Mobile number', date_of_birth: 'Date of birth', gender: 'Gender' };
const normal = (key, value) => key === 'date_of_birth' ? String(value || '').slice(0, 10) : String(value || '');

export default function ProfileCorrections({ profile, request, onError }) {
  const [items, setItems] = useState([]);
  const [draft, setDraft] = useState(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    request('profile-corrections').then(data => { if (active) setItems(data.items || []); })
      .catch(err => { if (active) onError(err, setError); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, refresh, onError]);
  const pending = items.some(item => item.status === 'pending');
  const submit = async event => {
    event.preventDefault(); if (busy) return;
    const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value.trim() !== normal(key, profile[key])));
    if (!Object.keys(changes).length) { setError('Make a change before submitting your request.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      await request('profile-corrections', { method: 'POST', body: { changes, reason } });
      setDraft(null); setReason(''); setMessage('Request sent. Clinic staff will review your correction.'); setRefresh(n => n + 1);
    } catch (err) { onError(err, setError); }
    finally { setBusy(false); }
  };
  const cancel = async id => {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await request('profile-corrections/' + id + '/cancel', { method: 'POST' }); setMessage('Request cancelled.'); setRefresh(n => n + 1); }
    catch (err) { onError(err, setError); }
    finally { setBusy(false); }
  };
  return <section className="patient-corrections" aria-labelledby="correction-title">
    <div className="patient-panel-heading"><div><h3 id="correction-title">Profile corrections</h3><p className="patient-muted">Request a correction for clinic staff to review. Approved changes also update your linked app profile.</p></div><button className="patient-button" disabled={busy || loading} onClick={() => setRefresh(n => n + 1)}>Refresh</button></div>
    {message && <p className="patient-note" role="status">{message}</p>}
    {error && <p className="patient-error" role="alert">{error}</p>}
    {!draft && <button className="patient-button" disabled={busy || loading || pending || Boolean(error)} onClick={() => { setDraft(Object.fromEntries(Object.keys(profileFields).map(key => [key, normal(key, profile[key])]))); setMessage(''); }}>Request a correction</button>}
    {pending && <p className="patient-muted">You have a pending request. Wait for review or cancel it before sending another.</p>}
    {draft && <form className="patient-correction-form" onSubmit={submit}>
      <div className="patient-form-grid">{Object.entries(profileFields).map(([key, title]) => <label key={key}>{title}{key === 'gender' ? <select value={draft[key]} disabled={busy} onChange={e => setDraft({ ...draft, [key]: e.target.value })}><option value="">Select gender</option>{['Male', 'Female', 'Other'].map(value => <option key={value}>{value}</option>)}</select> : <input type={key === 'date_of_birth' ? 'date' : key === 'contact_number' ? 'tel' : 'text'} value={draft[key]} maxLength={key === 'contact_number' ? 13 : 80} min={key === 'date_of_birth' ? '1900-01-01' : undefined} max={key === 'date_of_birth' ? new Date().toISOString().slice(0, 10) : undefined} disabled={busy} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />}</label>)}</div>
      <label>Reason for correction<textarea required minLength={10} maxLength={500} value={reason} disabled={busy} onChange={e => setReason(e.target.value)} placeholder="Explain what needs to be corrected (10–500 characters)." /></label>
      <p className="patient-muted">For email or account access changes, contact the clinic. Do not include passwords or medical information.</p>
      <div className="patient-form-actions"><button className="patient-button" type="button" disabled={busy} onClick={() => setDraft(null)}>Cancel editing</button><button className="patient-button patient-button--primary" disabled={busy}>{busy ? 'Sending…' : 'Send for review'}</button></div>
    </form>}
    {loading ? <p role="status">Loading requests…</p> : <div className="patient-request-list">{items.map(item => <article key={item.id}><div className="patient-panel-heading"><strong>{item.status.charAt(0).toUpperCase() + item.status.slice(1)}</strong><small>{new Date(item.createdAt).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' })}</small></div><dl className="patient-details">{Object.entries(item.proposed).map(([key, value]) => <div key={key}><dt>{profileFields[key] || key}</dt><dd>{value}</dd></div>)}</dl>{item.reviewNote && <p className="patient-note">Clinic response: {item.reviewNote}</p>}{item.status === 'approved' && <p className="patient-muted">Approved. Refresh your profile or reopen the app profile to see the changes.</p>}{item.status === 'pending' && <button className="patient-button" disabled={busy} onClick={() => cancel(item.id)}>Cancel request</button>}</article>)}{!items.length && !error && <p className="patient-muted">No correction requests yet.</p>}{items.length === 20 && <p className="patient-muted">Showing your latest 20 requests.</p>}</div>}
  </section>;
}

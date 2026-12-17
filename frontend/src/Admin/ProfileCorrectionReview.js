import React, { useEffect, useRef, useState } from 'react';
import { API_BASE, buildAuthHeaders, fetchJson, getCurrentUser } from '../utils/api';
import { profileFields } from '../Patient/ProfileCorrections';
import '../Patient/PatientDashboard.css';

const request = (path, body) => fetchJson('/api/patient-corrections' + path, { apiBase: API_BASE, headers: { ...buildAuthHeaders(getCurrentUser()), 'Content-Type': 'application/json' }, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined });

function ReviewDialog({ item, onClose, onSaved }) {
  const ref = useRef(null);
  const [decision, setDecision] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const save = async event => {
    event.preventDefault(); if (busy || !decision) return;
    setBusy(true); setError('');
    try { await request('/' + item.id + '/review', { decision, note }); onSaved(); }
    catch (err) { setError(err.message || 'Unable to save review.'); }
    finally { setBusy(false); }
  };
  return <dialog ref={ref} className="patient-dialog" aria-labelledby="review-correction-title" onCancel={event => { if (busy) event.preventDefault(); }} onClose={onClose}>
    <h2 id="review-correction-title">Review profile correction</h2><p><strong>{item.patientName}</strong></p>
    <div className="patient-comparison"><table><thead><tr><th>Field</th><th>Previous value</th><th>Requested value</th></tr></thead><tbody>{Object.entries(item.proposed).map(([key, value]) => <tr key={key}><th>{profileFields[key] || key}</th><td>{item.original[key] || 'Not provided'}</td><td>{value}</td></tr>)}</tbody></table></div>
    <p className="patient-note">Patient’s reason: {item.reason}</p>
    {item.status === 'pending' ? <form className="patient-correction-form" onSubmit={save}>
      <label>Decision<select required value={decision} onChange={e => setDecision(e.target.value)} disabled={busy}><option value="">Choose a decision</option><option value="approved">Approve correction</option><option value="rejected">Reject correction</option></select></label>
      <label>Response to patient {decision === 'rejected' ? '(required)' : '(optional)'}<textarea value={note} onChange={e => setNote(e.target.value)} required={decision === 'rejected'} minLength={decision === 'rejected' ? 5 : undefined} maxLength={500} disabled={busy} /></label>
      {decision === 'approved' && <p className="patient-note">Confirming approval will update the patient record and linked app profile. Review the requested values before saving.</p>}
      {error && <p className="patient-error" role="alert">{error}</p>}
      <div className="patient-form-actions"><button className="patient-button" type="button" disabled={busy} onClick={() => ref.current.close()}>Cancel</button><button className="patient-button patient-button--primary" disabled={busy || !decision}>{busy ? 'Saving…' : 'Confirm decision'}</button></div>
    </form> : <><p>Status: {item.status}</p>{item.reviewNote && <p className="patient-note">{item.reviewNote}</p>}<button className="patient-button" onClick={() => ref.current.close()}>Close</button></>}
  </dialog>;
}

export default function ProfileCorrectionReview() {
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], hasMore: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState(null);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setData({ items: [], hasMore: false });
    request('?status=' + status + '&page=' + page).then(result => { if (active) setData(result); })
      .catch(err => { if (active) setError(err.message || 'Unable to load requests.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [status, page, refresh]);
  return <section className="patient-panel" aria-labelledby="correction-queue-title">
    <div className="patient-panel-heading"><div><h2 id="correction-queue-title">Patient profile corrections</h2><p className="patient-muted">Review changes requested through the patient portal.</p></div><button className="patient-button" disabled={loading} onClick={() => setRefresh(n => n + 1)}>Refresh</button></div>
    <div className="patient-filters">{['pending', 'approved', 'rejected', 'cancelled'].map(value => <button key={value} aria-pressed={value === status} onClick={() => { setStatus(value); setPage(1); }}>{value.charAt(0).toUpperCase() + value.slice(1)}</button>)}</div>
    <nav className="patient-pagination" aria-label="Correction request pages"><span>Page {page} · 5 requests per page</span><div className="patient-page-controls"><button className="patient-button" disabled={loading || page === 1} onClick={() => setPage(n => n - 1)}>Previous</button><button className="patient-button" disabled={loading || !data.hasMore} onClick={() => setPage(n => n + 1)}>Next</button></div></nav>
    {message && <p className="patient-note" role="status">{message}</p>}{error && <p className="patient-error" role="alert">{error}</p>}
    {loading ? <p role="status">Loading requests…</p> : <div className="patient-request-list">{data.items.map(item => <article key={item.id}><div className="patient-panel-heading"><div><h3>{item.patientName}</h3><p className="patient-muted">{new Date(item.createdAt).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} (PH)</p></div><button className="patient-button" onClick={() => setSelected(item)}>{item.status === 'pending' ? 'Review' : 'View details'}</button></div><p className="patient-muted">Requested changes: {Object.keys(item.proposed).map(key => profileFields[key] || key).join(', ')}</p></article>)}{!data.items.length && !error && <p className="patient-empty">No {status} correction requests.</p>}</div>}
    {selected && <ReviewDialog item={selected} onClose={() => setSelected(null)} onSaved={() => { setSelected(null); setMessage('Review saved.'); setRefresh(n => n + 1); }} />}
  </section>;
}

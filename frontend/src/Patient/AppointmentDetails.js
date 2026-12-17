import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Printer } from 'lucide-react';

export const dateLabel = value => {
  if (!value) return 'To be confirmed';
  const date = new Date(String(value).slice(0, 10) + 'T12:00:00+08:00');
  return Number.isNaN(date.getTime()) ? 'To be confirmed' : date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'Asia/Manila' });
};
const timestamp = value => value ? new Date(value).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded';
const label = value => String(value || 'Pending').replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

export default function AppointmentDetails({ appointment, request, onError, onClose }) {
  const dialog = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setData(null); setError('');
    request('appointments/' + encodeURIComponent(appointment.id))
      .then(result => { if (active) setData(result); })
      .catch(err => { if (active) onError(err, setError); });
    return () => { active = false; };
  }, [appointment.id, request, retry, onError]);
  const row = data?.appointment;
  const details = row && <dl className="patient-details">
    <div><dt>Reference</dt><dd>{row.id}</dd></div><div><dt>Status</dt><dd>{label(row.status)}</dd></div>
    <div><dt>Service</dt><dd>{row.service}</dd></div><div><dt>Doctor</dt><dd>{row.doctor}</dd></div>
    <div><dt>Date</dt><dd>{dateLabel(row.date)}</dd></div><div><dt>Time (Philippine time)</dt><dd>{row.time || 'To be confirmed'}</dd></div>
    <div><dt>Consultation</dt><dd>{row.mode === 'video' ? 'Video consultation' : 'At the hospital'}</dd></div>
  </dl>;
  return <>
    <dialog ref={dialog} className="patient-dialog" aria-labelledby="appointment-detail-title" onClose={onClose}>
      <div className="patient-panel-heading"><h2 id="appointment-detail-title">Appointment details</h2><button className="patient-icon-button" onClick={() => dialog.current.close()} aria-label="Close details"><X size={20} /></button></div>
      {error ? <div className="patient-error" role="alert">{error}<button className="patient-button" onClick={() => setRetry(n => n + 1)}>Try again</button></div> : !data ? <p role="status">Loading appointment details…</p> : <>
        {details}
        {row.suggestedDate && <p className="patient-note">Suggested schedule: {dateLabel(row.suggestedDate)}, {row.suggestedTime || 'time to be confirmed'}. Check the app for instructions.</p>}
        <h3>Status history</h3>
        <p className="patient-muted">Created: {timestamp(row.createdAt)}. Earlier changes may not have been recorded. Latest recorded updates appear first.</p>
        {data.history.length ? <ol className="patient-timeline">{data.history.map(event => <li key={event.id}><strong>{event.type === 'schedule' ? 'Schedule updated' : event.type === 'created' ? 'Created' : 'Status updated'} · {label(event.status)}</strong><span>{timestamp(event.recordedAt)} (PH)</span><small>{dateLabel(event.date)} · {event.time || 'Time to be confirmed'}</small></li>)}</ol> : <p className="patient-note">No recorded changes yet. The current status is shown above.</p>}
        {data.hasEarlierHistory && <p className="patient-muted">Showing the latest 20 changes. Contact the clinic for older history.</p>}
        <p className="patient-muted">Use the Pascualinga app for booking changes or to join a video consultation.</p>
        <button className="patient-button patient-button--primary" onClick={() => window.print()}><Printer size={16} />Print / Save PDF</button>
        <p className="patient-muted">Choose “Save as PDF” in your browser’s print window.</p>
      </>}
    </dialog>
    {data && createPortal(<section className="patient-slip-surface"><h1>Pascual General Hospital</h1><h2>Appointment slip</h2><p>Patient: <strong>{data.patientName}</strong></p>{details}<p>Information retrieved: {timestamp(data.generatedAt)} (Philippine time).</p><p>This slip reflects the status above. Pending requests are not confirmed appointments. This is not a payment receipt or medical certificate.</p><p>For the latest schedule, check the Pascualinga app or call 0915 312 7144.</p></section>, document.body)}
  </>;
}

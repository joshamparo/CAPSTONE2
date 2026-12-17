import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, MessageCircleMore, RefreshCw, Send, X } from 'lucide-react';
import { API_BASE, buildAuthHeaders, getCurrentUser } from '../utils/api';
import '../components/AssistantWidget.css';

const shortcuts = {
  appointments: { label: 'My appointments', section: 'appointments' },
  profile: { label: 'Correct my profile', section: 'profile' },
  slip: { label: 'Appointment slips', section: 'appointments' },
  contact: { label: 'Contact the clinic', section: 'contact' }
};
const welcome = () => [{ id: 'welcome', role: 'assistant', content: 'Hello! I can explain appointments, profile corrections, and appointment slips. Puwede kang mag-English o Tagalog. I cannot view your records or confirm current clinic fees and availability.' }];
const questions = ['What does Pending mean?', 'How do I print an appointment slip?'];

export default function PatientAssistant({ pathname, initialOpen = true }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(initialOpen);
  const [messages, setMessages] = useState(welcome);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState('');
  const controller = useRef(null);
  const sequence = useRef(0);
  const scroll = useRef(null);
  const identity = useRef(getCurrentUser()?.email || '');
  const reset = () => {
    sequence.current += 1; controller.current?.abort(); controller.current = null;
    setMessages(welcome()); setDraft(''); setError(''); setRetry(''); setBusy(false);
  };
  useEffect(() => {
    reset();
    const onStorage = event => {
      if (event.key === 'currentUser' || event.key === null) {
        reset(); setOpen(false); identity.current = getCurrentUser()?.email || '';
      }
    };
    window.addEventListener('storage', onStorage);
    return () => { sequence.current += 1; controller.current?.abort(); window.removeEventListener('storage', onStorage); };
  }, [pathname]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [messages, busy, open]);
  const go = action => {
    const target = shortcuts[action];
    if (!target) return;
    navigate('/patient?section=' + target.section); setOpen(false);
  };
  const send = async value => {
    const message = String(value || draft).trim();
    if (!message || busy) return;
    const user = getCurrentUser();
    if (!user || user.email !== identity.current) { reset(); setOpen(false); navigate('/login'); return; }
    if (message.length > 1000) { setError('Keep your question within 1,000 characters.'); return; }
    const current = ++sequence.current;
    const abort = new AbortController(); controller.current = abort;
    const timer = window.setTimeout(() => abort.abort(), 15000);
    setMessages(items => [...items.slice(-19), { id: 'u-' + current, role: 'user', content: message }]);
    setDraft(''); setBusy(true); setError(''); setRetry('');
    try {
      const response = await fetch(API_BASE + '/api/patient-portal/assistant/chat', {
        method: 'POST', credentials: 'include', signal: abort.signal,
        headers: { ...buildAuthHeaders(user), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message })
      });
      const data = await response.json().catch(() => null);
      if (current !== sequence.current) return;
      if (response.status === 401 || data?.code === 'PATIENT_OTP_REQUIRED') {
        reset(); setOpen(false); localStorage.removeItem('currentUser'); navigate('/login', { replace: true }); return;
      }
      if (!response.ok) throw new Error(data?.message || 'Unable to contact the assistant.');
      if (!data?.answer) throw new Error('No answer was returned. Please try again.');
      setMessages(items => [...items, { id: 'a-' + current, role: 'assistant', content: data.answer, sourceLabel: data.sourceLabel, actions: Array.isArray(data.actions) ? data.actions.filter(action => Object.hasOwn(shortcuts, action)) : ['contact'] }]);
    } catch (err) {
      if (current !== sequence.current) return;
      setError(err.name === 'AbortError' ? 'The request timed out. Try again or contact the clinic.' : err.message);
      setRetry(message);
    } finally {
      window.clearTimeout(timer);
      if (current === sequence.current) { setBusy(false); controller.current = null; }
    }
  };
  return <div className={'assistant-widget-root assistant-widget-page-dashboard' + (open ? ' assistant-widget-is-open' : '')}>
    {open ? <div className="assistant-widget-panel" role="dialog" aria-label="Patient help assistant">
      <div className="assistant-widget-header"><div className="assistant-widget-header-top"><div><div className="assistant-widget-badge"><Bot size={14} />Patient help</div><h2 className="assistant-widget-title">Pascualinga Assistant</h2><p className="assistant-widget-subtitle">Portal guidance and clinic contact information</p></div><div className="assistant-widget-header-actions"><button type="button" className="assistant-widget-header-button" onClick={reset} aria-label="Clear chat and start again" title="New conversation"><RefreshCw size={17} /></button><button type="button" className="assistant-widget-close" onClick={() => setOpen(false)} aria-label="Close assistant"><X size={18} /></button></div></div></div>
      <div className="assistant-widget-body">
        <div className="assistant-widget-messages" ref={scroll} role="log" aria-live="polite" aria-relevant="additions">
          {messages.map(item => <div className={'assistant-widget-message ' + item.role} key={item.id}>{item.content}{item.sourceLabel && <div className="assistant-widget-message-meta">{item.sourceLabel}</div>}{item.actions?.length > 0 && <div className="patient-assistant-actions">{item.actions.map(action => <button key={action} type="button" className="assistant-widget-chip" onClick={() => go(action)}>{shortcuts[action].label}</button>)}</div>}</div>)}
          {busy && <div className="assistant-widget-message assistant" role="status">Preparing guidance…</div>}
        </div>
        <div className="assistant-widget-quick"><div className="assistant-widget-quick-heading"><span className="assistant-widget-quick-label">Shortcuts</span></div><div className="assistant-widget-quick-grid">{Object.entries(shortcuts).map(([key, value]) => <button key={key} type="button" className="assistant-widget-chip" onClick={() => go(key)}>{value.label}</button>)}</div>{messages.length === 1 && <div className="patient-assistant-actions">{questions.map(question => <button key={question} type="button" className="assistant-widget-chip" disabled={busy} onClick={() => send(question)}>{question}</button>)}</div>}</div>
        <form className="assistant-widget-input-wrap" onSubmit={event => { event.preventDefault(); send(); }}>
          {error && <p className="patient-assistant-error" role="alert">{error}</p>}
          <div className="assistant-widget-input-row"><textarea className="assistant-widget-textarea" aria-label="Question for patient assistant" aria-describedby="patient-assistant-privacy" placeholder="Ask about the patient portal…" value={draft} maxLength={1000} disabled={busy} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send(); } }} /><button type="submit" className="assistant-widget-send" disabled={busy || !draft.trim()} aria-label="Send question"><Send size={18} /></button></div>
          {retry && !busy && <button type="button" className="assistant-widget-retry" onClick={() => send(retry)}>Retry question</button>}
          <div id="patient-assistant-privacy" className="assistant-widget-footer-note">Do not share passwords, OTPs, or medical details. This chat gives portal guidance, not diagnosis or prescriptions. Messages clear when you sign out.</div>
        </form>
      </div>
    </div> : <button type="button" className="assistant-launcher-button" onClick={() => setOpen(true)} aria-label="Open patient assistant"><Bot size={20} /><span className="assistant-launcher-label"><span className="assistant-launcher-title">Pascualinga Assistant</span><small>Need help?</small></span><MessageCircleMore size={18} /></button>}
  </div>;
}

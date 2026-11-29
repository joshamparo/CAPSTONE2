import MedicalFileLink from '../components/MedicalFileLink';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Calendar, CheckCircle2, FileText, LogOut, Search, Plus, Trash2, Printer, User, ClipboardCheck, X, Menu, RotateCw, MessageSquare, Send, Check, Ban, CornerUpRight, ChevronLeft, ChevronRight, Video, Activity, Stethoscope, HeartPulse, Thermometer, Droplets, Wind, AlertTriangle, BriefcaseMedical, Save, ChevronUp, ChevronDown, Mail, Briefcase, Phone, Key, Shield, Eye, EyeOff, Maximize2, Paperclip, Pin, MoreHorizontal, Download, Image as ImageIcon, File, Video as VideoIcon, ArrowDown, Bell, Copy, AtSign, Reply, Clock, Sparkles, Bed } from 'lucide-react';
import './DoctorDashboard.css';
import AccountHeaderActions from '../components/AccountHeaderActions';
import EmbeddedJitsiMeeting from '../components/EmbeddedJitsiMeeting';
import PatientFullRecordModal from '../components/PatientFullRecordModal';
import StatusBadge from '../components/StatusBadge';
import { checkBackendHealth, fetchJson } from '../utils/api';
import { printHtmlDocument } from '../utils/printDocument';
import { supabase } from '../lib/supabaseClient';
const API_BASE = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5000';
const CLINICAL_SERVICE_OPTIONS = Object.freeze({
  Laboratory: ['Complete Blood Count (CBC)', 'Urinalysis', 'Blood Chemistry', 'Fecalysis'],
  Imaging: ['Chest X-Ray'],
  ECG: ['Standard 12-Lead ECG', 'Stress Test', 'Holter Monitoring', 'ECG']
});
const CLINICAL_ROLE_LABELS = Object.freeze({
  medtech: 'Medical Technologist',
  radiographer: 'Radiographer',
  ecg_operator: 'ECG Operator',
  physical_therapist: 'Physical Therapist',
  nurse: 'Nurse'
});
// Older trace call sites intentionally do nothing. Patient/room data must not
// be sent to a developer workstation from a production browser.
const reportVideoRoomDebug = () => {};

function DoctorDashboard() {
  const navigate = useNavigate();
  const [currentUser, setCurrentUser] = useState(null);
  const [backendHealth, setBackendHealth] = useState({ checked: false, ok: true, error: '' });
  const [isCollapsed, setIsCollapsed] = useState(() => typeof window !== 'undefined' && window.innerWidth <= 1024);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1024px)');
    const syncSidebar = (event) => setIsCollapsed(event.matches);
    if (media.addEventListener) media.addEventListener('change', syncSidebar);
    else media.addListener(syncSidebar);
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', syncSidebar);
      else media.removeListener(syncSidebar);
    };
  }, []);
  const [activeNav, setActiveNav] = useState('dashboard');
  const [profileForm, setProfileForm] = useState({
    firstName: '',
    lastName: '',
    middleName: '',
    specialization: '',
    department: '',
    email: '',
    contactNumber: '',
    phone: '',
    profilePicture: '',
    currentPassword: '',
    newPassword: '',
    confirmPassword: ''
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileImage, setProfileImage] = useState(null);
  const [profilePreview, setProfilePreview] = useState(null);
  const [showDoctorCurrentPassword, setShowDoctorCurrentPassword] = useState(false);
  const [showDoctorNewPassword, setShowDoctorNewPassword] = useState(false);
  const [showDoctorConfirmPassword, setShowDoctorConfirmPassword] = useState(false);
  const [profileErrors, setProfileErrors] = useState({});
  const doctorPasswordCriteria = useMemo(() => {
    const pw = String(profileForm.newPassword || '');
    return {
      length: pw.length >= 11,
      hasSpecial: /[^A-Za-z0-9]/.test(pw),
      hasNumber: /[0-9]/.test(pw),
    };
  }, [profileForm.newPassword]);
  const [doctorProfileFormNotice, setDoctorProfileFormNotice] = useState('');

  const [selectedDate, setSelectedDate] = useState(new Date());  
  const [patients, setPatients] = useState([]);
  const [loadingPatients, setLoadingPatients] = useState(false);
  const [patientsError, setPatientsError] = useState('');
  const [patientQuery, setPatientQuery] = useState('');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [showFullRecord, setShowFullRecord] = useState(false);
  const [centralRecordOpen, setCentralRecordOpen] = useState(false);
  const [centralRecordPatientId, setCentralRecordPatientId] = useState(null);
  const [centralRecordPatientLabel, setCentralRecordPatientLabel] = useState('');

  const [notes, setNotes] = useState([]);
  const [noteForm, setNoteForm] = useState({
    subjective: '',
    objective: '',
    assessment: '',
    plan: '',
    bp: '',
    hr: '',
    temp: '',
    weight: '',
    height: '',
    o2: '',
    vaccinationHistory: '',
    heartRateRhythm: '',
    ecgNotes: '',
    lesionType: '',
    affectedArea: ''
  });
  const [savingNote, setSavingNote] = useState(false);

  const [prescriptions, setPrescriptions] = useState([]);
  const [prescriptionItems, setPrescriptionItems] = useState([
    { medication: '', dosage: '', frequency: '', duration: '', notes: '' }
  ]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const r = await checkBackendHealth(API_BASE);
      if (cancelled) return;
      setBackendHealth({ checked: true, ok: r.ok, error: r.ok ? '' : (r.error || 'Backend offline') });
    };
    run();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') run();
    }, 60000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);
  const [prescriptionMeta, setPrescriptionMeta] = useState({ diagnosis: '', instructions: '' });
  const [isSentToPharmacy, setIsSentToPharmacy] = useState(false);
  const [prescriptionFulfillment, setPrescriptionFulfillment] = useState('not_sent');
  const [savingPrescription, setSavingPrescription] = useState(false);
  const [medicalProfile, setMedicalProfile] = useState({
    allergies: '',
    pastMedicalHistory: '',
    familyHistory: '',
    socialHistory: '',
    immunizations: ''
  });
  const [showMedicalProfile, setShowMedicalProfile] = useState(false);
  const [savingMedicalProfile, setSavingMedicalProfile] = useState(false);
  const [printTarget, setPrintTarget] = useState(null);
  const [labResults, setLabResults] = useState([]);
  const [labResultsError, setLabResultsError] = useState('');
  const [certificates, setCertificates] = useState([]);
  const [certificatesError, setCertificatesError] = useState('');
  const [certForm, setCertForm] = useState({ purpose: '', diagnosis: '', recommendations: '', validUntil: '' });
  const [savingCert, setSavingCert] = useState(false);
  const [printCertificateTarget, setPrintCertificateTarget] = useState(null);
  const [toast, setToast] = useState(null);
  const [videoModalOpen, setVideoModalOpen] = useState(false);
  const [videoMeetingUrl, setVideoMeetingUrl] = useState('');
  const [videoMeetingTitle, setVideoMeetingTitle] = useState('');

  useEffect(() => {
    if (!printTarget && !printCertificateTarget) return undefined;

    let secondFrame = 0;
    const clearPrintDocument = () => {
      setPrintTarget(null);
      setPrintCertificateTarget(null);
    };
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => window.print());
    });

    window.addEventListener('afterprint', clearPrintDocument, { once: true });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      if (secondFrame) window.cancelAnimationFrame(secondFrame);
      window.removeEventListener('afterprint', clearPrintDocument);
    };
  }, [printTarget, printCertificateTarget]);
  const [videoStartingId, setVideoStartingId] = useState('');
  const videoStartInFlightRef = useRef(new Set());
  const videoRoomSyncTokenRef = useRef(0);

  // Queue State
  const [appointments, setAppointments] = useState([]);
  const [loadingAppointments, setLoadingAppointments] = useState(false);
  const [appointmentsError, setAppointmentsError] = useState('');
  const [completingAppointmentId, setCompletingAppointmentId] = useState('');
  const [queueFilter, setQueueFilter] = useState('all'); // all | video
  const [queueScope, setQueueScope] = useState('mine'); // mine | specialization
  const [queueDateMode, setQueueDateMode] = useState('upcoming'); // upcoming | date
  const [queuePage, setQueuePage] = useState(1);
  const queuePageSize = 5;

  useEffect(() => {
    setQueuePage(1);
  }, [queueFilter, queueScope, queueDateMode, selectedDate]);

  // Patient Records State
  const [recordList, setRecordList] = useState([]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordQuery, setRecordQuery] = useState('');
  const [recordScope, setRecordScope] = useState('specialization'); // mine | specialization | all
  const [recordSkip, setRecordSkip] = useState(0);
  const recordTake = 10;

  const [selectedRecord, setSelectedRecord] = useState(null);
  const [recordProfile, setRecordProfile] = useState(null);
  const [recordHistory, setRecordHistory] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [recordTab, setRecordTab] = useState('overview'); // 'overview', 'visits', 'notes', 'prescriptions', 'labs', 'certs'
  const [approvalInbox, setApprovalInbox] = useState([]);
  const [approvalInboxLoading, setApprovalInboxLoading] = useState(false);
  const [approvalInboxError, setApprovalInboxError] = useState('');
  const [selectedApprovalId, setSelectedApprovalId] = useState(null);
  const [approvalThread, setApprovalThread] = useState(null);
  const [approvalMessages, setApprovalMessages] = useState([]);
  const [approvalThreadLoading, setApprovalThreadLoading] = useState(false);
  const [approvalReply, setApprovalReply] = useState('');
  const [sendingApprovalReply, setSendingApprovalReply] = useState(false);
  const [approvalActionLoading, setApprovalActionLoading] = useState(false);
  const [approvalRejectNote, setApprovalRejectNote] = useState('');
  const [approvalSuggest, setApprovalSuggest] = useState({ date: '', time: '', note: '' });
  const [approvalPage, setApprovalPage] = useState(1);
  const approvalPageSize = 8;
  const approvalInboxFetchRef = useRef(null);
  const approvalInboxFetchedAtRef = useRef(0);

  const [staffSettings, setStaffSettings] = useState({ prefs: {}, updatedAt: null });
  const [loadingStaffSettings, setLoadingStaffSettings] = useState(false);

  const [selectedLabResultId, setSelectedLabResultId] = useState(null);
  const [labInterpretation, setLabInterpretation] = useState({ note: '', updatedAt: null });
  const [loadingLabInterpretation, setLoadingLabInterpretation] = useState(false);
  const [savingLabInterpretation, setSavingLabInterpretation] = useState(false);

  const [selectedRxTemplate, setSelectedRxTemplate] = useState('');
  const [rxDraftUpdatedAt, setRxDraftUpdatedAt] = useState(null);

  // --- ER Specific State ---
  const [erVitals, setERVitals] = useState(null);
  const [erTriage, setERTriage] = useState(null);
  const [orderModalOpen, setOrderModalOpen] = useState(false);
  const [orderForm, setOrderForm] = useState({ kind: 'Laboratory', service: '', notes: '', priority: 'Routine', assignedRole: 'medtech' });
  const [savingOrder, setSavingOrder] = useState(false);
  const clinicalOrderIdempotencyKeyRef = useRef('');
  const [erOrders, setErOrders] = useState([]);
  const [erOrdersLoading, setErOrdersLoading] = useState(false);
  const [erOrdersError, setErOrdersError] = useState('');
  const [billOutOpen, setBillOutOpen] = useState(false);
  const [billOutItems, setBillOutItems] = useState([]);
  const [billOutNotes, setBillOutNotes] = useState('');
  const [billOutSaving, setBillOutSaving] = useState(false);
  const billOutIdempotencyKeyRef = useRef('');
  const dispositionIdempotencyKeyRef = useRef('');
  const [disposition, setDisposition] = useState('Treatment'); // Treatment, Admit, Discharge, Transfer
  const [finalizingVisit, setFinalizingVisit] = useState(false);

  const doctorName = useMemo(() => {
    if (!currentUser) return 'Doctor';
    const u = currentUser;
    const first = String(u.firstName || u.first_name || u.firstname || '').trim();
    const last = String(u.lastName || u.last_name || u.lastname || '').trim();
    const hasSpace = (s) => /\s/.test(String(s || '').trim());
    const isEmailOrUser = (s) => {
      const v = String(s || '').trim().toLowerCase();
      if (!v) return true;
      if (v.includes('@')) return true;
      if (/\d{2,}$/.test(v) && !hasSpace(v)) return true;
      if (/^(user|staff|doctor|patient|admin|nurse|cashier|pharm)\d+$/i.test(v)) return true;
      return false;
    };
    const fullName = `${first} ${last}`.trim();
    if (fullName && hasSpace(fullName) && !isEmailOrUser(fullName)) return fullName;
    if (u.fullName && String(u.fullName).trim() && hasSpace(u.fullName) && !isEmailOrUser(u.fullName)) return String(u.fullName).trim();
    if (u.full_name && String(u.full_name).trim() && hasSpace(u.full_name) && !isEmailOrUser(u.full_name)) return String(u.full_name).trim();
    const nameRaw = String(u.name || u.displayName || '').trim();
    if (nameRaw && hasSpace(nameRaw) && !isEmailOrUser(nameRaw)) return nameRaw;
    if (first && last && !isEmailOrUser(first) && !isEmailOrUser(last)) {
      return `${first} ${last}`.trim();
    }
    const titleCaseWord = (w) => String(w || '').trim().replace(/^./, (c) => c.toUpperCase());
    // Common Filipino + Spanish surnames (longest first) for lowercase concat splits.
    // Needed because usernames like 'joshamparo5' are all lowercase (PascalCase splitter fails), so we match known lastname suffix at end then split.
    const PH_SURNAMES_LONGEST_FIRST = [
      // 9+
      'pascualinga','bautista','gonzales','rodriguez','hernandez','guerrero','gutierrez','benedicto','alejandro','santiago','villanueva','cruz','mercado','mendoza','montenegro','navarro','salvador','tolentino','castillo','fernando','clemente','corpus','flores','fontanilla','dejesus','delacruz','dimalanta','galicia','hermosa','hipolito','isidoro','javier','jimenez','joson','labios','ledesma','legazpi','macaraig','malonzo','marasigan','marcelo','miranda','montealto','morales','natividad','nolasco','padilla','panganiban','panlilio','pedrosa','pilapil','pineda','plantilla','quirino','regalado','remulla','salazar','sandoval','sanjuanserroblesrosalesrostata','tuazon','umbaliurdanetavenezuela','vicencio','villena','viteri','amparo',
      // 7-8
      'acosta','aguinaldo','agustin','alvarez','angelo','antonio','asilo','ayala','baldos','bayani','bernal','besa','bueno','cabrera','cadeña','carreon','casanova','cendaña','chavez','conde','corona','cortes','danao','dapula','devera','divina','domingo','enciso','ermitaño','faustino','fuerte','gabriel','galang','galvez','garcia','ginez','gomez','gozon','ignacio','ilustre','kalaw','laurel','lazaro','lopez','macaraig','magno','malaya','manuel','marcos','mariano','matienzo','medina','mojica','nable','ortiz','osmena','palma','paraiso','pastor','pascual','perez','ponce','quezon','quimpo','ramirez','ramos','ranada','ricarte','rivas','rivera','sanchez','sepuede','soliman','sotto','suarez','sumulong','taber','tabora','tandoc','tanchanco','teodoro','torres','valdez','vargas','vasquez','velasco','veloso','villas',
      // 6
      'abravalencia','zamora','abaya','albaño','aldo','amocha','angeles','asano','bagsic','baliuag','bantug','basco','bautra','baylon','beltran','buanza','bundoc','cabral','cabus','cano','caraos','cedo','cera','chua','colet','dado','dalmacio','daza','diaz','digo','diosdado','echavez','elena','emeterio','eraña','estrada','fabella','fariñas','filio','galicia','gervacio','ginez','godinez','gregorio','halili','hidalgo','ibanez','ilagan','javellana','jocson','kalaw','kapunan','lanuza','lares','latonio','ledesma','licuanan','limjoco','linan','mabini','magbanua','makarunday','malazcona','manalo','manlapaz','manzano','maratas','masbate','mateo','mayo','menchaca','mijares','milante','misa','moldes','niel','nucum','obra','ocampo','otad','pacia','pagad','paguio','palabay','panti','paraiso','pasco','pedron','peralta','pilapil','pinlac','plantiya','quibilan','quirino','rabe','rafael','rances','recio','reyna','rubio','sabado','sagala','saldarretercias','tiglao','tinio','tiomsa','togonon','tolentino','umbra','urquiza','valera','vicencio','villon','viray',
      // 5 (always LAST since we match longest FIRST, sorted by default — short matches won't consume long.
      'reyes','santos','cruz','garcia','mercado','rivera','ramos','torres','flores','villanueva','santiago','diaz','pascua','aquino','bautista','delosreyes'
    ].map(s => String(s).toLowerCase().replace(/[^a-z]/g,'')).filter(Boolean).sort((a,b)=>b.length-a.length);
    const splitLowerSurnameSplit = (oneWordLower) => {
      const s = String(oneWordLower || '').toLowerCase().replace(/[^a-z]/g,'');
      if (!s || s.length < 6) return '';
      for (const sfx of PH_SURNAMES_LONGEST_FIRST) {
        if (!sfx || s === sfx) continue;
        if (s.endsWith(sfx)) {
          const firstLen = s.length - sfx.length;
          if (firstLen >= 2 && firstLen <= sfx.length + 6) {
            const fRaw = s.slice(0, firstLen);
            // first part shouldn't itself be a known surname
            if (PH_SURNAMES_LONGEST_FIRST.indexOf(fRaw) === -1) {
              const l = sfx;
              return [titleCaseWord(fRaw), titleCaseWord(l)].join(' ');
            }
          }
        }
      }
      return '';
    };
    const cleanUsername = (v) => {
      const s = String(v || '').trim();
      if (!s) return '';
      const local = s.includes('@') ? s.split('@')[0] : s;
      const stripped = local.replace(/[-_.]+/g, ' ').replace(/\d+$/, '').trim();
      const parts = stripped.split(/\s+/).filter(Boolean).map(titleCaseWord);
      if (parts.length === 1) {
        const only = parts[0];
        if (!only) return '';
        const split = only.match(/^([A-Z][a-z]+)([A-Z][a-z]+)$/);
        if (split) return `${split[1]} ${split[2]}`;
        const lowerSplit = splitLowerSurnameSplit(only);
        if (lowerSplit && /\s/.test(lowerSplit)) return lowerSplit;
      }
      if (parts.length === 0) {
        const lowerFallback = splitLowerSurnameSplit(stripped);
        if (lowerFallback && /\s/.test(lowerFallback)) return lowerFallback;
      }
      return parts.join(' ');
    };
    const firstIsPattern = Boolean(isEmailOrUser(first));
    if (u.email && firstIsPattern) {
      const nice = cleanUsername(u.email);
      if (nice && hasSpace(nice)) return nice;
    }
    if (first) {
      if (!isEmailOrUser(first)) {
        if (last) return `${first} ${last}`.trim();
        return first;
      }
      const niceF = cleanUsername(first);
      if (niceF && hasSpace(niceF)) return niceF;
      if (niceF) return niceF;
    }
    if (nameRaw) {
      const niceRaw = cleanUsername(nameRaw);
      if (niceRaw) return niceRaw;
      return nameRaw;
    }
    return 'Doctor';
  }, [currentUser]);

  const doctorInboxName = useMemo(() => {
    return doctorName;
  }, [doctorName]);

  const doctorSpecialization = useMemo(() => {
    const u = currentUser || {};
    return String(u.specialization || '').toLowerCase();
  }, [currentUser]);

  const isERDoctor = useMemo(() => {
    const spec = doctorSpecialization;
    const dept = String(currentUser?.department || currentUser?.dept || '').trim().toLowerCase();
    // ER Doctor mode is explicitly tagged via department=ER (specialization can remain Medicine).
    if (dept === 'er' || dept.includes('er')) return true;
    // Backward-compat fallback if older accounts used "Emergency" specialization.
    return spec.includes('emergency');
  }, [currentUser?.department, currentUser?.dept, doctorSpecialization]);

  const isPediatricsDoctor = useMemo(() => {
    const spec = doctorSpecialization;
    return spec.includes('pediatric') || spec.includes('pediatrics');
  }, [doctorSpecialization]);

  // Keep the doctor navigation identical across specialties. Patient and
  // clinical-result access remains enforced by the authenticated API routes.
  const allowedDoctorNav = useMemo(() => new Set([
    'dashboard',
    'patient-records',
    'doctor-chat',
    'approval-inbox',
    'labs',
    'certificates'
  ]), []);

  const defaultDoctorNav = useMemo(() => {
    const preferred = ['dashboard', 'patient-records', 'certificates', 'doctor-chat', 'labs', 'approval-inbox'];
    for (const k of preferred) {
      if (allowedDoctorNav.has(k)) return k;
    }
    return 'dashboard';
  }, [allowedDoctorNav]);

  useEffect(() => {
    if (!allowedDoctorNav.has(activeNav)) {
      setActiveNav(defaultDoctorNav);
    }
  }, [activeNav, allowedDoctorNav, defaultDoctorNav]);

  const doctorNavItems = useMemo(() => [
      { key: 'dashboard', label: 'Dashboard', icon: <User size={20} /> },
      { key: 'patient-records', label: 'Patient Records', icon: <FileText size={20} /> },
      { key: 'doctor-chat', label: 'Doctor Chat', icon: <MessageSquare size={20} /> },
      { key: 'approval-inbox', label: 'Approvals', icon: <MessageSquare size={20} /> },
      { key: 'labs', label: 'Lab & Imaging', icon: <Search size={20} /> },
      { key: 'certificates', label: 'Certificates', icon: <FileText size={20} /> }
    ], []);

  const [doctorChatMessages, setDoctorChatMessages] = useState([]);
  const [doctorChatLoading, setDoctorChatLoading] = useState(false);
  const [doctorChatLoadingOlder, setDoctorChatLoadingOlder] = useState(false);
  const [doctorChatOlderExhausted, setDoctorChatOlderExhausted] = useState(false);
  const [doctorChatError, setDoctorChatError] = useState('');
  const [doctorChatText, setDoctorChatText] = useState('');
  const [doctorChatInputInvalid, setDoctorChatInputInvalid] = useState(false);
  const [doctorChatShowFAB, setDoctorChatShowFAB] = useState(false);
  const [doctorChatUnreadBadge, setDoctorChatUnreadBadge] = useState(0);
  const [doctorChatScrollInterrupt, setDoctorChatScrollInterrupt] = useState(false);
  const [doctorChatSearch, setDoctorChatSearch] = useState('');
  const [doctorChatShowSearch, setDoctorChatShowSearch] = useState(false);
  const [doctorChatBannerDismissed, setDoctorChatBannerDismissed] = useState(() => {
    try { return Number(localStorage.getItem('dc_phi_banner_closed') || 0) >= 3; } catch (_) { return false; }
  });
  const [doctorChatAttPreview, setDoctorChatAttPreview] = useState(null);
  const [doctorChatReplying, setDoctorChatReplying] = useState(null);
  const [doctorChatMentionOpen, setDoctorChatMentionOpen] = useState(false);
  const [doctorChatMentionIdx, setDoctorChatMentionIdx] = useState(null);
  const [doctorChatMentionQuery, setDoctorChatMentionQuery] = useState('');
  const [doctorChatPinOpen, setDoctorChatPinOpen] = useState(false);
  const [doctorChatMsgMenu, setDoctorChatMsgMenu] = useState(null);
  const [doctorChatDeleteConfirm, setDoctorChatDeleteConfirm] = useState(null);
  const [doctorChatActiveTab, setDoctorChatActiveTab] = useState('all-hospital');
  const doctorChatScrollRef = useRef(null);
  const doctorChatComposeRef = useRef(null);
  const doctorChatLastSeenIdRef = useRef(null);
  const doctorChatRefreshInFlightRef = useRef(false);

  const doctorChatSpecialty = useMemo(() => {
    return 'global_doctors'; // All doctors share the same chat room
  }, []);

  const doctorChatDeptRoomMatchKeys = useMemo(() => {
    const u = currentUser || {};
    const spec = String(doctorSpecialization || '').trim();
    const deptId = String(u.departmentId || u.department_id || u.deptId || u.id || '').trim();
    const deptName = String(u.department || u.departmentName || u.dept || '').trim();
    const nameRaw = String(doctorInboxName || doctorName || u.first_name || u.firstName || u.name || u.username || '').trim();
    const set = new Set();
    const add = (v) => {
      const s = String(v || '').trim();
      if (!s) return;
      set.add(s);
      set.add(s.toLowerCase());
      set.add(s.replace(/\s+/g, '_').toLowerCase());
      set.add(s.replace(/\s+/g, '-').toLowerCase());
      set.add(s.replace(/[_\-\s]+/g, '').toLowerCase());
    };
    add('global_doctors');
    add('doctors');
    add('all');
    add('all-hospital');
    add('hospital-staff');
    add('Hospital Staff');
    add('All Hospital Staff');
    add(spec);
    add(deptId);
    add(deptName);
    // Known clinical departments (to match Nurse/PT App room naming)
    const departments = [
      'Physical Therapy', 'Physiotherapy', 'PT', 'Occupational Therapy', 'OT', 'Speech Therapy', 'ST',
      'Radiology', 'Xray', 'X-Ray', 'Ultrasound', 'CT Scan', 'MRI',
      'Laboratory', 'Lab', 'Pathology', 'Phlebotomy', 'Hematology',
      'ECG', 'EKG', 'EEG', 'Pulmo', 'Pulmonary',
      'Emergency', 'Emergency Room', 'ER',
      'Pediatrics', 'Pedia', 'PEDIATRICS',
      'Medicine', 'Internal Medicine', 'IM',
      'Surgery', 'Orthopedics', 'Ortho', 'OB Gyne', 'OB-Gyne', 'OBGYN', 'Ophthalmology', 'ENT', 'Dermatology', 'Anesthesiology', 'Psychiatry',
      'Nurse', 'Nursing', 'Nurses', 'Ward Nurse', 'ER Nurse', 'OPD Nurse',
      'OPD', 'Outpatient', 'IPD', 'Inpatient', 'Ward', 'ICU', 'NICU', 'PICU', 'OR'
    ];
    for (const d of departments) add(d);
    return set;
  }, [currentUser, doctorSpecialization, doctorInboxName, doctorName]);

  const doctorChatUnifiedInboxFilters = useMemo(() => {
    const ALLIED_SET = new Set(['Physical Therapy', 'PT', 'Radiology', 'Xray', 'X-Ray', 'Laboratory', 'Lab', 'ECG', 'EKG', 'EEG', 'Ultrasound', 'CT Scan', 'MRI', 'OT', 'ST', 'Speech Therapy', 'Occupational Therapy', 'Pharmacy', 'Cashier']);
    return {
      filterRow: (m) => {
        const spec = String(m?.specialty || '').trim();
        const room = String(m?.room || '').trim();
        const dept = String(m?.sender_dept || '').trim();
        const role = String(m?.sender_role || '').trim().toLowerCase();
        const keys = [spec, room, dept, role];
        const inKeys = keys.some((k) => doctorChatDeptRoomMatchKeys.has(k) || doctorChatDeptRoomMatchKeys.has(String(k || '').toLowerCase()));
        const mine = isDoctorChatMine(m);
        if (mine) return true;
        const tab = doctorChatActiveTab;
        if (tab === 'all-hospital') return inKeys || Boolean(spec || room);
        if (tab === 'my-dept') return inKeys;
        if (tab === 'nurses-allied') {
          if (role === 'nurse' || ALLIED_SET.has(room) || ALLIED_SET.has(dept) || ALLIED_SET.has(spec)) return true;
          const norm = String(room || dept || spec || '').toLowerCase();
          return ['phys', 'lab', 'rad', 'xray', 'x-ray', 'ecg', 'ultrasound', 'pt,', 'therapist'].some((s) => norm.includes(s));
        }
        return inKeys;
      }
    };
  }, [doctorChatActiveTab, doctorChatDeptRoomMatchKeys]);

  const loadDoctorChatMessages = async (opts = {}) => {
    const isOlder = opts.older === true;
    const isSilent = opts.silent === true;
    if (!isOlder && doctorChatRefreshInFlightRef.current) return;
    const existing = Array.isArray(doctorChatMessages) ? doctorChatMessages : [];
    if (isOlder && existing.length < 20) {
      setDoctorChatOlderExhausted(true);
      return;
    }
    if (isOlder) setDoctorChatLoadingOlder(true);
    else if (!isSilent) setDoctorChatLoading(true);
    if (!isOlder) doctorChatRefreshInFlightRef.current = true;
    setDoctorChatError('');
    try {
      const PAGE = 75;
      const data = await fetchJson(`/api/doctor-chat/messages?limit=${isOlder ? 200 : PAGE}`, {
        apiBase: API_BASE,
        headers: { ...authHeaders }
      });
      let rowsRaw = Array.isArray(data?.rows) ? [...data.rows] : [];
      if (isOlder && existing.length && existing[0]?.created_at) {
        const earliest = new Date(existing[0].created_at).getTime();
        rowsRaw = rowsRaw.filter((row) => new Date(row?.created_at || 0).getTime() < earliest);
      }
      const rows = rowsRaw.filter(doctorChatUnifiedInboxFilters.filterRow);
      if (isOlder) {
        if (!rows.length) setDoctorChatOlderExhausted(true);
        setDoctorChatMessages((prev) => [...rows, ...(Array.isArray(prev) ? prev : [])]);
      } else {
        if (rows.length < PAGE) setDoctorChatOlderExhausted(true);
        setDoctorChatMessages((prev) => {
          const pending = (Array.isArray(prev) ? prev : []).filter((m) => m?._sendStatus === 'sending' || m?._sendStatus === 'failed');
          return [...rows, ...pending];
        });
        if (rows.length) doctorChatLastSeenIdRef.current = rows[rows.length - 1]?.id || null;
      }
    } catch (e) {
      if (!isOlder && !isSilent) {
        setDoctorChatMessages([]);
        setDoctorChatError(String(e?.message || 'Unable to load messages.'));
      }
    } finally {
      if (isOlder) setDoctorChatLoadingOlder(false);
      else {
        doctorChatRefreshInFlightRef.current = false;
        if (!isSilent) setDoctorChatLoading(false);
      }
    }
  };

  const scrollDoctorChatToBottom = (force) => {
    try {
      const el = doctorChatScrollRef?.current;
      if (!el) return;
      if (force !== true && doctorChatScrollInterrupt) return;
      if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight + 99999, behavior: 'smooth' });
      else el.scrollTop = el.scrollHeight;
      setDoctorChatUnreadBadge(0);
      setDoctorChatShowFAB(false);
    } catch (_) {}
  };

  const doctorChatSenderIdentity = useMemo(() => {
    const name = String(doctorInboxName || doctorName || 'Doctor').trim();
    const spec = String(doctorSpecialization || '').trim();
    const dept = spec ? spec.replace(/\b\w/g, (c) => c.toUpperCase()) : '';
    const username = String(currentUser?.username || currentUser?.email || currentUser?.user || '').trim().split('@')[0];
    return { name, dept, displayName: dept ? `${name} • ${dept}` : name, username };
  }, [doctorInboxName, doctorName, doctorSpecialization, currentUser]);

  const doctorChatCurrentUsernameKeys = useMemo(() => {
    const keys = new Set();
    const push = (raw) => {
      const s = String(raw || '').trim().toLowerCase().replace(/[\s._-]+/g, '');
      if (s) keys.add(s);
    };
    push(doctorChatSenderIdentity.name);
    push(doctorChatSenderIdentity.username);
    push(currentUser?.username);
    push(currentUser?.email);
    push(currentUser?.user);
    const u0 = String(currentUser?.username || '').split('@')[0];
    push(u0);
    const e0 = String(currentUser?.email || '').split('@')[0];
    if (e0 && e0 !== u0) push(e0);
    const nameParts = doctorChatSenderIdentity.name.split(/\s+/).filter(Boolean);
    if (nameParts.length >= 2) push(nameParts[0] + nameParts[nameParts.length - 1]);
    return keys;
  }, [doctorChatSenderIdentity, currentUser]);

  const normalizeSenderKey = (raw) => String(raw || '').trim().toLowerCase().replace(/[\s._@-]+/g, '');

  const isDoctorChatMine = (msg) => {
    // 1. PRIORITY — sender_id EXACT match (100% reliable)
    const curId = String(currentUser?.id || currentUser?.uuid || '').trim();
    const mId = String(msg?.sender_id || msg?.senderId || '').trim();
    if (curId && mId && curId === mId) return true;
    // 2. Username/email normalized match
    const names = [msg?.sender_name, msg?.senderName, msg?.sender_email, msg?.senderEmail, msg?.sender_user, msg?.sender_username];
    for (const raw of names) {
      const k = normalizeSenderKey(raw);
      if (!k) continue;
      if (doctorChatCurrentUsernameKeys.has(k)) return true;
      for (const mine of doctorChatCurrentUsernameKeys) if (mine && k.includes(mine)) return true;
    }
    // 3. Generic "Doctor" fallback — if sender_role doctor + same sender_dept + recent 2 hours → assume mine
    const role = String(msg?.sender_role || '').toLowerCase();
    if (role === 'doctor' && !String(msg?.sender_name || '').match(/nurse|n\.\s|\spt\s|physical|lab|rad|ecg|er/i)) {
      const dept = String(msg?.sender_dept || '').trim();
      const myDept = String(doctorChatSenderIdentity.dept || '').trim();
      if (myDept && dept && myDept.toLowerCase() === dept.toLowerCase()) {
        const created = msg?.created_at ? (new Date(msg.created_at).getTime()) : 0;
        const now = Date.now();
        if (created && Math.abs(now - created) < 1000 * 60 * 120) return true;
      }
    }
    return false;
  };

  const guessDisplayName = (msg) => {
    const raw = String(msg?.sender_name || msg?.senderName || '').trim();
    if (raw.includes(' ')) return raw;
    if (!raw) return 'Doctor';
    if (/^[a-z0-9]+$/i.test(raw) && /\d/.test(raw)) {
      const cleaned = raw.replace(/\d+$/g, '').replace(/[_.-]/g, ' ').replace(/\s+/g, ' ').trim();
      const titled = cleaned ? cleaned.replace(/\b\w/g, (c) => c.toUpperCase()) : '';
      return titled ? `Dr. ${titled}` : `Dr. (${raw})`;
    }
    if (/^[a-z]+$/i.test(raw)) return `Dr. ${raw.charAt(0).toUpperCase() + raw.slice(1)}`;
    return raw;
  };

  const doctorChatAllSenders = useMemo(() => {
    const map = new Map();
    const list = Array.isArray(doctorChatMessages) ? doctorChatMessages : [];
    list.forEach((m) => {
      const name = guessDisplayName(m);
      if (!name || name === 'Doctor') return;
      const key = name.toLowerCase().replace(/\s+/g, '');
      if (map.has(key)) return;
      const dept = String(m?.sender_dept || m?.senderDept || '').trim();
      map.set(key, { name, dept, key });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [doctorChatMessages]);

  const doctorChatOnlineMap = useMemo(() => {
    const state = new Map();
    const now = Date.now();
    const list = Array.isArray(doctorChatMessages) ? [...doctorChatMessages].reverse() : [];
    list.forEach((m) => {
      const key = normalizeSenderKey(guessDisplayName(m) + '|' + String(m?.sender_dept || ''));
      if (state.has(key)) return;
      const ts = m?.created_at || m?.createdAt || null;
      if (!ts) { state.set(key, { level: 'off', label: 'Offline' }); return; }
      const diff = now - new Date(ts).getTime();
      let level = 'off', label = 'Offline';
      if (diff <= 5 * 60 * 1000) { level = 'on'; label = 'Online'; }
      else if (diff <= 30 * 60 * 1000) { level = 'away'; label = 'Away'; }
      state.set(key, { level, label, ts });
    });
    const meKey = normalizeSenderKey(doctorChatSenderIdentity.displayName);
    state.set(meKey, { level: 'on', label: 'Online', ts: now });
    return state;
  }, [doctorChatMessages, doctorChatSenderIdentity]);

  const doctorChatOnlineCounts = useMemo(() => {
    let on = 0, away = 0, off = 0;
    doctorChatOnlineMap.forEach((v) => {
      if (v.level === 'on') on += 1;
      else if (v.level === 'away') away += 1; else off += 1;
    });
    return { on, away, off, total: on + away + off };
  }, [doctorChatOnlineMap]);

  const formatDoctorChatTime = (ts) => {
    if (!ts) return '';
    try { return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; }
  };

  const formatDoctorChatFullTs = (ts) => {
    if (!ts) return '';
    try { return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (_) { return ''; }
  };

  const formatDoctorChatDayKey = (ts) => {
    if (!ts) return '';
    try {
      const d = new Date(ts);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    } catch (_) { return ''; }
  };

  const formatDoctorChatDayLabel = (dayKey) => {
    if (!dayKey) return '';
    const today = formatDoctorChatDayKey(new Date());
    const y = new Date(); y.setDate(y.getDate() - 1);
    const yesterday = formatDoctorChatDayKey(y);
    if (dayKey === today) return 'Today';
    if (dayKey === yesterday) return 'Yesterday';
    try {
      const [yy, mm, dd] = dayKey.split('-').map(Number);
      return new Date(yy, mm - 1, dd).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
    } catch (_) { return dayKey; }
  };

  const doctorChatPinnedMessages = useMemo(() => {
    const arr = Array.isArray(doctorChatMessages) ? doctorChatMessages.filter((m) => !!m?.pinned) : [];
    return [...arr].sort((a, b) => new Date(b.pinned_at || b.created_at || 0) - new Date(a.pinned_at || a.created_at || 0)).slice(0, 3);
  }, [doctorChatMessages]);

  const doctorChatMessageDeletable = (m) => {
    if (!isDoctorChatMine(m)) return false;
    if (!!m?.deleted) return false;
    const ts = m?.created_at || m?.createdAt;
    if (!ts) return false;
    return (Date.now() - new Date(ts).getTime()) <= 5 * 60 * 1000;
  };

  const doctorChatCopyText = async (txt) => {
    try {
      await navigator.clipboard.writeText(String(txt || ''));
      setToast({ type: 'success', message: 'Copied to clipboard.' });
    } catch (_) { setToast({ type: 'info', message: String(txt || '').slice(0, 120) }); }
  };

  const doctorChatSoftDelete = async (m) => {
    if (!doctorChatMessageDeletable(m)) return;
    try {
      await fetchJson(`/api/doctor-chat/messages/${encodeURIComponent(String(m.id))}`, {
        apiBase: API_BASE,
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ action: 'delete' })
      });
      setDoctorChatMessages((prev) => (Array.isArray(prev) ? prev : []).map((x) => String(x?.id) === String(m?.id) ? { ...x, deleted: true, deleted_at: new Date().toISOString(), deleted_by: doctorChatSenderIdentity.name } : x));
      setDoctorChatDeleteConfirm(null);
      setToast({ type: 'success', message: 'Message deleted.' });
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Delete failed.') });
    }
  };

  const doctorChatTogglePin = async (m) => {
    if (!m?.id) return;
    const pinned = !m?.pinned;
    if (pinned && doctorChatPinnedMessages.length >= 3) {
      setToast({ type: 'warning', message: 'Maximum 3 pinned messages. Unpin an older one first.' });
      return;
    }
    try {
      const payload = pinned ? { pinned: true, pinned_at: new Date().toISOString(), pinned_by: doctorChatSenderIdentity.name } : { pinned: false, pinned_at: null, pinned_by: null };
      await fetchJson(`/api/doctor-chat/messages/${encodeURIComponent(String(m.id))}`, {
        apiBase: API_BASE,
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ action: pinned ? 'pin' : 'unpin' })
      });
      setDoctorChatMessages((prev) => (Array.isArray(prev) ? prev : []).map((x) => String(x?.id) === String(m?.id) ? { ...x, ...payload } : x));
      setDoctorChatMsgMenu(null);
      setToast({ type: 'success', message: pinned ? '📌 Pinned to top.' : 'Unpinned.' });
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Pin failed.') });
    }
  };

  const doctorChatScrollToMsg = (id) => {
    try {
      const el = doctorChatScrollRef?.current;
      if (!el) return;
      const tgt = el.querySelector(`[data-dc-id="${CSS.escape(String(id))}"]`);
      if (tgt && typeof tgt.scrollIntoView === 'function') {
        tgt.scrollIntoView({ behavior: 'smooth', block: 'center' });
        tgt.classList.add('dc-flash');
        setTimeout(() => tgt.classList.remove('dc-flash'), 1600);
      }
      setDoctorChatPinOpen(false);
    } catch (_) {}
  };

  const doctorChatFiltered = useMemo(() => {
    const raw = Array.isArray(doctorChatMessages) ? doctorChatMessages : [];
    const filteredByTab = raw.filter((m) => doctorChatUnifiedInboxFilters.filterRow(m));
    const noDeleted = filteredByTab.filter((m) => !m?.deleted);
    const q = String(doctorChatSearch || '').trim().toLowerCase();
    if (!q) return noDeleted;
    return noDeleted.filter((m) => String(m?.body || '').toLowerCase().includes(q));
  }, [doctorChatMessages, doctorChatSearch, doctorChatUnifiedInboxFilters, doctorChatActiveTab]);

  const doctorChatQuickReplies = [
    { id: 'hi-avail', label: '👋 Hi, available now?', text: 'Hi, available now here.' },
    { id: 'stat-consult', label: '🩺 STAT consult', text: 'STAT consult needed — please assist.' },
    { id: 'stat-lab', label: '🩸 Lab priority', text: 'Lab priority request for patient.' },
    { id: 'er-help', label: '🚨 ER help', text: 'ER help needed — please proceed to ER.' },
    { id: 'queue-upd', label: '⏱️ Queue update', text: 'Queue update — current ETA 30-45min.' },
    { id: 'pt-upd', label: '📋 Patient update', text: 'Patient status update incoming.' },
    { id: 'saan-na', label: '❓ Saan ka na?', text: 'Nasaan ka na? Need ka na dito.' }
  ];

  const sendDoctorChatMessage = async () => {
    const specialty = doctorChatSpecialty;
    const body = String(doctorChatText || '').trim();
    if (body.length > 2000) {
      setToast({ type: 'error', message: 'Message too long (2000 character max).' });
      return;
    }
    if (!body) {
      setDoctorChatInputInvalid(true);
      setTimeout(() => setDoctorChatInputInvalid(false), 900);
      return;
    }
    const uDept = String(currentUser?.department || currentUser?.dept || currentUser?.departmentName || '').trim();
    const roomValue = doctorChatSenderIdentity.dept || String(doctorSpecialization || '').trim() || uDept || doctorChatSpecialty;
    const clientId = `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const optimisticMessage = {
      id: clientId,
      body,
      specialty,
      room: roomValue,
      sender_role: 'doctor',
      sender_name: doctorChatSenderIdentity.name,
      sender_dept: doctorChatSenderIdentity.dept,
      sender_email: currentUser?.email || null,
      sender_username: doctorChatSenderIdentity.username,
      sender_id: currentUser?.id || currentUser?.uuid || null,
      reply_to_id: doctorChatReplying?.id || null,
      reply_to_body: doctorChatReplying?.id ? String(doctorChatReplying.body || '').slice(0, 240) : null,
      reply_to_sender: doctorChatReplying?.id ? String(doctorChatReplying.sender || 'Doctor') : null,
      created_at: new Date().toISOString(),
      deleted: false,
      pinned: false,
      _sendStatus: 'sending'
    };

    setDoctorChatMessages((prev) => [...(Array.isArray(prev) ? prev : []), optimisticMessage]);
    setDoctorChatText('');
    setDoctorChatInputInvalid(false);
    setDoctorChatReplying(null);
    setTimeout(() => scrollDoctorChatToBottom(true), 0);

    try {
      const payload = {
        specialty,
        room: roomValue,
        body
      };
      if (optimisticMessage.reply_to_id) {
        payload.reply_to_id = optimisticMessage.reply_to_id;
        payload.reply_to_body = optimisticMessage.reply_to_body;
        payload.reply_to_sender = optimisticMessage.reply_to_sender;
      }
      const data = await fetchJson('/api/doctor-chat/messages', {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload),
        timeoutMs: 15000
      });
      const saved = data?.row && data.row.id ? { ...data.row, _sendStatus: 'sent' } : null;
      setDoctorChatMessages((prev) => {
        const withoutPending = (Array.isArray(prev) ? prev : []).filter((m) => m?.id !== clientId);
        if (!saved) return withoutPending;
        const existingIndex = withoutPending.findIndex((m) => String(m?.id) === String(saved.id));
        if (existingIndex >= 0) {
          const next = [...withoutPending];
          next[existingIndex] = { ...next[existingIndex], ...saved };
          return next;
        }
        return [...withoutPending, saved];
      });
      setTimeout(() => scrollDoctorChatToBottom(true), 0);
  } catch (e) {
    setDoctorChatMessages((prev) => (Array.isArray(prev) ? prev : []).map((m) => (
      m?.id === clientId ? { ...m, _sendStatus: 'failed' } : m
    )));
    setToast({ type: 'error', message: String(e?.message || 'Failed to send.') });
  }
  };

  const rxTemplates = useMemo(() => {
    const common = [
      { id: 'common-pain', label: 'Pain / Fever (Basic)', meta: { diagnosis: 'Pain / Fever', instructions: 'Take as directed. Return if symptoms worsen.' }, items: [{ medication: 'Paracetamol', dosage: '500 mg', frequency: 'Every 6-8 hours', duration: '3 days', notes: 'Max 4 g/day' }] }
    ];

    const pediatrics = [
      { id: 'peds-fever', label: 'Pediatrics: Fever', meta: { diagnosis: 'Fever', instructions: 'Monitor temperature. Encourage fluids.' }, items: [{ medication: 'Paracetamol (Pediatric)', dosage: 'As per weight', frequency: 'Every 6 hours', duration: '2-3 days', notes: '' }] }
    ];

    const cardio = [
      { id: 'cardio-htn', label: 'Cardiology: Hypertension (Basic)', meta: { diagnosis: 'Hypertension', instructions: 'Lifestyle changes + take medication consistently.' }, items: [{ medication: 'Amlodipine', dosage: '5 mg', frequency: 'Once daily', duration: '30 days', notes: 'Monitor BP' }] }
    ];

    const derma = [
      { id: 'derma-dermatitis', label: 'Dermatology: Dermatitis (Basic)', meta: { diagnosis: 'Dermatitis', instructions: 'Avoid triggers. Use medication as directed.' }, items: [{ medication: 'Hydrocortisone 1% cream', dosage: 'Thin layer', frequency: '2x daily', duration: '7 days', notes: 'Avoid face/eyes unless advised' }] }
    ];

    const obgyn = [
      { id: 'obgyn-uti', label: 'OB-GYN: UTI (Basic)', meta: { diagnosis: 'UTI', instructions: 'Hydrate well. Return if fever/flank pain.' }, items: [{ medication: 'As prescribed', dosage: '', frequency: '', duration: '', notes: '' }] }
    ];

    const surgery = [
      { id: 'surg-postop', label: 'Surgery: Post-op Pain (Basic)', meta: { diagnosis: 'Post-op pain', instructions: 'Wound care as instructed. Return for redness, fever, severe pain.' }, items: [{ medication: 'Paracetamol', dosage: '500 mg', frequency: 'Every 6-8 hours', duration: '3 days', notes: '' }] }
    ];

    const spec = doctorSpecialization;
    if (spec.includes('pediatric')) return [...pediatrics, ...common];
    if (spec.includes('cardiolog')) return [...cardio, ...common];
    if (spec.includes('dermatolog')) return [...derma, ...common];
    if (spec.includes('obgyn')) return [...obgyn, ...common];
    if (spec.includes('surg')) return [...surgery, ...common];
    return common;
  }, [doctorSpecialization]);

  const normalizeAssignee = (v) => {
    return String(v || '')
      .toLowerCase()
      .replace(/^dr\.?\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };

  const normalizeSpecKey = (value) => {
    const raw = String(value || '').trim().toLowerCase();
    const compact = raw.replace(/[^a-z0-9]+/g, '');
    if (!compact) return '';
    if (compact.includes('pedi')) return 'pediatrics';
    if (compact === 'pt' || compact.includes('physicaltherapy') || compact.includes('physio')) return 'physical_therapy';
    if (compact === 'ob' || compact.includes('obgyn') || compact.includes('obstetric') || compact.includes('gynecol')) return 'ob_gyn';
    if (compact.includes('cardio')) return 'cardiology';
    if (compact.includes('derma')) return 'dermatology';
    if (compact.includes('surg')) return 'surgery';
    if (compact.includes('medicine') || compact.includes('internal')) return 'medicine';
    if (compact === 'ent' || compact.includes('otolaryng')) return 'otolaryngology';
    if (compact.includes('ophthalm') || compact.includes('opthalm') || compact.includes('optha')) return 'ophthalmology';
    if (compact.includes('anesth')) return 'anesthesia';
    if (compact.includes('ortho')) return 'orthopedics';
    if (compact.includes('dental') || compact.includes('dentist')) return 'dental_medicine';
    if (compact.includes('radio')) return 'radiology';
    if (compact.includes('patholog')) return 'pathology';
    if (compact.includes('urolog')) return 'urology';
    return compact;
  };

  const currentDoctorUuid = String(
    currentUser?.doctorUuid || currentUser?.doctor_uuid || currentUser?.doctorId ||
    currentUser?.doctor_id || currentUser?.id || currentUser?._id || ''
  ).trim();

  const isVideoConsult = (apt) => {
    const mode = String(apt?.consultationMode || apt?.consultation_mode || '').trim().toLowerCase();
    if (mode === 'video') return true;
    const reason = String(apt?.reason || '').trim().toLowerCase();
    return reason.includes('video consultation') || reason.startsWith('video:') || reason.includes('(online)');
  };

  const inferVideoSpecialization = (reason) => {
    const raw = String(reason || '').trim();
    const lower = raw.toLowerCase();
    const triageSpecialty = raw.match(/^\s*\[triage[^\]]*\]\s*([^:|]+)\s*:/i)?.[1]?.trim();
    if (triageSpecialty) return normalizeSpecKey(triageSpecialty);
    if (!lower.includes('video consultation')) return '';
    let tail = raw;
    const idx = lower.indexOf('video consultation');
    if (idx >= 0) tail = raw.slice(idx + 'video consultation'.length);
    tail = tail.replace(/^\s*[-:]\s*/g, '');
    const stopIdx = (() => {
      const i1 = tail.indexOf(':');
      const i2 = tail.indexOf('|');
      const arr = [i1, i2].filter((n) => n >= 0);
      return arr.length ? Math.min(...arr) : -1;
    })();
    const head = (stopIdx >= 0 ? tail.slice(0, stopIdx) : tail).trim();
    const cleaned = head.replace(/\(online\)/gi, '').trim();
    return normalizeSpecKey(cleaned);
  };

  const getAppointmentStartAt = (apt) => {
    const dateRaw = apt?.appointment_date || apt?.appointmentDate || null;
    const timeRaw = apt?.appointment_time || apt?.appointmentTime || null;

    const d = dateRaw ? new Date(dateRaw) : null;
    if (!d || Number.isNaN(d.getTime())) return null;

    const tStr = String(timeRaw || '').trim();
    if (!tStr) return d;

    const hm = tStr.match(/(\d{1,2}):(\d{2})/);
    if (!hm) return d;
    const hh = Math.min(23, Math.max(0, Number(hm[1])));
    const mm = Math.min(59, Math.max(0, Number(hm[2])));
    const out = new Date(d);
    out.setHours(hh, mm, 0, 0);
    return out;
  };

  const getVideoJoinWindowState = (apt) => {
    const startAt = getAppointmentStartAt(apt);
    if (!startAt) return { allowed: false, reason: 'Missing schedule' };
    const now = new Date();
    const diffMin = (now.getTime() - startAt.getTime()) / 60000;
    if (diffMin < -10) return { allowed: false, reason: 'You can start/join 10 mins before schedule' };
    const endOfScheduledDay = new Date(startAt);
    endOfScheduledDay.setHours(23, 59, 59, 999);
    if (now.getTime() > endOfScheduledDay.getTime()) return { allowed: false, reason: 'Call window ended' };
    return { allowed: true, reason: '' };
  };

  const openVideoMeeting = (url, title) => {
    setVideoMeetingUrl(String(url || '').trim());
    setVideoMeetingTitle(String(title || '').trim());
    setVideoModalOpen(true);
  };

  const reconcileVideoRoomAfterStart = async (appointmentId, initialRoom, sourceTable = 'appointments') => {
    const token = ++videoRoomSyncTokenRef.current;
    const roomName = (value) => {
      try { return decodeURIComponent(new URL(value).pathname.replace(/^\/+|\/+$/g, '')); }
      catch (_) { return String(value || '').replace(/^\/+|\/+$/g, ''); }
    };
    const initialName = roomName(initialRoom);
    const deadline = Date.now() + 60000;
    while (videoRoomSyncTokenRef.current === token && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (videoRoomSyncTokenRef.current !== token) return;
      try {
        const latest = await fetchJson(`/api/appointments/${encodeURIComponent(String(appointmentId))}/video/join?_=${Date.now()}&sourceTable=${encodeURIComponent(sourceTable)}`, {
          apiBase: API_BASE,
          headers: { ...authHeaders },
          cache: 'no-store'
        });
        const latestUrl = String(latest?.url || latest?.roomUrl || latest?.meetingUrl || '').trim();
        const latestRoom = String(latest?.roomId || latest?.canonicalRoomId || latestUrl).trim();
        if (latestUrl && roomName(latestRoom) !== initialName) {
          setVideoMeetingUrl(latestUrl);
          return;
        }
      } catch (_) {
        // Start succeeded; retry only during this short reconciliation window.
      }
    }
  };

  useEffect(() => {
    if (!videoModalOpen) videoRoomSyncTokenRef.current += 1;
  }, [videoModalOpen]);

  const startVideoCall = async (apt) => {
    if (!apt?.id) return;
    const appointmentKey = String(apt.id);
    if (videoStartInFlightRef.current.has(appointmentKey)) return;
    videoStartInFlightRef.current.add(appointmentKey);
    setVideoStartingId(appointmentKey);
    try {
      // #region debug-point D:web-start-click
      reportVideoRoomDebug({
        hypothesisId: 'D',
        location: 'DoctorDashboard.js:startVideoCall:request',
        msg: '[DEBUG] doctor web requested start call',
        data: {
          appointmentId: String(apt.id),
          patientName: `${apt.firstName || ''} ${apt.lastName || ''}`.trim() || null
        }
      });
      // #endregion
      const sourceTable = String(apt?.sourceTable || apt?.source_table || 'appointments').trim() || 'appointments';
      await fetchJson(`/api/appointments/${encodeURIComponent(String(apt.id))}/video/start`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ action: 'start', sourceTable })
      });

      // Re-read through the same canonical join route used by patients. The
      // mobile approval flow may persist its room immediately around Start;
      // opening only this fresh persisted value prevents provider/app drift.
      const joinDeadline = Date.now() + 90000;
      let data = null;
      while (!data) {
        try {
          data = await fetchJson(`/api/appointments/${encodeURIComponent(String(apt.id))}/video/join?_=${Date.now()}&sourceTable=${encodeURIComponent(sourceTable)}`, {
            apiBase: API_BASE,
            headers: { ...authHeaders },
            cache: 'no-store'
          });
        } catch (joinError) {
          const waitingForCanonicalRoom = /not started|room.*(?:not.*available|prepar)/i.test(String(joinError?.message || ''));
          if (!waitingForCanonicalRoom || Date.now() >= joinDeadline) throw joinError;
          await new Promise((resolve) => setTimeout(resolve, 750));
        }
      }

      const meetingUrl = String(data?.url || data?.roomUrl || data?.meetingUrl || '').trim();
      if (!meetingUrl) throw new Error(data?.message || data?.error || 'Failed to retrieve video room URL');
      const expectedRoom = String(apt?.meetingRoomId || apt?.meeting_room_id || '').trim();
      // meetingRoomId in queue rows is client-facing (and may include the JaaS
      // app prefix), so compare it with the response's client-facing roomId.
      const returnedRoom = String(data?.roomId || data?.canonicalRoomId || '').trim();
      const roomName = (value) => {
        try { return decodeURIComponent(new URL(value).pathname.replace(/^\/+|\/+$/g, '')); }
        catch (_) { return String(value || '').replace(/^\/+|\/+$/g, ''); }
      };
      if (expectedRoom && returnedRoom && roomName(expectedRoom) !== roomName(returnedRoom)) {
        throw new Error('The video room changed while opening. Refresh the queue and start the call again.');
      }
      // #region debug-point A:web-start-response
      reportVideoRoomDebug({
        hypothesisId: 'A',
        location: 'DoctorDashboard.js:startVideoCall:response',
        msg: '[DEBUG] doctor web received start response',
        data: {
          appointmentId: String(apt.id),
          sourceTable,
          roomId: data?.roomId || null,
          url: meetingUrl || null,
          startedAt: data?.startedAt || null
        }
      });
      // #endregion

      openVideoMeeting(meetingUrl, `Video Consultation • ${apt.firstName || ''} ${apt.lastName || ''}`.trim());
      void reconcileVideoRoomAfterStart(apt.id, data?.roomId || data?.canonicalRoomId || meetingUrl, sourceTable);
    } catch (e) {
      // #region debug-point C:web-start-error
      reportVideoRoomDebug({
        hypothesisId: 'C',
        location: 'DoctorDashboard.js:startVideoCall:error',
        msg: '[DEBUG] doctor web start call failed',
        data: {
          appointmentId: String(apt?.id || ''),
          error: String(e?.message || 'Unable to start call.')
        }
      });
      // #endregion
      setToast({ type: 'error', message: String(e?.message || 'Unable to start call.') });
    } finally {
      videoStartInFlightRef.current.delete(appointmentKey);
      setVideoStartingId('');
    }
  };

  const userRole = useMemo(() => {
    const u = currentUser || {};
    return String(u.accountType || u.account_type || u.role || '').toLowerCase();
  }, [currentUser]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const authHeaders = useMemo(() => {
    const headers = {};
    const sessionToken = String(currentUser?.sessionToken || '').trim();
    if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
    if (userRole) headers['x-user-role'] = userRole;

    // Pass the actual doctor name from the user object, fallback to doctorInboxName
    let actualDoctorName = '';
    if (currentUser?.first_name) {
      actualDoctorName = `${currentUser.first_name} ${currentUser.last_name || ''}`.trim();
    } else if (currentUser?.firstName) {
      actualDoctorName = `${currentUser.firstName} ${currentUser.lastName || ''}`.trim();
    } else {
      actualDoctorName = currentUser?.name || doctorInboxName;
    }
      
    if (actualDoctorName) headers['x-user-name'] = actualDoctorName;
    
    const email = currentUser?.email || profileForm?.email || '';
    if (email) headers['x-user-email'] = email;

    const doctorUuid = currentDoctorUuid;
    if (doctorUuid) headers['x-doctor-uuid'] = doctorUuid;

    return headers;
  }, [doctorInboxName, userRole, currentUser, currentDoctorUuid, profileForm?.email]);

  const rxDraftKey = useMemo(() => {
    if (!currentUser?.email || !selectedPatient?._id) return null;
    return `rxDraft:${String(currentUser.email).toLowerCase()}:${String(selectedPatient._id)}`;
  }, [currentUser?.email, selectedPatient?._id]);

  const labsLastSeenAt = useMemo(() => {
    const raw = staffSettings?.prefs?.labsLastSeenAt;
    return raw ? new Date(raw) : null;
  }, [staffSettings?.prefs?.labsLastSeenAt]);

  const rxSafety = useMemo(() => {
    const meds = prescriptionItems
      .map((it) => String(it.medication || '').trim())
      .filter(Boolean);
    const normalized = meds.map((m) => m.toLowerCase());
    const duplicates = [];
    const seen = new Set();
    for (const med of normalized) {
      if (seen.has(med)) duplicates.push(med);
      else seen.add(med);
    }

    const allergyRaw = String(selectedPatient?.allergies || '').trim();
    const allergyTokens = allergyRaw
      ? allergyRaw
          .split(/[,/]/g)
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean)
      : [];
    const allergyHits = [];
    for (const med of normalized) {
      for (const a of allergyTokens) {
        if (a && med.includes(a)) allergyHits.push({ med, allergy: a });
      }
    }

    return {
      duplicateMeds: Array.from(new Set(duplicates)),
      allergyHits
    };
  }, [prescriptionItems, selectedPatient?.allergies]);

  const fetchStaffSettings = async () => {
    if (!userRole || !currentUser?.email) return;
    setLoadingStaffSettings(true);
    try {
      const data = await fetchJson(`/api/staff/settings`, { apiBase: API_BASE, headers: { ...authHeaders } });
      setStaffSettings({ prefs: data?.prefs || {}, updatedAt: data?.updatedAt || null });
    } catch (_err) {
      setStaffSettings({ prefs: {}, updatedAt: null });
    } finally {
      setLoadingStaffSettings(false);
    }
  };

  const saveStaffPrefs = async (partialPrefs) => {
    if (!userRole || !currentUser?.email) return null;
    const nextPrefs = { ...(staffSettings?.prefs || {}), ...(partialPrefs || {}) };
    setStaffSettings((prev) => ({ prefs: nextPrefs, updatedAt: prev?.updatedAt || null }));
    try {
      const data = await fetchJson(`/api/staff/settings`, {
        apiBase: API_BASE,
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ prefs: nextPrefs })
      });
      setStaffSettings({ prefs: data?.prefs || nextPrefs, updatedAt: data?.updatedAt || null });
      return data;
    } catch (_err) {
      return null;
    }
  };

  useEffect(() => {
    if (!userRole || !currentUser?.email) return;
    let alive = true;
    setLoadingStaffSettings(true);
    fetchJson(`/api/staff/settings`, { apiBase: API_BASE, headers: { ...authHeaders } })
      .then((data) => {
        if (!alive) return;
        setStaffSettings({ prefs: data?.prefs || {}, updatedAt: data?.updatedAt || null });
      })
      .catch(() => {
        if (!alive) return;
        setStaffSettings({ prefs: {}, updatedAt: null });
      })
      .finally(() => {
        if (!alive) return;
        setLoadingStaffSettings(false);
      });
    return () => {
      alive = false;
    };
  }, [userRole, currentUser?.email, authHeaders]);

  const welcomeDateText = useMemo(() => {
    const now = new Date();
    return now.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }, []);

  const welcomeQuote = useMemo(() => {
    const quotes = [
      'One patient at a time. One decision at a time.',
      'Small actions, steady care.',
      'Be calm. Be thorough. Be kind.',
      'Listen first. Treat second.',
      'Clear notes. Clear thinking.',
      'Compassion is part of the treatment.'
    ];
    const daySeed = new Date().toISOString().slice(0, 10);
    let hash = 0;
    for (let i = 0; i < daySeed.length; i += 1) hash = (hash * 31 + daySeed.charCodeAt(i)) % 2147483647;
    return quotes[hash % quotes.length];
  }, []);

  const activePatientName = useMemo(() => {
    if (selectedPatient) return `${selectedPatient.firstName || ''} ${selectedPatient.lastName || ''}`.trim();
    return '';
  }, [selectedPatient]);

  const activeAppointmentTime = useMemo(() => {
    return '';
  }, []);

  const activePatientMeta = useMemo(() => {
    const profilePatient = recordProfile?.patient || recordProfile || {};
    const selected = selectedPatient || {};
    const email = profilePatient.email || profilePatient.email_address || selected.email || selected.email_address || '';
    const contact = profilePatient.contactNumber || profilePatient.contact_number || profilePatient.phone || selected.contactNumber || selected.contact_number || selected.phone || '';
    const gender = profilePatient.gender || profilePatient.sex || selected.gender || selected.sex || '';
    const allergies = profilePatient.allergies || selected.allergies || '';
    return { email, contact, gender, allergies };
  }, [selectedPatient, recordProfile]);

  const activePatientDetails = useMemo(() => {
    const profilePatient = recordProfile?.patient || recordProfile || {};
    const populatedProfile = Object.fromEntries(
      Object.entries(profilePatient).filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    );
    return { ...(selectedPatient || {}), ...populatedProfile };
  }, [selectedPatient, recordProfile]);

  const activeVitals = useMemo(() => {
    const normalize = (raw) => {
      if (!raw || typeof raw !== 'object') return null;
      const value = (keys) => keys.map((key) => raw[key]).find((entry) => entry !== undefined && entry !== null && String(entry).trim() !== '');
      const result = {
        bp: value(['bp', 'blood_pressure', 'bloodPressure']),
        hr: value(['hr', 'heart_rate', 'heartRate']),
        temp: value(['temp', 'temperature']),
        spo2: value(['spo2', 'oxygen_saturation', 'oxygenSaturation', 'o2']),
        rr: value(['rr', 'respiratory_rate', 'respiratoryRate']),
        weight: value(['weight']),
        height: value(['height'])
      };
      return Object.values(result).some((entry) => entry !== undefined && entry !== null && String(entry).trim() !== '') ? result : null;
    };

    const clinicalRecords = activePatientDetails?.clinical_records || activePatientDetails?.clinicalRecords || recordProfile?.summary?.clinical_records;
    const clinicalCandidates = [];
    if (Array.isArray(clinicalRecords)) {
      [...clinicalRecords].reverse().forEach((entry) => clinicalCandidates.push(entry?.vitals || entry));
    } else if (clinicalRecords && typeof clinicalRecords === 'object') {
      const walkIns = Array.isArray(clinicalRecords.walkInIntakes) ? clinicalRecords.walkInIntakes : [];
      walkIns.forEach((entry) => clinicalCandidates.push(entry?.vitals || entry));
      clinicalCandidates.push(clinicalRecords.erRegistration?.vitals, clinicalRecords.erRegistration);
    }

    const candidates = [
      erVitals,
      ...clinicalCandidates,
      selectedPatient?.vitals,
      selectedPatient?.vitalsFallback
    ];
    return candidates.map(normalize).find(Boolean) || {};
  }, [erVitals, activePatientDetails, recordProfile, selectedPatient]);

  const hasVital = (value) => value !== undefined && value !== null && String(value).trim() !== '';
  const formatVital = (value, suffix = '') => hasVital(value) ? `${value}${suffix}` : '—';

  const fetchRecordList = async () => {
    if (!userRole) return;
    setLoadingRecords(true);
    try {
      const q = encodeURIComponent(recordQuery);
      // Use the generic /api/patients if the doctor is an ER doctor to ensure all are seen
      const url = isERDoctor 
        ? `${API_BASE}/api/patients?q=${q}&take=${recordTake}&skip=${recordSkip}`
        : `${API_BASE}/api/doctor/patients/patients?scope=${recordScope}&status=all&q=${q}&take=${recordTake}&skip=${recordSkip}`;

      const data = await fetchJson(url, { apiBase: API_BASE, headers: { ...authHeaders } });
      
      if (isERDoctor) {
        // Map generic patient list to the recordList format
        // Handle both paginated {rows, total} and simple array responses
        const rowsRaw = data.rows || (Array.isArray(data) ? data : []);
        const totalRaw = typeof data.total === 'number' ? data.total : rowsRaw.length;

        const rows = rowsRaw.map(p => ({
          patient: {
            ...p,
            id: p.id,
            firstName: p.first_name || p.firstName,
            lastName: p.last_name || p.lastName,
            contactNumber: p.contact_number || p.contactNumber,
            email: p.email,
            gender: p.gender || p.sex,
            bloodType: p.blood_type || p.bloodType,
            admissionStatus: p.admission_status || p.admissionStatus,
            wardNumber: p.ward_number || p.wardNumber,
            diagnosis: p.diagnosis
          },
          lastVisitAt: p.updated_at || p.created_at
        }));
        setRecordList(rows);
        setRecordsTotal(totalRaw);
      } else {
        setRecordList(data.rows || []);
        setRecordsTotal(data.total || 0);
      }
    } catch (err) {
      console.error(err);
      setToast({ type: 'error', message: 'Failed to load patient records: ' + err.message });
    } finally {
      setLoadingRecords(false);
    }
  };

  const fetchRecordDetails = async (patientId) => {
    if (!userRole) return;
    setLoadingProfile(true);
    try {
      const [profData, histData] = await Promise.all([
        fetchJson(`/api/doctor/patients/patients/${patientId}/profile`, { apiBase: API_BASE, headers: { ...authHeaders } }),
        fetchJson(`/api/doctor/patients/patients/${patientId}/history`, { apiBase: API_BASE, headers: { ...authHeaders } })
      ]);
      setRecordProfile(profData || null);
        setRecordHistory(histData || null);

        if (profData) {
          const mp = profData?.summary?.clinical_records?.medicalProfile || {};
          setMedicalProfile({
            allergies: profData.patient?.allergies || '',
            pastMedicalHistory: mp.pastMedicalHistory || '',
            familyHistory: mp.familyHistory || '',
            socialHistory: mp.socialHistory || '',
            immunizations: mp.immunizations || ''
          });
        }
      } catch (err) {
      console.error(err);
      setToast({ type: 'error', message: 'Failed to load patient profile.' });
    } finally {
      setLoadingProfile(false);
    }
  };

  useEffect(() => {
    if (!userRole) return;
    if (activeNav === 'patient-records') {
      fetchRecordList();
    }
  }, [activeNav, recordScope, recordQuery, recordSkip, userRole, isERDoctor]);

  useEffect(() => {
    if ((activeNav === 'dashboard' || activeNav === 'labs') && patientQuery.trim()) {
      fetchPatients();
    }
  }, [activeNav, patientQuery]);

  useEffect(() => {
    if (!userRole || activeNav !== 'labs') return;
    fetchPatients();
  }, [activeNav, userRole, isERDoctor]);

  useEffect(() => {
    if (selectedRecord?.patient?.id) {
      fetchRecordDetails(selectedRecord.patient.id);
    } else {
      setRecordProfile(null);
      setRecordHistory(null);
    }
  }, [selectedRecord]);

  const formatDateParam = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const fetchAppointments = async () => {
    if (!userRole) return;
    setLoadingAppointments(true);
    setAppointmentsError('');
    try {
      const dateStr = formatDateParam(selectedDate);
      const params = new URLSearchParams({
        take: '500',
        scope: queueScope === 'specialization' ? 'department' : 'mine'
      });
      if (queueDateMode === 'date') params.set('date', dateStr);
      if (queueFilter === 'video') params.set('consultationMode', 'video');
      const url = `${API_BASE}/api/appointments?${params.toString()}`;

      const data = await fetchJson(url, { headers: { ...authHeaders } });
      const rows = Array.isArray(data) ? data : [];
      const filtered = rows.filter((apt) => {
        const mode = String(apt.consultationMode || apt.consultation_mode || '').toLowerCase();
        const aptUuid = String(apt.doctorUuid || apt.doctor_uuid || '').trim();
        const reason = String(apt.reason || '').toLowerCase();
        // Secretary-first onsite booking rule: hide unassigned onsite bookings from doctors.
        // ER triage walk-ins are still visible to ER doctors as an exception.
        if (mode !== 'video' && !aptUuid) {
          if (isERDoctor && reason.includes('[triage]')) return true;
          return false;
        }
        return true;
      });
      setAppointments(filtered);
    } catch (e) {
      setAppointments([]);
      setAppointmentsError(String(e?.message || 'Unable to load appointments.'));
    } finally {
      setLoadingAppointments(false);
    }
  };

  const fetchPatients = async () => {
    setLoadingPatients(true);
    setPatientsError('');
    try {
      const endpoint = isERDoctor
        ? '/api/patients?take=500'
        : '/api/doctor/patients/patients?scope=specialization&status=all&take=50&skip=0';
      const data = await fetchJson(endpoint, { apiBase: API_BASE, headers: { ...authHeaders } });
      const sourceRows = isERDoctor
        ? (Array.isArray(data) ? data : (Array.isArray(data?.rows) ? data.rows : []))
        : (Array.isArray(data?.rows) ? data.rows.map((row) => row?.patient).filter(Boolean) : []);
      const mapped = sourceRows.map((p) => ({
        ...p,
        _id: p.id,
        firstName: p.first_name,
        lastName: p.last_name,
        middleName: p.middle_name,
        contactNumber: p.contact_number,
        dateOfBirth: p.date_of_birth,
        bloodType: p.blood_type,
        philHealthNumber: p.philhealth_number,
        admissionStatus: p.admission_status,
        wardNumber: p.ward_number,
        attendingDoctor: p.attending_doctor,
        admissionDate: p.admission_date,
        diagnosis: p.diagnosis
      }));
      setPatients(mapped);
      return true;
    } catch (e) {
      setPatients([]);
      setPatientsError(String(e?.message || 'Unable to load patients.'));
      return false;
    } finally {
      setLoadingPatients(false);
    }
  };

  const fetchPatientVitalsAndTriage = async (patientId) => {
    if (!patientId) return;
    setERVitals(null);
    setERTriage(null);
    try {
      if (!supabase) return;

      const { data: vitals, error: vErr } = await supabase
        .from('patient_vitals_logs')
        .select('*')
        .eq('patient_id', String(patientId))
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!vErr) setERVitals(vitals || null);

      const { data: triage, error: tErr } = await supabase
        .from('er_triage_logs')
        .select('*')
        .eq('patient_id', String(patientId))
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!tErr) setERTriage(triage || null);
    } catch (e) {
      console.error('Failed to fetch patient data:', e);
    }
  };

  const defaultAssignedRoleForKind = (kind) => {
    const k = String(kind || '').trim().toLowerCase();
    if (k === 'laboratory') return 'medtech';
    if (k === 'imaging') return 'radiographer';
    if (k === 'ecg') return 'ecg_operator';
    if (k === 'physical therapy') return 'physical_therapist';
    if (k === 'procedure') return 'nurse';
    return 'nurse';
  };

  const openClinicalOrder = () => {
    if (!selectedPatient?._id) {
      setToast({ type: 'error', message: 'Select a patient before creating a clinical order.' });
      return;
    }
    setOrderForm({ kind: 'Laboratory', service: '', notes: '', priority: 'Routine', assignedRole: 'medtech' });
    setOrderModalOpen(true);
  };

  const openNurseEndorsement = () => {
    if (!selectedPatient?._id) {
      setToast({ type: 'error', message: 'Select a patient before creating a nurse endorsement.' });
      return;
    }

    const latestSavedNote = Array.isArray(notes) ? notes[0] : null;
    const soapSummary = [
      (noteForm.subjective || latestSavedNote?.subjective) ? `Subjective: ${String(noteForm.subjective || latestSavedNote?.subjective).trim()}` : '',
      (noteForm.objective || latestSavedNote?.objective) ? `Objective: ${String(noteForm.objective || latestSavedNote?.objective).trim()}` : '',
      (noteForm.assessment || latestSavedNote?.assessment) ? `Assessment: ${String(noteForm.assessment || latestSavedNote?.assessment).trim()}` : '',
      (noteForm.plan || latestSavedNote?.plan) ? `Plan: ${String(noteForm.plan || latestSavedNote?.plan).trim()}` : ''
    ].filter(Boolean).join('\n');

    setOrderForm({
      kind: 'Nursing Care',
      service: 'Doctor endorsement / nursing care instructions',
      notes: soapSummary,
      priority: 'Routine',
      assignedRole: 'nurse'
    });
    setOrderModalOpen(true);
  };

  const openAdmissionRequest = () => {
    if (!selectedPatient?._id) {
      setToast({ type: 'error', message: 'Select a patient before requesting admission.' });
      return;
    }
    const latestSavedNote = Array.isArray(notes) ? notes[0] : null;
    const assessment = String(noteForm.assessment || latestSavedNote?.assessment || '').trim();
    const plan = String(noteForm.plan || latestSavedNote?.plan || '').trim();
    if (!assessment) {
      setToast({ type: 'error', message: 'Add and save a SOAP assessment before requesting admission.' });
      return;
    }
    const clinicalContext = [
      `Admitting assessment: ${assessment}`,
      plan ? `Plan: ${plan}` : ''
    ].filter(Boolean).join('\n');
    setOrderForm({
      kind: 'Admission Request',
      service: 'Admission review and bed assignment',
      notes: clinicalContext,
      priority: 'Routine',
      assignedRole: 'nurse'
    });
    setOrderModalOpen(true);
  };

  const fetchEROrders = async (patientId) => {
    const pid = String(patientId || '').trim();
    if (!pid) {
      setErOrders([]);
      return;
    }
    setErOrdersLoading(true);
    setErOrdersError('');
    try {
      const params = new URLSearchParams();
      params.set('patientId', pid);
      params.set('take', '200');
      const json = await fetchJson(`/api/clinical-orders?${params.toString()}`, { apiBase: API_BASE, headers: { ...authHeaders } });
      const rows = Array.isArray(json) ? json : [];
      rows.sort((a, b) => {
        const at = a.updatedAt || a.createdAt || null;
        const bt = b.updatedAt || b.createdAt || null;
        const aKey = at ? new Date(at).getTime() : 0;
        const bKey = bt ? new Date(bt).getTime() : 0;
        return bKey - aKey;
      });
      setErOrders(rows);
    } catch (e) {
      setErOrders([]);
      setErOrdersError(String(e?.message || 'Unable to load orders'));
    } finally {
      setErOrdersLoading(false);
    }
  };

  const openBillOut = () => {
    const items = (Array.isArray(erOrders) ? erOrders : [])
      .filter((o) => {
        const st = String(o?.status || '').trim().toLowerCase();
        return st !== 'cancelled' && st !== 'rejected';
      })
      .map((o) => ({
        key: String(o.id || ''),
        orderId: String(o.id || ''),
        include: true,
        description: `${String(o.kind || 'Order')}${o.service ? `: ${String(o.service)}` : ''}`.trim(),
        quantity: 1,
        unitPrice: ''
      }));
    setBillOutItems(items.length ? items : [{ key: 'custom-0', orderId: null, include: true, description: '', quantity: 1, unitPrice: '' }]);
    setBillOutNotes('');
    setBillOutOpen(true);
  };

  const updateBillOutItem = (key, patch) => {
    setBillOutItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  };

  const addBillOutItem = () => {
    setBillOutItems((prev) => [...prev, { key: `custom-${Date.now()}`, orderId: null, include: true, description: '', quantity: 1, unitPrice: '' }]);
  };

  const removeBillOutItem = (key) => {
    setBillOutItems((prev) => prev.filter((it) => it.key !== key));
  };

  const submitBillOut = async () => {
    if (!selectedPatient?._id) return;
    setBillOutSaving(true);
    try {
      const items = (Array.isArray(billOutItems) ? billOutItems : [])
        .filter((it) => it && it.include)
        .map((it) => ({
          description: String(it.description || '').trim(),
          quantity: Math.max(1, Math.trunc(Number(it.quantity || 1))),
          unitPrice: Number(it.unitPrice || 0)
        }))
        .filter((it) => it.description);

      if (items.length === 0) throw new Error('Add at least one billable item.');

      const linkedOrderIds = (Array.isArray(billOutItems) ? billOutItems : [])
        .filter((it) => it && it.include && it.orderId)
        .map((it) => String(it.orderId))
        .filter(Boolean);

      const notes = (() => {
        const base = String(billOutNotes || '').trim();
        const link = linkedOrderIds.length ? `Linked clinical orders: ${linkedOrderIds.join(', ')}` : '';
        return [base, link].filter(Boolean).join('\n');
      })();

      await fetchJson(`/api/billing/invoices`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          'x-idempotency-key': billOutIdempotencyKeyRef.current || (billOutIdempotencyKeyRef.current = (globalThis.crypto?.randomUUID?.() || `doctor-invoice-${Date.now()}`))
        },
        body: JSON.stringify({
          patientId: selectedPatient._id,
          items,
          notes: notes || null,
          status: 'Ready'
        })
      });
      billOutIdempotencyKeyRef.current = '';

      setToast({ type: 'success', message: 'Bill out sent to cashier.' });
      setBillOutOpen(false);
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Failed to bill out') });
    } finally {
      setBillOutSaving(false);
    }
  };

  const handleOrderSubmit = async (e) => {
    if (e) e.preventDefault();
    if (!selectedPatient?._id || !orderForm.service) return;
    setSavingOrder(true);
    try {
      const createdOrder = await fetchJson(`/api/clinical-orders`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders,
          'x-idempotency-key': clinicalOrderIdempotencyKeyRef.current || (clinicalOrderIdempotencyKeyRef.current = (globalThis.crypto?.randomUUID?.() || `doctor-order-${Date.now()}`))
        },
        body: JSON.stringify({
          patientId: selectedPatient._id,
          patientName: `${selectedPatient.firstName} ${selectedPatient.lastName}`,
          kind: orderForm.kind,
          service: orderForm.service,
          notes: orderForm.notes,
          priority: orderForm.priority,
          assignedRole: defaultAssignedRoleForKind(orderForm.kind),
          assignedTo: null,
          orderedByName: doctorName,
          orderedByRole: 'Doctor'
        })
      });
      clinicalOrderIdempotencyKeyRef.current = '';
      const admissionOrder = String(orderForm.kind || '').trim().toLowerCase() === 'admission request';
      setToast({
        type: 'success',
        message: admissionOrder
          ? 'Admission request sent to the ER head nurse for ward and room assignment.'
          : createdOrder?.assignedRole === 'nurse'
          ? 'Order sent to the matching nurse specialization.'
          : 'Order submitted successfully!'
      });
      setOrderModalOpen(false);
      setOrderForm({ kind: 'Laboratory', service: '', notes: '', priority: 'Routine', assignedRole: defaultAssignedRoleForKind('Laboratory') });
      fetchEROrders(selectedPatient._id).catch(() => {});
    } catch (err) {
      const message = String(err?.message || 'Failed to save order');
      if (/pending (admission|transfer) request already exists/i.test(message)) {
        setToast({ type: 'success', message: 'This request is already pending with the ER head nurse.' });
        setOrderModalOpen(false);
        fetchEROrders(selectedPatient._id).catch(() => {});
      } else {
        setToast({ type: 'error', message });
      }
    } finally {
      setSavingOrder(false);
    }
  };

  const completePatientAppointment = async (appointment) => {
    const appointmentId = String(appointment?.id || '').trim();
    if (!/^\d+$/.test(appointmentId)) {
      setToast({ type: 'error', message: 'This patient appointment has an invalid reference.' });
      return;
    }
    const patientName = `${appointment?.firstName || ''} ${appointment?.lastName || ''}`.trim() || 'this patient';
    if (!window.confirm(`Mark ${patientName} as done? The patient will see that this consultation is completed.`)) return;
    setCompletingAppointmentId(appointmentId);
    try {
      await fetchJson(`/api/appointments/${encodeURIComponent(appointmentId)}/complete`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({})
      });
      setToast({ type: 'success', message: `${patientName} is marked done. The patient status is now Completed.` });
      const selectedId = String(selectedPatient?._id || '').trim();
      const appointmentPatientId = String(appointment?.patientId || appointment?.patient_id || '').trim();
      if (selectedId && appointmentPatientId && selectedId === appointmentPatientId) setSelectedPatient(null);
      await fetchAppointments();
    } catch (error) {
      setToast({ type: 'error', message: String(error?.message || 'Unable to complete this patient appointment.') });
    } finally {
      setCompletingAppointmentId('');
    }
  };

  const finalizeERVisit = async () => {
    if (!selectedPatient?._id) return;
    setFinalizingVisit(true);
    try {
      // 1. Save Note if there's content
      if (noteForm.assessment || noteForm.subjective || noteForm.plan) {
        const noteSaved = await saveNote();
        if (!noteSaved) throw new Error('Complete the required SOAP fields before finalizing.');
      }
      
      // 2. Save Prescription if there are items
      const hasPrescription = prescriptionItems.some(it => it.medication.trim() !== '');
      if (hasPrescription) {
        const prescriptionSaved = await savePrescription();
        if (!prescriptionSaved) throw new Error('Correct the prescription fields before finalizing.');
      }

      // 3. Doctors request bed-management actions; nurses own ward/room assignment.
      if (disposition === 'Admit' || disposition === 'Transfer') {
        await fetchJson(`/api/clinical-orders`, {
          apiBase: API_BASE,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders,
            'x-idempotency-key': dispositionIdempotencyKeyRef.current || (dispositionIdempotencyKeyRef.current = (globalThis.crypto?.randomUUID?.() || `doctor-disposition-${Date.now()}`))
          },
          body: JSON.stringify({
            patientId: selectedPatient._id,
            patientName: `${selectedPatient.firstName} ${selectedPatient.lastName}`,
            kind: disposition === 'Admit' ? 'Admission Request' : 'Transfer Request',
            service: disposition === 'Admit' ? 'Admission review and bed assignment' : 'Transfer review and bed reassignment',
            notes: [noteForm.assessment ? `Assessment: ${noteForm.assessment}` : '', noteForm.plan ? `Plan: ${noteForm.plan}` : ''].filter(Boolean).join('\n'),
            priority: 'Routine',
            assignedRole: 'nurse',
            assignedTo: null,
            orderedByName: doctorName,
            orderedByRole: 'Doctor'
          })
        });
        dispositionIdempotencyKeyRef.current = '';
      } else if (disposition === 'Discharge') {
        await fetchJson(`/api/patients/${selectedPatient._id}`, {
          apiBase: API_BASE,
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            admissionStatus: 'Discharged'
          })
        });
      }

      setToast({
        type: 'success',
        message: disposition === 'Admit'
          ? 'Admission requested. The ER head nurse will assign the ward and room.'
          : disposition === 'Transfer'
            ? 'Transfer requested. The ER head nurse will review the new ward assignment.'
            : `Visit finalized with disposition: ${disposition}`
      });
      setSelectedPatient(null);
      setERVitals(null);
      setERTriage(null);
      fetchAppointments();
      fetchPatients();
    } catch (err) {
      console.error('Finalization error:', err);
      setToast({ type: 'error', message: 'Finalization failed: ' + err.message });
    } finally {
      setFinalizingVisit(false);
    }
  };

  useEffect(() => {
    if (selectedPatient?._id) {
      fetchPatientVitalsAndTriage(selectedPatient._id);
      fetchRecordDetails(selectedPatient._id);
      if (isERDoctor) {
        fetchEROrders(selectedPatient._id).catch(() => {});
        // Auto-scroll to clinical actions for ER doctors
        setTimeout(() => {
          const el = document.querySelector('.er-clinical-card');
          if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 300);
      }
    } else {
      setERVitals(null);
      setERTriage(null);
      setErOrders([]);
      setErOrdersError('');
      setRecordProfile(null);
      setRecordHistory(null);
    }
  }, [selectedPatient?._id, isERDoctor]);

  const fetchNotes = async (patientId) => {
    if (!patientId) {
      setNotes([]);
      return;
    }
    try {
      const data = await fetchJson(`/api/doctor-notes?patientId=${patientId}`, { apiBase: API_BASE, headers: { ...authHeaders } });
      setNotes(Array.isArray(data) ? data.map((note) => ({ ...(note?.clinicalDetails || {}), ...note })) : []);
    } catch (_) {
      setNotes([]);
    }
  };

  const fetchPrescriptions = async (patientId) => {
    if (!patientId) {
      setPrescriptions([]);
      return;
    }
    try {
      const data = await fetchJson(`/api/prescriptions?patientId=${patientId}`, { apiBase: API_BASE, headers: { ...authHeaders } });
      setPrescriptions(Array.isArray(data) ? data : []);
    } catch (_) {
      setPrescriptions([]);
    }
  };

  const fetchLabResults = async (patientId) => {
    setLabResultsError('');
    if (!patientId) {
      setLabResults([]);
      return;
    }
    try {
      const data = await fetchJson(`/api/lab-results?patientId=${patientId}`, { apiBase: API_BASE, headers: { ...authHeaders } });
      setLabResults(Array.isArray(data) ? data : []);
    } catch (_) {
      setLabResults([]);
      setLabResultsError('Unable to load lab/imaging results.');
    }
  };

  const openLabInterpretation = async (labId) => {
    if (!labId) return;
    setSelectedLabResultId(String(labId));
    setLoadingLabInterpretation(true);
    try {
      const json = await fetchJson(`/api/lab-results/${labId}/interpretation`, { apiBase: API_BASE, headers: { ...authHeaders } });
      setLabInterpretation({ note: String(json?.note || ''), updatedAt: json?.updatedAt || null });
    } catch (e) {
      setLabInterpretation({ note: '', updatedAt: null });
      setToast({ type: 'error', message: String(e?.message || 'Failed to load interpretation.') });
    } finally {
      setLoadingLabInterpretation(false);
    }
  };

  const saveLabInterpretationNote = async () => {
    if (!selectedLabResultId) return;
    setSavingLabInterpretation(true);
    try {
      const json = await fetchJson(`/api/lab-results/${selectedLabResultId}/interpretation`, {
        apiBase: API_BASE,
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ note: String(labInterpretation.note || ''), doctorName })
      });
      setLabInterpretation({ note: String(json?.note || ''), updatedAt: json?.updatedAt || null });
      if (selectedPatient?.id || selectedPatient?._id) await fetchLabResults(selectedPatient.id || selectedPatient._id);
      setToast({ type: 'success', message: 'Interpretation signed. The result is now released.' });
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Failed to save interpretation.') });
    } finally {
      setSavingLabInterpretation(false);
    }
  };

  const fetchCertificates = async (patientId) => {
    setCertificatesError('');
    if (!patientId) {
      setCertificates([]);
      return;
    }
    try {
      const data = await fetchJson(`/api/medical-certificates?patientId=${patientId}`, { apiBase: API_BASE, headers: { ...authHeaders } });
      setCertificates(Array.isArray(data) ? data : []);
    } catch (_) {
      setCertificates([]);
      setCertificatesError('Unable to load certificates.');
    }
  };

  const fetchApprovalInbox = async ({ resetPage = false } = {}) => {
    if (!doctorInboxName) return;
    if (approvalInboxFetchRef.current) return approvalInboxFetchRef.current;
    setApprovalInboxLoading(true);
    setApprovalInboxError('');
    const request = (async () => { try {
      const name = encodeURIComponent(doctorInboxName);
      const doctorUuid = currentDoctorUuid;
      const json = await fetchJson(`/api/approval-requests/inbox?role=doctor&doctorId=${encodeURIComponent(doctorUuid)}&name=${name}&take=50`, {
        apiBase: API_BASE,
        headers: { ...authHeaders }
      });
      const rows = Array.isArray(json) ? json : [];
      rows.sort((a, b) => {
        const aTime = new Date(a?.createdAt || a?.created_at || 0).getTime() || 0;
        const bTime = new Date(b?.createdAt || b?.created_at || 0).getTime() || 0;
        return bTime - aTime;
      });
      setApprovalInbox(rows);
      approvalInboxFetchedAtRef.current = Date.now();
      if (resetPage) setApprovalPage(1);
    } catch (e) {
      setApprovalInboxError(String(e?.message || 'Failed to load approval inbox'));
    } finally {
      setApprovalInboxLoading(false);
      approvalInboxFetchRef.current = null;
    } })();
    approvalInboxFetchRef.current = request;
    return request;
  };

  const openApprovalThread = async (requestId) => {
    if (!doctorInboxName || !requestId) return;
    setSelectedApprovalId(String(requestId));
    setApprovalRejectNote('');
    setApprovalSuggest({ date: '', time: '', note: '' });
    setApprovalThreadLoading(true);
    try {
      const name = encodeURIComponent(doctorInboxName);
      const json = await fetchJson(`/api/approval-requests/${requestId}/messages?role=doctor&name=${name}`, {
        apiBase: API_BASE,
        headers: { ...authHeaders }
      });
      setApprovalThread(json?.request || null);
      setApprovalMessages(Array.isArray(json?.messages) ? json.messages : []);
      setApprovalReply('');
      fetchApprovalInbox();
    } catch (e) {
      setApprovalThread(null);
      setApprovalMessages([]);
      setToast({ type: 'error', message: String(e?.message || 'Failed to load messages.') });
    } finally {
      setApprovalThreadLoading(false);
    }
  };

  const sendApprovalReply = async () => {
    const id = selectedApprovalId;
    const body = String(approvalReply || '').trim();
    if (!id || !body) return;

    setSendingApprovalReply(true);
    try {
      await fetchJson(`/api/approval-requests/${id}/messages`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ senderRole: 'doctor', senderName: doctorInboxName, body })
      });
      await openApprovalThread(id);
      setToast({ type: 'success', message: 'Reply sent.' });
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Failed to send message.') });
    } finally {
      setSendingApprovalReply(false);
    }
  };

  const applyApprovalAction = async (nextStatus) => {
    const id = selectedApprovalId;
    if (!id || !doctorInboxName) return;
    const status = String(nextStatus || '').trim();
    if (status !== 'Approved' && status !== 'Rejected' && status !== 'Suggested') return;

    const note = status === 'Rejected'
      ? String(approvalRejectNote || '').trim()
      : String(approvalSuggest.note || '').trim();

    const suggestedDate = status === 'Suggested' ? String(approvalSuggest.date || '').trim() : '';
    const suggestedTime = status === 'Suggested' ? String(approvalSuggest.time || '').trim() : '';
    if (status === 'Suggested' && (!suggestedDate || !suggestedTime)) {
      setToast({ type: 'error', message: 'Provide suggested date and time.' });
      return;
    }
    if (status === 'Suggested') {
      const suggestedAt = new Date(`${suggestedDate}T${suggestedTime}:00`);
      if (Number.isNaN(suggestedAt.getTime()) || suggestedAt.getTime() <= Date.now()) {
        setToast({ type: 'error', message: 'Suggested schedule must be a future date and time.' });
        return;
      }
    }

    setApprovalActionLoading(true);
    try {
      await fetchJson(`/api/approval-requests/${id}`, {
        apiBase: API_BASE,
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          role: 'doctor',
          actor: doctorInboxName,
          doctorId: currentDoctorUuid || null,
          status,
          note: note || null,
          suggestedDate: status === 'Suggested' ? suggestedDate : null,
          suggestedTime: status === 'Suggested' ? suggestedTime : null
        })
      });
      setApprovalRejectNote('');
      setApprovalSuggest({ date: '', time: '', note: '' });
      await openApprovalThread(id);
      if (status === 'Approved') await fetchAppointments();
      setToast({ type: 'success', message: `Request ${status.toLowerCase()}.` });
    } catch (e) {
      setToast({ type: 'error', message: e.message || 'Failed to update request.' });
    } finally {
      setApprovalActionLoading(false);
    }
  };

  useEffect(() => {
    if (activeNav !== 'approval-inbox') return;
    const cacheIsFresh = Date.now() - approvalInboxFetchedAtRef.current < 30_000;
    if (!cacheIsFresh) fetchApprovalInbox({ resetPage: true });
  }, [activeNav, doctorInboxName]);

  useEffect(() => {
    if (!doctorInboxName || !allowedDoctorNav.has('approval-inbox') || approvalInboxFetchedAtRef.current) return undefined;
    const timer = setTimeout(() => fetchApprovalInbox(), 250);
    return () => clearTimeout(timer);
  }, [doctorInboxName, currentDoctorUuid, allowedDoctorNav]);

  useEffect(() => {
    if (activeNav !== 'approval-inbox') return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') fetchApprovalInbox();
    }, 30000);
    return () => clearInterval(timer);
  }, [activeNav, doctorInboxName, currentDoctorUuid]);

  useEffect(() => {
    const lastPage = Math.max(1, Math.ceil(approvalInbox.length / approvalPageSize));
    setApprovalPage((page) => Math.min(Math.max(1, page), lastPage));
  }, [approvalInbox.length]);

  useEffect(() => {
    if (activeNav !== 'doctor-chat') return;
    loadDoctorChatMessages();
    // Realtime delivers new chat rows; this slower poll is recovery only.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadDoctorChatMessages({ silent: true });
    }, 30000);
    return () => clearInterval(timer);
  }, [activeNav, doctorChatSpecialty, doctorChatActiveTab, doctorChatUnifiedInboxFilters]);

  useEffect(() => {
    if (activeNav !== 'doctor-chat' || !supabase) return undefined;
    const channel = supabase
      .channel(`doctor-chat-${Date.now()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'consultation_messages' }, (event) => {
        const incoming = event.new;
        const messageId = String(incoming?.id || event.old?.id || '');
        if (!messageId) return;
        setDoctorChatMessages((prev) => {
          const list = Array.isArray(prev) ? prev : [];
          if (event.eventType === 'DELETE') return list.filter((m) => String(m?.id) !== messageId);
          if (!doctorChatUnifiedInboxFilters.filterRow(incoming) || incoming?.deleted) {
            return list.filter((m) => String(m?.id) !== messageId);
          }
          const index = list.findIndex((m) => String(m?.id) === messageId);
          if (index < 0) {
            const pendingIndex = list.findIndex((m) => (
              m?._sendStatus === 'sending'
              && String(m?.body || '') === String(incoming?.body || '')
              && String(m?.sender_id || '') === String(incoming?.sender_id || '')
            ));
            if (pendingIndex < 0) return [...list, incoming];
            const next = [...list];
            next[pendingIndex] = { ...incoming, _sendStatus: 'sent' };
            return next;
          }
          const next = [...list];
          next[index] = { ...next[index], ...incoming };
          return next;
        });
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [activeNav, doctorChatUnifiedInboxFilters]);

  useEffect(() => {
    if (activeNav !== 'doctor-chat') return;
    const t = setTimeout(() => scrollDoctorChatToBottom(true), 220);
    return () => clearTimeout(t);
  }, [activeNav, doctorChatFiltered.length, doctorChatLoading]);

  useEffect(() => {
    if (activeNav !== 'doctor-chat') return;
    const el = doctorChatScrollRef?.current;
    if (!el) return undefined;
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight;
      const nearBottom = near < 150;
      const scrolledUp = el.scrollTop > 350;
      setDoctorChatScrollInterrupt(!nearBottom && scrolledUp);
      setDoctorChatShowFAB(!nearBottom);
      if (nearBottom && doctorChatUnreadBadge) setDoctorChatUnreadBadge(0);
      if (el.scrollTop < 30 && !doctorChatLoadingOlder && !doctorChatOlderExhausted) {
        loadDoctorChatMessages({ older: true });
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [activeNav, doctorChatLoadingOlder, doctorChatOlderExhausted, doctorChatUnreadBadge]);

  useEffect(() => {
    const onClickOutside = () => setDoctorChatMsgMenu(null);
    window.addEventListener('click', onClickOutside);
    return () => window.removeEventListener('click', onClickOutside);
  }, []);

  useEffect(() => {
    let parsed = null;
    try {
      parsed = JSON.parse(localStorage.getItem('currentUser'));
    } catch {}
    if (!parsed) {
      navigate('/login');
      return;
    }
    setCurrentUser(parsed);
    setProfileForm({
      firstName: parsed.firstName || parsed.first_name || '',
      lastName: parsed.lastName || parsed.last_name || '',
      middleName: parsed.middleName || parsed.middle_name || '',
      specialization: parsed.specialization || '',
      department: parsed.department || parsed.dept || parsed.specialization || '',
      email: parsed.email || '',
      contactNumber: parsed.contactNumber || parsed.contact_number || parsed.phone || '',
      phone: parsed.phone || parsed.contactNumber || parsed.contact_number || '',
      profilePicture: parsed.profilePicture || parsed.profile_picture || parsed.avatar_url || parsed.avatarUrl || '',
      currentPassword: '',
      newPassword: '',
      confirmPassword: ''
    });
  }, [navigate]);

  useEffect(() => {
    const handler = () => {
      setPrintTarget(null);
      setPrintCertificateTarget(null);
    };
    window.addEventListener('afterprint', handler);
    return () => window.removeEventListener('afterprint', handler);
  }, []);

  useEffect(() => {
    if (!userRole) return;
    if (activeNav !== 'dashboard') return;
    fetchPatients();
    fetchAppointments();
  }, [activeNav, selectedDate, queueDateMode, queueFilter, queueScope, userRole]);

  useEffect(() => {
    if (!userRole) return;
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (activeNav === 'dashboard') {
        fetchPatients();
        fetchAppointments();
      } else if (activeNav === 'patient-records') {
        fetchRecordList();
      } else if (activeNav === 'labs' && selectedPatient?._id) {
        fetchLabResults(selectedPatient._id);
      } else if (activeNav === 'certificates' && selectedPatient?._id) {
        fetchCertificates(selectedPatient._id);
      }
    }, 60000);
    return () => clearInterval(t);
  }, [activeNav, selectedPatient?._id, selectedDate, queueDateMode, userRole, patientQuery, recordScope, recordQuery]);

  useEffect(() => {
    const pid = selectedPatient?._id;
    fetchNotes(pid);
    fetchPrescriptions(pid);
    fetchLabResults(pid);
    fetchCertificates(pid);
    setSelectedLabResultId(null);
    setLabInterpretation({ note: '', updatedAt: null });
    try {
      if (rxDraftKey) {
        const raw = localStorage.getItem(rxDraftKey);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && typeof parsed === 'object') {
          const items = Array.isArray(parsed.items) ? parsed.items : [];
          if (items.length > 0) setPrescriptionItems(items);
          if (parsed.meta && typeof parsed.meta === 'object') setPrescriptionMeta({ diagnosis: parsed.meta.diagnosis || '', instructions: parsed.meta.instructions || '' });
          const nextFulfillment = String(parsed.pharmacySource || '').trim().toLowerCase() || (parsed.isSentToPharmacy ? 'hospital' : 'not_sent');
          setPrescriptionFulfillment(nextFulfillment);
          setIsSentToPharmacy(nextFulfillment === 'hospital' || Boolean(parsed.isSentToPharmacy));
          setRxDraftUpdatedAt(parsed.updatedAt || null);
        } else {
          setRxDraftUpdatedAt(null);
        }
      } else {
        setRxDraftUpdatedAt(null);
      }
      setSelectedRxTemplate('');
    } catch {
      setRxDraftUpdatedAt(null);
    }
  }, [selectedPatient?._id, rxDraftKey]);

  const filteredPatientResults = useMemo(() => {
    const q = String(patientQuery || '').trim().toLowerCase();
    if (!q) return [];
    return patients
      .filter((p) => {
        const fullName = `${p.firstName || ''} ${p.lastName || ''}`.trim().toLowerCase();
        const email = (p.email || '').toLowerCase();
        const contact = (p.contactNumber || '').toString().toLowerCase();
        return fullName.includes(q) || email.includes(q) || contact.includes(q);
      })
      .slice(0, 8);
  }, [patientQuery, patients]);

  const saveProfile = async () => {
    setProfileErrors({});
    setDoctorProfileFormNotice('');

    const fName = String(profileForm.firstName || '').trim();
    const lName = String(profileForm.lastName || '').trim();
    const mName = String(profileForm.middleName || '').trim();
    const emailRaw = String(profileForm.email || '').trim();
    const phoneRaw = String(profileForm.phone || profileForm.contactNumber || '').trim();
    const deptRaw = String(profileForm.department || profileForm.specialization || '').trim();

    const errors = {};
    const nameRegex = /^[A-Za-zÑñ][A-Za-zÑñ' .\-]*$/;
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    const phoneRegex = /^(\+?63\s?|0)9\d{9}$/;

    if (fName.length < 2) errors.firstName = "First Name must be at least 2 characters.";
    else if (!nameRegex.test(fName)) errors.firstName = "First Name contains invalid characters.";

    if (lName.length < 2) errors.lastName = "Last Name must be at least 2 characters.";
    else if (!nameRegex.test(lName)) errors.lastName = "Last Name contains invalid characters.";

    if (mName && !nameRegex.test(mName)) errors.middleName = "Middle Name contains invalid characters.";

    if (!emailRaw) errors.email = "Email is required.";
    else if (!emailRegex.test(emailRaw)) errors.email = "Invalid email address format.";

    if (phoneRaw && !phoneRegex.test(String(phoneRaw).replace(/[\s\-()]/g, ''))) {
      errors.phone = "Invalid PH phone. Use: 09XX XXX XXXX or +63 9XX XXX XXXX.";
    }

    if (deptRaw && deptRaw.replace(/\s+/g, '').length < 2) errors.department = "Department / Specialization is too short.";

    const { currentPassword, newPassword, confirmPassword } = profileForm;
    const isChangingPassword = Boolean(currentPassword || newPassword || confirmPassword);

    if (isChangingPassword) {
      if (!currentPassword) errors.currentPassword = "Current password is required to save profile changes.";
      const pwClean = String(newPassword || '');
      if (pwClean || confirmPassword) {
        if (pwClean.length < 11) errors.newPassword = "Password must be at least 11 characters.";
        if (!/[^A-Za-z0-9]/.test(pwClean)) errors.newPassword = errors.newPassword || "Password must contain at least one special character.";
        if (!/[0-9]/.test(pwClean)) errors.newPassword = errors.newPassword || "Password must contain at least one number.";
        if (pwClean !== String(confirmPassword || '')) errors.confirmPassword = "Passwords do not match.";
      }
    } else if (!currentPassword) {
      errors.currentPassword = "Current password is required to save profile changes.";
    }

    setProfileErrors(errors);
    if (Object.keys(errors).length > 0) {
      setDoctorProfileFormNotice("Please correct the highlighted errors above.");
      return;
    }

    setSavingProfile(true);
    try {
      let profilePictureUrl = profileForm.profilePicture;

      if (profileImage) {
        const formData = new FormData();
        formData.append('avatar', profileImage);
        formData.append('id', currentUser.id || currentUser._id);
        formData.append('userId', String(currentUser.id || currentUser._id));
        formData.append('accountType', 'doctor');

        const uploadData = await fetchJson(`/api/staff/avatar`, {
          apiBase: API_BASE,
          method: 'POST',
          headers: { ...authHeaders },
          body: formData
        });
        if (!uploadData?.avatarUrl) throw new Error('Failed to upload image');
        profilePictureUrl = uploadData.avatarUrl;
      }

      const payload = {
        ...profileForm,
        firstName: fName,
        lastName: lName,
        middleName: mName,
        email: emailRaw,
        contactNumber: phoneRaw,
        phone: phoneRaw,
        department: deptRaw,
        specialization: deptRaw,
        profilePicture: profilePictureUrl,
        id: currentUser.id || currentUser._id,
        requiresPasswordAuth: true
      };

      const res = await fetchJson(`/api/doctor/profile/update`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload)
      });

      const updatedUser = { ...currentUser, ...payload, avatar_url: profilePictureUrl, avatarUrl: profilePictureUrl };
      delete updatedUser.newPassword;
      delete updatedUser.confirmPassword;
      delete updatedUser.currentPassword;
      setCurrentUser(updatedUser);
      localStorage.setItem('currentUser', JSON.stringify(updatedUser));
      setToast({ type: 'success', message: res?.message || 'Profile updated successfully.' });
      setProfileImage(null);
      setProfilePreview(null);
      setProfileForm(prev => ({
        ...prev,
        currentPassword: '',
        newPassword: '',
        confirmPassword: '',
        firstName: fName,
        lastName: lName,
        middleName: mName,
        email: emailRaw,
        phone: phoneRaw,
        contactNumber: phoneRaw,
        department: deptRaw,
        specialization: deptRaw,
        profilePicture: profilePictureUrl || prev.profilePicture
      }));
      setDoctorProfileFormNotice('');
    } catch (err) {
      console.error(err);
      setDoctorProfileFormNotice(String(err?.message || 'An error occurred while saving profile.'));
      setToast({ type: 'error', message: String(err?.message || 'An error occurred while saving profile.') });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!String(file.type || '').startsWith('image/')) {
      e.target.value = '';
      setToast({ type: 'error', message: 'Please select a valid image file.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      e.target.value = '';
      setToast({ type: 'error', message: 'Profile image must be 5 MB or smaller.' });
      return;
    }
    setProfileImage(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setProfilePreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleLogout = () => {
    try {
      const session = JSON.parse(localStorage.getItem('currentUser'));
      if (session?.id && session?.accountType) {
        fetch(`${API_BASE}/api/staff/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ id: session.id, accountType: session.accountType }),
          keepalive: true
        }).catch(() => {});
      }
    } catch {}
    localStorage.removeItem('currentUser');
    localStorage.removeItem('tempLoginEmail');
    localStorage.removeItem('tempLoginRole');
    localStorage.removeItem('generatedOTP');
    navigate('/login');
  };

  const saveMedicalProfile = async () => {
    if (!selectedPatient?._id) return;
    setSavingMedicalProfile(true);
    try {
      const existingRaw = recordProfile?.summary?.clinical_records || {};
      const updatedRecords = {
        ...existingRaw,
        medicalProfile: {
          pastMedicalHistory: medicalProfile.pastMedicalHistory,
          familyHistory: medicalProfile.familyHistory,
          socialHistory: medicalProfile.socialHistory,
          immunizations: medicalProfile.immunizations
        }
      };

      const res = await fetchJson(`/api/patients/${selectedPatient._id}`, {
        apiBase: API_BASE,
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          allergies: medicalProfile.allergies,
          clinicalRecords: updatedRecords
        })
      });
      if (res) {
        setToast({ type: 'success', message: 'Medical Profile saved successfully.' });
        setRecordProfile(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            patient: { ...prev.patient, allergies: medicalProfile.allergies },
            summary: { ...prev.summary, clinical_records: updatedRecords }
          };
        });
      }
    } catch (e) {
      console.error(e);
      setToast({ type: 'error', message: 'Failed to save Medical Profile.' });
    } finally {
      setSavingMedicalProfile(false);
    }
  };

  const saveNote = async (e) => {
    if (e) e.preventDefault();
    if (!selectedPatient?._id) return false;
    if (!userRole) {
      setToast({ type: 'error', message: 'Session missing. Please login again.' });
      return false;
    }
    const requiredNoteFields = [
      ['subjective', 'Subjective'],
      ['objective', 'Objective'],
      ['assessment', 'Assessment'],
      ['plan', 'Plan']
    ];
    const missingFields = requiredNoteFields
      .filter(([field]) => !String(noteForm?.[field] || '').trim())
      .map(([, label]) => label);
    if (missingFields.length > 0) {
      setToast({ type: 'error', message: `Complete the required consultation fields: ${missingFields.join(', ')}.` });
      return false;
    }
    const tooShortFields = requiredNoteFields
      .filter(([field]) => String(noteForm?.[field] || '').trim().length < 3)
      .map(([, label]) => label);
    if (tooShortFields.length > 0) {
      setToast({ type: 'error', message: `Enter at least 3 characters for: ${tooShortFields.join(', ')}.` });
      return false;
    }
    const tooLongFields = requiredNoteFields
      .filter(([field]) => String(noteForm?.[field] || '').trim().length > 5000)
      .map(([, label]) => label);
    if (tooLongFields.length > 0) {
      setToast({ type: 'error', message: `Maximum 5,000 characters exceeded for: ${tooLongFields.join(', ')}.` });
      return false;
    }
    setSavingNote(true);
    const payload = {
      patientId: selectedPatient._id,
      doctorName,
      subjective: noteForm.subjective.trim(),
      objective: noteForm.objective.trim(),
      assessment: noteForm.assessment.trim(),
      plan: noteForm.plan.trim(),
      vitals: {
        bp: noteForm.bp,
        hr: noteForm.hr,
        temp: noteForm.temp,
        weight: noteForm.weight,
        height: noteForm.height,
        o2: noteForm.o2,
      },
      clinicalDetails: {
        specialization: currentUser?.specialization || 'General',
        vaccinationHistory: noteForm.vaccinationHistory,
        milestones: noteForm.milestones,
        heartRateRhythm: noteForm.heartRateRhythm,
        ecgNotes: noteForm.ecgNotes,
        chestPainDuration: noteForm.chestPainDuration,
        lesionType: noteForm.lesionType,
        affectedArea: noteForm.affectedArea,
        skinType: noteForm.skinType,
        lmp: noteForm.lmp,
        fetalHeartRate: noteForm.fetalHeartRate,
        operationType: noteForm.operationType,
        anesthesiaType: noteForm.anesthesiaType,
        surgicalSite: noteForm.surgicalSite
      }
    };
    try {
      await fetchJson(`/api/doctor-notes`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload)
      });
      setNoteForm({ 
        subjective: '', objective: '', assessment: '', plan: '', 
        bp: '', hr: '', temp: '', weight: '', height: '', o2: '',
        vaccinationHistory: '', milestones: '', heartRateRhythm: '', ecgNotes: '', chestPainDuration: '',
        lesionType: '', affectedArea: '', skinType: '', lmp: '', fetalHeartRate: '',
        operationType: '', anesthesiaType: '', surgicalSite: ''
      });
      await fetchNotes(selectedPatient._id);
      setToast({ type: 'success', message: 'Note saved.' });
      return true;
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Failed to save note.') });
      return false;
    } finally {
      setSavingNote(false);
    }
  };

  const addQuickConsultationNote = (field, label, text = label) => {
    const currentText = String(noteForm?.[field] || '');
    const normalizeQuickText = (value) => String(value || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
    const normalizedCurrent = normalizeQuickText(currentText);
    const normalizedLabel = normalizeQuickText(label);
    const normalizedText = normalizeQuickText(text);

    if (
      (normalizedText && normalizedCurrent.includes(normalizedText)) ||
      (normalizedLabel && normalizedCurrent.includes(normalizedLabel))
    ) {
      setToast({ type: 'error', message: `"${label}" is already included in the consultation notes.` });
      return;
    }

    const separator = !currentText.trim()
      ? ''
      : (field === 'objective' && currentText.trimEnd().endsWith('.') ? ' ' : ', ');
    setNoteForm((previous) => ({
      ...previous,
      [field]: `${String(previous?.[field] || '')}${separator}${text}`
    }));
  };

  const addPrescriptionItem = () => {
    setPrescriptionItems((items) => [...items, { medication: '', dosage: '', frequency: '', duration: '', notes: '' }]);
  };

  const removePrescriptionItem = (idx) => {
    setPrescriptionItems((items) => items.filter((_, i) => i !== idx));
  };

  const updatePrescriptionItem = (idx, key, value) => {
    setPrescriptionItems((items) => items.map((it, i) => (i === idx ? { ...it, [key]: value } : it)));
  };

  const applySelectedRxTemplate = () => {
    const id = String(selectedRxTemplate || '').trim();
    if (!id) return;
    const tpl = rxTemplates.find((t) => t.id === id);
    if (!tpl) return;
    setPrescriptionMeta({ diagnosis: tpl.meta?.diagnosis || '', instructions: tpl.meta?.instructions || '' });
    setPrescriptionItems(Array.isArray(tpl.items) && tpl.items.length > 0 ? tpl.items : [{ medication: '', dosage: '', frequency: '', duration: '', notes: '' }]);
    setPrescriptionFulfillment('not_sent');
    setIsSentToPharmacy(false);
    setToast({ type: 'success', message: 'Template applied.' });
  };

  const saveRxDraft = () => {
    if (!rxDraftKey) return;
    const payload = {
      meta: { ...prescriptionMeta },
      items: Array.isArray(prescriptionItems) ? prescriptionItems : [],
      pharmacySource: prescriptionFulfillment,
      isSentToPharmacy: Boolean(isSentToPharmacy),
      updatedAt: new Date().toISOString()
    };
    try {
      localStorage.setItem(rxDraftKey, JSON.stringify(payload));
      setRxDraftUpdatedAt(payload.updatedAt);
      setToast({ type: 'success', message: 'Draft saved.' });
    } catch {
      setToast({ type: 'error', message: 'Failed to save draft.' });
    }
  };

  const clearRxDraft = () => {
    if (!rxDraftKey) return;
    try {
      localStorage.removeItem(rxDraftKey);
      setRxDraftUpdatedAt(null);
      setToast({ type: 'success', message: 'Draft cleared.' });
    } catch {
      setToast({ type: 'error', message: 'Failed to clear draft.' });
    }
  };

  const savePrescription = async () => {
    if (!selectedPatient?._id) return false;
    if (!userRole) {
      setToast({ type: 'error', message: 'Session missing. Please login again.' });
      return false;
    }
    const normalizedItems = prescriptionItems
      .map((it) => ({
        medication: String(it.medication || '').trim(),
        dosage: String(it.dosage || '').trim(),
        frequency: String(it.frequency || '').trim(),
        duration: String(it.duration || '').trim(),
        notes: String(it.notes || '').trim()
      }));
    const cleanItems = normalizedItems.filter((it) => Object.values(it).some(Boolean));

    const diagnosis = String(prescriptionMeta.diagnosis || '').trim();
    if (diagnosis.length < 2) {
      setToast({ type: 'error', message: 'Diagnosis is required and must contain at least 2 characters.' });
      return false;
    }
    if (diagnosis.length > 500) {
      setToast({ type: 'error', message: 'Diagnosis cannot exceed 500 characters.' });
      return false;
    }
    if (cleanItems.length === 0) {
      setToast({ type: 'error', message: 'Add at least one medication.' });
      return false;
    }
    const incompleteRows = cleanItems
      .map((item, index) => ({ index: index + 1, missing: ['medication', 'dosage', 'frequency', 'duration'].filter((field) => !item[field]) }))
      .filter((row) => row.missing.length > 0);
    if (incompleteRows.length > 0) {
      const first = incompleteRows[0];
      setToast({ type: 'error', message: `Medication row ${first.index}: complete ${first.missing.join(', ')}.` });
      return false;
    }
    if (cleanItems.some((item) => Object.values(item).some((value) => value.length > 500))) {
      setToast({ type: 'error', message: 'Prescription fields cannot exceed 500 characters.' });
      return false;
    }
    if (rxSafety.duplicateMeds.length > 0) {
      setToast({ type: 'error', message: `Remove duplicate medication entries: ${rxSafety.duplicateMeds.join(', ')}.` });
      return false;
    }

    setSavingPrescription(true);
    const payload = {
      patientId: selectedPatient._id,
      doctorName,
      diagnosis,
      instructions: String(prescriptionMeta.instructions || '').trim(),
      items: cleanItems,
      isSentToPharmacy,
      pharmacySource: prescriptionFulfillment,
      pharmacyStatus: prescriptionFulfillment === 'hospital' ? 'Pending' : prescriptionFulfillment === 'external' ? 'Bought Outside' : 'Not Sent',
      externalPurchaseAllowed: prescriptionFulfillment === 'external'
    };

    try {
      await fetchJson(`/api/prescriptions`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify(payload)
      });
      const wasSent = isSentToPharmacy;
      const usedExternal = prescriptionFulfillment === 'external';
      setPrescriptionItems([{ medication: '', dosage: '', frequency: '', duration: '', notes: '' }]);
      setPrescriptionMeta({ diagnosis: '', instructions: '' });
      setIsSentToPharmacy(false);
      setPrescriptionFulfillment('not_sent');
      clearRxDraft();
      await fetchPrescriptions(selectedPatient._id);
      setToast({ type: 'success', message: wasSent ? 'Prescription saved and sent to Pharmacy.' : usedExternal ? 'Prescription saved for outside purchase.' : 'Prescription saved.' });
      return true;
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Failed to save prescription.') });
      return false;
    } finally {
      setSavingPrescription(false);
    }
  };

  const printPrescription = (p) => {
    if (!p) return;
    setPrintCertificateTarget(null);
    setPrintTarget(p);
  };

  const copyToCurrentPrescription = (pastPrescription) => {
    if (!pastPrescription || !pastPrescription.items) return;
    const items = Array.isArray(pastPrescription.items) ? pastPrescription.items : [];
    if (items.length === 0) return;

    const currentClean = prescriptionItems.filter(it => it.medication.trim() !== '');
    const newItems = [...currentClean, ...items.map(it => ({
      medication: it.medication || '',
      dosage: it.dosage || '',
      frequency: it.frequency || '',
      duration: it.duration || '',
      notes: it.notes || ''
    }))];

    setPrescriptionItems(newItems.length > 0 ? newItems : [{ medication: '', dosage: '', frequency: '', duration: '', notes: '' }]);
    if (!prescriptionMeta.diagnosis) setPrescriptionMeta(v => ({ ...v, diagnosis: pastPrescription.diagnosis || '' }));
    if (!prescriptionMeta.instructions) setPrescriptionMeta(v => ({ ...v, instructions: pastPrescription.instructions || '' }));
    setActiveNav('dashboard');
    setTimeout(() => {
      const el = document.getElementById('doc-sec-prescriptions');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const saveCertificate = async () => {
    const certificatePatientId = String(selectedPatient?._id || selectedPatient?.id || '').trim();
    if (!certificatePatientId) {
      setToast({ type: 'error', message: 'Select a patient first.' });
      return;
    }
    const purpose = String(certForm.purpose || '').trim();
    if (!userRole) {
      setToast({ type: 'error', message: 'Session missing. Please login again.' });
      return;
    }
    if (!purpose) {
      setToast({ type: 'error', message: 'Purpose is required.' });
      return;
    }
    if (purpose.length > 200) {
      setToast({ type: 'error', message: 'Purpose must be 200 characters or fewer.' });
      return;
    }
    if (String(certForm.diagnosis || '').trim().length > 2000 || String(certForm.recommendations || '').trim().length > 2000) {
      setToast({ type: 'error', message: 'Diagnosis and recommendations must each be 2000 characters or fewer.' });
      return;
    }
    const todayKey = new Date(Date.now() + (8 * 60 * 60 * 1000)).toISOString().slice(0, 10);
    if (certForm.validUntil && certForm.validUntil < todayKey) {
      setToast({ type: 'error', message: 'Valid Until cannot be earlier than today.' });
      return;
    }

    setSavingCert(true);
    try {
      await fetchJson(`/api/medical-certificates`, {
        apiBase: API_BASE,
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          patientId: certificatePatientId,
          purpose,
          diagnosis: String(certForm.diagnosis || '').trim() || null,
          recommendations: String(certForm.recommendations || '').trim() || null,
          validUntil: certForm.validUntil || null
        })
      });
      setCertForm({ purpose: '', diagnosis: '', recommendations: '', validUntil: '' });
      await fetchCertificates(certificatePatientId);
      setToast({ type: 'success', message: 'Certificate created.' });
    } catch (e) {
      setToast({ type: 'error', message: String(e?.message || 'Failed to create certificate.') });
    } finally {
      setSavingCert(false);
    }
  };

  const printCertificate = (c) => {
    if (!c) return;
    setPrintTarget(null);
    setPrintCertificateTarget(c);
  };

  const printFullPatientRecord = () => {
    if (!selectedPatient) return;
    
    const patient = selectedPatient;
    const patientName = `${patient.firstName} ${patient.lastName}`;
    
    const html = `
      <html>
        <head>
          <title>Patient Record - ${patientName}</title>
          <style>
            body { font-family: 'Inter', sans-serif; padding: 40px; color: #1e293b; line-height: 1.6; }
            .header { border-bottom: 2px solid #ea580c; padding-bottom: 20px; margin-bottom: 30px; display: flex; justify-content: space-between; align-items: center; }
            .hospital-name { font-size: 24px; font-weight: 800; color: #ea580c; }
            .record-title { font-size: 18px; font-weight: 600; color: #64748b; }
            .patient-info { display: grid; grid-template-columns: 150px 1fr; gap: 30px; margin-bottom: 40px; background: #f8fafc; padding: 20px; border-radius: 12px; }
            .patient-photo { width: 150px; height: 150px; border-radius: 12px; object-fit: cover; border: 3px solid white; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1); }
            .info-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 15px; }
            .info-item { margin-bottom: 10px; }
            .info-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; font-weight: 700; }
            .info-value { font-size: 16px; font-weight: 600; color: #0f172a; }
            .section { margin-bottom: 30px; }
            .section-title { font-size: 18px; font-weight: 800; border-bottom: 1px solid #e2e8f0; padding-bottom: 8px; margin-bottom: 15px; color: #0f172a; }
            .note-item { border: 1px solid #e2e8f0; padding: 15px; border-radius: 8px; margin-bottom: 15px; page-break-inside: avoid; }
            .note-header { display: flex; justify-content: space-between; margin-bottom: 10px; font-size: 13px; font-weight: 700; color: #64748b; }
            .vitals-grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 10px; margin-bottom: 10px; background: #f1f5f9; padding: 10px; border-radius: 6px; }
            .vital-item { text-align: center; }
            .vital-label { font-size: 10px; color: #64748b; }
            .vital-value { font-size: 13px; font-weight: 700; }
            .note-body { font-size: 14px; white-space: pre-wrap; }
            .prescription-item { border-left: 3px solid #ea580c; padding-left: 15px; margin-bottom: 15px; }
            @media print { .no-print { display: none; } }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="hospital-name">Pascual General Hospital</div>
              <div class="record-title">Official Patient Medical Record</div>
            </div>
            <button class="no-print" onclick="window.print()" style="background: #ea580c; color: white; border: none; padding: 10px 20px; border-radius: 8px; cursor: pointer; font-weight: 700;">Print Record</button>
          </div>

          <div class="patient-info">
            <img class="patient-photo" src="${patient.avatar_url || patient.avatarUrl || 'https://via.placeholder.com/150'}" alt="Patient Photo" onerror="this.src='https://via.placeholder.com/150'">
            <div class="info-grid">
              <div class="info-item"><div class="info-label">Full Name</div><div class="info-value">${patientName}</div></div>
              <div class="info-item"><div class="info-label">Patient ID</div><div class="info-value">${patient.id || patient._id}</div></div>
              <div class="info-item"><div class="info-label">Gender</div><div class="info-value">${patient.gender || '—'}</div></div>
              <div class="info-item"><div class="info-label">Blood Type</div><div class="info-value">${patient.bloodType || '—'}</div></div>
              <div class="info-item"><div class="info-label">Date of Birth</div><div class="info-value">${patient.dateOfBirth ? new Date(patient.dateOfBirth).toLocaleDateString() : '—'}</div></div>
              <div class="info-item"><div class="info-label">Contact</div><div class="info-value">${patient.contact_number || patient.phone || '—'}</div></div>
            </div>
          </div>

          <div class="section">
            <div class="section-title">Medical History & Notes</div>
            ${notes.length === 0 ? '<p>No medical notes found.</p>' : notes.map(n => `
              <div class="note-item">
                <div class="note-header">
                  <span>Dr. ${n.doctorName}</span>
                  <span>${new Date(n.created_at || n.createdAt).toLocaleString()}</span>
                </div>
                <div class="vitals-grid">
                  <div class="vital-item"><div class="vital-label">BP</div><div class="vital-value">${n.bp || '—'}</div></div>
                  <div class="vital-item"><div class="vital-label">HR</div><div class="vital-value">${n.hr || '—'}</div></div>
                  <div class="vital-item"><div class="vital-label">TEMP</div><div class="vital-value">${n.temp || '—'}</div></div>
                  <div class="vital-item"><div class="vital-label">WT</div><div class="vital-value">${n.weight || '—'}</div></div>
                  <div class="vital-item"><div class="vital-label">HT</div><div class="vital-value">${n.height || '—'}</div></div>
                  <div class="vital-item"><div class="vital-label">O2</div><div class="vital-value">${n.o2 || '—'}</div></div>
                </div>
                <div class="note-body"><strong>Assessment:</strong> ${n.assessment || '—'}</div>
                <div class="note-body" style="margin-top: 5px;"><strong>Plan:</strong> ${n.plan || '—'}</div>
              </div>
            `).join('')}
          </div>

          <div class="section">
            <div class="section-title">Recent Prescriptions</div>
            ${prescriptions.length === 0 ? '<p>No prescriptions found.</p>' : prescriptions.map(p => `
              <div class="prescription-item">
                <div class="note-header">
                  <span>Dr. ${p.doctorName}</span>
                  <span>${new Date(p.created_at || p.createdAt).toLocaleString()}</span>
                </div>
                <div class="note-body"><strong>Diagnosis:</strong> ${p.diagnosis || '—'}</div>
                <div style="margin-top: 10px; font-size: 13px;">
                  ${Array.isArray(p.items) ? p.items.map(it => `
                    <div style="margin-bottom: 5px;">• ${it.medication} - ${it.dosage} (${it.frequency}) for ${it.duration}</div>
                  `).join('') : '—'}
                </div>
              </div>
            `).join('')}
          </div>

          <div style="margin-top: 50px; font-size: 10px; color: #94a3b8; text-align: center;">
            This is a system-generated medical record from Pascual General Hospital. Generated on ${new Date().toLocaleString()}.
          </div>
        </body>
      </html>
    `;
    void printHtmlDocument({
      html,
      title: `Patient Record - ${patientName}`,
      onError: (message) => setToast({ type: 'error', message })
    });
  };

  const statusClass = (s) => {
    const v = String(s || '').toLowerCase();
    if (v.includes('waiting')) return 'doc-badge badge-purple';
    if (v.includes('checked')) return 'doc-badge badge-purple';
    if (v.includes('confirmed')) return 'doc-badge badge-blue';
    if (v.includes('consult')) return 'doc-badge badge-blue';
    if (v.includes('completed') || v.includes('done')) return 'doc-badge badge-green';
    if (v.includes('no-show') || v.includes('no show')) return 'doc-badge badge-red';
    if (v.includes('cancel')) return 'doc-badge badge-red';
    return 'doc-badge badge-orange';
  };

  const goSection = (key, id) => {
    setActiveNav(key);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const orderModal = orderModalOpen && (
    <div className="doc-modal-overlay" onClick={() => setOrderModalOpen(false)}>
      <div className="doc-modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '500px' }}>
        <div className="doc-modal-header">
          <div className="doc-modal-title">{orderForm.kind === 'Admission Request' ? 'Request Admission' : 'Clinical Order'}</div>
          <button type="button" className="doc-icon-btn" aria-label="Close clinical order" onClick={() => setOrderModalOpen(false)}>
            <X size={18} />
          </button>
        </div>
        <form onSubmit={handleOrderSubmit} className="doc-form" style={{ marginTop: '16px' }}>
          <div className="doc-form-group">
            <label>Order Type</label>
            <select 
              aria-label="Order type"
              className="doc-select" 
              value={orderForm.kind} 
              onChange={(e) => {
                const kind = e.target.value;
                setOrderForm(v => ({ ...v, kind, service: '', assignedRole: defaultAssignedRoleForKind(kind) }));
              }}
            >
              <option value="Laboratory">Laboratory</option>
              <option value="Imaging">Imaging</option>
              <option value="ECG">ECG / Cardiology</option>
              <option value="Physical Therapy">Physical Therapy</option>
              <option value="Procedure">Procedure</option>
              <option value="Nursing Care">Nursing Care / Endorsement</option>
              <option value="Admission Request">Admission Request</option>
            </select>
          </div>
          <div className="doc-form-group">
            <label>Automatic Destination</label>
            <div className="doc-input" aria-live="polite" style={{ display: 'flex', alignItems: 'center', background: '#f8fafc' }}>
              {CLINICAL_ROLE_LABELS[defaultAssignedRoleForKind(orderForm.kind)] || 'Clinical Department'}
            </div>
          </div>
          <div className="doc-form-group">
            <label>{orderForm.kind === 'Admission Request' ? 'Request' : 'Service / Test Name'}</label>
            {CLINICAL_SERVICE_OPTIONS[orderForm.kind] ? (
              <select
                aria-label={orderForm.kind === 'Admission Request' ? 'Admission request type' : 'Service or test name'}
                className="doc-select"
                value={orderForm.service}
                onChange={(e) => setOrderForm(v => ({ ...v, service: e.target.value }))}
                required
              >
                <option value="">Select a service or test</option>
                {CLINICAL_SERVICE_OPTIONS[orderForm.kind].map((service) => (
                  <option key={service} value={service}>{service}</option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Describe the requested clinical service"
                className="doc-input"
                placeholder="Describe the requested service"
                value={orderForm.service}
                onChange={(e) => setOrderForm(v => ({ ...v, service: e.target.value }))}
                required
              />
            )}
          </div>
          <div className="doc-form-group">
            <label>Priority</label>
            <select 
              aria-label="Order priority"
              className="doc-select" 
              value={orderForm.priority} 
              onChange={(e) => setOrderForm(v => ({ ...v, priority: e.target.value }))}
            >
              <option value="Routine">Routine</option>
              <option value="Urgent">Urgent</option>
              <option value="STAT">STAT (Emergency)</option>
            </select>
          </div>
          <div className="doc-form-group">
            <label>Notes / Indications</label>
            <textarea 
              aria-label="Order notes and indications"
              className="doc-textarea" 
              placeholder="Reason for order..." 
              value={orderForm.notes} 
              onChange={(e) => setOrderForm(v => ({ ...v, notes: e.target.value }))}
            />
          </div>
          <div className="doc-modal-actions" style={{ marginTop: '20px', display: 'flex', gap: '12px' }}>
            <button type="button" className="doc-btn" style={{ flex: 1 }} onClick={() => setOrderModalOpen(false)}>Cancel</button>
            <button type="submit" className="doc-primary" style={{ flex: 1 }} disabled={savingOrder}>
              {savingOrder ? 'Submitting...' : 'Submit Order'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );

  const billOutModal = billOutOpen && (
    <div className="doc-modal-overlay" onClick={() => setBillOutOpen(false)}>
      <div className="doc-modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '780px' }}>
        <div className="doc-modal-header">
          <div className="doc-modal-title">Bill Out to Cashier</div>
          <button type="button" className="doc-icon-btn" aria-label="Close bill out form" onClick={() => setBillOutOpen(false)}>
            <X size={18} />
          </button>
        </div>

        <div className="doc-form" style={{ marginTop: '16px' }}>
          <div className="doc-form-group">
            <label>Patient</label>
            <div style={{ fontWeight: 800, color: '#0f172a' }}>
              {selectedPatient ? `${selectedPatient.firstName || ''} ${selectedPatient.lastName || ''}`.trim() : '—'}
            </div>
          </div>

          <div className="doc-form-group">
            <label>Billable Items</label>
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '40px 1fr 90px 120px 90px', gap: 0, background: '#f8fafc', borderBottom: '1px solid #e2e8f0', padding: '10px 12px', fontWeight: 800, fontSize: '0.85rem', color: '#334155' }}>
                <div>On</div>
                <div>Description</div>
                <div style={{ textAlign: 'right' }}>Qty</div>
                <div style={{ textAlign: 'right' }}>Unit Price</div>
                <div style={{ textAlign: 'right' }}>Action</div>
              </div>
              {(Array.isArray(billOutItems) ? billOutItems : []).map((it) => (
                <div key={it.key} style={{ display: 'grid', gridTemplateColumns: '40px 1fr 90px 120px 90px', gap: 0, padding: '10px 12px', borderBottom: '1px solid #f1f5f9', alignItems: 'center' }}>
                  <input
                    aria-label={`Include ${it.description || 'billable item'}`}
                    type="checkbox"
                    checked={Boolean(it.include)}
                    onChange={(e) => updateBillOutItem(it.key, { include: e.target.checked })}
                  />
                  <input
                    className="doc-input"
                    aria-label={`Description for ${it.description || 'billable item'}`}
                    value={String(it.description || '')}
                    placeholder="e.g. Laboratory: CBC"
                    onChange={(e) => updateBillOutItem(it.key, { description: e.target.value })}
                  />
                  <input
                    className="doc-input"
                    aria-label={`Quantity for ${it.description || 'billable item'}`}
                    style={{ textAlign: 'right' }}
                    type="number"
                    min="1"
                    value={String(it.quantity || 1)}
                    onChange={(e) => updateBillOutItem(it.key, { quantity: e.target.value })}
                  />
                  <input
                    className="doc-input"
                    aria-label={`Unit price for ${it.description || 'billable item'}`}
                    style={{ textAlign: 'right' }}
                    type="number"
                    min="0"
                    step="0.01"
                    value={String(it.unitPrice ?? '')}
                    onChange={(e) => updateBillOutItem(it.key, { unitPrice: e.target.value })}
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button type="button" className="doc-btn" onClick={() => removeBillOutItem(it.key)}>
                      Remove
                    </button>
                  </div>
                </div>
              ))}
              <div style={{ padding: '10px 12px', display: 'flex', justifyContent: 'flex-end' }}>
                <button type="button" className="doc-btn" onClick={addBillOutItem}>
                  Add Item
                </button>
              </div>
            </div>
          </div>

          <div className="doc-form-group">
            <label>Notes</label>
            <textarea
              aria-label="Notes for cashier"
              className="doc-textarea"
              placeholder="Optional notes for cashier..."
              value={billOutNotes}
              onChange={(e) => setBillOutNotes(e.target.value)}
            />
          </div>

          <div className="doc-modal-actions" style={{ marginTop: '20px', display: 'flex', gap: '12px' }}>
            <button type="button" className="doc-btn" style={{ flex: 1 }} onClick={() => setBillOutOpen(false)} disabled={billOutSaving}>
              Cancel
            </button>
            <button type="button" className="doc-primary" style={{ flex: 1 }} onClick={submitBillOut} disabled={billOutSaving}>
              {billOutSaving ? 'Sending...' : 'Send to Cashier'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  const erClinicalActions = isERDoctor && selectedPatient && (
    <div className="doc-card er-clinical-card">
      <div className="doc-card-header" style={{ background: '#f8fafc', borderBottom: '2px solid #e2e8f0' }}>
        <div className="doc-card-title" style={{ color: '#0f172a' }}>
          <Activity size={18} />
          ER Triage & Clinical Actions
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button 
            type="button" 
            className="doc-icon-btn" 
            aria-label="Refresh patient vitals and triage"
            onClick={() => fetchPatientVitalsAndTriage(selectedPatient._id)}
            title="Refresh Vitals/Triage"
          >
            <RotateCw size={14} />
          </button>
          {erTriage && (
            <div className={`doc-badge triage-level-${erTriage.triage_level}`} style={{ 
              background: erTriage.triage_level === 1 ? '#fee2e2' : erTriage.triage_level === 2 ? '#ffedd5' : '#f0f9ff',
              color: erTriage.triage_level === 1 ? '#991b1b' : erTriage.triage_level === 2 ? '#9a3412' : '#075985',
              fontWeight: 800,
              border: '1px solid currentColor'
            }}>
              LEVEL {erTriage.triage_level}: {erTriage.priority_label}
            </div>
          )}
        </div>
      </div>
      
      <div className="er-clinical-content" style={{ padding: '16px' }}>
        {/* Triage Summary */}
        {erTriage && (
          <div className="er-section" style={{ marginBottom: '20px' }}>
            <h4 style={{ fontSize: '0.85rem', fontWeight: 800, color: '#64748b', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <AlertTriangle size={14} /> AI TRIAGE ANALYSIS
            </h4>
            <div style={{ background: '#f8fafc', padding: '12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: '4px' }}>Main Concern: {erTriage.main_concern}</div>
              <div style={{ fontSize: '0.85rem', color: '#475569', lineHeight: '1.4' }}>
                <strong>Reasoning:</strong> {(() => {
                  try {
                    const reasons = typeof erTriage.reasons === 'string' ? JSON.parse(erTriage.reasons) : erTriage.reasons;
                    return Array.isArray(reasons) ? reasons.join('. ') : String(reasons || 'N/A');
                  } catch (e) { return String(erTriage.reasons || 'N/A'); }
                })()}
              </div>
            </div>
          </div>
        )}

        {/* ER Vitals */}
        {Object.keys(activeVitals).length > 0 && (
          <div className="er-section" style={{ marginBottom: '20px' }}>
            <h4 style={{ fontSize: '0.85rem', fontWeight: 800, color: '#64748b', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <HeartPulse size={14} /> INITIAL ER VITALS
            </h4>
            <div className="er-vitals-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(100px, 1fr))', gap: '10px' }}>
              <div className={`er-vital-box ${hasVital(activeVitals.spo2) && Number(activeVitals.spo2) < 95 ? 'critical' : ''}`}>
                <div className="label"><Wind size={12} /> SpO2</div>
                <div className="value">{formatVital(activeVitals.spo2, '%')}</div>
              </div>
              <div className={`er-vital-box ${hasVital(activeVitals.temp) && (Number(activeVitals.temp) > 37.8 || Number(activeVitals.temp) < 35.5) ? 'critical' : ''}`}>
                <div className="label"><Thermometer size={12} /> TEMP</div>
                <div className="value">{formatVital(activeVitals.temp, '°C')}</div>
              </div>
              <div className={`er-vital-box ${hasVital(activeVitals.hr) && (Number(activeVitals.hr) > 100 || Number(activeVitals.hr) < 60) ? 'critical' : ''}`}>
                <div className="label"><Activity size={12} /> HR</div>
                <div className="value">{formatVital(activeVitals.hr, ' bpm')}</div>
              </div>
              <div className="er-vital-box">
                <div className="label"><Droplets size={12} /> BP</div>
                <div className="value" style={{ fontSize: '0.95rem' }}>{formatVital(activeVitals.bp)}</div>
              </div>
            </div>
          </div>
        )}

        {/* Clinical Actions */}
        <div className="er-section">
          <h4 style={{ fontSize: '0.85rem', fontWeight: 800, color: '#64748b', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Stethoscope size={14} /> INTERVENTIONS
          </h4>
          <div className="er-actions-buttons" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <button 
              className="doc-btn er-action-btn" 
              onClick={() => {
                const el = document.getElementById('doc-sec-notes');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
            >
              <FileText size={16} /> Write SOAP Note
            </button>
            <button 
              className="doc-btn er-action-btn" 
              onClick={openClinicalOrder}
            >
              <BriefcaseMedical size={16} /> Order Lab/Imaging
            </button>
            <button 
              className="doc-btn er-action-btn" 
              onClick={() => {
                const el = document.getElementById('doc-sec-prescriptions');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }}
            >
              <ClipboardCheck size={16} /> Issue Prescription
            </button>
            <button
              className="doc-btn er-action-btn"
              onClick={openBillOut}
              disabled={erOrdersLoading}
            >
              <ClipboardCheck size={16} /> Bill Out to Cashier
            </button>
          </div>
        </div>

        <div className="er-section" style={{ marginTop: '18px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
            <h4 style={{ fontSize: '0.85rem', fontWeight: 800, color: '#64748b', margin: 0 }}>ORDERS</h4>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                className="doc-icon-btn"
                onClick={() => fetchEROrders(selectedPatient._id)}
              aria-label="Refresh emergency orders"
              title="Refresh Orders"
              >
                <RotateCw size={14} />
              </button>
            </div>
          </div>

          {erOrdersLoading ? (
            <div style={{ color: '#64748b', fontWeight: 600 }}>Loading orders…</div>
          ) : erOrdersError ? (
            <div style={{ color: '#b91c1c', fontWeight: 700 }}>{erOrdersError}</div>
          ) : (Array.isArray(erOrders) ? erOrders : []).length === 0 ? (
            <div style={{ color: '#64748b' }}>No clinical orders yet.</div>
          ) : (
            <div style={{ border: '1px solid #e2e8f0', borderRadius: 12, overflow: 'hidden' }}>
              {(Array.isArray(erOrders) ? erOrders : []).slice(0, 8).map((o) => {
                const when = o.updatedAt || o.createdAt || null;
                const whenText = when ? new Date(when).toLocaleString() : '—';
                const st = String(o.status || 'Pending');
                const isStat = String(o.priority || '').toUpperCase() === 'STAT';
                const stLow = st.toLowerCase();
                const badgeBg =
                  stLow.includes('completed') ? '#dcfce7' :
                  stLow.includes('progress') ? '#e0f2fe' :
                  stLow.includes('cancel') || stLow.includes('reject') ? '#fee2e2' :
                  '#ffedd5';
                const badgeFg =
                  stLow.includes('completed') ? '#166534' :
                  stLow.includes('progress') ? '#075985' :
                  stLow.includes('cancel') || stLow.includes('reject') ? '#991b1b' :
                  '#9a3412';
                return (
                  <div key={String(o.id)} style={{ padding: '10px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', gap: '12px', background: isStat ? '#fef2f2' : 'transparent' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {isStat && <span style={{ padding: '2px 6px', background: '#ef4444', color: 'white', borderRadius: 4, fontSize: '0.7rem' }}>STAT</span>}
                        <span>{String(o.kind || 'Order')}{o.service ? `: ${String(o.service)}` : ''}</span>
                      </div>
                      <div style={{ fontSize: '0.82rem', color: '#64748b' }}>
                        {whenText}{o.assignedRole ? ` • Assigned: ${String(o.assignedRole)}` : ''}{o.orderedByName ? ` • Ordered by: ${String(o.orderedByName)}` : ''}
                      </div>
                      {o.acknowledgedAt && (
                        <div style={{ fontSize: '0.82rem', color: '#16a34a', fontWeight: 700, marginTop: 4 }}>
                          <CheckCircle size={12} style={{ display: 'inline', verticalAlign: 'text-bottom' }} /> Acknowledged by {o.acknowledgedBy || 'Nurse'}
                        </div>
                      )}
                    </div>
                    <div style={{ flexShrink: 0, alignSelf: 'flex-start' }}>
                      <span style={{ padding: '6px 10px', borderRadius: 999, background: badgeBg, color: badgeFg, fontWeight: 900, fontSize: '0.75rem', border: `1px solid ${badgeFg}` }}>
                        {st}
                      </span>
                    </div>
                  </div>
                );
              })}
              {(Array.isArray(erOrders) ? erOrders : []).length > 8 && (
                <div style={{ padding: '10px 12px', color: '#64748b', fontWeight: 700 }}>
                  Showing latest 8 orders. Use Bill Out to include all.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Disposition */}
        <div className="er-section" style={{ marginTop: '24px', paddingTop: '20px', borderTop: '2px solid #f1f5f9' }}>
          <h4 style={{ fontSize: '0.85rem', fontWeight: 800, color: '#64748b', marginBottom: '12px' }}>FINAL DISPOSITION</h4>
          <div className="disposition-selector" style={{ display: 'flex', gap: '8px', marginBottom: '16px', flexWrap: 'wrap' }}>
            {['Treatment', 'Admit', 'Discharge', 'Transfer'].map(d => (
              <button
                key={d}
                className={`dispo-chip ${disposition === d ? 'active' : ''}`}
                onClick={() => setDisposition(d)}
                style={{
                  padding: '8px 16px',
                  borderRadius: '20px',
                  border: '1px solid #e2e8f0',
                  background: disposition === d ? '#0f172a' : 'white',
                  color: disposition === d ? 'white' : '#475569',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: 'pointer'
                }}
              >
                {d}
              </button>
            ))}
          </div>
          {(disposition === 'Admit' || disposition === 'Transfer') && (
            <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: '#fff7ed', color: '#9a3412', fontSize: '0.82rem', fontWeight: 700 }}>
              The ER head nurse will review this request and assign the ward and room.
            </div>
          )}
          <button 
            className="doc-primary" 
            style={{ width: '100%', height: '48px', fontSize: '1rem', fontWeight: 800 }}
            onClick={finalizeERVisit}
            disabled={finalizingVisit}
          >
            {finalizingVisit
              ? 'Finalizing...'
              : disposition === 'Admit'
                ? 'Request Admission'
                : disposition === 'Transfer'
                  ? 'Request Transfer'
                  : `Finalize ER Visit (${disposition})`}
          </button>
        </div>
      </div>
    </div>
  );

  const patientQueueCard = (
    <div className="doc-card">
      <div className="doc-card-header" style={{flexDirection: 'column', alignItems: 'stretch'}}>
        <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
          <div className="doc-card-title">
            <Calendar size={18} />
            Waiting Room
          </div>
          <div style={{display: 'flex', gap: '8px', alignItems: 'center'}}>
            <button
              type="button"
              className={`doc-chip ${queueDateMode === 'upcoming' ? 'active' : ''}`}
              aria-pressed={queueDateMode === 'upcoming'}
              onClick={() => setQueueDateMode('upcoming')}
              style={{ padding: '6px 10px', fontSize: '0.8rem' }}
            >
              All Bookings
            </button>
            <button
              type="button"
              className={`doc-chip ${queueDateMode === 'date' ? 'active' : ''}`}
              aria-pressed={queueDateMode === 'date'}
              onClick={() => setQueueDateMode('date')}
              style={{ padding: '6px 10px', fontSize: '0.8rem' }}
            >
              By Date
            </button>
            <input
              className="doc-date"
              aria-label="Filter bookings by date"
              type="date"
              value={formatDateParam(selectedDate)}
              onChange={(e) => setSelectedDate(new Date(`${e.target.value}T00:00:00`))}
              disabled={queueDateMode !== 'date'}
              style={{padding: '4px 8px', fontSize: '0.85rem'}}
            />
            <button
              type="button"
              className="doc-icon-btn"
              onClick={fetchAppointments}
              aria-label="Refresh waiting room"
              title="Refresh Queue"
            >
              <RotateCw size={16} />
            </button>
          </div>
        </div>
        <div className="doc-scope-chips" style={{ marginTop: 12 }}>
          <button
            type="button"
            className={`doc-chip ${queueFilter === 'all' ? 'active' : ''}`}
            aria-pressed={queueFilter === 'all'}
            onClick={() => {
              setQueueFilter('all');
            }}
          >
            All
          </button>
          <button
            type="button"
            className={`doc-chip ${queueFilter === 'video' ? 'active' : ''}`}
            aria-pressed={queueFilter === 'video'}
            onClick={() => {
              setQueueFilter('video');
            }}
          >
            Video Consultations
          </button>
        </div>
        {!isERDoctor && (
          <div className="doc-queue-toggles" style={{display: 'flex', gap: '10px', marginTop: '12px'}}>
            <button
              className={`doc-toggle-btn ${queueScope === 'mine' ? 'active' : ''}`}
              aria-pressed={queueScope === 'mine'}
              type="button"
              style={{flex: 1, fontSize: '0.75rem', padding: '6px', cursor: 'default'}}
              onClick={() => setQueueScope('mine')}
            >
              My Patients
            </button>
            <button
              className={`doc-toggle-btn ${queueScope === 'specialization' ? 'active' : ''}`}
              aria-pressed={queueScope === 'specialization'}
              type="button"
              style={{flex: 1, fontSize: '0.75rem', padding: '6px'}}
              onClick={() => setQueueScope('specialization')}
            >
              My Department
            </button>
          </div>
        )}
      </div>

      <div className="doc-list" style={{maxHeight: '400px', overflowY: 'auto'}}>
        {loadingAppointments ? (
          <div className="doc-empty">Loading queue…</div>
        ) : appointmentsError ? (
          <div className="doc-empty">{appointmentsError}</div>
        ) : (
          (() => {
            const filtered = appointments.filter(apt => {
              if (queueFilter === 'video' && !isVideoConsult(apt)) return false;
              const st = String(apt.status || '').trim().toLowerCase();
              if (st.includes('cancel') || st.includes('no-show') || st.includes('no show') || st.includes('completed') || st.includes('done')) {
                return false;
              }
              const isVideo = isVideoConsult(apt);
              const target = normalizeAssignee(doctorInboxName || doctorName);
              const aptDoctor = normalizeAssignee(apt.doctor || apt.preferredDoctor);
              const doctorUuid = currentDoctorUuid;
              const aptUuid = String(apt.doctorUuid || apt.doctor_uuid || '').trim();
              if (doctorUuid && aptUuid && aptUuid === doctorUuid) return true;

              // Department rows have already been authorized and scoped by the
              // backend using the signed doctor's stored clinical profile.
              if (!isERDoctor && queueScope === 'specialization') return true;

              // Special rule for Medicine/ER doctors: show triage walk-ins
              const reason = String(apt.reason || '').toLowerCase();
              if (isERDoctor && reason.includes('[triage]')) {
                return true;
              }

              return aptDoctor === target;
            }).sort((a, b) => {
              if (queueFilter === 'video') {
                const createdA = new Date(a.created_at || a.createdAt || 0).getTime() || 0;
                const createdB = new Date(b.created_at || b.createdAt || 0).getTime() || 0;
                if (createdA !== createdB) return createdB - createdA;
                return Number(b.id || 0) - Number(a.id || 0);
              }
              if (isERDoctor) {
                const lvA = a.triageLevel || a.triage_level || 99;
                const lvB = b.triageLevel || b.triage_level || 99;
                if (lvA !== lvB) return lvA - lvB;
              }

              const aSeq = Number(a.walkinTicketSeq ?? 0) || 0;
              const bSeq = Number(b.walkinTicketSeq ?? 0) || 0;
              if (aSeq && bSeq) return aSeq - bSeq;
              if (aSeq && !bSeq) return -1;
              if (!aSeq && bSeq) return 1;

              const aDate = new Date(a.appointment_date || a.appointmentDate || 0).getTime() || 0;
              const bDate = new Date(b.appointment_date || b.appointmentDate || 0).getTime() || 0;
              return aDate - bDate;
            });

            if (filtered.length === 0) {
              return <div className="doc-empty">No patients in queue.</div>;
            }

            const pageCount = Math.max(1, Math.ceil(filtered.length / queuePageSize));
            const currentPage = Math.min(queuePage, pageCount);
            const pageRows = filtered.slice((currentPage - 1) * queuePageSize, currentPage * queuePageSize);

            return <>
            {pageRows.map((apt) => (
              <div
                key={apt.id}
                className="doc-apt"
                onClick={() => {
                  const aptPatientId = String(apt.patientId || apt.patient_id || '').trim();
                  const aptEmail = String(apt.email || '').trim().toLowerCase();
                  const matched =
                    (aptPatientId ? patients.find((p) => String(p._id || p.id || '').trim() === aptPatientId) : null) ||
                    (aptEmail ? patients.find((p) => String(p.email || '').trim().toLowerCase() === aptEmail) : null) ||
                    null;
                  
                  // Merge info from appointment for completeness
                  const mergedPatient = {
                    ...(matched || {}),
                    _id: matched?._id || matched?.id || aptPatientId || apt.id,
                    firstName: matched?.firstName || matched?.first_name || apt.firstName || apt.first_name,
                    lastName: matched?.lastName || matched?.last_name || apt.lastName || apt.last_name,
                    email: matched?.email || apt.email,
                    contactNumber: matched?.contactNumber || matched?.contact_number || apt.phone || apt.contactNumber,
                    gender: matched?.gender || matched?.sex || apt.gender || apt.sex,
                    bloodType: matched?.bloodType || matched?.blood_type || apt.bloodType || apt.blood_type,
                    // Pass vitals from appointment as fallback
                    vitalsFallback: {
                      bp: apt.blood_pressure || apt.bp,
                      hr: apt.heart_rate || apt.hr,
                      rr: apt.respiratory_rate || apt.rr,
                      temp: apt.temperature || apt.temp,
                      spo2: apt.spo2
                    },
                    // Pass triage from appointment as fallback
                    triageFallback: {
                      triage_level: apt.triageLevel || apt.triage_level,
                      priority_label: apt.triageStatus || apt.triage_status
                    }
                  };

                  setSelectedPatient(mergedPatient);
                }}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '12px',
                  borderBottom: '1px solid #f1f5f9',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px'
                }}
              >
                <div style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center'}}>
                  <div style={{display: 'flex', alignItems: 'center', gap: 10}}>
                    <span style={{fontWeight: '700', fontSize: '0.95rem'}}>{apt.firstName} {apt.lastName}</span>
                    {apt.walkinTicket ? (
                      <span className="doc-badge" style={{ background: '#fff7ed', borderColor: '#fed7aa', color: '#9a3412', fontSize: '0.75rem', fontWeight: 900 }}>
                        {apt.walkinTicket}
                      </span>
                    ) : null}
                    {apt.patientWaitingAt ? (
                      <span className="doc-badge" style={{ background: '#dcfce7', borderColor: '#86efac', color: '#166534', fontSize: '0.7rem', fontWeight: 900 }}>
                        NOW
                      </span>
                    ) : null}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={statusClass(apt.status)} style={{fontSize: '0.7rem'}}>{apt.status}</span>
                    {isVideoConsult(apt) ? (
                      <span className="doc-badge" style={{ background: '#e0f2fe', borderColor: 'rgba(14,165,233,0.35)', color: '#0369a1', fontSize: '0.7rem' }}>
                        VIDEO
                      </span>
                    ) : null}
                    {(() => {
                      const video = isVideoConsult(apt);
                      if (!video) return null;
                      const target = normalizeAssignee(doctorInboxName || doctorName);
                      const aptDoctor = normalizeAssignee(apt.doctor || apt.preferredDoctor);
                      if (!target) return null;
                      const doctorUuid = currentDoctorUuid;
                      const aptUuid = String(apt.doctorUuid || apt.doctor_uuid || '').trim();
                      const isMine = (doctorUuid && aptUuid && aptUuid === doctorUuid) || aptDoctor === target;
                      const joinGate = getVideoJoinWindowState(apt);
                      const label = apt.meetingActive ? 'Join Call' : 'Start Call';
                      if (!isMine) {
                        if (queueScope !== 'specialization') return null;
                        const assignedTo = String(apt.doctor || apt.preferredDoctor || '').trim() || 'another doctor';
                        return (
                          <button
                            type="button"
                            className="doc-icon-btn"
                            title={`Assigned to ${assignedTo}`}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setToast({ type: 'error', message: `Assigned to ${assignedTo}. Switch to My Patients to start the call.` });
                            }}
                            style={{ padding: '6px 8px', display: 'inline-flex', alignItems: 'center', gap: 6, opacity: 0.75 }}
                          >
                            <Video size={16} />
                            <span style={{ fontSize: 12, fontWeight: 800 }}>Assigned</span>
                          </button>
                        );
                      }
                      return (
                        <button
                          type="button"
                          className="doc-icon-btn"
                          title={joinGate.allowed ? label : joinGate.reason}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (!joinGate.allowed) {
                              setToast({ type: 'error', message: joinGate.reason || 'Join not allowed yet.' });
                              return;
                            }
                            startVideoCall(apt);
                          }}
                          disabled={videoStartingId === String(apt.id)}
                          style={{ padding: '6px 8px', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                        >
                          <Video size={16} />
                          <span style={{ fontSize: 12, fontWeight: 800 }}>{videoStartingId === String(apt.id) ? 'Starting...' : label}</span>
                        </button>
                      );
                    })()}
                    {(() => {
                      const target = normalizeAssignee(doctorInboxName || doctorName);
                      const assignedName = normalizeAssignee(apt.doctor || apt.preferredDoctor);
                      const assignedUuid = String(apt.doctorUuid || apt.doctor_uuid || '').trim();
                      const isMine = Boolean(
                        (currentDoctorUuid && assignedUuid && currentDoctorUuid === assignedUuid) ||
                        (target && assignedName && target === assignedName)
                      );
                      if (!isMine) return null;
                      const completing = completingAppointmentId === String(apt.id);
                      return (
                        <button
                          type="button"
                          className="doc-icon-btn"
                          title="Finish this consultation and notify the patient"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            completePatientAppointment(apt);
                          }}
                          disabled={completing}
                          style={{ padding: '6px 8px', display: 'inline-flex', alignItems: 'center', gap: 6, color: '#15803d' }}
                        >
                          <CheckCircle2 size={16} />
                          <span style={{ fontSize: 12, fontWeight: 800 }}>{completing ? 'Finishing…' : 'Done Patient'}</span>
                        </button>
                      );
                    })()}
                  </div>
                </div>
                <div style={{fontSize: '0.8rem', color: '#64748b', display: 'flex', justifyContent: 'space-between'}}>
                  <span>{apt.reason}</span>
                  <span>
                    {(() => {
                      const dRaw = apt.appointmentDate || apt.appointment_date || null;
                      const d = dRaw ? new Date(dRaw) : null;
                      const dateLabel = d && !Number.isNaN(d.getTime())
                        ? d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' })
                        : '—';
                      const timeLabel = String(apt.appointmentTime || apt.appointment_time || '').trim() || '—';
                      return `${dateLabel} • ${timeLabel}`;
                    })()}
                  </span>
                </div>
              </div>
            ))}
            {pageCount > 1 ? (
              <div className="doc-pagination" aria-label="Waiting room pagination">
                <button type="button" className="doc-pagination-btn" aria-label="Previous page" onClick={() => setQueuePage((page) => Math.max(1, page - 1))} disabled={currentPage === 1}>
                  <ChevronLeft size={17} />
                </button>
                <span className="doc-pagination-info">Page {currentPage} of {pageCount}</span>
                <button type="button" className="doc-pagination-btn" aria-label="Next page" onClick={() => setQueuePage((page) => Math.min(pageCount, page + 1))} disabled={currentPage === pageCount}>
                  <ChevronRight size={17} />
                </button>
              </div>
            ) : null}
            </>;
          })()
        )}
      </div>
    </div>
  );

  const patientCard = (
    <div className="doc-card">
      <div className="doc-card-header">
        <div className="doc-card-title">
          <User size={18} />
          {isERDoctor && selectedPatient ? 'Active Case Info' : 'Patient Selector'}
        </div>
        <div className="doc-search-wrap">
          <Search size={16} className="doc-search-icon" />
          <input
            className="doc-search"
            aria-label="Search patients"
            placeholder="Search patient..."
            value={patientQuery}
            onChange={(e) => setPatientQuery(e.target.value)}
          />
          <button
            type="button"
            className="doc-icon-btn"
            onClick={async () => {
              const ok = await fetchPatients();
              setToast(ok ? { type: 'success', message: 'Patients refreshed.' } : { type: 'error', message: 'Unable to load patients.' });
            }}
            aria-label="Refresh patient list"
            title="Refresh patients"
          >
            <RotateCw size={16} />
          </button>
          {loadingPatients && <div className="doc-muted" style={{ marginLeft: 8 }}>Loading…</div>}
          {!loadingPatients && patientsError ? <div className="doc-muted" style={{ marginLeft: 8 }}>{patientsError}</div> : null}
          {filteredPatientResults.length > 0 && (
            <div className="doc-search-results">
              {filteredPatientResults.map((p) => (
                <button
                  key={p._id}
                  type="button"
                  className="doc-search-item"
                  onClick={() => {
                    setSelectedPatient(p);
                    setPatientQuery('');
                  }}
                >
                  <div className="doc-search-name">{p.firstName} {p.lastName}</div>
                  <div className="doc-search-sub">{p.email}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {!selectedPatient ? (
        <div className="doc-empty">Search a patient to view details.</div>
      ) : (
        <div className="doc-patient">
          <div className="doc-patient-header">
            <div className="doc-patient-name">
              {`${selectedPatient.firstName} ${selectedPatient.lastName}`}
            </div>
            {(erTriage || selectedPatient?.triageFallback?.triage_level) && (
              <div className={`doc-badge triage-level-${erTriage?.triage_level || selectedPatient?.triageFallback?.triage_level}`} style={{ 
                background: (erTriage?.triage_level || selectedPatient?.triageFallback?.triage_level) === 1 ? '#fee2e2' : (erTriage?.triage_level || selectedPatient?.triageFallback?.triage_level) === 2 ? '#ffedd5' : '#f0f9ff',
                color: (erTriage?.triage_level || selectedPatient?.triageFallback?.triage_level) === 1 ? '#991b1b' : (erTriage?.triage_level || selectedPatient?.triageFallback?.triage_level) === 2 ? '#9a3412' : '#075985',
                fontWeight: 800,
                border: '1px solid currentColor',
                fontSize: '0.75rem',
                padding: '4px 8px'
              }}>
                LEVEL {erTriage?.triage_level || selectedPatient?.triageFallback?.triage_level}: {erTriage?.priority_label || selectedPatient?.triageFallback?.priority_label || 'Assessed'}
              </div>
            )}
          </div>

          <div className="doc-vitals-display" style={{ 
            display: 'grid', 
            gridTemplateColumns: 'repeat(auto-fit, minmax(80px, 1fr))', 
            gap: '8px', 
            marginBottom: '16px',
            padding: '12px',
            background: '#f8fafc',
            borderRadius: '12px',
            border: '1px solid #e2e8f0'
          }}>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>BP</div>
              <div style={{ fontWeight: 800, color: '#0f172a' }}>{formatVital(activeVitals.bp)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>HR</div>
              <div style={{ fontWeight: 800, color: hasVital(activeVitals.hr) && (Number(activeVitals.hr) > 100 || Number(activeVitals.hr) < 60) ? '#b91c1c' : '#0f172a' }}>{formatVital(activeVitals.hr)}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Temp</div>
              <div style={{ fontWeight: 800, color: hasVital(activeVitals.temp) && (Number(activeVitals.temp) > 37.8 || Number(activeVitals.temp) < 35.5) ? '#b91c1c' : '#0f172a' }}>{formatVital(activeVitals.temp, '°C')}</div>
            </div>
            <div style={{ textAlign: 'center' }}>
              <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>SpO2</div>
              <div style={{ fontWeight: 800, color: hasVital(activeVitals.spo2) && Number(activeVitals.spo2) < 95 ? '#b91c1c' : '#0f172a' }}>{formatVital(activeVitals.spo2, '%')}</div>
            </div>
            {hasVital(activeVitals.rr) && (
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: '0.65rem', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>RR</div>
                <div style={{ fontWeight: 800, color: '#0f172a' }}>{formatVital(activeVitals.rr)}</div>
              </div>
            )}
          </div>

          <div className="doc-patient-grid">
            <div className="doc-pill"><span className="doc-pill-k">Email</span><span className="doc-pill-v">{activePatientMeta.email || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Contact</span><span className="doc-pill-v">{activePatientMeta.contact || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Gender</span><span className="doc-pill-v">{activePatientMeta.gender || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Allergies</span><span className="doc-pill-v">{activePatientMeta.allergies || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Blood Type</span><span className="doc-pill-v">{activePatientDetails.blood_type || activePatientDetails.bloodType || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Diagnosis</span><span className="doc-pill-v">{activePatientDetails.diagnosis || recordProfile?.summary?.diagnosis || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Ward</span><span className="doc-pill-v">{activePatientDetails.ward_number || activePatientDetails.wardNumber || '—'}</span></div>
            <div className="doc-pill"><span className="doc-pill-k">Admission</span><span className="doc-pill-v">{activePatientDetails.admission_status || activePatientDetails.admissionStatus || '—'}</span></div>
          </div>

          <div className="doc-history">
            <div className="doc-history-title">Latest Summary</div>
            <div className="doc-history-item">
              <div className="doc-history-top">
                <span className="doc-history-doctor">Last Note</span>
                <span className="doc-muted">
                  {notes && notes[0] ? new Date(notes[0].created_at || notes[0].createdAt || Date.now()).toLocaleString() : '—'}
                </span>
              </div>
              <div className="doc-history-sub">{notes && notes[0] ? (notes[0].assessment || notes[0].subjective || '—') : 'No notes yet.'}</div>
            </div>
            <div className="doc-history-item">
              <div className="doc-history-top">
                <span className="doc-history-doctor">Last Prescription</span>
                <span className="doc-muted">
                  {prescriptions && prescriptions[0] ? new Date(prescriptions[0].created_at || prescriptions[0].createdAt || Date.now()).toLocaleString() : '—'}
                </span>
              </div>
              <div className="doc-history-sub">
                {prescriptions && prescriptions[0]
                  ? (prescriptions[0].diagnosis || (Array.isArray(prescriptions[0].items) && prescriptions[0].items[0]?.medication) || 'Prescription')
                  : 'No prescriptions yet.'}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  const labsCard = (
    <div className="doc-card">
      <div className="doc-card-header">
        <div className="doc-card-title">
          <FileText size={18} />
          Lab & Imaging
        </div>
      </div>
      {!selectedPatient ? (
        <div className="doc-empty">Select a patient to view lab or imaging results.</div>
      ) : (
        <div className="doc-form">
          <div className="doc-muted">
            Results are uploaded by the assigned clinical department. Doctors can review, interpret, sign, and release them here.
          </div>

          <div className="doc-history">
            <div className="doc-history-title" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
              <span>Recent Results</span>
              <button
                className="doc-btn"
                type="button"
                onClick={() => saveStaffPrefs({ labsLastSeenAt: new Date().toISOString() })}
                disabled={loadingStaffSettings}
                title="Mark results as seen"
              >
                <Check size={16} />
                Mark Seen
              </button>
            </div>
            {labResultsError ? (
              <div className="doc-muted">{labResultsError}</div>
            ) : labResults.length === 0 ? (
              <div className="doc-muted">No lab/imaging results yet.</div>
            ) : (
              labResults.slice(0, 10).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`doc-history-item ${String(r.id) === String(selectedLabResultId) ? 'active' : ''}`}
                  onClick={() => openLabInterpretation(r.id)}
                  style={{ width: '100%', textAlign: 'left' }}
                >
                  <div className="doc-history-top">
                    <span className="doc-history-doctor">
                      {r.type || 'Result'}
                      {(() => {
                        const createdAt = new Date(r.created_at || r.createdAt || Date.now());
                        const isNew = labsLastSeenAt ? createdAt.getTime() > labsLastSeenAt.getTime() : false;
                        return isNew ? <span className="doc-badge doc-badge-new">New</span> : null;
                      })()}
                    </span>
                    <span className="doc-muted">{new Date(r.created_at || Date.now()).toLocaleDateString()}</span>
                  </div>
                  <div className="doc-history-sub">
                    <MedicalFileLink href={r.url} target="_blank" rel="noreferrer" style={{ color: '#2563eb', fontWeight: 800 }}>
                      {r.title}
                    </MedicalFileLink>
                  </div>
                </button>
              ))
            )}
          </div>

          {selectedLabResultId && (
            <div className="doc-lab-interpret">
              <div className="doc-lab-interpret-head">
                <div style={{ fontWeight: 900 }}>Interpretation</div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button className="doc-btn" type="button" onClick={() => setSelectedLabResultId(null)}>
                    <X size={16} />
                    Close
                  </button>
                  <button className="doc-primary" type="button" onClick={saveLabInterpretationNote} disabled={savingLabInterpretation || loadingLabInterpretation || !String(labInterpretation.note || '').trim()}>
                    Sign &amp; Release
                  </button>
                </div>
              </div>
              {loadingLabInterpretation ? (
                <div className="doc-muted">Loading…</div>
              ) : (
                <>
                  <textarea
                    className="doc-textarea"
                    aria-label="Lab result interpretation notes"
                    placeholder="Add your interpretation notes here…"
                    value={labInterpretation.note}
                    onChange={(e) => setLabInterpretation((v) => ({ ...v, note: e.target.value }))}
                  />
                  {labInterpretation.updatedAt ? (
                    <div className="doc-muted" style={{ fontWeight: 800 }}>
                      Last saved: {new Date(labInterpretation.updatedAt).toLocaleString()}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  const certificatesCard = (
    <div className="doc-card">
      <div className="doc-card-header">
        <div className="doc-card-title">
          <ClipboardCheck size={18} />
          Medical Certificate
        </div>
      </div>
      {!selectedPatient ? (
        <div className="doc-empty">Select a patient to generate a medical certificate.</div>
      ) : (
        <div className="doc-form doc-certificate-form">
          <label className="doc-form-group">
            <span>Purpose <span aria-hidden="true" style={{ color: '#dc2626' }}>*</span></span>
            <input className="doc-input" required placeholder="e.g. Fit-to-work documentation" maxLength={200} value={certForm.purpose} onChange={(e) => setCertForm((v) => ({ ...v, purpose: e.target.value }))} />
          </label>
          <label className="doc-form-group">
            <span>Diagnosis / Findings <span className="doc-muted">(optional)</span></span>
            <textarea className="doc-textarea" placeholder="Clinical diagnosis or findings" maxLength={2000} value={certForm.diagnosis} onChange={(e) => setCertForm((v) => ({ ...v, diagnosis: e.target.value }))} />
          </label>
          <label className="doc-form-group">
            <span>Recommendations <span className="doc-muted">(optional)</span></span>
            <textarea className="doc-textarea" placeholder="Rest period, restrictions, or follow-up instructions" maxLength={2000} value={certForm.recommendations} onChange={(e) => setCertForm((v) => ({ ...v, recommendations: e.target.value }))} />
          </label>
          <label className="doc-form-group">
            <span>Valid Until <span className="doc-muted">(optional)</span></span>
            <input className="doc-input" type="date" min={new Date(Date.now() + (8 * 60 * 60 * 1000)).toISOString().slice(0, 10)} value={certForm.validUntil} onChange={(e) => setCertForm((v) => ({ ...v, validUntil: e.target.value }))} />
          </label>
          <button className="doc-primary" type="button" onClick={saveCertificate} disabled={savingCert}>
            Create Certificate
          </button>

          <div className="doc-history">
            <div className="doc-history-title">Recent Certificates</div>
            {certificatesError ? (
              <div className="doc-muted">{certificatesError}</div>
            ) : certificates.length === 0 ? (
              <div className="doc-muted">No certificates yet.</div>
            ) : (
              certificates.slice(0, 10).map((c) => (
                <div key={c.id} className="doc-history-item rx-item">
                  <div className="doc-history-top">
                    <span className="doc-history-doctor">{c.doctorName || doctorName}</span>
                    <div className="rx-actions">
                      <button className="doc-btn" type="button" onClick={() => printCertificate(c)}>
                        <Printer size={16} />
                        Print
                      </button>
                    </div>
                  </div>
                  <div className="doc-history-sub">{c.purpose}</div>
                  <div className="doc-muted">
                    Issued {new Date(c.created_at || c.createdAt || Date.now()).toLocaleDateString()}
                    {c.valid_until ? ` • Valid until ${new Date(c.valid_until).toLocaleDateString()}` : ''}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );

  const doctorProfileView = (
    <div className="admin-profile-container" style={{ paddingBottom: 60 }}>
      <div className="admin-profile-header-card">
        <div className="profile-image-section">
          <div className="large-avatar-circle">
            {profilePreview || profileForm.profilePicture ? (
              <img src={profilePreview || profileForm.profilePicture} alt="Profile" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <User size={64} color="#cbd5e1" />
            )}
          </div>
            <input
              aria-label="Choose profile photo"
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={handleImageChange}
            id="doctor-avatar-file-input"
          />
          <button
            type="button"
            className="btn-neutral-sm shadow-btn"
            onClick={() => { const d = document.getElementById('doctor-avatar-file-input'); if (d) d.click(); }}
          >
            Update Avatar
          </button>
        </div>
        <div className="profile-info-section">
          <h1>Dr. {`${String(profileForm.firstName || '').trim()} ${String(profileForm.lastName || '').trim()}`.trim() || 'Doctor Profile'}</h1>
          <p className="admin-role-badge">{profileForm.department || profileForm.specialization || 'Physician'}</p>
        </div>
      </div>

      <form className="admin-profile-form" onSubmit={(e) => { e.preventDefault(); saveProfile(); }} style={{ display: 'block' }} noValidate>
        <div className="profile-form-grid">
          <div className="profile-column">
            <div className="profile-card">
              <h3 className="column-title">
                <User size={20} color="#475569" />
                Personal Information
              </h3>

              <div className="profile-input-group">
                <label>First Name</label>
                <div className="input-wrapper-relative">
                  <User size={18} className="absolute-icon-left text-slate-400" />
                  <input
                    aria-label="First name"
                    type="text"
                    value={profileForm.firstName}
                    onChange={(e) => setProfileForm((v) => ({ ...v, firstName: e.target.value }))}
                    onInput={() => { if (profileErrors.firstName) setProfileErrors((p) => ({ ...p, firstName: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.firstName ? 'input-error-border' : ''}`}
                    placeholder="e.g. Juan"
                  />
                </div>
                {profileErrors.firstName && <p className="field-notice-error">{profileErrors.firstName}</p>}
              </div>

              <div className="profile-input-group">
                <label>Middle Name</label>
                <div className="input-wrapper-relative">
                  <User size={18} className="absolute-icon-left text-slate-400" />
                  <input
                    aria-label="Middle name"
                    type="text"
                    value={profileForm.middleName}
                    onChange={(e) => setProfileForm((v) => ({ ...v, middleName: e.target.value }))}
                    onInput={() => { if (profileErrors.middleName) setProfileErrors((p) => ({ ...p, middleName: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.middleName ? 'input-error-border' : ''}`}
                    placeholder="e.g. Dela Cruz"
                  />
                </div>
                {profileErrors.middleName && <p className="field-notice-error">{profileErrors.middleName}</p>}
              </div>

              <div className="profile-input-group">
                <label>Last Name</label>
                <div className="input-wrapper-relative">
                  <User size={18} className="absolute-icon-left text-slate-400" />
                  <input
                    aria-label="Last name"
                    type="text"
                    value={profileForm.lastName}
                    onChange={(e) => setProfileForm((v) => ({ ...v, lastName: e.target.value }))}
                    onInput={() => { if (profileErrors.lastName) setProfileErrors((p) => ({ ...p, lastName: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.lastName ? 'input-error-border' : ''}`}
                    placeholder="e.g. Reyes"
                  />
                </div>
                {profileErrors.lastName && <p className="field-notice-error">{profileErrors.lastName}</p>}
              </div>
              
              <div className="profile-input-group">
                <label>Email Address</label>
                <div className="input-wrapper-relative">
                  <Mail size={18} className="absolute-icon-left text-slate-400" />
                  <input 
                    aria-label="Email address"
                    type="email" 
                    value={profileForm.email}
                    onChange={(e) => setProfileForm((v) => ({ ...v, email: e.target.value }))}
                    onInput={() => { if (profileErrors.email) setProfileErrors((p) => ({ ...p, email: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.email ? 'input-error-border' : ''}`}
                    placeholder="doctor@hospital.com"
                  />
                </div>
                {profileErrors.email && <p className="field-notice-error">{profileErrors.email}</p>}
              </div>

              <div className="profile-input-group">
                <label>Department / Specialization</label>
                <div className="input-wrapper-relative">
                  <Briefcase size={18} className="absolute-icon-left text-slate-400" />
                  <input 
                    aria-label="Department or specialization"
                    type="text" 
                    value={profileForm.department || profileForm.specialization || ''}
                    onChange={(e) => setProfileForm((v) => ({ ...v, department: e.target.value, specialization: e.target.value }))}
                    onInput={() => { if (profileErrors.department) setProfileErrors((p) => ({ ...p, department: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.department ? 'input-error-border' : ''}`}
                    placeholder="e.g. Pediatrics, Internal Medicine, ER"
                  />
                </div>
                {profileErrors.department && <p className="field-notice-error">{profileErrors.department}</p>}
              </div>

              <div className="profile-input-group">
                <label>Phone Number</label>
                <div className="input-wrapper-relative">
                  <Phone size={18} className="absolute-icon-left text-slate-400" />
                  <input 
                    aria-label="Phone number"
                    type="tel" 
                    value={profileForm.phone || profileForm.contactNumber || ''}
                    onChange={(e) => setProfileForm((v) => ({ ...v, phone: e.target.value, contactNumber: e.target.value }))}
                    onInput={() => { if (profileErrors.phone) setProfileErrors((p) => ({ ...p, phone: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.phone ? 'input-error-border' : ''}`}
                    placeholder="+63 900 000 0000"
                  />
                </div>
                {profileErrors.phone && <p className="field-notice-error">{profileErrors.phone}</p>}
              </div>
            </div>
          </div>

          <div className="profile-column">
            <div className="profile-card">
              <h3 className="column-title">
                <Shield size={20} color="#475569" />
                Security & Password
              </h3>
              
              <div className="profile-input-group">
                <label>Current Password</label>
                <div className="input-wrapper-relative">
                  <Key size={18} className="absolute-icon-left text-slate-400" />
                  <input 
                    aria-label="Current password"
                    type={showDoctorCurrentPassword ? "text" : "password"}
                    value={profileForm.currentPassword}
                    onChange={(e) => setProfileForm((v) => ({ ...v, currentPassword: e.target.value }))}
                    onInput={() => { if (profileErrors.currentPassword) setProfileErrors((p) => ({ ...p, currentPassword: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.currentPassword ? 'input-error-border' : ''}`}
                    placeholder="Enter current password to save changes"
                  />
                  <button 
                    type="button"
                    className="toggle-password-btn"
                    aria-label={showDoctorCurrentPassword ? 'Hide current password' : 'Show current password'}
                    onClick={() => setShowDoctorCurrentPassword(!showDoctorCurrentPassword)}
                  >
                    {showDoctorCurrentPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                  </button>
                </div>
                {profileErrors.currentPassword && <p className="field-notice-error">{profileErrors.currentPassword}</p>}
              </div>

              <div className="profile-input-group">
                <label>New Password</label>
                <div className="input-wrapper-relative">
                  <Key size={18} className="absolute-icon-left text-slate-400" />
                  <input 
                    aria-label="New password"
                    type={showDoctorNewPassword ? "text" : "password"}
                    value={profileForm.newPassword}
                    onChange={(e) => setProfileForm((v) => ({ ...v, newPassword: e.target.value }))}
                    onInput={() => { if (profileErrors.newPassword) setProfileErrors((p) => ({ ...p, newPassword: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.newPassword ? 'input-error-border' : ''}`}
                    placeholder="Leave blank to keep current"
                  />
                  <button 
                    type="button"
                    className="toggle-password-btn"
                    aria-label={showDoctorNewPassword ? 'Hide new password' : 'Show new password'}
                    onClick={() => setShowDoctorNewPassword(!showDoctorNewPassword)}
                  >
                    {showDoctorNewPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                  </button>
                </div>
                
                <div className="password-checklist">
                  <div className={`checklist-item ${doctorPasswordCriteria.length ? 'valid' : ''}`}>
                    {doctorPasswordCriteria.length ? <Check size={14} /> : <X size={14} />}
                    <span>At least 11 characters</span>
                  </div>
                  <div className={`checklist-item ${doctorPasswordCriteria.hasSpecial ? 'valid' : ''}`}>
                    {doctorPasswordCriteria.hasSpecial ? <Check size={14} /> : <X size={14} />}
                    <span>Contains special characters</span>
                  </div>
                  <div className={`checklist-item ${doctorPasswordCriteria.hasNumber ? 'valid' : ''}`}>
                    {doctorPasswordCriteria.hasNumber ? <Check size={14} /> : <X size={14} />}
                    <span>Contains numbers</span>
                  </div>
                </div>
                {profileErrors.newPassword && <p className="field-notice-error">{profileErrors.newPassword}</p>}
              </div>

              <div className="profile-input-group">
                <label>Confirm New Password</label>
                <div className="input-wrapper-relative">
                  <Key size={18} className="absolute-icon-left text-slate-400" />
                  <input 
                    aria-label="Confirm new password"
                    type={showDoctorConfirmPassword ? "text" : "password"}
                    value={profileForm.confirmPassword}
                    onChange={(e) => setProfileForm((v) => ({ ...v, confirmPassword: e.target.value }))}
                    onInput={() => { if (profileErrors.confirmPassword) setProfileErrors((p) => ({ ...p, confirmPassword: null })); }}
                    className={`profile-input input-with-icon-padding ${profileErrors.confirmPassword ? 'input-error-border' : ''}`}
                    placeholder="Confirm new password"
                  />
                  <button 
                    type="button"
                    className="toggle-password-btn"
                    aria-label={showDoctorConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}
                    onClick={() => setShowDoctorConfirmPassword(!showDoctorConfirmPassword)}
                  >
                    {showDoctorConfirmPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                  </button>
                </div>
                {profileForm.confirmPassword && (
                  <p className={`match-indicator ${profileForm.newPassword === profileForm.confirmPassword ? 'match-success' : 'match-error'}`}>
                    {profileForm.newPassword === profileForm.confirmPassword ? 'Passwords match' : 'Passwords do not match'}
                  </p>
                )}
                {profileErrors.confirmPassword && <p className="field-notice-error">{profileErrors.confirmPassword}</p>}
              </div>
            </div>
          </div>
        </div>

        <div className="form-actions-row">
          {doctorProfileFormNotice && (
            <p className="form-notice-error form-notice-error-text">{doctorProfileFormNotice}</p>
          )}
          <button type="submit" className="btn-neutral-large flex-center-gap-8" disabled={savingProfile}>
            <Save size={18} />
            {savingProfile ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );

  const patientRecordsView = (
    <div className="doc-records-module">
      <div className="doc-module-header">
        <div className="doc-module-title">
          <FileText size={24} />
          <h2>Patient Records</h2>
        </div>
        <div className="doc-module-actions">
          <div className="doc-search-wrap">
            <Search size={18} className="doc-search-icon" />
            <input 
              aria-label="Search patient records by name or email"
              className="doc-search"
              placeholder="Search name or email..." 
              value={recordQuery}
              onChange={(e) => {
                setRecordQuery(e.target.value);
                setRecordSkip(0);
              }}
            />
          </div>
          {!isERDoctor && (
            <div className="doc-scope-chips">
              <button 
                type="button"
                className={`doc-chip ${recordScope === 'mine' ? 'active' : ''}`}
                aria-pressed={recordScope === 'mine'}
                onClick={() => { setRecordScope('mine'); setRecordSkip(0); }}
              >
                My Patients
              </button>
              <button
                type="button"
                className={`doc-chip ${recordScope === 'specialization' ? 'active' : ''}`}
                aria-pressed={recordScope === 'specialization'}
                onClick={() => { setRecordScope('specialization'); setRecordSkip(0); }}
              >
                My Department
              </button>
              {(userRole === 'admin' || isERDoctor) && (
                <button 
                  type="button"
                  className={`doc-chip ${recordScope === 'all' ? 'active' : ''}`}
                aria-pressed={recordScope === 'all'}
                  onClick={() => { setRecordScope('all'); setRecordSkip(0); }}
                >
                  All Patients
                </button>
              )}
            </div>
          )}
          <div className="patient-pagination" style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }} aria-label="Patient record pages">
              <button 
                type="button"
                className="patient-page-btn"
                disabled={recordSkip === 0}
                onClick={() => setRecordSkip(Math.max(0, recordSkip - recordTake))}
                aria-label="Previous page"
              >
                <ChevronLeft size={18} />
              </button>
              <span className="doc-muted" aria-live="polite" style={{ minWidth: 92, textAlign: 'center', fontWeight: 700 }}>
                Page {recordsTotal === 0 ? 0 : Math.floor(recordSkip / recordTake) + 1} of {Math.ceil(recordsTotal / recordTake)}
              </span>
              <button 
                type="button"
                className="patient-page-btn"
                disabled={recordSkip + recordTake >= recordsTotal}
                onClick={() => setRecordSkip(recordSkip + recordTake)}
                aria-label="Next page"
              >
                <ChevronRight size={18} />
              </button>
          </div>
        </div>
      </div>

      <div className="doc-module-content">
        <div className="doc-table-container">
          <table className="doc-data-table">
            <thead>
              <tr>
                <th>Patient Name</th>
                <th>Patient ID</th>
                <th>Gender</th>
                <th>Blood Type</th>
                <th>Last Visit</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {loadingRecords ? (
                <tr>
                  <td colSpan="6" className="doc-table-loading">Loading patients...</td>
                </tr>
              ) : recordList.length === 0 ? (
                <tr>
                  <td colSpan="6" className="doc-table-empty">No patients found.</td>
                </tr>
              ) : (
                recordList.map((row, idx) => {
                  const p = row.patient;
                  if (!p) return null;
                  return (
                    <tr key={p.id || idx} className={selectedRecord?.patient?.id === p.id ? 'active' : ''}>
                      <td>
                        <div className="doc-patient-cell">
                          <div className="doc-avatar-sm">
                            {(p.firstName || p.first_name || 'U')[0]}{(p.lastName || p.last_name || 'P')[0]}
                          </div>
                          <div className="doc-patient-info">
                            <div className="doc-name">{p.firstName || p.first_name} {p.lastName || p.last_name}</div>
                            <div className="doc-email">{p.email}</div>
                          </div>
                        </div>
                      </td>
                      <td><span className="doc-id-badge">{String(p.id || '').slice(0, 8)}</span></td>
                      <td>{p.gender || p.sex || '—'}</td>
                      <td>{p.bloodType || p.blood_type || '—'}</td>
                      <td>{row.lastVisitAt ? new Date(row.lastVisitAt).toLocaleDateString() : '—'}</td>
                      <td>
                        <button
                          type="button"
                          className="doc-table-btn"
                          onClick={() => {
                            setSelectedPatient({ ...p, _id: p.id });
                            setActiveNav('dashboard');
                          }}
                        >
                          View Details
                        </button>
                        <button
                          type="button"
                          className="doc-table-btn"
                          style={{ marginLeft: 10 }}
                          onClick={() => {
                            setCentralRecordPatientId(String(p.id));
                            setCentralRecordPatientLabel(`${p.first_name || p.firstName || ''} ${p.last_name || p.lastName || ''}`.trim() || 'Patient');
                            setCentralRecordOpen(true);
                          }}
                        >
                          View Record
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedRecord && (
        <div className="doc-record-detail-overlay" onClick={() => setSelectedRecord(null)}>
          <div className="doc-record-detail-content" onClick={e => e.stopPropagation()}>
            <div className="doc-detail-header">
              <div className="doc-detail-user">
                <div className="doc-avatar-lg">
                  {selectedRecord.patient.first_name[0]}{selectedRecord.patient.last_name[0]}
                </div>
                <div>
                  <h2>{selectedRecord.patient.first_name} {selectedRecord.patient.last_name}</h2>
                  <div className="doc-detail-meta">
                    <span>ID: {selectedRecord.patient.id}</span>
                    <span>{selectedRecord.patient.email}</span>
                  </div>
                </div>
              </div>
              <button type="button" className="doc-close-btn" aria-label="Close patient record" onClick={() => setSelectedRecord(null)}>
                <X size={24} />
              </button>
            </div>

            <div className="doc-detail-tabs">
              <button type="button" className={recordTab === 'overview' ? 'active' : ''} onClick={() => setRecordTab('overview')}>Overview</button>
              <button type="button" className={recordTab === 'history' ? 'active' : ''} onClick={() => setRecordTab('history')}>Timeline</button>
              <button type="button" className={recordTab === 'notes' ? 'active' : ''} onClick={() => setRecordTab('notes')}>SOAP Notes</button>
              <button type="button" className={recordTab === 'prescriptions' ? 'active' : ''} onClick={() => setRecordTab('prescriptions')}>Prescriptions</button>
              <button type="button" className={recordTab === 'labs' ? 'active' : ''} onClick={() => setRecordTab('labs')}>Lab/Imaging</button>
            </div>

            <div className="doc-detail-body">
              {loadingProfile ? (
                <div className="doc-loading">Loading details...</div>
              ) : recordProfile ? (
                <>
                  {recordTab === 'overview' && (
                    <div className="doc-overview-grid">
                      <div className="doc-info-card">
                        <h3>Personal Details</h3>
                        <div className="info-row"><span>Phone:</span> {selectedRecord.patient.contact_number}</div>
                        <div className="info-row"><span>DOB:</span> {new Date(selectedRecord.patient.date_of_birth).toLocaleDateString()}</div>
                        <div className="info-row"><span>Gender:</span> {selectedRecord.patient.gender}</div>
                        <div className="info-row"><span>Allergies:</span> {selectedRecord.patient.allergies || 'None'}</div>
                      </div>
                      <div className="doc-info-card">
                        <h3>Medical Summary</h3>
                        <div className="info-row"><span>Diagnosis:</span> {recordProfile.summary.diagnosis || 'None recorded'}</div>
                        <div className="doc-tag-cloud">
                          {recordProfile.summary.extractedKeywords.map((k, i) => (
                            <span key={i} className="doc-tag">{k}</span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {recordTab === 'history' && recordHistory && (
                    <div className="doc-timeline-v2">
                      {[
                        ...recordHistory.notes.map(n => ({ ...n, type: 'note', date: n.created_at })),
                        ...recordHistory.prescriptions.map(p => ({ ...p, type: 'prescription', date: p.created_at })),
                        ...recordHistory.labResults.map(l => ({ ...l, type: 'lab', date: l.created_at })),
                        ...recordHistory.certificates.map(c => ({ ...c, type: 'cert', date: c.created_at })),
                        ...recordHistory.appointments.map(a => ({ ...a, type: 'appointment', date: a.appointmentDate }))
                      ].sort((a, b) => new Date(b.date) - new Date(a.date)).map((item, idx) => (
                        <div key={idx} className={`timeline-entry ${item.type}`}>
                          <div className="entry-dot"></div>
                          <div className="entry-content">
                            <div className="entry-header">
                              <span className="entry-type">{item.type}</span>
                              <span className="entry-date">{new Date(item.date).toLocaleDateString()}</span>
                            </div>
                            <div className="entry-text">
                              {item.type === 'note' && `Consultation by Dr. ${item.doctorName}`}
                              {item.type === 'prescription' && `Prescription issued for ${item.diagnosis || 'patient'}`}
                              {item.type === 'lab' && `Lab result: ${item.title}`}
                              {item.type === 'cert' && `Medical certificate for ${item.purpose}`}
                              {item.type === 'appointment' && `Appointment: ${item.reason}`}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {recordTab === 'notes' && (
                    <div className="doc-list-v2">
                      {recordHistory?.notes.map(n => (
                        <div key={n.id} className="list-entry">
                          <div className="entry-head">
                            <strong>Dr. {n.doctorName}</strong>
                            <span>{new Date(n.created_at).toLocaleString()}</span>
                          </div>
                          <div className="entry-body">
                            <p><strong>Assessment:</strong> {n.assessment}</p>
                            <div className="entry-vitals">
                              {n.vitals?.bp && <span>BP: {n.vitals.bp}</span>}
                              {n.vitals?.hr && <span>HR: {n.vitals.hr}</span>}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {recordTab === 'prescriptions' && (
                    <div className="doc-list-v2">
                      {recordHistory?.prescriptions.map(p => (
                        <div key={p.id} className="list-entry">
                          <div className="entry-head">
                            <strong>Dr. {p.doctorName}</strong>
                            <span>{new Date(p.created_at).toLocaleString()}</span>
                          </div>
                          <div className="entry-body">
                            <p><strong>Diagnosis:</strong> {p.diagnosis || 'N/A'}</p>
                            <div className="entry-rx-list">
                              {p.items?.map((it, i) => (
                                <div key={i} className="rx-item-v2">{it.medication} - {it.dosage} ({it.frequency})</div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {recordTab === 'labs' && (
                    <div className="doc-list-v2">
                      {recordHistory?.labResults.map(l => (
                        <div key={l.id} className="list-entry">
                          <div className="entry-head">
                            <strong>{l.type}</strong>
                            <span>{new Date(l.created_at).toLocaleString()}</span>
                          </div>
                          <div className="entry-body">
                            <MedicalFileLink href={l.url} target="_blank" rel="noreferrer" className="doc-link-btn">View Result: {l.title}</MedicalFileLink>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="doctor-shell" style={{ paddingTop: backendHealth.checked && !backendHealth.ok ? 44 : 0 }}>
      {backendHealth.checked && !backendHealth.ok ? (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            zIndex: 9999,
            background: '#fee2e2',
            color: '#991b1b',
            padding: '10px 12px',
            fontWeight: 800,
            borderBottom: '1px solid #fecaca'
          }}
        >
          Backend offline: {backendHealth.error}
        </div>
      ) : null}
      <aside className={`doc-sidebar ${isCollapsed ? 'collapsed' : ''}`} onClick={(event) => { if (window.innerWidth <= 1024 && event.target.closest('.doc-nav-item')) setIsCollapsed(true); }}>
        <div className="doc-sidebar-head">
          <div className="doc-brand">
            <img className="doc-brand-logo" src="/images/pgh%20logo.png" alt="PASCUALINGA" />
            {!isCollapsed ? <span className="doc-brand-text">PASCUALINGA</span> : null}
          </div>
          <button type="button" className="doc-sidebar-toggle" aria-label={isCollapsed ? 'Expand navigation menu' : 'Collapse navigation menu'} onClick={() => setIsCollapsed((v) => !v)}>
            <Menu size={18} />
          </button>
        </div>

        <nav className="doc-nav">
          {doctorNavItems.map((it) => (
            <button
              key={it.key}
              type="button"
              aria-label={it.label}
              aria-current={activeNav === it.key ? 'page' : undefined}
              className={`doc-nav-item ${activeNav === it.key ? 'active' : ''}`}
              onClick={() => setActiveNav(it.key)}
            >
              {it.icon}
              {!isCollapsed && <span>{it.label}</span>}
            </button>
          ))}
        </nav>
      </aside>

      <main className="doc-main">
        <div className="doctor-topbar">
          <div className="doctor-topbar-left">
            {isCollapsed ? (
              <button type="button" className="app-mobile-menu-btn" onClick={() => setIsCollapsed(false)} aria-label="Open menu">
                <Menu size={18} />
              </button>
            ) : null}
            <div className="doctor-topbar-meta">
              <div className="doctor-title">Doctor Panel</div>
              <div className="doctor-subtitle" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <span>Welcome back, {doctorName}</span>
                <span style={{ color: '#cbd5e1' }}>•</span>
                <span style={{ fontWeight: 800, color: currentUser?.specialization ? '#0f172a' : '#b91c1c' }}>
                  {currentUser?.specialization ? currentUser.specialization : 'Specialization not set'}
                  {currentUser?.department ? ` • ${currentUser.department}` : ''}
                </span>
              </div>
            </div>
          </div>
          <div className="doctor-topbar-right">
            <AccountHeaderActions 
              user={currentUser}
              showChangePasswordMenu={true}
              onSignOut={handleLogout} 
              onOpenNotification={(n) => {
                if (n?.type === 'approval' && n?.meta?.requestId) {
                  if (allowedDoctorNav.has('approval-inbox')) {
                    setActiveNav('approval-inbox');
                    openApprovalThread(n.meta.requestId);
                  } else {
                    setToast({ type: 'error', message: 'Approvals is not available for your department.' });
                    setActiveNav(defaultDoctorNav);
                  }
                } else if (String(n?.type || '').toLowerCase().includes('lab') || String(n?.type || '').toLowerCase().includes('result') || n?.type === 'lab_result') {
                  setActiveNav('labs');
                } else if (String(n?.type || '').toLowerCase().includes('patient') || n?.type === 'patient_update') {
                  setActiveNav('patient-records');
                } else {
                  setActiveNav(defaultDoctorNav);
                }
              }}
            />
          </div>
        </div>

        {selectedPatient && (
          <div className="doc-sticky-container">
            <div className="doc-stickybar">
              <div className="doc-sticky-main">
                <div className="doc-sticky-name">{activePatientName || 'Selected patient'}</div>
                <div className="doc-sticky-meta">
                  {activePatientMeta.email && <span>{activePatientMeta.email}</span>}
                </div>
              </div>
              <div style={{display: 'flex', gap: '10px'}}>
                <button
                  type="button"
                  className="doc-sticky-action doc-primary"
                  onClick={printFullPatientRecord}
                >
                  <Printer size={16} />
                  Print Record
                </button>
                <button
                  type="button"
                  className="doc-sticky-action doc-primary"
                  style={{ background: '#0ea5e9' }}
                  onClick={() => setShowFullRecord(true)}
                >
                  <FileText size={16} />
                  View Full Record
                </button>
                <button
                  type="button"
                  className="doc-sticky-clear"
                  onClick={() => {
                    setSelectedPatient(null);
                    setPatientQuery('');
                  }}
                  title="Clear selection"
                >
                  <X size={16} />
                  Clear
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="doctor-content">
        {toast && (
          <div className={`doc-toast ${toast.type || 'success'}`}>
            {toast.type === 'error' ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
            {toast.message}
          </div>
        )}

        {activeNav === 'dashboard' && (
          <>
            <div className="doc-welcome-banner">
              <div className="doc-welcome-content">
                <div className="doc-welcome-main">
                  Ready to save lives, Dr. {doctorName}? 🩺
                </div>
                <div className="doc-welcome-sub">
                  Your dedication makes the difference. Here&apos;s your patient queue.
                </div>
              </div>
              <div className="doc-welcome-date-badge">
                {welcomeDateText}
              </div>
            </div>
            
            <div id="doc-sec-dashboard" className="doctor-grid doc-section">
              {patientQueueCard}
              {patientCard}
            </div>

            {isERDoctor && selectedPatient && (
              <div className="doctor-grid doctor-grid-2 doc-section">
                {erClinicalActions}
              </div>
            )}

            {/* MEDICAL PROFILE SECTION */}
              {selectedPatient && (
                <div className="doc-card" style={{ marginBottom: '15px' }}>
            <div className="doc-card-header" role="button" tabIndex={0} aria-expanded={showMedicalProfile} aria-label={showMedicalProfile ? 'Hide patient medical history and profile' : 'Show patient medical history and profile'} style={{ cursor: 'pointer' }} onClick={() => setShowMedicalProfile((value) => !value)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setShowMedicalProfile((value) => !value); } }}>
                    <div className="doc-card-title">
                      <User size={18} />
                      Patient Medical History & Profile
                    </div>
                    <span className="doc-icon-btn" aria-hidden="true">
                      {showMedicalProfile ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                    </span>
                  </div>
                  {showMedicalProfile && (
                    <div className="doc-form" style={{ padding: '15px' }}>
                      <div className="doctor-grid doctor-grid-2">
                        <div>
                          <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '4px', display: 'block' }}>Allergies & Adverse Reactions <span style={{ color: '#ef4444' }}>*</span></label>
                          <textarea className="doc-textarea" aria-label="Allergies and adverse reactions" style={{ minHeight: '60px', borderColor: medicalProfile.allergies && medicalProfile.allergies.toLowerCase() !== 'none' && medicalProfile.allergies.toLowerCase() !== 'n/a' ? '#ef4444' : '#cbd5e1' }} placeholder="e.g. Penicillin, Peanuts, None" value={medicalProfile.allergies} onChange={(e) => setMedicalProfile(v => ({...v, allergies: e.target.value}))} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '4px', display: 'block' }}>Past Medical & Surgical History</label>
                          <textarea className="doc-textarea" aria-label="Past medical and surgical history" style={{ minHeight: '60px' }} placeholder="e.g. Hypertension, Appendectomy (2015)" value={medicalProfile.pastMedicalHistory} onChange={(e) => setMedicalProfile(v => ({...v, pastMedicalHistory: e.target.value}))} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '4px', display: 'block' }}>Family & Social History</label>
                          <textarea className="doc-textarea" aria-label="Family and social history" style={{ minHeight: '60px' }} placeholder="e.g. Father: Diabetes. Smoker 10 years." value={medicalProfile.familyHistory} onChange={(e) => setMedicalProfile(v => ({...v, familyHistory: e.target.value}))} />
                        </div>
                        <div>
                          <label style={{ fontSize: '0.8rem', fontWeight: 600, color: '#475569', marginBottom: '4px', display: 'block' }}>Immunization Record</label>
                          <textarea className="doc-textarea" aria-label="Immunization record" style={{ minHeight: '60px' }} placeholder="e.g. Fully vaccinated, Last Flu Shot 2025" value={medicalProfile.immunizations} onChange={(e) => setMedicalProfile(v => ({...v, immunizations: e.target.value}))} />
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '10px' }}>
                        <button type="button" className="doc-btn" style={{ background: '#c2410c', color: 'white', border: 'none' }} onClick={saveMedicalProfile} disabled={savingMedicalProfile}>
                          <Save size={14} /> {savingMedicalProfile ? 'Saving...' : 'Save Medical Profile'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div id="doc-sec-notes" className="doctor-grid doctor-grid-2 doc-section">
              <div className="doc-card">
                <div className="doc-card-header">
                  <div className="doc-card-title">
                    <FileText size={18} />
                    Consultation Notes (SOAP)
                  </div>
                </div>

                {!selectedPatient ? (
                  <div className="doc-empty">Select a patient to record notes.</div>
                ) : (
                  <div className="doc-form">
                    <div className="doc-vitals-display" style={{ display: 'flex', flexWrap: 'wrap', gap: '15px', padding: '12px', background: '#f8fafc', borderRadius: '8px', marginBottom: '15px', border: '1px solid #e2e8f0', fontSize: '0.85rem' }}>
                      <div style={{fontWeight: 700, color: '#475569', width: '100%', marginBottom: '4px'}}><Activity size={14} style={{display: 'inline', verticalAlign: 'text-bottom', marginRight: '4px'}}/> Vitals (Auto-Pulled from Triage)</div>
                      <div><span style={{color: '#64748b'}}>BP:</span> <strong>{formatVital(activeVitals.bp)}</strong></div>
                      <div><span style={{color: '#64748b'}}>HR:</span> <strong>{formatVital(activeVitals.hr)}</strong></div>
                      <div><span style={{color: '#64748b'}}>Temp:</span> <strong>{formatVital(activeVitals.temp, '°C')}</strong></div>
                      <div><span style={{color: '#64748b'}}>Weight:</span> <strong>{formatVital(activeVitals.weight, ' kg')}</strong></div>
                      <div><span style={{color: '#64748b'}}>Height:</span> <strong>{formatVital(activeVitals.height, ' cm')}</strong></div>
                      <div><span style={{color: '#64748b'}}>SpO2:</span> <strong>{formatVital(activeVitals.spo2, '%')}</strong></div>
                    </div>

                    {doctorSpecialization.toLowerCase().includes('pediatric') && (
                      <div className="doc-vitals" style={{ marginTop: '10px' }}>
                        <input className="doc-input" aria-label="Vaccination history" placeholder="Vaccination History" value={noteForm.vaccinationHistory} onChange={(e) => setNoteForm(v => ({...v, vaccinationHistory: e.target.value}))} />
                        <input className="doc-input" aria-label="Developmental milestones" placeholder="Developmental Milestones" value={noteForm.milestones || ''} onChange={(e) => setNoteForm(v => ({...v, milestones: e.target.value}))} />
                      </div>
                    )}
                    
                    {doctorSpecialization.toLowerCase().includes('cardiolog') && (
                      <div className="doc-vitals" style={{ marginTop: '10px' }}>
                        <input className="doc-input" aria-label="Heart rate rhythm" placeholder="Heart Rate Rhythm" value={noteForm.heartRateRhythm} onChange={(e) => setNoteForm(v => ({...v, heartRateRhythm: e.target.value}))} />
                        <input className="doc-input" aria-label="ECG notes" placeholder="ECG Notes" value={noteForm.ecgNotes} onChange={(e) => setNoteForm(v => ({...v, ecgNotes: e.target.value}))} />
                        <input className="doc-input" aria-label="Chest pain duration" placeholder="Chest Pain Duration" value={noteForm.chestPainDuration || ''} onChange={(e) => setNoteForm(v => ({...v, chestPainDuration: e.target.value}))} />
                      </div>
                    )}

                    {doctorSpecialization.toLowerCase().includes('dermatolog') && (
                      <div className="doc-vitals" style={{ marginTop: '10px' }}>
                        <input className="doc-input" aria-label="Lesion type" placeholder="Lesion Type" value={noteForm.lesionType} onChange={(e) => setNoteForm(v => ({...v, lesionType: e.target.value}))} />
                        <input className="doc-input" aria-label="Affected area" placeholder="Affected Area" value={noteForm.affectedArea} onChange={(e) => setNoteForm(v => ({...v, affectedArea: e.target.value}))} />
                        <input className="doc-input" aria-label="Skin type" placeholder="Skin Type" value={noteForm.skinType || ''} onChange={(e) => setNoteForm(v => ({...v, skinType: e.target.value}))} />
                      </div>
                    )}

                    {doctorSpecialization.toLowerCase().includes('obgyn') && (() => {
                      let edd = '';
                      let aog = '';
                      let trimester = '';
                      if (noteForm.lmp) {
                        const lmpDate = new Date(noteForm.lmp);
                        if (!isNaN(lmpDate)) {
                          const eddDate = new Date(lmpDate.getTime() + 280 * 24 * 60 * 60 * 1000);
                          edd = eddDate.toLocaleDateString();
                          const diffTime = Math.abs(new Date() - lmpDate);
                          const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
                          const weeks = Math.floor(diffDays / 7);
                          const days = diffDays % 7;
                          aog = `${weeks} weeks, ${days} days`;
                          if (weeks < 13) trimester = '1st Trimester';
                          else if (weeks <= 26) trimester = '2nd Trimester';
                          else trimester = '3rd Trimester';
                        }
                      }
                      return (
                        <div style={{ marginTop: '10px', background: '#fdf4ff', padding: '12px', borderRadius: '8px', border: '1px solid #f87171' }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#be123c', marginBottom: '8px' }}>OB-GYN Calculator (LMP to EDD/AOG)</div>
                          <div className="doc-vitals">
                            <div>
                              <label style={{fontSize:'0.7rem', color:'#881337', fontWeight:600}}>LMP (Last Menstrual Period)</label>
                              <input type="date" className="doc-input" aria-label="Last menstrual period" style={{ borderColor: '#fecdd3' }} value={noteForm.lmp || ''} onChange={(e) => setNoteForm(v => ({...v, lmp: e.target.value}))} />
                            </div>
                            <div>
                              <label style={{fontSize:'0.7rem', color:'#881337', fontWeight:600}}>Fetal Heart Rate (bpm)</label>
                              <input className="doc-input" aria-label="Fetal heart rate in beats per minute" placeholder="e.g. 140" style={{ borderColor: '#fecdd3' }} value={noteForm.fetalHeartRate || ''} onChange={(e) => setNoteForm(v => ({...v, fetalHeartRate: e.target.value}))} />
                            </div>
                          </div>
                          {noteForm.lmp && !isNaN(new Date(noteForm.lmp)) && (
                            <div style={{ marginTop: '10px', display: 'flex', gap: '15px', fontSize: '0.8rem', color: '#9f1239' }}>
                              <div><strong>EDD:</strong> {edd}</div>
                              <div><strong>AOG:</strong> {aog}</div>
                              <div><strong>Trimester:</strong> {trimester}</div>
                              <button type="button" aria-label="Copy pregnancy dates and age to consultation notes" onClick={() => {
                                setNoteForm(prev => ({
                                  ...prev,
                                  objective: (prev.objective ? prev.objective + ' ' : '') + `AOG: ${aog}. EDD: ${edd} (${trimester}).`
                                }));
                              }} style={{ background: '#be123c', color: 'white', border: 'none', borderRadius: '4px', padding: '2px 8px', fontSize: '0.7rem', cursor: 'pointer' }}>
                                Copy to Notes
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {doctorSpecialization.toLowerCase().includes('surg') && (
                      <div className="doc-vitals" style={{ marginTop: '10px' }}>
                        <input className="doc-input" aria-label="Operation type" placeholder="Operation Type" value={noteForm.operationType || ''} onChange={(e) => setNoteForm(v => ({...v, operationType: e.target.value}))} />
                        <input className="doc-input" aria-label="Anesthesia type" placeholder="Anesthesia Type" value={noteForm.anesthesiaType || ''} onChange={(e) => setNoteForm(v => ({...v, anesthesiaType: e.target.value}))} />
                        <input className="doc-input" aria-label="Surgical site" placeholder="Surgical Site" value={noteForm.surgicalSite || ''} onChange={(e) => setNoteForm(v => ({...v, surgicalSite: e.target.value}))} />
                      </div>
                    )}

                    <div style={{ marginTop: '15px', marginBottom: '10px' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#64748b', marginBottom: '6px' }}>Quick Symptoms (Subjective)</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {["Fever", "Cough", "Headache", "Abdominal Pain", "Chest Pain", "Shortness of Breath", "Dizziness", "Vomiting", "Diarrhea"].map(chip => (
                          <StatusBadge
                            key={chip}
                            size="sm"
                            color="#475569"
                            uppercase={false}
                            showDot={false}
                            label={`+ ${chip}`}
                            onClick={() => addQuickConsultationNote('subjective', chip)}
                          />
                        ))}
                      </div>
                    </div>

                    <div style={{ marginBottom: '15px' }}>
                      <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#64748b', marginBottom: '6px' }}>Quick Findings (Objective)</div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                        {["Normal Exam", "Clear breath sounds", "Regular heart rhythm", "Soft abdomen", "No tenderness", "Alert & oriented"].map(chip => (
                          <StatusBadge
                            key={chip}
                            size="sm"
                            variant={chip === 'Normal Exam' ? 'duty' : 'scheduled'}
                            tone={chip === 'Normal Exam' ? 'duty' : undefined}
                            color={chip !== 'Normal Exam' ? '#475569' : undefined}
                            uppercase={false}
                            showDot={false}
                            style={chip === 'Normal Exam' ? { fontWeight: 700 } : undefined}
                            label={`+ ${chip}`}
                            onClick={() => addQuickConsultationNote(
                              'objective',
                              chip,
                              chip === 'Normal Exam'
                                ? 'Alert, coherent, oriented to 3 spheres, not in cardiorespiratory distress. Vital signs stable. Clear breath sounds bilaterally. Regular heart rhythm. Soft abdomen, no tenderness.'
                                : chip
                            )}
                          />
                        ))}
                      </div>
                    </div>

                    {[
                      ['subjective', 'Subjective', 'Patient-reported symptoms, history, and concerns'],
                      ['objective', 'Objective', 'Exam findings, observations, and measurable data'],
                      ['assessment', 'Assessment', 'Clinical impression or diagnosis'],
                      ['plan', 'Plan', 'Treatment, tests, referrals, and follow-up']
                    ].map(([field, label, placeholder]) => (
                      <label key={field} style={{ display: 'grid', gap: 6, fontWeight: 700, color: '#334155' }}>
                        <span>{label} <span aria-hidden="true" style={{ color: '#dc2626' }}>*</span></span>
                        <textarea
                          className="doc-textarea"
                          required
                          minLength={3}
                          maxLength={5000}
                          aria-label={label}
                          placeholder={placeholder}
                          value={noteForm[field]}
                          onChange={(e) => setNoteForm((v) => ({ ...v, [field]: e.target.value }))}
                        />
                        <span className="doc-muted" style={{ justifySelf: 'end', fontSize: '0.72rem' }}>{String(noteForm[field] || '').length}/5000</span>
                      </label>
                    ))}

                    <div className="doc-soap-save-actions">
                      <button className="doc-primary doc-soap-save-button" type="button" onClick={saveNote} disabled={savingNote}>
                        <Save size={16} />
                        {savingNote ? 'Saving…' : 'Save Note'}
                      </button>
                      <button
                        className="doc-btn doc-soap-save-button"
                        type="button"
                        onClick={openClinicalOrder}
                        disabled={savingNote}
                        title="Send a lab, imaging, ECG, or therapy request to the correct clinical department"
                      >
                        <BriefcaseMedical size={16} />
                        Order Clinical Service
                      </button>
                      <button
                        className="doc-btn doc-soap-save-button"
                        type="button"
                        onClick={openNurseEndorsement}
                        disabled={savingNote}
                        title="Send actionable care instructions to the matching nurse specialization"
                      >
                        <Send size={16} />
                        Endorse to Nurse
                      </button>
                      <button
                        className="doc-btn doc-soap-save-button"
                        type="button"
                        onClick={openAdmissionRequest}
                        disabled={savingNote}
                        title="Ask the ER head nurse to review admission and assign a bed"
                      >
                        <Bed size={16} />
                        Request Admission
                      </button>
                    </div>

                    <div className="doc-history" style={{ marginTop: '20px', borderTop: '1px solid #e2e8f0', paddingTop: '15px' }}>
                      <div className="doc-history-title" style={{ marginBottom: '10px' }}>Recent Notes</div>
                      {notes.length === 0 ? (
                        <div className="doc-muted">No notes yet.</div>
                      ) : (
                        notes.slice(0, 5).map((n) => (
                          <div key={n.id} className="doc-history-item" style={{ position: 'relative', paddingRight: '80px' }}>
                            <div className="doc-history-top">
                              <span className="doc-history-doctor">{n.doctorName}</span>
                              <span className="doc-muted">{new Date(n.created_at || n.createdAt || n.timestamp || Date.now()).toLocaleString()}</span>
                            </div>
                            <div style={{ display: 'grid', gap: '6px', marginTop: '8px', fontSize: '0.82rem', lineHeight: 1.45 }}>
                              {[
                                ['Subjective', n.subjective],
                                ['Objective', n.objective],
                                ['Assessment', n.assessment],
                                ['Plan', n.plan]
                              ].map(([label, value]) => (
                                <div key={label} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                                  <strong>{label}:</strong> {String(value || '').trim() || '—'}
                                </div>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="doc-btn"
                              style={{ position: 'absolute', right: '10px', top: '10px', padding: '4px 8px', fontSize: '0.75rem' }}
                              onClick={() => {
                                setNoteForm(prev => ({
                                  ...prev,
                                  subjective: n.subjective || '',
                                  objective: n.objective || '',
                                  assessment: n.assessment || '',
                                  plan: n.plan || '',
                                  ...(n.clinicalDetails || {}),
                                  vaccinationHistory: n.clinicalDetails?.vaccinationHistory || '',
                                  heartRateRhythm: n.clinicalDetails?.heartRateRhythm || '',
                                  ecgNotes: n.clinicalDetails?.ecgNotes || '',
                                  lesionType: n.clinicalDetails?.lesionType || '',
                                  affectedArea: n.clinicalDetails?.affectedArea || ''
                                }));
                                setToast({ type: 'success', message: 'Note copied to editor.' });
                              }}
                            >
                              <FileText size={12} style={{ display: 'inline', verticalAlign: 'text-bottom', marginRight: '4px' }}/> Copy
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {!doctorSpecialization.toLowerCase().includes('patholog') && !doctorSpecialization.toLowerCase().includes('radiolog') && (
                <div id="doc-sec-prescriptions" className="doc-card doc-section">
                  <div className="doc-card-header">
                    <div className="doc-card-title">
                      <ClipboardCheck size={18} />
                      Prescription
                    </div>
                  </div>

                {!selectedPatient ? (
                  <div className="doc-empty">Select a patient to create a prescription.</div>
                ) : (
                  <div className="doc-form">
                      {activePatientMeta.allergies && activePatientMeta.allergies.toLowerCase() !== 'none' && activePatientMeta.allergies.toLowerCase() !== 'n/a' && (
                        <div style={{ background: '#fef2f2', border: '1px solid #ef4444', padding: '12px', borderRadius: '8px', marginBottom: '15px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#b91c1c', fontWeight: 800, fontSize: '0.9rem' }}>
                            <AlertTriangle size={18} />
                            PATIENT ALLERGY ALERT
                          </div>
                          <div style={{ color: '#991b1b', fontSize: '0.85rem', marginTop: '4px' }}>
                            This patient is allergic to: <strong>{activePatientMeta.allergies}</strong>. Please review carefully before prescribing medications.
                          </div>
                        </div>
                      )}
                      <div className="doc-form-actions" style={{ justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        <select className="doc-select" aria-label="Select a prescription template" value={selectedRxTemplate} onChange={(e) => setSelectedRxTemplate(e.target.value)}>
                          <option value="">Templates (optional)</option>
                          {rxTemplates.map((t) => (
                            <option key={t.id} value={t.id}>{t.label}</option>
                          ))}
                        </select>
                        <button className="doc-btn" type="button" onClick={applySelectedRxTemplate} disabled={!selectedRxTemplate}>
                          <Check size={16} />
                          Apply
                        </button>
                        {rxDraftUpdatedAt ? (
                          <span className="doc-muted" style={{ fontWeight: 800 }}>
                            Draft saved: {new Date(rxDraftUpdatedAt).toLocaleString()}
                          </span>
                        ) : null}
                      </div>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button className="doc-btn" type="button" onClick={saveRxDraft} disabled={!rxDraftKey}>
                          Save Draft
                        </button>
                        <button className="doc-btn" type="button" onClick={clearRxDraft} disabled={!rxDraftKey || !rxDraftUpdatedAt}>
                          Clear Draft
                        </button>
                      </div>
                    </div>

                    <input
                        className="doc-input"
                        list="icd10-codes"
                        placeholder="Diagnosis (ICD-10 Code or free text) e.g., J01.9"
                        required
                        minLength={2}
                        maxLength={500}
                        aria-label="Diagnosis"
                        value={prescriptionMeta.diagnosis}
                        onChange={(e) => setPrescriptionMeta((v) => ({ ...v, diagnosis: e.target.value }))}
                      />
                      <datalist id="icd10-codes">
                        <option value="J01.9 Acute sinusitis, unspecified" />
                        <option value="I10 Essential (primary) hypertension" />
                        <option value="E11.9 Type 2 diabetes mellitus without complications" />
                        <option value="J06.9 Acute upper respiratory infection, unspecified" />
                        <option value="J02.9 Acute pharyngitis, unspecified" />
                        <option value="J20.9 Acute tonsillitis, unspecified" />
                        <option value="J40 Acute bronchitis, unspecified" />
                        <option value="K21.9 Gastro-esophageal reflux disease without esophagitis" />
                        <option value="N39.0 Urinary tract infection, site not specified" />
                        <option value="A09 Infectious gastroenteritis and colitis, unspecified" />
                        <option value="R50.9 Fever, unspecified" />
                        <option value="R51 Headache" />
                        <option value="M54.5 Low back pain" />
                        <option value="J45.909 Unspecified asthma, uncomplicated" />
                        <option value="E78.5 Hyperlipidemia, unspecified" />
                      </datalist>

                    {doctorSpecialization.toLowerCase().includes('pediatric') && (() => {
                      const weightMatch = String(activeVitals.weight || '').match(/(\d+(\.\d+)?)/);
                      const weightKg = weightMatch ? parseFloat(weightMatch[1]) : 0;
                      return (
                        <div style={{ background: '#f0fdfa', border: '1px solid #4ade80', padding: '12px', borderRadius: '8px', marginBottom: '15px' }}>
                          <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#166534', marginBottom: '8px' }}>Pediatric Auto-Dose Calculator</div>
                          {!weightKg ? (
                            <div style={{ fontSize: '0.75rem', color: '#b91c1c' }}>Weight not found in vitals. Please input weight manually in triage.</div>
                          ) : (
                            <div>
                              <div style={{ fontSize: '0.75rem', color: '#166534', marginBottom: '8px' }}><strong>Patient Weight:</strong> {weightKg} kg</div>
                              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                {[
                                  { name: 'Paracetamol (250mg/5mL)', dose: '15mg/kg/dose', calc: (w) => `${((w * 15) / 250 * 5).toFixed(1)} mL every 4 hours for fever` },
                                  { name: 'Amoxicillin (250mg/5mL)', dose: '50mg/kg/day TID', calc: (w) => `${((w * 50 / 3) / 250 * 5).toFixed(1)} mL every 8 hours for 7 days` },
                                  { name: 'Cefuroxime (250mg/5mL)', dose: '30mg/kg/day BID', calc: (w) => `${((w * 30 / 2) / 250 * 5).toFixed(1)} mL every 12 hours for 7 days` },
                                  { name: 'Azithromycin (200mg/5mL)', dose: '10mg/kg OD', calc: (w) => `${((w * 10) / 200 * 5).toFixed(1)} mL once a day for 3 days` }
                                ].map(med => (
                                  <button key={med.name} type="button" onClick={() => {
                                    setPrescriptionMeta(prev => ({
                                      ...prev,
                                      instructions: (prev.instructions ? prev.instructions + '\n' : '') + `${med.name}: ${med.calc(weightKg)}`
                                    }));
                                  }} style={{ background: '#22c55e', color: 'white', border: 'none', borderRadius: '6px', padding: '4px 10px', fontSize: '0.75rem', cursor: 'pointer' }}>
                                    + {med.name}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    <input
                      className="doc-input"
                      placeholder="General instructions (optional)"
                      maxLength={500}
                      aria-label="General prescription instructions"
                      value={prescriptionMeta.instructions}
                      onChange={(e) => setPrescriptionMeta((v) => ({ ...v, instructions: e.target.value }))}
                    />

                    {(rxSafety.duplicateMeds.length > 0 || rxSafety.allergyHits.length > 0) && (
                      <div className="doc-alert doc-alert-warn">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <AlertCircle size={18} />
                          <div style={{ fontWeight: 900 }}>Safety checks</div>
                        </div>
                        <div className="doc-alert-body">
                          {rxSafety.duplicateMeds.length > 0 && (
                            <div>Duplicate medication entries: {rxSafety.duplicateMeds.join(', ')}</div>
                          )}
                          {rxSafety.allergyHits.length > 0 && (
                            <div>
                              Possible allergy match:{' '}
                              {rxSafety.allergyHits.slice(0, 4).map((h) => `${h.med}↔${h.allergy}`).join(', ')}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="doc-rx-items">
                      {prescriptionItems.map((it, idx) => (
                        <div key={idx} className="doc-rx-row">
                          <input className="doc-input" required maxLength={500} aria-label={`Medication ${idx + 1}`} placeholder="Medication *" value={it.medication} onChange={(e) => updatePrescriptionItem(idx, 'medication', e.target.value)} />
                          <input className="doc-input" required maxLength={500} aria-label={`Dosage ${idx + 1}`} placeholder="Dosage *" value={it.dosage} onChange={(e) => updatePrescriptionItem(idx, 'dosage', e.target.value)} />
                          <input className="doc-input" required maxLength={500} aria-label={`Frequency ${idx + 1}`} placeholder="Frequency *" value={it.frequency} onChange={(e) => updatePrescriptionItem(idx, 'frequency', e.target.value)} />
                          <input className="doc-input" required maxLength={500} aria-label={`Duration ${idx + 1}`} placeholder="Duration *" value={it.duration} onChange={(e) => updatePrescriptionItem(idx, 'duration', e.target.value)} />
                          <input className="doc-input" maxLength={500} aria-label={`Medication notes ${idx + 1}`} placeholder="Notes (optional)" value={it.notes} onChange={(e) => updatePrescriptionItem(idx, 'notes', e.target.value)} />
                          <button className="doc-icon-btn" type="button" aria-label={`Remove medication ${idx + 1}`} onClick={() => removePrescriptionItem(idx)} disabled={prescriptionItems.length === 1}>
                            <Trash2 size={16} />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="doc-form-actions">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <label htmlFor="rx-fulfillment" style={{ fontWeight: 700, color: '#475569' }}>
                          Fulfillment
                        </label>
                        <select
                          id="rx-fulfillment"
                          className="doc-select"
                          value={prescriptionFulfillment}
                          onChange={(e) => {
                            const next = String(e.target.value || 'not_sent');
                            setPrescriptionFulfillment(next);
                            setIsSentToPharmacy(next === 'hospital');
                          }}
                        >
                          <option value="not_sent">Prescription Only / Decide Later</option>
                          <option value="hospital">Send to Hospital Pharmacy</option>
                          <option value="external">Patient Will Buy Outside</option>
                        </select>
                        <span className="doc-muted" style={{ fontWeight: 700 }}>
                          {prescriptionFulfillment === 'hospital'
                            ? 'Pharmacist queue will receive this prescription.'
                            : prescriptionFulfillment === 'external'
                              ? 'This prescription will not be sent to the hospital pharmacy.'
                              : 'Save first, then decide later if it should go to pharmacy.'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        <button className="doc-btn" type="button" onClick={addPrescriptionItem}>
                          <Plus size={16} />
                          Add item
                        </button>
                        <button className="doc-primary" type="button" onClick={savePrescription} disabled={savingPrescription}>
                          Save Prescription
                        </button>
                      </div>
                    </div>

                    <div className="doc-history">
                      <div className="doc-history-title">Recent Prescriptions</div>
                      {prescriptions.length === 0 ? (
                        <div className="doc-muted">No prescriptions yet.</div>
                      ) : (
                        prescriptions.slice(0, 5).map((p) => (
                          <div key={p.id} className="doc-history-item rx-item">
                            <div className="doc-history-top">
                              <span className="doc-history-doctor">{p.doctorName}</span>
                              <div className="rx-actions">
                                <button className="doc-btn" type="button" onClick={() => copyToCurrentPrescription(p)} title="Copy items to current prescription">
                                  <Plus size={16} />
                                  Copy
                                </button>
                                <button className="doc-btn" type="button" onClick={() => printPrescription(p)}>
                                  <Printer size={16} />
                                  Print
                                </button>
                              </div>
                            </div>
                            <div className="doc-history-sub">
                              {(p.diagnosis || 'Prescription') + ' • ' + (p.pharmacyStatus || (p.is_sent_to_pharmacy ? 'Pending' : 'Not Sent'))}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
              )}
            </div>
          </>
        )}

        {activeNav === 'patient-summary' && (
          <div className="doctor-grid doctor-grid-2 doc-section">
            {patientCard}
            <div className="doc-card">
              <div className="doc-card-header">
                <div className="doc-card-title">
                  <FileText size={18} />
                  Patient Summary
                </div>
                {selectedPatient ? (
                  <button className="doc-btn" type="button" onClick={() => setShowFullRecord(true)}>
                    <ChevronRight size={16} />
                    Open Full Record
                  </button>
                ) : null}
              </div>

              {!selectedPatient ? (
                <div className="doc-empty">Select a patient to view summary.</div>
              ) : (
                <div className="doc-form">
                  <div className="doc-history">
                    <div className="doc-history-title">Timeline</div>
                    {[
                      ...notes.map((n) => ({ ...n, _kind: 'note' })),
                      ...prescriptions.map((p) => ({ ...p, _kind: 'prescription' })),
                      ...labResults.map((r) => ({ ...r, _kind: 'lab' })),
                      ...certificates.map((c) => ({ ...c, _kind: 'certificate' }))
                    ]
                      .sort(
                        (a, b) =>
                          new Date(b.created_at || b.createdAt || b.timestamp || 0) -
                          new Date(a.created_at || a.createdAt || a.timestamp || 0)
                      )
                      .slice(0, 25)
                      .map((item, idx) => {
                        const kind = item._kind;
                        const dateStr = new Date(item.created_at || item.createdAt || item.timestamp || Date.now()).toLocaleString();
                        const title = kind === 'note'
                          ? (item.assessment || item.subjective || 'Note')
                          : kind === 'prescription'
                            ? (item.diagnosis || 'Prescription')
                            : kind === 'lab'
                              ? (item.title || 'Result')
                              : (item.purpose || 'Certificate');
                        return (
                          <div key={item.id || idx} className="doc-history-item">
                            <div className="doc-history-top">
                              <span className="doc-history-doctor">
                                {kind === 'note' ? 'Note' : kind === 'prescription' ? 'Prescription' : kind === 'lab' ? (item.type || 'Lab') : 'Certificate'}
                              </span>
                              <span className="doc-muted">{dateStr}</span>
                            </div>
                            <div className="doc-history-sub">
                              {kind === 'lab' && item.url ? (
                                <MedicalFileLink href={item.url} target="_blank" rel="noreferrer" style={{ color: '#2563eb', fontWeight: 800 }}>
                                  {title}
                                </MedicalFileLink>
                              ) : (
                                title
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeNav === 'approval-inbox' && (
          <div className="doctor-grid doctor-grid-2 doc-section doc-approval-inbox-page">
            <div className="doc-card doc-approval-inbox-card">
              <div className="doc-card-header">
                <div>
                  <div className="doc-card-title">
                    <MessageSquare size={18} />
                    Approvals
                  </div>
                  <div className="doc-muted" style={{ marginTop: 4 }}>Newest booking requests appear first.</div>
                </div>
                <div className="doc-approval-table-tools">
                  <div className="doc-pagination">
                    <button className="doc-pagination-btn" type="button" aria-label="Previous approvals page" onClick={() => setApprovalPage((page) => Math.max(1, page - 1))} disabled={approvalPage <= 1 || approvalInboxLoading}><ChevronLeft size={16} /></button>
                    <span className="doc-pagination-info">{approvalPage} / {Math.max(1, Math.ceil(approvalInbox.length / approvalPageSize))}</span>
                    <button className="doc-pagination-btn" type="button" aria-label="Next approvals page" onClick={() => setApprovalPage((page) => Math.min(Math.max(1, Math.ceil(approvalInbox.length / approvalPageSize)), page + 1))} disabled={approvalPage >= Math.max(1, Math.ceil(approvalInbox.length / approvalPageSize)) || approvalInboxLoading}><ChevronRight size={16} /></button>
                  </div>
                  <button className="doc-btn" type="button" onClick={() => fetchApprovalInbox({ resetPage: true })} disabled={approvalInboxLoading}><RotateCw size={16} /> Refresh</button>
                </div>
              </div>
              {approvalInboxLoading && approvalInbox.length === 0 ? (
                <div className="doc-approval-loading" aria-label="Loading approval requests">
                  {[0, 1, 2, 3, 4].map((item) => <div className="doc-approval-skeleton" key={item} />)}
                </div>
              ) : approvalInboxError && approvalInbox.length === 0 ? (
                <div className="doc-muted">{approvalInboxError}</div>
              ) : approvalInbox.length === 0 ? (
                <div className="doc-empty">No approval requests.</div>
              ) : (
                <div className="doc-approval-table-wrap">
                  <table className="doc-approval-table">
                    <thead><tr><th>Patient</th><th>Service</th><th>Requested schedule</th><th>Status</th><th>Booked</th></tr></thead>
                    <tbody>
                      {approvalInbox.slice((approvalPage - 1) * approvalPageSize, approvalPage * approvalPageSize).map((r) => {
                        const created = r.createdAt || r.created_at;
                        const requested = r.requestedDate || r.requested_date;
                        const serviceRaw = String(r.serviceName || r.serviceType || r.reason || 'Consultation');
                        const serviceParts = serviceRaw.split('|').map((part) => part.trim()).filter(Boolean);
                        const serviceTitle = serviceParts[0] || 'Consultation';
                        const serviceDetail = serviceParts.slice(1).join(' · ');
                        return (
                          <tr key={r.id} className={String(r.id) === String(selectedApprovalId) ? 'active' : ''} onClick={() => openApprovalThread(r.id)}>
                            <td><button type="button" className="doc-approval-patient-btn" onClick={(event) => { event.stopPropagation(); openApprovalThread(r.id); }}>{r.patientName || 'Patient'}</button>{Number(r.unreadCount || 0) > 0 ? <span className="doc-approval-unread">{r.unreadCount} new</span> : null}</td>
                            <td><div className="doc-approval-service-title">{serviceTitle}</div>{serviceDetail ? <div className="doc-approval-service-detail" title={serviceDetail}>{serviceDetail}</div> : null}</td>
                            <td><div className="doc-approval-date">{requested ? new Date(requested).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'No date'}</div>{r.requestedTime ? <div className="doc-approval-time">{new Date(r.requestedTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div> : null}</td>
                            <td><span className="doc-badge">{r.status || 'Pending'}</span></td>
                            <td>{created ? <><div className="doc-approval-date">{new Date(created).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</div><div className="doc-approval-time">{new Date(created).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div></> : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {selectedApprovalId && (
              <div className="doc-modal-overlay" onClick={() => setSelectedApprovalId(null)}>
                <div className="doc-modal-card doc-approval-modal" role="dialog" aria-modal="true" aria-label="Approval request details" onClick={(event) => event.stopPropagation()}>
                  <div className="doc-approval-modal-header">
                    <div>
                      <div className="doc-modal-title"><ClipboardCheck size={19} /> Approval request</div>
                      <div className="doc-muted">Review the booking, take action, or message the patient.</div>
                    </div>
                    <button className="doc-icon-btn" type="button" aria-label="Close approval details" onClick={() => setSelectedApprovalId(null)}><X size={18} /></button>
                  </div>
              {approvalThreadLoading ? (
                <div className="doc-muted">Loading…</div>
              ) : (
                <>
                  <div className="doc-approval-panel">
                    <div className="doc-approval-panel-top">
                      <div>
                        <div className="doc-approval-title">{approvalThread?.patientName || 'Patient'}</div>
                        <div className="doc-approval-sub">
                          {approvalThread?.serviceType ? <span>{approvalThread.serviceType}</span> : null}
                          {approvalThread?.requestedDate ? <span>{new Date(approvalThread.requestedDate).toLocaleDateString()}</span> : null}
                          {approvalThread?.requestedTime ? <span>{new Date(approvalThread.requestedTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> : null}
                        </div>
                        {approvalThread?.reason ? <div className="doc-muted" style={{ marginTop: '6px' }}>{approvalThread.reason}</div> : null}
                      </div>
                      <div className="doc-approval-status">
                        <span className="doc-badge">{approvalThread?.status || 'Pending'}</span>
                      </div>
                    </div>

                    <div className="doc-approval-actions">
                      <button
                        className="doc-primary"
                        type="button"
                        onClick={() => applyApprovalAction('Approved')}
                        disabled={approvalActionLoading || approvalThreadLoading || !approvalThread || (approvalThread?.status === 'Approved' && approvalThread?.appointmentId) || approvalThread?.status === 'Rejected'}
                      >
                        <Check size={16} />
                        {approvalThread?.status === 'Approved' && !approvalThread?.appointmentId ? 'Add to Video Queue' : 'Approve'}
                      </button>
                      <button
                        className="doc-btn"
                        type="button"
                        onClick={() => applyApprovalAction('Rejected')}
                        disabled={approvalActionLoading || approvalThreadLoading || !approvalThread || approvalThread?.status === 'Approved' || approvalThread?.status === 'Rejected'}
                      >
                        <Ban size={16} />
                        Reject
                      </button>
                      <button
                        className="doc-btn"
                        type="button"
                        onClick={() => applyApprovalAction('Suggested')}
                        disabled={approvalActionLoading || approvalThreadLoading || !approvalThread || approvalThread?.status === 'Approved' || approvalThread?.status === 'Rejected'}
                      >
                        <CornerUpRight size={16} />
                        Suggest schedule
                      </button>
                    </div>

                    {(approvalThread?.status !== 'Approved' && approvalThread?.status !== 'Rejected') && (
                      <div className="doc-approval-inputs">
                        <input
                          aria-label="Reason for rejecting this request (optional)"
                          className="doc-input"
                          placeholder="Rejection reason (optional)"
                          value={approvalRejectNote}
                          onChange={(e) => setApprovalRejectNote(e.target.value)}
                        />
                        <div className="doc-approval-suggest-row">
                          <input
                            aria-label="Suggested appointment date"
                            className="doc-input"
                            type="date"
                            min={new Date().toISOString().slice(0, 10)}
                            value={approvalSuggest.date}
                            onChange={(e) => setApprovalSuggest((v) => ({ ...v, date: e.target.value }))}
                          />
                          <input
                            aria-label="Suggested appointment time"
                            className="doc-input"
                            type="time"
                            value={approvalSuggest.time}
                            onChange={(e) => setApprovalSuggest((v) => ({ ...v, time: e.target.value }))}
                          />
                          <input
                            aria-label="Note for suggested appointment (optional)"
                            className="doc-input"
                            placeholder="Suggestion note (optional)"
                            value={approvalSuggest.note}
                            onChange={(e) => setApprovalSuggest((v) => ({ ...v, note: e.target.value }))}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="doc-history">
                    {approvalMessages.length === 0 ? (
                      <div className="doc-muted">No messages yet.</div>
                    ) : (
                      approvalMessages.map((m) => (
                        <div key={m.id} className="doc-history-item">
                          <div className="doc-history-top">
                            <span className="doc-history-doctor">{m.senderName || m.senderRole}</span>
                            <span className="doc-muted">{m.createdAt ? new Date(m.createdAt).toLocaleString() : ''}</span>
                          </div>
                          <div className="doc-history-sub">{m.body}</div>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="doc-form" style={{ marginTop: '12px' }}>
                    <textarea
                      aria-label="Reply to this appointment request"
                      className="doc-textarea"
                      placeholder="Reply…"
                      value={approvalReply}
                      onChange={(e) => setApprovalReply(e.target.value)}
                    />
                    <button className="doc-primary" type="button" onClick={sendApprovalReply} disabled={sendingApprovalReply || !String(approvalReply || '').trim()}>
                      <Send size={16} />
                      Send
                    </button>
                  </div>
                </>
              )}
                </div>
              </div>
            )}
          </div>
        )}

        {activeNav === 'doctor-chat' && (
          <div className="doctor-grid doc-section dc-chat-outer" style={{ flex: 1, minHeight: 0, height: 0 }}>
            <div className="doc-card dc-chat-card" style={{ overflow: 'hidden', minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column', position: 'relative' }}>
              <div className="doc-card-header" style={{ padding: '12px 16px 14px', borderBottom: doctorChatShowSearch || !doctorChatBannerDismissed ? '1px solid #f1f5f9' : '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div className="doc-card-title">
                        <MessageSquare size={18} />
                        {doctorChatSpecialty ? `Doctor Chat • ${doctorChatSpecialty}` : 'Doctor Chat'}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: '0.78rem', fontWeight: 600, color: '#475569', paddingLeft: 28 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span className={`dc-dot dc-dot-on`} style={{ width: 9, height: 9, borderRadius: 999, background: '#22c55e', boxShadow: '0 0 0 3px rgba(34,197,94,0.18)' }} />
                          <strong style={{ color: '#0f172a' }}>{doctorChatOnlineCounts.on}</strong> Online
                          {doctorChatOnlineCounts.away > 0 && (
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: 8 }}>
                              <span className={`dc-dot dc-dot-away`} style={{ width: 8, height: 8, borderRadius: 999, background: '#eab308', boxShadow: '0 0 0 3px rgba(234,179,8,0.14)' }} />
                              {doctorChatOnlineCounts.away} Away
                            </span>
                          )}
                        </span>
                        <span style={{ color: '#94a3b8', fontWeight: 500 }}>• Total {doctorChatOnlineCounts.total} doctors seen</span>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {doctorChatPinnedMessages.length > 0 && (
                        <button
                          className={`doc-btn ${doctorChatPinOpen ? 'dc-btn-active' : ''}`}
                          type="button"
                          aria-label={`${doctorChatPinOpen ? 'Hide' : 'Show'} pinned messages (${doctorChatPinnedMessages.length})`}
                          aria-expanded={doctorChatPinOpen}
                          onClick={() => setDoctorChatPinOpen((v) => !v)}
                          title={`📌 Pinned (${doctorChatPinnedMessages.length})`}
                          style={{ position: 'relative' }}
                        >
                          <Pin size={14} />
                          <span style={{ fontSize: '0.76rem', fontWeight: 800, marginLeft: 4 }}>{doctorChatPinnedMessages.length}</span>
                        </button>
                      )}
                      <button className={`doc-btn ${doctorChatShowSearch ? 'dc-btn-active' : ''}`} type="button" aria-label={doctorChatShowSearch ? 'Close message search' : 'Search messages'} aria-expanded={doctorChatShowSearch} onClick={() => setDoctorChatShowSearch((v) => !v)} title="Search messages">
                        <Search size={14} />
                      </button>
                      <button className="doc-btn" type="button" onClick={() => { loadDoctorChatMessages(); }} disabled={doctorChatLoading}>
                        <RotateCw size={16} />
                        Refresh
                      </button>
                    </div>
                  </div>

                  {doctorChatShowSearch && (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 8 }}>
                      <div style={{ position: 'relative' }}>
                        <Search size={14} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: '#94a3b8', zIndex: 1 }} />
                        <input
                          aria-label="Search care team messages"
                          className="doc-input"
                          placeholder="Search messages… (e.g., STAT, patient, xray)"
                          value={doctorChatSearch}
                          onChange={(e) => setDoctorChatSearch(e.target.value)}
                          style={{ paddingLeft: 36 }}
                        />
                      </div>
                      {doctorChatSearch && (
                        <button className="doc-btn" type="button" aria-label="Clear message search" onClick={() => { setDoctorChatSearch(''); }}>
                          <X size={14} />
                        </button>
                      )}
                    </div>
                  )}

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 2 }}>
                    {[
                      { id: 'all-hospital', label: '🏥 All Hospital', desc: 'Every room + dept' },
                      { id: 'my-dept', label: '🩺 My Dept', desc: doctorChatSenderIdentity?.dept || 'My Department' },
                      { id: 'nurses-allied', label: '🩹 Nurses Allied', desc: 'PT / Lab / Rad / Nurses' }
                    ].map((tab) => {
                      const active = doctorChatActiveTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          className={`doc-btn ${active ? 'dc-btn-active' : ''}`}
                          aria-pressed={active}
                          onClick={() => { setDoctorChatActiveTab(tab.id); setTimeout(() => loadDoctorChatMessages(), 20); }}
                          title={tab.desc}
                          style={{
                            padding: '7px 14px',
                            borderRadius: 999,
                            fontWeight: active ? 800 : 600,
                            fontSize: '0.82rem',
                            letterSpacing: active ? 0.1 : 0,
                            background: active ? 'linear-gradient(180deg,#fff7ed,#ffedd5)' : undefined,
                            border: active ? '1px solid rgba(234,88,12,0.28)' : '1px solid #e2e8f0',
                            color: active ? '#9a3412' : '#475569',
                            boxShadow: active ? '0 1px 2px rgba(234,88,12,0.08), inset 0 1px 0 rgba(255,255,255,0.6)' : '0 1px 1px rgba(15,23,42,0.03)'
                          }}
                        >
                          {tab.label}
                        </button>
                      );
                    })}
                    <span style={{ marginLeft: 'auto', fontSize: '0.74rem', color: '#94a3b8', fontWeight: 500 }}>
                      {doctorChatActiveTab === 'all-hospital' && 'Unified inbox — every room synced'}
                      {doctorChatActiveTab === 'my-dept' && `Only ${doctorChatSenderIdentity?.dept || 'your dept'} threads`}
                      {doctorChatActiveTab === 'nurses-allied' && 'PT · Lab · Rad · ECG · Nurses pool'}
                    </span>
                  </div>

                  {!doctorChatBannerDismissed && (
                    <div className="dc-banner" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 12px', border: '1px solid rgba(234,88,12,0.22)', background: 'linear-gradient(180deg,#fff7ed,#ffffff)', borderRadius: 12, color: '#7c2d12', fontSize: '0.78rem', lineHeight: 1.5 }}>
                      <AlertTriangle size={15} style={{ flex: '0 0 auto', marginTop: 2, color: '#c2410c' }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800, color: '#9a3412' }}>DOH / Data Privacy Act Reminder</div>
                        <div>Avoid posting patient full names, lab values, addresses, or confidential PHI in shared chat rooms. Use patient IDs only. Violations may breach RA 10173.</div>
                      </div>
                      <button aria-label="Close dialog"
                        type="button"
                        className="doc-btn"
                        style={{ padding: '4px 8px', minHeight: 0, height: 26, fontWeight: 700, color: '#94a3b8' }}
                        onClick={() => {
                          try {
                            const n = (Number(localStorage.getItem('dc_phi_banner_closed') || 0) + 1);
                            localStorage.setItem('dc_phi_banner_closed', String(n));
                            if (n >= 3) setDoctorChatBannerDismissed(true);
                          } catch (_) { setDoctorChatBannerDismissed(true); }
                        }}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  )}

                  {doctorChatPinOpen && doctorChatPinnedMessages.length > 0 && (
                    <div className="dc-pinned-wrap" style={{ border: '1px solid rgba(234,88,12,0.18)', background: '#fff7ed', borderRadius: 12, overflow: 'hidden' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '1px solid rgba(234,88,12,0.14)', fontWeight: 800, fontSize: '0.8rem', color: '#9a3412' }}>
                        <Pin size={13} /> 📌 Pinned Announcements <span style={{ marginLeft: 'auto', color: '#b45309', fontWeight: 700 }}>(max 3)</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {doctorChatPinnedMessages.map((m, i) => {
                          const preview = String(m?.body || m?.attachment_name || '(attachment)').slice(0, 140) + (String(m?.body || '').length > 140 ? '…' : '');
                          const sn = guessDisplayName(m);
                          return (
                            <button
                              key={`pin-${m?.id || i}`}
                              type="button"
                              onClick={() => doctorChatScrollToMsg(m?.id)}
                              style={{ textAlign: 'left', cursor: 'pointer', padding: '10px 12px', borderBottom: i < doctorChatPinnedMessages.length - 1 ? '1px dashed rgba(234,88,12,0.12)' : 'none', background: 'transparent', color: '#431407' }}
                              className="dc-pin-row"
                              onMouseEnter={(e) => { e.currentTarget.style.background = '#ffedd5'; }}
                              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#9a3412' }}>{sn}</div>
                                <div style={{ fontSize: '0.7rem', color: '#b45309', fontWeight: 600 }}>{formatDoctorChatTime(m.pinned_at || m.created_at)}</div>
                              </div>
                              <div style={{ fontSize: '0.88rem', lineHeight: 1.5, marginTop: 4, fontWeight: 500 }}>{preview}</div>
                              <div style={{ marginTop: 6, fontSize: '0.7rem', color: '#c2410c', fontWeight: 700 }}>Jump →</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {doctorChatLoading ? (
                <div className="doc-muted" style={{ padding: '30px 16px', textAlign: 'center' }}><div style={{ opacity: 0.6, marginBottom: 6 }}>Loading chat…</div></div>
              ) : doctorChatError ? (
                <div className="doc-muted" style={{ padding: '20px 16px', color: '#991b1b', fontWeight: 600 }}>{doctorChatError}</div>
              ) : (
                <div
                  ref={doctorChatScrollRef}
                  className="dc-scroll-pane"
                  style={{ position: 'relative', flex: 1, overflowY: 'auto', padding: '14px 16px 16px', background: '#f8fafc', scrollBehavior: 'smooth' }}
                >
                  {doctorChatLoadingOlder && (
                    <div style={{ textAlign: 'center', padding: '10px 0 16px', color: '#64748b', fontSize: '0.76rem', fontWeight: 700 }}>
                      <RotateCw size={13} style={{ display: 'inline-block', animation: 'spin 1s linear infinite', verticalAlign: -2, marginRight: 6 }} /> Loading older messages…
                    </div>
                  )}
                  {!doctorChatLoadingOlder && !doctorChatOlderExhausted && (
                    <div style={{ textAlign: 'center', padding: '0 0 6px', color: '#94a3b8', fontSize: '0.72rem', fontWeight: 600 }}>⬆ Scroll up to load older messages</div>
                  )}
                  {doctorChatSearch && (
                    <div style={{ textAlign: 'center', padding: '6px 12px 14px', fontSize: '0.76rem', fontWeight: 700, color: '#475569' }}>
                      <Search size={12} style={{ display: 'inline', marginRight: 4, verticalAlign: -1 }} />
                      Search results: <strong style={{ color: '#0f172a' }}>{doctorChatFiltered.length}</strong> match{doctorChatFiltered.length === 1 ? '' : 'es'} for "{doctorChatSearch}"
                    </div>
                  )}

                  {doctorChatFiltered.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '34px 12px', color: '#64748b' }}>
                      <MessageSquare size={28} style={{ opacity: 0.5, marginBottom: 10 }} />
                      <div style={{ fontWeight: 700, fontSize: '0.95rem', color: '#334155' }}>{doctorChatSearch ? 'No messages match your search.' : 'No messages yet.'}</div>
                      <div style={{ marginTop: 4, fontSize: '0.82rem' }}>{doctorChatSearch ? 'Try different keywords.' : 'Type a greeting below to start chatting with other doctors.'}</div>
                    </div>
                  ) : (
                    (() => {
                      const items = [];
                      let lastDay = '';
                      let lastSenderKey = '';
                      doctorChatFiltered.forEach((msg, idx) => {
                        if (msg?.deleted) {
                          const ts = msg.created_at || msg.createdAt;
                          const dayKey = formatDoctorChatDayKey(ts);
                          if (dayKey && dayKey !== lastDay) { lastDay = dayKey; lastSenderKey = ''; }
                          const mine = isDoctorChatMine(msg);
                          items.push(
                            <div key={msg?.id || `del-${idx}`} className="dc-bubble-row" style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
                              <div className="dc-deleted-bubble" style={{ display: 'inline-block', padding: '8px 14px', borderRadius: 12, fontSize: '0.78rem', color: '#94a3b8', fontStyle: 'italic', background: '#f1f5f9', border: '1px dashed #cbd5e1' }}>
                                {mine ? 'You' : guessDisplayName(msg)} deleted this message.
                              </div>
                            </div>
                          );
                          return;
                        }
                        const ts = msg?.created_at || msg?.createdAt || null;
                        const dayKey = formatDoctorChatDayKey(ts);
                        if (dayKey && dayKey !== lastDay) {
                          lastDay = dayKey;
                          lastSenderKey = '';
                          items.push(
                            <div key={`day-${dayKey}-${idx}`} className="dc-divider-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '6px 0 14px' }}>
                              <div className="dc-divider" style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                              <div className="dc-divider-label" style={{ margin: '0 10px', padding: '4px 10px', fontSize: '0.7rem', fontWeight: 800, letterSpacing: '0.02em', color: '#64748b', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 999 }}>
                                {formatDoctorChatDayLabel(dayKey)}
                              </div>
                              <div className="dc-divider" style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                            </div>
                          );
                        }
                        const mine = isDoctorChatMine(msg);
                        const displayName = guessDisplayName(msg);
                        const senderDeptRaw = String(msg?.sender_dept || msg?.senderDept || '').trim();
                        const senderDept = senderDeptRaw || (() => {
                          const specRaw = String(msg?.sender_specialization || msg?.senderSpecialization || '').trim();
                          return specRaw ? specRaw.replace(/\b\w/g, (c) => c.toUpperCase()) : '';
                        })();
                        const onlineKey = normalizeSenderKey(displayName + '|' + senderDept);
                        const onlineInfo = doctorChatOnlineMap.get(onlineKey) || { level: 'off', label: 'Offline' };
                        const senderKey = `${mine ? 'ME' : 'OTHER'}-${displayName}|${senderDept}|${onlineInfo.level}`;
                        const showHeader = !mine && senderKey !== lastSenderKey;
                        lastSenderKey = senderKey;
                        const timeText = formatDoctorChatTime(ts);
                        const fullTs = formatDoctorChatFullTs(ts);
                        const msgId = msg?.id || idx;
                        const isPinned = !!msg?.pinned;
                        const replyToBody = String(msg?.reply_to_body || msg?.replyToBody || '').slice(0, 160);
                        const replyToSender = String(msg?.reply_to_sender || msg?.replyToSender || '').trim() || 'Doctor';
                        const hasAttach = msg?.attachment_kind || msg?.attachmentKind;
                        const attKind = String(msg?.attachment_kind || msg?.attachmentKind || '').toLowerCase();
                        const attName = String(msg?.attachment_name || msg?.attachmentName || '').trim();
                        const attSize = Number(msg?.attachment_size || msg?.attachmentSize || 0);
                        const attUrl = String(msg?.attachment_url || msg?.attachmentUrl || msg?.attachment_public_url || msg?.attachmentPublicUrl || '').trim();
                        const attPublic = String(msg?.attachment_public_url || msg?.attachmentPublicUrl || '').trim();
                        const sizeStr = attSize ? (attSize >= 1024 * 1024 ? `${(attSize / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(attSize / 1024))} KB`) : '';
                        const q = String(doctorChatSearch || '').trim().toLowerCase();
                        const searchHL = (text) => {
                          const raw = String(text || '');
                          if (!q) return raw;
                          const i = raw.toLowerCase().indexOf(q);
                          if (i < 0) return raw;
                          return (
                            <>
                              {raw.slice(0, i)}
                              <mark className="dc-highlight" style={{ background: 'rgba(250, 204, 21, 0.35)', padding: '1px 2px', borderRadius: 3 }}>{raw.slice(i, i + q.length)}</mark>
                              {raw.slice(i + q.length)}
                            </>
                          );
                        };

                        const roomRaw = String(msg?.room || msg?.Room || '').trim();
                        const senderRoleRaw = String(msg?.sender_role || msg?.senderRole || '').trim().toLowerCase();
                        const sDeptLower = (senderDept || roomRaw).toLowerCase();
                        const roomLower = roomRaw.toLowerCase();
                        let avInitial = (displayName || 'D').trim().charAt(0).toUpperCase();
                        let avBg = '#ea580c';
                        let avBadge = senderDept || null;
                        if (senderRoleRaw === 'nurse' || roomLower.includes('nurse')) {
                          avInitial = 'N'; avBg = '#f97316'; avBadge = avBadge || 'Nurse';
                        } else if (roomLower.includes('physical') || sDeptLower.includes('physical') || roomLower === 'pt' || sDeptLower === 'pt') {
                          avInitial = 'P'; avBg = '#f97316'; avBadge = avBadge || 'Physical Therapy';
                        } else if (roomLower.includes('lab') || sDeptLower.includes('lab')) {
                          avInitial = 'L'; avBg = '#dc2626'; avBadge = avBadge || 'Laboratory';
                        } else if (roomLower.includes('rad') || sDeptLower.includes('rad') || roomLower.includes('xray') || sDeptLower.includes('xray')) {
                          avInitial = 'R'; avBg = '#3b82f6'; avBadge = avBadge || 'Radiology';
                        } else if (roomLower.includes('ecg') || sDeptLower.includes('ecg')) {
                          avInitial = 'E'; avBg = '#8b5cf6'; avBadge = avBadge || 'ECG';
                        } else if (roomLower.includes('er') || sDeptLower.includes('er') || roomLower.includes('emergency')) {
                          avInitial = 'ER'; avBg = '#dc2626'; avBadge = avBadge || 'Emergency';
                        } else if (roomLower.includes('pedia') || sDeptLower.includes('pedia')) {
                          avInitial = 'PD'; avBg = '#10b981'; avBadge = avBadge || 'Pediatrics';
                        } else if (senderRoleRaw === 'doctor' || !avBadge) {
                          const firstTwo = (displayName || 'Dr').trim().split(/\s+/).map((p) => p?.[0] || '').filter(Boolean).slice(0, 2).join('');
                          avInitial = firstTwo.toUpperCase() || 'Dr';
                          avBg = '#ea580c';
                          avBadge = avBadge || 'Doctor';
                        }

                        items.push(
                          <div
                            key={msgId}
                            data-dc-id={String(msgId)}
                            className={`dc-bubble-row ${mine ? 'dc-bubble-row-me' : 'dc-bubble-row-other'} ${isPinned ? 'dc-pin-highlight' : ''}`}
                            style={{ display: 'flex', flexDirection: 'row', alignItems: 'flex-start', gap: mine ? 0 : 10, justifyContent: mine ? 'flex-end' : 'flex-start', marginBottom: 12, position: 'relative' }}
                          >
                            {!mine && (
                              <div
                                aria-hidden
                                className="dc-avatar"
                                style={{
                                  flex: '0 0 auto',
                                  width: 36,
                                  height: 36,
                                  borderRadius: '50%',
                                  background: `linear-gradient(135deg, ${avBg}, ${avBg}dd)`,
                                  color: '#fff',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontWeight: 900,
                                  fontSize: avInitial.length > 1 ? '0.78rem' : '0.9rem',
                                  letterSpacing: avInitial.length > 1 ? 0.2 : 0,
                                  boxShadow: `0 2px 6px ${avBg}33, 0 0 0 3px #ffffff, 0 0 0 4px ${avBg}22`,
                                  marginTop: showHeader ? 18 : 4
                                }}
                              >
                                {avInitial}
                              </div>
                            )}

                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', maxWidth: '100%', flex: '1 1 auto', minWidth: 0 }}>
                              {showHeader && (
                                <div className="dc-name-label" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: '0.76rem', fontWeight: 800, color: '#334155', marginBottom: 5, paddingLeft: 2, paddingRight: 2 }}>
                                  <span className={`dc-dot dc-dot-${onlineInfo.level}`} style={{ width: 8, height: 8, borderRadius: 999, background: onlineInfo.level === 'on' ? '#22c55e' : onlineInfo.level === 'away' ? '#eab308' : '#94a3b8', boxShadow: `0 0 0 3px ${onlineInfo.level === 'on' ? 'rgba(34,197,94,0.16)' : onlineInfo.level === 'away' ? 'rgba(234,179,8,0.14)' : 'rgba(148,163,184,0.14)'}` }} title={onlineInfo.label} />
                                  <span>{searchHL(displayName)}</span>
                                  {avBadge && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: 999, fontSize: '0.66rem', fontWeight: 800, color: '#fff', background: avBg, letterSpacing: 0.2 }}>
                                      {avBadge}
                                    </span>
                                  )}
                                  <span style={{ color: '#94a3b8', fontWeight: 600, marginLeft: 2 }}>• {onlineInfo.label}</span>
                                </div>
                              )}

                              {replyToBody && (
                                <div
                                  className="dc-reply-quote"
                                  style={{
                                    maxWidth: '78%',
                                    marginBottom: 4,
                                  padding: '6px 10px',
                                  fontSize: '0.76rem',
                                  background: mine ? 'rgba(255,255,255,0.16)' : 'rgba(234,88,12,0.06)',
                                  color: mine ? '#fff7ed' : '#9a3412',
                                  borderLeft: `3px solid ${mine ? '#fb923c' : 'var(--primary, #ea580c)'}`,
                                  borderRadius: '10px 10px 10px 4px',
                                  fontWeight: 600,
                                  lineHeight: 1.45,
                                  alignSelf: mine ? 'flex-end' : 'flex-start'
                                }}>
                                  <div style={{ fontSize: '0.68rem', fontWeight: 800, marginBottom: 2, opacity: 0.92 }}>↩ Replying to {replyToSender}</div>
                                  <div style={{ opacity: 0.92, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{replyToBody}</div>
                                </div>
                            )}

                            <div className="dc-message-wrap" style={{ position: 'relative', maxWidth: '100%', width: 'auto' }}>
                              <div
                                className={`dc-bubble ${mine ? 'dc-bubble-me' : 'dc-bubble-other'}`}
                                title={fullTs}
                                style={{
                                  display: 'inline-block',
                                  position: 'relative',
                                  padding: isPinned ? '10px 14px 8px' : '11px 14px',
                                  borderRadius: mine ? '18px 18px 6px 18px' : '18px 18px 18px 6px',
                                  background: isPinned ? (mine ? 'linear-gradient(180deg,#f59e0b,#ea580c)' : 'linear-gradient(180deg,#fff7ed,#ffffff)') : (mine ? 'var(--primary, #ea580c)' : '#ffffff'),
                                  color: isPinned ? (mine ? '#ffffff' : '#7c2d12') : (mine ? '#ffffff' : '#0f172a'),
                                  boxShadow: isPinned
                                    ? '0 6px 14px rgba(234,88,12,0.18), 0 2px 4px rgba(15,23,42,0.05)'
                                    : '0 2px 6px rgba(15, 23, 42, 0.06), 0 1px 2px rgba(15, 23, 42, 0.04)',
                                  maxWidth: '82%',
                                  minWidth: hasAttach ? 230 : 110,
                                  width: 'auto',
                                  boxSizing: 'border-box',
                                  whiteSpace: 'pre-wrap',
                                  overflowWrap: 'break-word',
                                  wordBreak: 'normal',
                                  lineHeight: 1.5,
                                  fontSize: '0.95rem',
                                  fontWeight: 500,
                                  border: isPinned
                                    ? (mine ? '1px solid rgba(180,83,9,0.28)' : '1px solid rgba(234,88,12,0.28)')
                                    : (mine ? '1px solid rgba(0,0,0,0.06)' : '1px solid #e2e8f0')
                                }}
                              >
                                {isPinned && (
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.68rem', fontWeight: 800, marginBottom: 5, letterSpacing: '0.03em', opacity: 0.92 }}>
                                    <Pin size={11} /> PINNED
                                  </div>
                                )}
                                {String(msg?.body || '').trim() && <div className="dc-bubble-body" style={{ marginTop: isPinned ? 2 : 0, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: 'normal' }}>{searchHL(String(msg.body).trim())}</div>}

                                {hasAttach && (
                                  <div
                                    className="dc-attachment"
                                    style={{ marginTop: 9, display: 'block' }}
                                  >
                                    {attKind === 'image' && (
                                      <div
                                        className="dc-att-image"
                                        onClick={() => { if (attUrl || attPublic) setDoctorChatAttPreview({ kind: 'image', src: attUrl || attPublic, name: attName }); }}
                                        style={{ cursor: 'zoom-in', borderRadius: 12, overflow: 'hidden', border: mine ? '1px solid rgba(255,255,255,0.2)' : '1px solid #e2e8f0', maxWidth: 320 }}
                                      >
                                        <img src={attUrl || attPublic} alt={attName || 'image'} loading="lazy" style={{ display: 'block', width: '100%', height: 'auto', maxHeight: 260, objectFit: 'cover', background: mine ? 'rgba(255,255,255,0.06)' : '#f8fafc' }} />
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', fontWeight: 700, fontSize: '0.74rem', color: mine ? '#fff7ed' : '#475569', background: mine ? 'rgba(0,0,0,0.12)' : '#f8fafc', borderTop: mine ? '1px solid rgba(255,255,255,0.1)' : '1px solid #f1f5f9' }}>
                                          <ImageIcon size={12} />
                                          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attName || 'Image'}</span>
                                          {sizeStr && <span style={{ opacity: 0.85 }}>{sizeStr}</span>}
                                        </div>
                                      </div>
                                    )}

                                    {attKind === 'pdf' && (
                                      <a
                                        className="dc-att-pdf"
                                        href={attUrl || attPublic}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        style={{
                                          display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 12,
                                          background: mine ? 'rgba(0,0,0,0.14)' : '#f8fafc',
                                          color: mine ? '#fff7ed' : '#7c2d12',
                                          textDecoration: 'none',
                                          border: mine ? '1px solid rgba(255,255,255,0.15)' : '1px solid #f1f5f9',
                                          minWidth: 220, maxWidth: 320
                                        }}
                                      >
                                        <div style={{ width: 34, height: 34, borderRadius: 8, background: mine ? 'rgba(239,68,68,0.28)' : '#fef2f2', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: mine ? '#fecaca' : '#dc2626', flex: '0 0 auto' }}>
                                          <File size={17} />
                                        </div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                          <div style={{ fontSize: '0.82rem', fontWeight: 800, lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attName || 'Document.pdf'}</div>
                                          <div style={{ fontSize: '0.7rem', fontWeight: 600, marginTop: 2, opacity: 0.88 }}>
                                            {sizeStr || 'PDF'} • <span style={{ textDecoration: 'underline' }}>Open PDF</span>
                                          </div>
                                        </div>
                                        <Download size={13} style={{ opacity: 0.85 }} />
                                      </a>
                                    )}

                                    {attKind === 'video' && (
                                      <div className="dc-att-video" style={{ borderRadius: 12, overflow: 'hidden', maxWidth: 340, background: mine ? 'rgba(0,0,0,0.16)' : '#0f172a', border: mine ? '1px solid rgba(255,255,255,0.18)' : '1px solid #1e293b' }}>
                                        <video
                                          controls
                                          preload="metadata"
                                          src={attUrl || attPublic}
                                          style={{ display: 'block', width: '100%', maxHeight: 280, background: '#0f172a' }}
                                        />
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', color: mine ? '#fff7ed' : '#cbd5e1', fontSize: '0.72rem', fontWeight: 700, background: mine ? 'rgba(0,0,0,0.2)' : '#0f172a' }}>
                                          <VideoIcon size={12} />
                                          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{attName || 'Video'}</span>
                                          {sizeStr && <span style={{ opacity: 0.85 }}>{sizeStr}</span>}
                                        </div>
                                      </div>
                                    )}

                                    {!['image', 'pdf', 'video'].includes(attKind) && attName && (
                                      <div style={{ marginTop: 6, fontSize: '0.76rem', opacity: 0.92, fontWeight: 600 }}>📎 {attName}</div>
                                    )}
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                aria-label="Message options"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDoctorChatMsgMenu((prev) => (prev && prev.id === msgId) ? null : { id: msgId, msg, mine });
                                }}
                                className={`dc-msg-more ${doctorChatMsgMenu?.id === msgId ? 'dc-msg-more-open' : ''}`}
                                style={{
                                  position: 'absolute', top: 2, right: mine ? 'auto' : -4, left: mine ? -4 : 'auto',
                                  width: 26, height: 26, borderRadius: 13, border: 'none', cursor: 'pointer',
                                  background: mine ? 'rgba(0,0,0,0.06)' : 'rgba(148,163,184,0.12)',
                                  color: mine ? 'rgba(255,255,255,0.82)' : '#64748b',
                                  opacity: 0, transition: 'opacity 120ms ease',
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0
                                }}
                                onMouseEnter={(e) => { e.currentTarget.style.opacity = 1; }}
                                onMouseLeave={(e) => { if (!(doctorChatMsgMenu && doctorChatMsgMenu.id === msgId)) e.currentTarget.style.opacity = 0; }}
                              >
                                <MoreHorizontal size={13} />
                              </button>

                              {doctorChatMsgMenu && doctorChatMsgMenu.id === msgId && (
                                <div
                                  className="dc-msg-menu"
                                  onClick={(e) => e.stopPropagation()}
                                  style={{
                                    position: 'absolute',
                                    top: mine ? 30 : 30,
                                    right: mine ? -6 : 'auto',
                                    left: mine ? 'auto' : -6,
                                    zIndex: 30,
                                    minWidth: 190,
                                    background: '#ffffff',
                                    border: '1px solid #e2e8f0',
                                    borderRadius: 12,
                                    padding: 6,
                                    boxShadow: '0 10px 24px rgba(15,23,42,0.14), 0 4px 8px rgba(15,23,42,0.07)',
                                    display: 'flex', flexDirection: 'column', gap: 2,
                                    fontSize: '0.8rem',
                                    fontWeight: 600
                                  }}
                                >
                                  <button
                                    type="button"
                                    onClick={() => { const text = String(msg.body || attName || ''); if (msg?.attachment_url || msg?.attachment_public_url) { const u = msg.attachment_url || msg.attachment_public_url; window.open(u, '_blank', 'noopener'); setDoctorChatMsgMenu(null); return; } doctorChatCopyText(text); setDoctorChatMsgMenu(null); }}
                                    className="dc-menu-btn"
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'transparent', border: 'none', textAlign: 'left', cursor: 'pointer', color: '#0f172a', fontWeight: 600 }}
                                    onMouseEnter={(e) => e.currentTarget.style.background = '#f8fafc'}
                                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                                  >
                                    <Copy size={13} /> {hasAttach ? 'Open / Copy' : 'Copy text'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setDoctorChatReplying({ id: msg.id, body: String(msg.body || attName || '[message]'), sender: guessDisplayName(msg) }); setDoctorChatMsgMenu(null); setTimeout(() => { try { const input = document.querySelector('.dc-compose-input'); if (input) input.focus(); } catch(_) {} }, 40); }}
                                    className="dc-menu-btn"
                                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'transparent', border: 'none', textAlign: 'left', cursor: 'pointer', color: '#0f172a', fontWeight: 600 }}
                                    onMouseEnter={(e) => e.currentTarget.style.background = '#f8fafc'}
                                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                                  >
                                    <Reply size={13} /> Reply / Quote
                                  </button>
                                  {(!mine || doctorChatMessageDeletable(msg)) && (
                                    <button
                                      type="button"
                                      onClick={() => doctorChatTogglePin(msg)}
                                      className="dc-menu-btn"
                                      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'transparent', border: 'none', textAlign: 'left', cursor: 'pointer', color: isPinned ? '#9a3412' : '#7c2d12', fontWeight: 700 }}
                                      onMouseEnter={(e) => e.currentTarget.style.background = '#fff7ed'}
                                      onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                                    >
                                      <Pin size={13} /> {isPinned ? 'Unpin (max 3)' : 'Pin announcement 📌'}
                                    </button>
                                  )}
                                  {mine && doctorChatMessageDeletable(msg) && (
                                    <button
                                      type="button"
                                      onClick={() => { setDoctorChatDeleteConfirm(msg); setDoctorChatMsgMenu(null); }}
                                      className="dc-menu-btn"
                                      style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 8, background: 'transparent', border: 'none', textAlign: 'left', cursor: 'pointer', color: '#b91c1c', fontWeight: 700 }}
                                      onMouseEnter={(e) => e.currentTarget.style.background = '#fef2f2'}
                                      onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                                    >
                                      <Trash2 size={13} /> Delete (5-min rule)
                                    </button>
                                  )}
                                  {mine && !doctorChatMessageDeletable(msg) && (
                                    <div style={{ padding: '6px 10px', fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>⏱ Deletion window closed</div>
                                  )}
                                </div>
                              )}
                            </div>

                            {timeText && (
                              <div className="dc-time-label" title={fullTs} style={{ fontSize: '0.68rem', color: '#94a3b8', marginTop: 5, paddingLeft: 4, paddingRight: 4, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <Clock size={10} style={{ opacity: 0.8 }} /> {timeText}
                                {mine && msg?._sendStatus === 'sending' && <span style={{ color: '#64748b' }}>Sending…</span>}
                                {mine && msg?._sendStatus === 'failed' && <span style={{ color: '#dc2626' }}>Failed</span>}
                                {mine && msg?._sendStatus !== 'sending' && msg?._sendStatus !== 'failed' && <Check size={10} style={{ opacity: 0.65, color: '#22c55e' }} title="Delivered" />}
                              </div>
                            )}
                            </div>
                          </div>
                        );
                      });
                      return items;
                    })()
                  )}
                </div>
              )}

              {doctorChatShowFAB && (
                <button
                  type="button"
                  aria-label="Scroll to new messages"
                  onClick={() => { scrollDoctorChatToBottom(true); }}
                  style={{
                    position: 'absolute', bottom: 170, right: 28, zIndex: 20,
                    width: 44, height: 44, borderRadius: 22,
                    background: 'var(--primary, #ea580c)',
                    color: 'white',
                    border: 'none', cursor: 'pointer',
                    boxShadow: '0 10px 20px rgba(234,88,12,0.32), 0 4px 8px rgba(15,23,42,0.08)',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0
                  }}
                  className="dc-fab-scroll"
                >
                  {doctorChatUnreadBadge > 0 && (
                    <span style={{
                      position: 'absolute', top: -6, right: -6, background: '#ef4444',
                      color: 'white', fontWeight: 800, fontSize: '0.68rem',
                      width: 22, height: 22, borderRadius: 11,
                      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                      boxShadow: '0 0 0 2px #f8fafc', padding: 0, lineHeight: 1
                    }}>
                      {doctorChatUnreadBadge > 99 ? '99+' : doctorChatUnreadBadge}
                    </span>
                  )}
                  <ArrowDown size={17} />
                </button>
              )}

              {doctorChatReplying && (
                <div style={{
                  padding: '8px 16px 0',
                  background: 'linear-gradient(180deg,#f8fafc,transparent)'
                }}>
                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 8,
                    padding: '8px 10px 8px 12px',
                    background: '#fff7ed',
                    border: '1px solid rgba(234,88,12,0.18)',
                    borderRadius: 10,
                    fontSize: '0.78rem'
                  }}>
                    <CornerUpRight size={13} style={{ color: 'var(--primary, #ea580c)' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 800, color: '#9a3412', fontSize: '0.72rem' }}>
                        Replying to {doctorChatReplying.sender || 'Doctor'}
                      </div>
                      <div style={{ color: '#7c2d12', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 600 }}>
                        {String(doctorChatReplying.body || '').slice(0, 140)}
                      </div>
                    </div>
                    <button type="button" className="doc-btn" aria-label="Cancel message reply" onClick={() => setDoctorChatReplying(null)} style={{ padding: '4px 8px', height: 26, minHeight: 0, fontWeight: 700, color: '#b45309' }}>
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )}

              <div style={{ padding: '10px 16px 4px', background: 'linear-gradient(180deg,#f8fafc,transparent)' }}>
                <div className="dc-quick-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {doctorChatQuickReplies.map((qr) => (
                    <button
                      key={qr.id}
                      type="button"
                      onClick={() => { setDoctorChatText(qr.text); setTimeout(() => sendDoctorChatMessage(), 40); }}
                      style={{
                        padding: '6px 10px',
                        borderRadius: 999,
                        border: '1px solid rgba(234,88,12,0.2)',
                        background: '#ffffff',
                        color: '#9a3412',
                        fontWeight: 700,
                        fontSize: '0.74rem',
                        cursor: 'pointer',
                        transition: 'all 120ms ease'
                      }}
                      className="dc-quick-chip"
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#fff7ed'; e.currentTarget.style.transform = 'translateY(-1px)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = '#ffffff'; e.currentTarget.style.transform = 'translateY(0)'; }}
                    >
                      <Sparkles size={11} style={{ display: 'inline', marginRight: 4, verticalAlign: -1, opacity: 0.7 }} /> {qr.label}
                    </button>
                  ))}
                </div>
              </div>

              <div ref={doctorChatComposeRef} className="doc-msg-compose dc-compose-wrap" style={{ padding: '12px 16px 16px', background: '#fff', borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, alignItems: 'flex-end' }}>
                  <div style={{ position: 'relative', minWidth: 0, width: '100%' }}>
                    <textarea
                      aria-label="Write a message to the care team"
                      ref={(el) => { if (typeof doctorChatComposeRef === 'object' && doctorChatComposeRef) (doctorChatComposeRef._textarea = el); }}
                      className={`doc-textarea dc-compose-input ${doctorChatInputInvalid ? 'dc-input-shake' : ''}`}
                      rows={3}
                      placeholder={doctorChatSpecialty ? 'Type a message… (max 2000 chars) — Enter to send, ⇧ Enter for new line' : 'Set specialization to enable chat…'}
                      value={doctorChatText}
                      maxLength={2100}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDoctorChatText(val);
                        try {
                          const el = e.target;
                          if (el && typeof el.style !== 'undefined') {
                            el.style.height = 'auto';
                            const next = Math.max(62, Math.min(170, el.scrollHeight));
                            el.style.height = next + 'px';
                          }
                        } catch (_) {}
                        const atPos = val.lastIndexOf('@');
                        if (atPos >= 0 && /(^|\s)@\w*$/.test(val.slice(atPos - 1))) {
                          const after = val.slice(atPos + 1).toLowerCase();
                          setDoctorChatMentionOpen(true);
                          setDoctorChatMentionIdx(atPos);
                          setDoctorChatMentionQuery(after);
                        } else if (doctorChatMentionOpen) {
                          setDoctorChatMentionOpen(false);
                        }
                        if (doctorChatInputInvalid && String(val || '').trim()) setDoctorChatInputInvalid(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          if (e.shiftKey) return;
                          e.preventDefault();
                          if (doctorChatMentionOpen) return;
                          sendDoctorChatMessage();
                          try {
                            const el = (doctorChatComposeRef && doctorChatComposeRef._textarea) || document.querySelector('.dc-compose-input');
                            if (el) { el.style.height = 'auto'; el.blur(); setTimeout(() => el.focus(), 20); }
                          } catch(_) {}
                        } else if (e.key === 'Escape') {
                          if (doctorChatMentionOpen) setDoctorChatMentionOpen(false);
                          else if (doctorChatReplying) setDoctorChatReplying(null);
                        } else if (e.key === 'ArrowDown' && doctorChatMentionOpen) {
                          e.preventDefault();
                        }
                      }}
                      disabled={!doctorChatSpecialty}
                      style={{ width: '100%', padding: '12px 110px 12px 16px', minHeight: 62, maxHeight: 170, borderRadius: 16, border: '1.5px solid #e2e8f0', fontSize: '0.95rem', resize: 'none', lineHeight: 1.5, background: '#fff', boxSizing: 'border-box' }}
                    />
                    <div style={{ position: 'absolute', right: 14, bottom: 10, display: 'inline-flex', alignItems: 'center', gap: 8, pointerEvents: 'none' }}>
                      <span style={{ fontSize: '0.7rem', fontWeight: 800, color: String(doctorChatText || '').length >= 1900 ? '#dc2626' : (String(doctorChatText || '').length >= 1700 ? '#d97706' : '#94a3b8') }}>
                        {String(doctorChatText || '').length}/2000
                      </span>
                    </div>

                    {doctorChatMentionOpen && (
                      <div
                        style={{
                          position: 'absolute', bottom: 'calc(100% + 10px)', left: 0,
                          zIndex: 35, minWidth: 240, maxWidth: 360, maxHeight: 220, overflowY: 'auto',
                          background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 12,
                          padding: 6,
                          boxShadow: '0 12px 28px rgba(15,23,42,0.18)',
                          display: 'flex', flexDirection: 'column', gap: 2, fontSize: '0.8rem'
                        }}
                      >
                        {(() => {
                          const q = String(doctorChatMentionQuery || '').toLowerCase();
                          const list = doctorChatAllSenders.filter((s) => !q || s.name.toLowerCase().includes(q) || (s.dept && s.dept.toLowerCase().includes(q))).slice(0, 8);
                          if (!list.length) return <div style={{ padding: '10px 8px', color: '#94a3b8', fontSize: '0.76rem', fontWeight: 600 }}>No doctors match "{q}"</div>;
                          return list.map((s, i) => (
                            <button
                              key={`men-${s.key}-${i}`}
                              type="button"
                              onClick={() => {
                                const t = String(doctorChatText || '');
                                const before = t.slice(0, doctorChatMentionIdx || 0);
                                const replaced = t.slice(doctorChatMentionIdx || 0).replace(/^@\S*/, `@${s.name} `);
                                setDoctorChatText(before + replaced);
                                setDoctorChatMentionOpen(false);
                                setTimeout(() => { try { const inp = document.querySelector('.dc-compose-input'); if (inp) inp.focus(); } catch(_) {} }, 30);
                              }}
                              style={{ textAlign: 'left', padding: '8px 10px', borderRadius: 8, border: 'none', cursor: 'pointer', background: 'transparent', color: '#0f172a', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}
                              onMouseEnter={(e) => e.currentTarget.style.background = '#fff7ed'}
                              onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                            >
                              <span style={{ width: 22, height: 22, borderRadius: 11, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(234,88,12,0.12)', color: 'var(--primary, #ea580c)', fontSize: '0.68rem', fontWeight: 800 }}>
                                <AtSign size={11} />
                              </span>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</div>
                                {s.dept && <div style={{ fontSize: '0.68rem', color: '#94a3b8', fontWeight: 500 }}>{s.dept}</div>}
                              </div>
                            </button>
                          ));
                        })()}
                      </div>
                    )}
                  </div>
                  <button
                    className="doc-primary dc-send-btn"
                    type="button"
                    onClick={sendDoctorChatMessage}
                    disabled={!doctorChatSpecialty || (!String(doctorChatText || '').trim())}
                    style={{ height: 44, minHeight: 44, padding: '0 22px', borderRadius: 14, gap: 6, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, flex: '0 0 auto' }}
                  >
                    <Send size={16} /> Send
                  </button>
                </div>
              </div>

              {doctorChatDeleteConfirm && (
                <div className="doc-modal-overlay" style={{ zIndex: 80 }} onClick={() => setDoctorChatDeleteConfirm(null)}>
                  <div className="doc-modal-card" style={{ maxWidth: 420 }} onClick={(e) => e.stopPropagation()}>
                    <div className="doc-modal-header" style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 36, height: 36, borderRadius: 10, background: '#fef2f2', color: '#dc2626', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={17} /></div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 900, fontSize: '1rem', color: '#0f172a' }}>Delete this message?</div>
                        <div style={{ fontSize: '0.78rem', marginTop: 2, color: '#64748b' }}>This cannot be undone. Other doctors will no longer see it.</div>
                      </div>
                      <button type="button" className="doc-icon-btn" aria-label="Close delete message dialog" onClick={() => setDoctorChatDeleteConfirm(null)}><X size={16} /></button>
                    </div>
                    <div style={{ padding: '14px 16px', borderRadius: 12, border: '1px solid #f1f5f9', background: '#f8fafc', margin: '0 16px', color: '#334155', fontSize: '0.86rem', lineHeight: 1.5, fontWeight: 500, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {String(doctorChatDeleteConfirm?.body || doctorChatDeleteConfirm?.attachment_name || '').slice(0, 240) || 'Message preview unavailable'}
                    </div>
                    <div style={{ padding: '14px 16px 18px', display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                      <button type="button" className="doc-btn" onClick={() => setDoctorChatDeleteConfirm(null)}>Cancel</button>
                      <button type="button" className="doc-btn danger" style={{ fontWeight: 800, color: '#fff', background: '#dc2626', border: '1px solid #dc2626' }} onClick={() => doctorChatSoftDelete(doctorChatDeleteConfirm)}><Trash2 size={14} /> Delete</button>
                    </div>
                  </div>
                </div>
              )}

              {doctorChatAttPreview && (
                <div className="doc-modal-overlay" style={{ zIndex: 90 }} onClick={() => setDoctorChatAttPreview(null)}>
                  <div style={{ position: 'relative', maxWidth: 960, width: '90vw', maxHeight: '88vh' }} onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="doc-icon-btn" aria-label="Close attachment preview" style={{ position: 'absolute', top: -12, right: -12, zIndex: 3, background: '#0f172a', color: 'white' }} onClick={() => setDoctorChatAttPreview(null)}><X size={18} /></button>
                    {doctorChatAttPreview.kind === 'image' && (
                      <img src={doctorChatAttPreview.src} alt={doctorChatAttPreview.name || ''} style={{ display: 'block', width: '100%', height: 'auto', maxHeight: '88vh', borderRadius: 14, objectFit: 'contain', background: '#0f172a', boxShadow: '0 20px 50px rgba(15,23,42,0.4)' }} />
                    )}
                    <div style={{ textAlign: 'center', paddingTop: 10, fontSize: '0.8rem', color: '#cbd5e1', fontWeight: 700 }}>{doctorChatAttPreview.name || 'Preview'}</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {activeNav === 'patient-records' && patientRecordsView}

        {activeNav === 'labs' && (
          <div className="doctor-grid doc-section">
            {patientCard}
            {labsCard}
          </div>
        )}

        {activeNav === 'certificates' && (
          <div className="doctor-grid doc-section">
            {patientCard}
            {certificatesCard}
          </div>
        )}

        {activeNav === 'profile' && doctorProfileView}

        <div className="doc-print-area">
        {printTarget && (
          <div className="doc-print-sheet">
            <div className="doc-print-header">
              <div>
                <div className="doc-print-brand">PASCUALINGA</div>
                <div className="doc-print-meta">Prescription</div>
              </div>
              <div className="doc-print-meta">{printTarget.created_at || printTarget.createdAt ? new Date(printTarget.created_at || printTarget.createdAt).toLocaleString() : new Date().toLocaleString()}</div>
            </div>

            <div className="doc-print-card">
              <div className="doc-print-title">Patient</div>
              <div className="doc-print-meta"><strong>Name:</strong> {selectedPatient ? `${selectedPatient.firstName} ${selectedPatient.lastName}` : 'Patient'}</div>
              <div className="doc-print-meta"><strong>Email:</strong> {selectedPatient?.email || ''}</div>
              <div className="doc-print-meta"><strong>Doctor:</strong> {printTarget.doctorName || doctorName}</div>
              {printTarget.diagnosis && <div className="doc-print-meta"><strong>Diagnosis:</strong> {printTarget.diagnosis}</div>}
              {printTarget.instructions && <div className="doc-print-meta"><strong>Instructions:</strong> {printTarget.instructions}</div>}
            </div>

            <div className="doc-print-card">
              <div className="doc-print-title">Medication</div>
              <table className="doc-print-table">
                <thead>
                  <tr>
                    <th>Medication</th>
                    <th>Dosage</th>
                    <th>Frequency</th>
                    <th>Duration</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {(printTarget.items || []).map((it, idx) => (
                    <tr key={idx}>
                      <td>{it.medication}</td>
                      <td>{it.dosage}</td>
                      <td>{it.frequency}</td>
                      <td>{it.duration}</td>
                      <td>{it.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="doc-print-signature">
              <div className="doc-print-signature-line">{printTarget.doctorName || doctorName}</div>
            </div>
          </div>
        )}
        {printCertificateTarget && (
          <div className="doc-print-sheet">
            <div className="doc-print-header">
              <div>
                <div className="doc-print-brand">PASCUALINGA</div>
                <div className="doc-print-meta">Medical Certificate</div>
              </div>
              <div className="doc-print-meta">{printCertificateTarget.created_at || printCertificateTarget.createdAt ? new Date(printCertificateTarget.created_at || printCertificateTarget.createdAt).toLocaleString() : new Date().toLocaleString()}</div>
            </div>

            <div className="doc-print-card">
              <div className="doc-print-title">Patient</div>
              <div className="doc-print-meta"><strong>Name:</strong> {selectedPatient ? `${selectedPatient.firstName} ${selectedPatient.lastName}` : 'Patient'}</div>
              <div className="doc-print-meta"><strong>Email:</strong> {selectedPatient?.email || ''}</div>
              <div className="doc-print-meta"><strong>Doctor:</strong> {printCertificateTarget.doctorName || doctorName}</div>
            </div>

            <div className="doc-print-card">
              <div className="doc-print-title">Details</div>
              <div className="doc-print-meta"><strong>Purpose:</strong> {printCertificateTarget.purpose}</div>
              {printCertificateTarget.diagnosis && <div className="doc-print-meta"><strong>Diagnosis / Findings:</strong> {printCertificateTarget.diagnosis}</div>}
              {printCertificateTarget.recommendations && <div className="doc-print-meta"><strong>Recommendations:</strong> {printCertificateTarget.recommendations}</div>}
              {printCertificateTarget.valid_until && <div className="doc-print-meta"><strong>Valid Until:</strong> {new Date(printCertificateTarget.valid_until).toLocaleDateString()}</div>}
            </div>

            <div className="doc-print-signature">
              <div className="doc-print-signature-line">{printCertificateTarget.doctorName || doctorName}</div>
            </div>
          </div>
        )}

        </div>

        <PatientFullRecordModal
          open={centralRecordOpen}
          onClose={() => setCentralRecordOpen(false)}
          patientId={centralRecordPatientId}
          patientLabel={centralRecordPatientLabel}
          role="doctor"
          user={currentUser}
          extraHeaders={authHeaders}
        />

        {showFullRecord && (
          <div className="doc-modal-overlay" onClick={() => setShowFullRecord(false)}>
            <div className="doc-modal-card doc-modal-lg" onClick={(e) => e.stopPropagation()}>
              <div className="doc-modal-header" style={{display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', borderBottom: '1px solid var(--border)', paddingBottom: '12px'}}>
                <div className="doc-modal-title">Full Medical Record</div>
                <button type="button" className="doc-icon-btn" aria-label="Close full patient record" onClick={() => setShowFullRecord(false)}>
                  <X size={18} />
                </button>
              </div>
              
              <div className="doc-record-content" style={{maxHeight: '65vh', overflowY: 'auto', paddingRight: '10px'}}>
                <div style={{marginBottom: '20px'}}>
                  <h3 style={{fontSize: '1rem', fontWeight: '900', marginBottom: '8px'}}>Patient Information</h3>
                  <div className="doc-patient-grid">
                    <div className="doc-pill"><span className="doc-pill-k">Name</span><span className="doc-pill-v">{activePatientName}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Email</span><span className="doc-pill-v">{activePatientMeta.email || '—'}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Contact</span><span className="doc-pill-v">{activePatientMeta.contact || '—'}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Allergies</span><span className="doc-pill-v">{activePatientMeta.allergies || '—'}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Blood Type</span><span className="doc-pill-v">{selectedPatient?.bloodType || '—'}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Diagnosis</span><span className="doc-pill-v">{selectedPatient?.diagnosis || '—'}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Ward</span><span className="doc-pill-v">{selectedPatient?.wardNumber || '—'}</span></div>
                    <div className="doc-pill"><span className="doc-pill-k">Admission</span><span className="doc-pill-v">{selectedPatient?.admissionStatus || '—'}</span></div>
                  </div>
                </div>

                <div className="doc-timeline">
                  <h3 style={{fontSize: '1rem', fontWeight: '900', marginBottom: '12px'}}>Medical History Timeline</h3>
                  {[
                    ...notes.map((n) => ({ ...n, _kind: 'note' })),
                    ...prescriptions.map((p) => ({ ...p, _kind: 'prescription' })),
                    ...labResults.map((r) => ({ ...r, _kind: 'lab' })),
                    ...certificates.map((c) => ({ ...c, _kind: 'certificate' }))
                  ]
                    .sort(
                      (a, b) =>
                        new Date(b.created_at || b.createdAt || b.timestamp || 0) -
                        new Date(a.created_at || a.createdAt || a.timestamp || 0)
                    )
                    .map((item, idx) => {
                      const kind = item._kind;
                      const dateStr = new Date(item.created_at || item.createdAt || item.timestamp || Date.now()).toLocaleString();
                      const doctorLabel = item.doctorName || item.doctor_name || item.uploaded_by || doctorName;

                      return (
                        <div key={item.id || idx} className="doc-timeline-item" style={{
                          borderLeft: `4px solid ${kind === 'note' ? '#2563eb' : kind === 'lab' ? '#7e22ce' : '#16a34a'}`,
                          borderRadius: '8px', 
                          padding: '16px', 
                          marginBottom: '20px', 
                          background: '#ffffff',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
                          position: 'relative'
                        }}>
                          <div style={{
                            position: 'absolute',
                            left: '-10px',
                            top: '20px',
                            width: '16px',
                            height: '16px',
                            borderRadius: '50%',
                            background: kind === 'note' ? '#2563eb' : kind === 'lab' ? '#7e22ce' : '#16a34a',
                            border: '3px solid #f8fafc'
                          }}></div>

                          <div style={{display: 'flex', justifyContent: 'space-between', marginBottom: '12px', alignItems: 'center'}}>
                            <div style={{fontWeight: '900', color: kind === 'note' ? '#2563eb' : kind === 'lab' ? '#7e22ce' : '#16a34a', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1rem'}}>
                              {kind === 'note' && <FileText size={18} />}
                              {kind === 'prescription' && <ClipboardCheck size={18} />}
                              {kind === 'lab' && <Search size={18} />}
                              {kind === 'certificate' && <FileText size={18} />}
                              <span style={{textTransform: 'uppercase', letterSpacing: '0.5px'}}>
                                {kind === 'note' && 'Consultation Note'}
                                {kind === 'prescription' && 'Prescription'}
                                {kind === 'lab' && (item.type || 'Result')}
                                {kind === 'certificate' && 'Medical Certificate'}
                              </span>
                            </div>
                            <div style={{fontSize: '0.8rem', color: '#64748b', fontWeight: '600'}}>
                              {dateStr} • Dr. {doctorLabel}
                            </div>
                          </div>

                          {kind === 'note' && (
                            <div style={{display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.9rem'}}>
                              {item.vitals && Object.values(item.vitals).some((v) => v) && (
                                <div style={{display: 'flex', gap: '10px', flexWrap: 'wrap', padding: '8px', background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0'}}>
                                  {item.vitals.bp && <div><strong>BP:</strong> {item.vitals.bp}</div>}
                                  {item.vitals.hr && <div><strong>HR:</strong> {item.vitals.hr}</div>}
                                  {item.vitals.temp && <div><strong>Temp:</strong> {item.vitals.temp}</div>}
                                  {item.vitals.weight && <div><strong>Wt:</strong> {item.vitals.weight}</div>}
                                </div>
                              )}
                              {item.subjective && <div><strong style={{color: '#475569'}}>S:</strong> {item.subjective}</div>}
                              {item.objective && <div><strong style={{color: '#475569'}}>O:</strong> {item.objective}</div>}
                              {item.assessment && <div><strong style={{color: '#475569'}}>A:</strong> {item.assessment}</div>}
                              {item.plan && <div><strong style={{color: '#475569'}}>P:</strong> {item.plan}</div>}
                              {item.vaccinationHistory && <div><strong style={{color: '#475569'}}>Vaccinations:</strong> {item.vaccinationHistory}</div>}
                              {item.heartRateRhythm && <div><strong style={{color: '#475569'}}>HR Rhythm:</strong> {item.heartRateRhythm}</div>}
                              {item.ecgNotes && <div><strong style={{color: '#475569'}}>ECG:</strong> {item.ecgNotes}</div>}
                              {item.lesionType && <div><strong style={{color: '#475569'}}>Lesion:</strong> {item.lesionType}</div>}
                              {item.affectedArea && <div><strong style={{color: '#475569'}}>Affected Area:</strong> {item.affectedArea}</div>}
                            </div>
                          )}

                          {kind === 'prescription' && (
                            <div style={{fontSize: '0.9rem'}}>
                              {item.diagnosis && <div style={{marginBottom: '4px'}}><strong>Diagnosis:</strong> {item.diagnosis}</div>}
                              {item.instructions && <div style={{marginBottom: '8px'}}><strong>Instructions:</strong> {item.instructions}</div>}
                              <div style={{background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0', padding: '10px'}}>
                                {(item.items || []).map((rx, rIdx) => (
                                  <div key={rIdx} style={{borderBottom: rIdx < (item.items || []).length - 1 ? '1px solid #f1f5f9' : 'none', paddingBottom: rIdx < (item.items || []).length - 1 ? '6px' : '0', marginBottom: rIdx < (item.items || []).length - 1 ? '6px' : '0'}}>
                                    <strong>{rx.medication}</strong> {rx.dosage} • {rx.frequency} ({rx.duration})
                                    {rx.notes && <span style={{color: '#64748b'}}> - {rx.notes}</span>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {kind === 'lab' && (
                            <div style={{fontSize: '0.9rem'}}>
                              <div style={{marginBottom: '6px'}}><strong>Title:</strong> {item.title}</div>
                              {item.result_date && <div style={{marginBottom: '6px'}}><strong>Date:</strong> {new Date(item.result_date).toLocaleDateString()}</div>}
                              <MedicalFileLink href={item.url} target="_blank" rel="noreferrer" style={{ color: '#2563eb', fontWeight: 800 }}>
                                Open file
                              </MedicalFileLink>
                            </div>
                          )}

                          {kind === 'certificate' && (
                            <div style={{fontSize: '0.9rem'}}>
                              <div style={{marginBottom: '6px'}}><strong>Purpose:</strong> {item.purpose}</div>
                              {item.diagnosis && <div style={{marginBottom: '6px'}}><strong>Diagnosis / Findings:</strong> {item.diagnosis}</div>}
                              {item.recommendations && <div style={{marginBottom: '6px'}}><strong>Recommendations:</strong> {item.recommendations}</div>}
                              {item.valid_until && <div><strong>Valid Until:</strong> {new Date(item.valid_until).toLocaleDateString()}</div>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  {notes.length === 0 && prescriptions.length === 0 && labResults.length === 0 && certificates.length === 0 && (
                    <div className="doc-muted" style={{textAlign: 'center', padding: '20px'}}>No records found for this patient.</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {videoModalOpen && (
          <div
            className="doc-modal-overlay"
            style={{ padding: 'clamp(6px, 1vh, 14px)' }}
            onClick={() => {
              setVideoModalOpen(false);
              setVideoMeetingUrl('');
              setVideoMeetingTitle('');
            }}
          >
            <div
              className="doc-modal-card"
              onClick={(e) => e.stopPropagation()}
              style={{ width: 'min(1780px, 98vw)', height: '98vh', maxHeight: '98vh', display: 'flex', flexDirection: 'column' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexShrink: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <div className="doc-modal-title" style={{ margin: 0 }}>
                    {videoMeetingTitle || 'Video Consultation'}
                  </div>
                  <button
                    type="button"
                    className="doc-icon-btn"
                    style={{ background: '#ecfeff', color: '#155e75', borderColor: 'rgba(21,94,117,0.18)', padding: '6px 10px', fontSize: '12px', fontWeight: 700 }}
                    onClick={() => {
                      const wrap = document.getElementById('doctor-video-wrapper');
                      if (wrap && wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
                    }}
                    title="Enter Fullscreen (FHD video view)"
                  >
                    <Maximize2 size={14} style={{ display: 'inline-block', verticalAlign: '-2px', marginRight: 4 }} /> Fullscreen
                  </button>
                  <button
                    type="button"
                    className="doc-icon-btn"
                    style={{ background: '#e0f2fe', color: '#0369a1', borderColor: 'rgba(3,105,161,0.2)', padding: '6px 10px', fontSize: '12px', fontWeight: 700 }}
                    onClick={() => window.open(videoMeetingUrl, '_blank')}
                    title="Troubleshooting: Open in new tab"
                  >
                    Open in New Tab
                  </button>
                  <button
                    type="button"
                    className="doc-icon-btn"
                    style={{ background: '#fef2f2', color: '#dc2626', borderColor: 'rgba(220,38,38,0.2)', padding: '6px 10px', fontSize: '12px', fontWeight: 700 }}
                    onClick={() => window.open('https://test.webrtc.org/', '_blank')}
                    title="Test Camera/Mic Hardware"
                  >
                    Test Hardware
                  </button>
                </div>
                <button
                  type="button"
                  className="doc-icon-btn"
                  onClick={() => {
                    setVideoModalOpen(false);
                    setVideoMeetingUrl('');
                    setVideoMeetingTitle('');
                  }}
                  title="Close"
                >
                  <X size={16} />
                </button>
              </div>
              <div id="doctor-video-wrapper" style={{ flex: 1, marginTop: 8, borderRadius: 12, overflow: 'hidden', border: '1px solid #e2e8f0', minHeight: 0 }}>
                {(() => {
                  const url = String(videoMeetingUrl || '').trim();
                  const looksValid = /^https?:\/\//i.test(url) && /[a-z0-9\-]+\.[a-z]{2,}/i.test(url);
                  if (!looksValid) {
                    return (
                      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(180deg,#f8fafc,#eef2f7)', padding: 'clamp(20px, 4vh, 60px)' }}>
                        <div style={{ maxWidth: 620, textAlign: 'center' }}>
                          <div style={{ width: 54, height: 54, borderRadius: 27, background: '#fff', border: '1px solid #e2e8f0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#ea580c', boxShadow: '0 10px 30px rgba(234,88,12,0.12)' }}>
                            <Video size={24} />
                          </div>
                          <div style={{ marginTop: 16, fontSize: '1.08rem', fontWeight: 800, color: '#0f172a' }}>Video Call Not Ready Yet</div>
                          <div style={{ marginTop: 6, color: '#475569', lineHeight: 1.55, fontSize: '0.88rem' }}>
                            The teleconsultation room has not been started or the room link could not be retrieved. Please try:
                          </div>
                          <ul style={{ marginTop: 14, textAlign: 'left', paddingLeft: 18, color: '#334155', fontSize: '0.86rem', lineHeight: 1.7, listStyle: 'disc' }}>
                            <li>Ask the patient to tap <b>"Join Video Call"</b> again if you are the doctor.</li>
                            <li>Try <b>Open in New Tab</b> button if a room URL exists but iframe is blocked by browser privacy settings.</li>
                            <li>Run <b>Test Hardware</b> to verify camera/mic permissions are allowed for this site.</li>
                            <li>Check hospital network firewall settings — ensure <code>*.daily.co</code> + <code>*.sydney.twilio.com</code> are whitelisted on port 443.</li>
                            <li>If using Safari, enable <b>Settings → Privacy → Allow cross-site tracking</b> temporarily for iframe-based calls.</li>
                          </ul>
                        </div>
                      </div>
                    );
                  }
                  return (
                    <EmbeddedJitsiMeeting meetingUrl={url} title="Video Consultation" />
                  );
                })()}
              </div>
            </div>
          </div>
        )}

        {orderModal}
        {billOutModal}
        </div>
      </main>
    </div>
  );
}

export default DoctorDashboard;

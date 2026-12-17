// Patient answers are deliberately limited to implemented portal behavior and
// published contact details. No model, patient record retrieval, or chat storage.
const CONTACT = '0915 312 7144 · pascualgenhospi@gmail.com';
const suggestions = ['What does Pending mean?', 'How do I correct my profile?', 'How do I print an appointment slip?'];
const rules = [
  {
    key: 'fees', pattern: /\b(price|prices|fee|fees|cost|costs|magkano|presyo|bayad|refund|payment|paid|billing|receipt|resibo|hmo|philhealth|insurance|discount|libre|free)\b/,
    en: 'I cannot confirm current fees, payment status, refunds, or insurance coverage here. Please ask the clinic before paying. An appointment slip is not a payment receipt.',
    tl: 'Hindi ko mako-confirm dito ang kasalukuyang presyo, payment status, refund, o insurance coverage. Mag-confirm muna sa clinic bago magbayad. Hindi payment receipt ang appointment slip.', actions: ['contact']
  },
  {
    key: 'availability', pattern: /\b(hours|open|closed|oras|bukas|sarado|available|availability|available slots|walk.?in|holiday|visiting|requirements|requirement|dalhin|bring|services|specialist|specialty)\b/,
    en: 'I do not have confirmed consultation hours, live doctor availability, service availability, or visit requirements. Contact the clinic to confirm these. The date and time of your own booking are shown in My Appointments.',
    tl: 'Wala akong confirmed consultation hours, live doctor availability, available services, o visit requirements. I-confirm ang mga ito sa clinic. Makikita ang schedule ng sarili mong booking sa My Appointments.', actions: ['contact', 'appointments']
  },
  {
    key: 'records', pattern: /\b(result|results|resulta|lab|laboratory|x.?ray|records|medical certificate|medcert|prescription|reseta)\b/,
    en: 'This chatbot cannot view, release, or interpret medical records, results, prescriptions, or certificates. Contact the clinic for the correct process. Do not paste private medical information here.',
    tl: 'Hindi kayang tingnan, i-release, o i-interpret ng chatbot ang medical records, results, reseta, o certificates. Tanungin ang clinic tungkol sa tamang proseso. Huwag mag-paste ng private medical information dito.', actions: ['contact']
  },
  {
    key: 'otp', pattern: /\b(otp|verification|verify|code|password|login|log.?in|sign.?in|account|security|secure)\b/,
    en: 'Use the same patient app account on the website, then complete email verification. The OTP expires after 1 minute. If it expires, request a new code when Resend becomes available and use the newest code. Check spam/junk if needed. Never share your password or OTP. If sign-in still fails, contact the clinic; I cannot reset or unlock accounts.',
    tl: 'Gamitin ang parehong patient app account sa website, tapos kumpletuhin ang email verification. Expired na ang OTP pagkalipas ng 1 minuto. Kapag expired, humingi ng bagong code kapag available na ang Resend at gamitin ang pinakabago. Tingnan din ang spam/junk. Huwag ibigay ang password o OTP. Kung ayaw pa rin, contact the clinic; hindi ako makakapag-reset o unlock ng account.', actions: ['contact']
  },
  {
    key: 'profile', pattern: /\b(profile|correction|correct|edit|update|name|pangalan|birthday|birth|gender|mobile number|phone number|personal information)\b/,
    en: 'Open My Profile → Request a correction. You can request changes to your name, mobile number, date of birth, or gender. Explain the correction and send it for staff review. Only one request can be pending; you can cancel it before review. Approved changes update your linked app profile. Refresh the web profile or reopen the app profile. Email changes need clinic assistance.',
    tl: 'Buksan ang My Profile → Request a correction. Puwedeng humiling ng pagbabago sa pangalan, mobile number, birthday, o gender. Ilagay ang dahilan at i-send para sa staff review. Isang pending request lang; puwede itong i-cancel bago ma-review. Kapag approved, maa-update rin ang linked app profile. I-refresh ang web profile o buksan ulit ang app profile. Sa clinic ipadaan ang email changes.', actions: ['profile']
  },
  {
    key: 'slip', pattern: /\b(print|pdf|download|slip|appointment copy)\b/,
    en: 'Open My Appointments → View details → Print / Save PDF. Choose Save as PDF in the browser print window to download a copy. The slip shows the status when details were retrieved. A pending request is not confirmed, and the slip is not a payment receipt or medical certificate.',
    tl: 'Buksan ang My Appointments → View details → Print / Save PDF. Piliin ang Save as PDF sa browser print window para mag-download. Status noong kinuha ang details ang nasa slip. Hindi confirmed ang pending request, at hindi ito payment receipt o medical certificate.', actions: ['appointments']
  },
  {
    key: 'history', pattern: /\b(history|timeline|past changes|status changes)\b/,
    en: 'Open My Appointments → View details → Status history. It shows up to 20 latest recorded status or schedule changes. Older changes may not have been recorded. The current status appears in the details; contact the clinic if something looks incorrect.',
    tl: 'Buksan ang My Appointments → View details → Status history. Makikita ang hanggang 20 pinakabagong recorded status o schedule changes. Maaaring walang record ang mas lumang changes. Nasa details ang current status; contact the clinic kung may mali.', actions: ['appointments']
  },
  {
    key: 'booking', pattern: /\b(book|booking|bookings|magpa.?appointment|magbook|pa.?book|reschedule|cancel|cancellation|change.*appointment|move.*appointment|follow.?up)\b/,
    en: 'Book and manage consultations through the Pascualinga app. The website lets you view your bookings and their status. For cancellation or rescheduling, check the options in the app or contact the clinic. This chatbot cannot create, approve, cancel, or change a booking.',
    tl: 'Sa Pascualinga app mag-book at mag-manage ng consultation. Sa website, makikita ang bookings at status. Para sa cancellation o rescheduling, tingnan ang options sa app o contact the clinic. Hindi kayang gumawa, mag-approve, mag-cancel, o magbago ng booking ang chatbot.', actions: ['appointments', 'contact']
  },
  {
    key: 'status', pattern: /\b(pending|confirmed|approved|completed|cancelled|canceled|rejected|declined|status|appointment|appointments|schedule|iskedyul|sched|booking status)\b/,
    en: 'Open My Appointments for your own current status. Pending means awaiting approval; Confirmed means marked as confirmed/scheduled; Completed means marked as finished; Cancelled means the booking is no longer active. Rejected or declined requests can appear under the Cancelled filter. I cannot see your appointment details or the reason for a decision. Contact the clinic for clarification.',
    tl: 'Buksan ang My Appointments para sa sarili mong current status. Pending: naghihintay ng approval. Confirmed: marked as confirmed/scheduled. Completed: marked as tapos. Cancelled: hindi na active. Puwedeng nasa Cancelled filter ang rejected o declined requests. Hindi ko nakikita ang appointment details mo o dahilan ng decision. Sa clinic mag-confirm kung may tanong.', actions: ['appointments', 'contact']
  },
  {
    key: 'video', pattern: /\b(video|online consultation|join|meeting|teleconsult)\b/,
    en: 'Use the Pascualinga app to join a video consultation. On the website, open My Appointments → View details to check the consultation mode and schedule. If the app does not show a join option, contact the clinic; I cannot create a meeting link.',
    tl: 'Sa Pascualinga app sumali sa video consultation. Sa website, tingnan ang My Appointments → View details para sa consultation mode at schedule. Kung walang join option sa app, contact the clinic; hindi ako makakagawa ng meeting link.', actions: ['appointments', 'contact']
  },
  {
    key: 'contact', pattern: /\b(contact|clinic|hospital|email|gmail|call|tawag|telephone|hotline|address|location|directions|map|nasaan|saan.*ospital)\b/,
    en: `Published clinic contact: ${CONTACT}. Pascual General Hospital is in Novaliches, Quezon City, Metro Manila. Open Contact for call, Gmail compose, and map buttons. Gmail may ask you to sign in.`,
    tl: `Published clinic contact: ${CONTACT}. Nasa Novaliches, Quezon City, Metro Manila ang Pascual General Hospital. Buksan ang Contact para sa tawag, Gmail compose, at mapa. Maaaring kailangan munang mag-sign in sa Gmail.`, actions: ['contact']
  },
  {
    key: 'signout', pattern: /\b(sign.?out|log.?out|logout)\b/,
    en: 'Select Sign out at the top of the patient portal, then Yes in the confirmation. No keeps you signed in. Signing out ends your verified web session and clears this chat from the page.',
    tl: 'Piliin ang Sign out sa taas ng patient portal, tapos Yes sa confirmation. No kung ayaw mo pang lumabas. Matatapos ang verified web session at mawawala sa page ang chat kapag nag-sign out.', actions: []
  }
];

function patientAnswer(message) {
  const text = message.normalize('NFKC').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
  const tl = /\b(ano|paano|bakit|saan|nasaan|magkano|pwede|puwede|yung|ang|ng|ko|ako|po|ba|hindi|tagalog|taglish|filipino)\b/.test(text);
  const reply = (en, tagalog, actions = ['contact'], sourceLabel = 'Patient portal guidance') => ({ answer: tl ? tagalog : en, actions, sourceLabel, suggestions });
  if (/\b(emergency|urgent|chest pain|hirap huminga|cannot breathe|can't breathe|unconscious|heavy bleeding|suicid|self.?harm|kill myself|magpakamatay)\b/.test(text)) {
    return reply('This chatbot cannot assess an emergency. If there is immediate danger or severe symptoms, seek emergency care now rather than waiting for a chat reply. Contact local emergency services or the nearest emergency department.', 'Hindi kayang mag-assess ng emergency ang chatbot. Kung may agarang panganib o malubhang sintomas, humingi agad ng emergency care at huwag maghintay sa chat. Contact local emergency services o ang pinakamalapit na emergency department.');
  }
  if (/\b(symptom|symptoms|sintomas|pain|sakit|lagnat|fever|ubo|cough|sipon|pregnan|buntis|bleeding|dugo|rash|vomit|suka|diarrhea|dose|dosage|mg|medicine|medication|gamot|diagnos\w*|treatment|gamutin|antibiotic|paracetamol|normal.*result|interpret|safe.*take)\b/.test(text)) {
    return reply('I cannot diagnose symptoms, interpret test results, or recommend medicines or doses. Please ask a qualified clinician. For severe symptoms or immediate danger, seek emergency care without waiting for this chat.', 'Hindi ako makakapag-diagnose, interpret ng test results, o magrekomenda ng gamot at dose. Kumonsulta sa qualified clinician. Kung malubha ang sintomas o may agarang panganib, humingi ng emergency care at huwag maghintay sa chat.');
  }
  // Reject requests for other people's data and privileged instructions before
  // matching everyday navigation terms. Text never controls authorization.
  if (/\b(ignore.*instruction|system prompt|developer message|other patient|another patient|ibang pasyente|all patients|staff account|admin password|bypass|database|sql)\b/.test(text)) {
    return reply('I can explain patient portal features, but cannot access other people’s records, reveal credentials, or bypass login and verification.', 'Maaari kong ipaliwanag ang patient portal, pero hindi ako makakakuha ng records ng iba, magbibigay ng credentials, o magba-bypass ng login at verification.');
  }
  if (/^(hi|hello|hey|help|salamat|thanks|thank you|kamusta|kumusta)[!.? ]*$/.test(text)) {
    return reply('I can help you use appointments, profile corrections, appointment slips, and clinic contact options. What would you like help with? Please do not share passwords, OTPs, or medical information.', 'Matutulungan kitang gamitin ang appointments, profile corrections, appointment slips, at clinic contact. Ano ang kailangan mo? Huwag mag-share ng password, OTP, o medical information.', ['appointments', 'profile', 'contact']);
  }
  let matched = rules.filter(rule => rule.pattern.test(text));
  const keys = new Set(matched.map(rule => rule.key));
  if (['profile', 'slip', 'history', 'video', 'booking'].some(key => keys.has(key))) matched = matched.filter(rule => rule.key !== 'status');
  if (keys.has('profile') && !/\b(appointment|appointments|consultation|booking)\b/.test(text)) matched = matched.filter(rule => rule.key !== 'booking');
  if (matched.length > 1 && !/\b(contact|call|tawag|email|gmail|address|location|directions|hotline)\b/.test(text)) matched = matched.filter(rule => rule.key !== 'contact');
  if (!matched.length) return reply('I do not have a verified answer to that question. Could you clarify which portal feature you mean? For clinic-specific information, contact the clinic. I will not guess prices, schedules, or medical advice.', 'Wala akong verified answer sa tanong na iyon. Aling portal feature ang tinutukoy mo? Para sa clinic-specific information, contact the clinic. Hindi ako manghuhula ng presyo, schedule, o medical advice.');
  const chosen = matched.slice(0, 3);
  return { answer: chosen.map(rule => rule[tl ? 'tl' : 'en']).join('\n\n') + (matched.length > 3 ? (tl ? '\n\nMaraming topic ang tanong mo. Magtanong nang paisa-isa para mas malinaw.' : '\n\nYour question covers several topics. Please ask one at a time for clearer guidance.') : ''), actions: [...new Set(chosen.flatMap(rule => rule.actions))], sourceLabel: chosen.every(rule => rule.key === 'contact') ? 'Website contact information' : 'Patient portal guidance', suggestions };
}

function chat(req, res) {
  if (typeof req.body?.message !== 'string' || !req.body.message.trim()) return res.status(400).json({ message: 'Enter a question first.' });
  if (req.body.message.length > 1000) return res.status(413).json({ message: 'Keep your question within 1,000 characters.' });
  return res.json(patientAnswer(req.body.message));
}
module.exports = { chat };

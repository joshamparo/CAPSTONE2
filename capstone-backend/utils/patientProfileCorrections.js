const prisma = require('./prisma');
const { recordActivity } = require('./activityAudit');
const { resolveOwnedPatient } = require('./patientOwnership');
const { sendError } = require('./httpErrors');
const fields = ['first_name', 'last_name', 'contact_number', 'date_of_birth', 'gender'];
const selection = { id: true, first_name: true, last_name: true, contact_number: true, date_of_birth: true, gender: true };
const fail = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const valueOf = (key, value) => key === 'date_of_birth' && value ? new Date(value).toISOString().slice(0,10) : String(value || '');
const patientSnapshot = patient => Object.fromEntries(fields.map(key => [key, valueOf(key,patient[key])]));
const publicColumns = 'id, proposed, original, reason, status, review_note AS "reviewNote", created_at AS "createdAt", reviewed_at AS "reviewedAt"';

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length || Object.keys(input).some(key => !fields.includes(key))) throw fail('Choose only the supported profile fields.');
  const out = {};
  for (const [key, raw] of Object.entries(input)) {
    if (typeof raw !== 'string') throw fail('Profile values must be text.');
    const value = raw.trim().replace(/\s+/g,' ');
    if (['first_name','last_name'].includes(key) && !/^[\p{L}\p{M}][\p{L}\p{M} .'’-]{0,79}$/u.test(value)) throw fail('Enter a valid name of up to 80 characters.');
    if (key==='contact_number' && !/^(09\d{9}|\+?639\d{9})$/.test(value)) throw fail('Enter a Philippine mobile number: 09XXXXXXXXX or +639XXXXXXXXX.');
    if (key==='gender' && !['Male','Female','Other'].includes(value)) throw fail('Choose Male, Female, or Other.');
    if (key==='date_of_birth') {
      const date=new Date(value+'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==value || value<'1900-01-01' || value>new Date().toISOString().slice(0,10)) throw fail('Enter a valid date of birth.');
    }
    out[key]=value;
  }
  return out;
}

async function lockedPatient(tx,id) {
  await tx.$queryRawUnsafe('SELECT id FROM public.patients WHERE id=$1::uuid FOR UPDATE',id);
  const patient=await tx.patients.findUnique({where:{id},select:selection});
  if(!patient) throw fail('Patient record not found.',404);
  return patient;
}
async function appAccount(tx,email) {
  const rows=await tx.$queryRawUnsafe(`SELECT id::text,name,contact_number::text,birthday::text FROM public.accounts
    WHERE lower(email)=lower($1) AND lower(trim(roles))='patient' ORDER BY id FOR UPDATE`,email);
  if(rows.length>1) throw fail('More than one app profile matches this account. Please contact the clinic.',409);
  return rows[0] || null;
}
function appKeys(proposed) {
  return [...new Set(Object.keys(proposed).flatMap(key=>key==='first_name'||key==='last_name'?['name']:key==='contact_number'?['contact_number']:key==='date_of_birth'?['birthday']:[]))];
}

async function listMine(req,res) {
  try {
    const owner=await resolveOwnedPatient(prisma,req.auth);
    const rows=await prisma.$queryRawUnsafe(`SELECT ${publicColumns} FROM public.patient_profile_corrections WHERE patient_id=$1::uuid ORDER BY created_at DESC LIMIT 20`,owner.id);
    res.json({items:rows});
  } catch(error){sendError(res,error,'Unable to load correction requests.');}
}
async function submit(req,res) {
  try {
    const proposed=validate(req.body?.changes);
    const reason=String(req.body?.reason||'').trim();
    if(reason.length<10||reason.length>500) throw fail('Explain the correction in 10–500 characters.');
    const owner=await resolveOwnedPatient(prisma,req.auth);
    const item=await prisma.$transaction(async tx=>{
      const patient=await lockedPatient(tx,owner.id);
      const [pending]=await tx.$queryRawUnsafe(`SELECT id FROM public.patient_profile_corrections WHERE patient_id=$1::uuid AND status='pending'`,owner.id);
      if(pending)throw fail('You already have a pending request. Wait for review or cancel it first.',409);
      const [count]=await tx.$queryRawUnsafe(`SELECT count(*)::int AS count FROM public.patient_profile_corrections WHERE patient_id=$1::uuid AND created_at>now()-interval '1 day'`,owner.id);
      if(count.count>=5)throw fail('You have reached the daily request limit. Please try again tomorrow.',429);
      const original=patientSnapshot(patient);
      for(const key of Object.keys(proposed))if(proposed[key]===original[key])delete proposed[key];
      if(!Object.keys(proposed).length)throw fail('Make a change before submitting your request.');
      const account=await appAccount(tx,req.auth.email);
      const [created]=await tx.$queryRawUnsafe(`INSERT INTO public.patient_profile_corrections
        (patient_id,requester_auth_id,requester_email,proposed,original,app_original,reason)
        VALUES ($1::uuid,$2::uuid,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7) RETURNING ${publicColumns}`,
        owner.id,req.auth.authUserId,req.auth.email,JSON.stringify(proposed),JSON.stringify(original),JSON.stringify(account),reason);
      return created;
    },{maxWait:5000,timeout:15000});
    res.status(201).json(item);
  }catch(error){sendError(res,error,'Unable to submit the correction request.');}
}
async function cancel(req,res) {
  try{
    if(!uuid(req.params.id))throw fail('Invalid request reference.');
    const owner=await resolveOwnedPatient(prisma,req.auth);
    const rows=await prisma.$queryRawUnsafe(`UPDATE public.patient_profile_corrections SET status='cancelled',reviewed_at=now()
      WHERE id=$1::uuid AND patient_id=$2::uuid AND status='pending' RETURNING id`,req.params.id,owner.id);
    if(!rows.length)throw fail('This request is no longer pending. Refresh to see its status.',409);
    res.json({ok:true});
  }catch(error){sendError(res,error,'Unable to cancel the request.');}
}
async function listForStaff(req,res){
  try{
    const status=String(req.query.status||'pending');
    if(!['pending','approved','rejected','cancelled'].includes(status))throw fail('Choose a valid request status.');
    const page=Math.min(10000,Math.max(1,parseInt(req.query.page,10)||1));
    const rows=await prisma.$queryRawUnsafe(`SELECT c.id,c.patient_id AS "patientId",p.first_name||' '||p.last_name AS "patientName",
      c.proposed,c.original,c.reason,c.status,c.review_note AS "reviewNote",c.created_at AS "createdAt",c.reviewed_at AS "reviewedAt"
      FROM public.patient_profile_corrections c JOIN public.patients p ON p.id=c.patient_id
      WHERE c.status=$1 ORDER BY c.created_at DESC,c.id LIMIT 6 OFFSET $2`,status,(page-1)*5);
    res.json({items:rows.slice(0,5),page,hasMore:rows.length>5});
  }catch(error){sendError(res,error,'Unable to load profile correction requests.');}
}
async function review(req,res){
  try{
    if(!uuid(req.params.id))throw fail('Invalid request reference.');
    const decision=req.body?.decision;
    const note=String(req.body?.note||'').trim();
    if(!['approved','rejected'].includes(decision)||note.length>500||(decision==='rejected'&&note.length<5))throw fail('Choose a decision and provide a short explanation for a rejection.');
    await prisma.$transaction(async tx=>{
      const [request]=await tx.$queryRawUnsafe('SELECT * FROM public.patient_profile_corrections WHERE id=$1::uuid FOR UPDATE',req.params.id);
      if(!request)throw fail('Request not found.',404);
      if(request.status!=='pending')throw fail('This request was already reviewed or cancelled. Refresh the list.',409);
      if(decision==='approved'){
        const proposed=validate(request.proposed);
        const patient=await lockedPatient(tx,request.patient_id);
        const current=patientSnapshot(patient);
        if(Object.keys(proposed).some(key=>current[key]!==request.original[key]))throw fail('The patient profile changed after this request. Reject it and ask for a new request instead of overwriting newer information.',409);
        const account=await appAccount(tx,request.requester_email);
        if((account?.id||null)!==(request.app_original?.id||null)||appKeys(proposed).some(key=>String(account?.[key]||'')!==String(request.app_original?.[key]||'')))throw fail('The app profile changed after this request. Ask the patient to submit a new request.',409);
        const data={...proposed,updated_at:new Date()};
        if(data.date_of_birth)data.date_of_birth=new Date(data.date_of_birth+'T00:00:00Z');
        const updated=await tx.patients.update({where:{id:patient.id},data,select:selection});
        if(account){
          const appData={};
          if(proposed.first_name||proposed.last_name)appData.name=updated.first_name+' '+updated.last_name;
          if(proposed.contact_number)appData.contact_number=BigInt(proposed.contact_number.replace(/\D/g,''));
          if(proposed.date_of_birth){
            appData.birthday=data.date_of_birth;
            const today=new Date();appData.age=today.getUTCFullYear()-data.date_of_birth.getUTCFullYear()-(today.toISOString().slice(5,10)<proposed.date_of_birth.slice(5)?1:0);
          }
          if(Object.keys(appData).length)await tx.accounts.update({where:{id:BigInt(account.id)},data:appData});
        }
      }
      await tx.$executeRawUnsafe(`UPDATE public.patient_profile_corrections SET status=$2,review_note=$3,reviewed_by=$4,reviewed_at=now() WHERE id=$1::uuid`,request.id,decision,note||null,req.auth.email);
      await recordActivity(tx,req.auth,{action:'Update Patient Profile Correction',target:request.id,details:`${decision === 'approved' ? 'Approved' : 'Rejected'} profile correction. Fields: ${Object.keys(request.proposed || {}).sort().join(', ')}.`});
    },{maxWait:5000,timeout:15000});
    res.json({ok:true});
  }catch(error){sendError(res,error,'Unable to review the correction request.');}
}
module.exports={listMine,submit,cancel,listForStaff,review};

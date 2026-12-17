const prisma = require('./prisma');
const { resolveOwnedPatient } = require('./patientOwnership');
const ENTRY = /^(appointment|request):[1-9][0-9]{0,18}$/;
const CTE = `
      WITH owned_appointments AS (
        SELECT a.* FROM public.appointments a
        WHERE a.patient_id = $1::uuid OR a.patient_id = $6::uuid
          OR (a.patient_id IS NULL AND lower(a.email) = lower($2))
      ), entries AS (
        SELECT 'appointment:' || a.id::text AS id, a.id::text AS "appointmentId",
          a.appointment_date::text AS date, to_char(a.appointment_time, 'HH24:MI') AS time,
          COALESCE(NULLIF(trim(concat_ws(' ', d.first_name, d.last_name)), ''), NULLIF(a.doctor_id, ''), 'Doctor to be assigned') AS doctor,
          CASE WHEN a.consultation_mode = 'video' OR lower(coalesce(a.reason, '')) LIKE '%video consultation%' THEN 'video' ELSE 'onsite' END AS mode,
          'Consultation'::text AS service, a.status, a.created_at,
          NULL::text AS "suggestedDate", NULL::text AS "suggestedTime"
        FROM owned_appointments a LEFT JOIN public.doctors d ON d.id = a.doctor_uuid
        UNION ALL
        SELECT 'request:' || r.id::text, NULL::text,
          r.requested_date::text, to_char(r.requested_time, 'HH24:MI'),
          COALESCE(NULLIF(r.doctor_name, ''), 'Doctor to be assigned'),
          CASE WHEN lower(concat_ws(' ', r.service_type, r.reason)) LIKE '%video consultation%'
            OR lower(coalesce(r.reason, '')) LIKE '%(online)%' THEN 'video' ELSE 'onsite' END,
          COALESCE(NULLIF(r.service_name, ''), NULLIF(r.service_category, ''), 'Consultation'),
          r.status, r.created_at, r.suggested_date::text, to_char(r.suggested_time, 'HH24:MI')
        FROM public.appointment_approval_requests r
        WHERE (r.patient_id = $1::uuid OR r.patient_id = $6::uuid)
          AND ($7::boolean OR NOT EXISTS (SELECT 1 FROM owned_appointments a WHERE a.id = r.appointment_id
            OR (NULLIF(trim(r.paymongo_payment_id), '') IS NOT NULL AND a.paymongo_payment_id = r.paymongo_payment_id)))
      ), classified AS (
        SELECT *, CASE
          WHEN lower(trim(status)) IN ('approved', 'confirmed', 'scheduled', 'in progress', 'in_progress', 'arrived', 'waiting', 'ongoing') THEN 'confirmed'
          WHEN lower(trim(status)) IN ('completed', 'complete', 'done') THEN 'completed'
          WHEN lower(trim(status)) IN ('cancelled', 'canceled', 'rejected', 'declined', 'no-show', 'no show', 'expired') THEN 'cancelled'
          ELSE 'pending' END AS category FROM entries
      )
`;
async function params(auth, status='all', limit=6, offset=0, detail=false) {
 const patient=await resolveOwnedPatient(prisma,auth);
 return [patient.id,String(auth.email||''),status,limit,offset,auth.authUserId||null,detail];
}
async function listAppointments(auth,status,page) { return prisma.$queryRawUnsafe(CTE + `SELECT id, "appointmentId", date, time, doctor, mode, service, status, category, "suggestedDate", "suggestedTime", created_at AS "createdAt" FROM classified WHERE ($3='all' OR category=$3) ORDER BY created_at DESC NULLS LAST,id DESC LIMIT $4 OFFSET $5`, ...await params(auth,status,6,(page-1)*5)); }
async function getAppointment(auth,entry) {
 if(!ENTRY.test(String(entry))) throw Object.assign(new Error('Invalid appointment reference.'),{statusCode:400});
 const rows=await prisma.$queryRawUnsafe(CTE + `SELECT id, "appointmentId", date, time, doctor, mode, service, status, category, "suggestedDate", "suggestedTime", created_at AS "createdAt" FROM classified WHERE id=$8 AND ($3='all' OR category=$3) LIMIT $4 OFFSET $5`,...await params(auth,'all',1,0,true),entry);
 if(!rows.length) throw Object.assign(new Error('Appointment not found.'),{statusCode:404});
 return rows[0];
}
module.exports={listAppointments,getAppointment};

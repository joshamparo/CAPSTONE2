const prisma = require('./prisma');
const { recordActivity } = require('./activityAudit');
const templates = {
 doctor: 'Doctor', nurse: 'Nurse', pharmacist: 'Pharmacist', staff: 'Office Staff',
 cashier: 'Cashier', doctor_secretary: 'Doctor Secretary', medtech: 'MedTech',
 radiographer: 'Radiographer', ecg_operator: 'ECG Operator', physical_therapist: 'Physical Therapist'
};
const builtins = [
 ['Doctor','doctor',['Surgery','Orthopedics','Anesthesia','Ophthalmology','Obstetrics-Gynecology','Pediatrics','Dermatology','Otolaryngology','Urology','Pathology','Radiology','Dental Medicine','Medicine']],
 ['Nurse','nurse',['ER','OPD','PEDIA','MEDICINE','Laboratory','Video Consultation','ECG','Radiology','Physical Therapy','Dental Clinic','Surgery (Minor)','Anesthesia','Otolaryngology (ENT)','Pathology','Orthopedics']],
 ['Pharmacist','pharmacist',['Pharmacy Management']],
 ['Office Staff','staff',['Cashier','Doctor Secretary']],
 ['Clinical Staff','staff',['MedTech','Radiographer','ECG Operator','Physical Therapist']]
];
const specialAccess = { Cashier:'cashier', 'Doctor Secretary':'doctor_secretary', MedTech:'medtech', Radiographer:'radiographer', 'ECG Operator':'ecg_operator', 'Physical Therapist':'physical_therapist' };
const fail = (message, statusCode=400) => Object.assign(new Error(message),{statusCode});
function cleanName(value,max) {
 if(typeof value!=='string') throw fail('Enter a valid name.');
 const name=value.normalize('NFKC').trim().replace(/\s+/g,' ');
 if(name.length<2||name.length>max||!/^\p{L}[\p{L}\p{M}\p{N} .,'’()&/\-]*$/u.test(name)) throw fail(`Use 2–${max} characters: letters, numbers, spaces, or simple punctuation.`);
 return name;
}
async function catalog(db=prisma) {
 const [roles,specializations]=await Promise.all([
  db.$queryRawUnsafe('SELECT id::text,name,access_template AS "accessTemplate" FROM public.staff_registration_roles ORDER BY lower(name)'),
  db.$queryRawUnsafe('SELECT id::text,role_key AS "roleKey",name,access_template AS "accessTemplate",routing_department AS "routingDepartment" FROM public.staff_registration_specializations ORDER BY lower(name)')
 ]);
 const all=builtins.map(([name,accessTemplate,specs])=>({id:name,name,accessTemplate,builtin:true,specializations:specs.map(name=>({name,accessTemplate,routingDepartment:accessTemplate==='nurse'?name:null}))}));
 // Existing grouped roles retain their historical specialization-to-access mapping.
 for(const role of all) if(['Office Staff','Clinical Staff'].includes(role.id)) for(const spec of role.specializations) spec.accessTemplate=specialAccess[spec.name]||role.accessTemplate;
 for(const role of roles) all.push({...role,builtin:false,specializations:[]});
 for(const spec of specializations){const role=all.find(role=>role.id===spec.roleKey);if(role)role.specializations.push({name:spec.name,accessTemplate:spec.accessTemplate,routingDepartment:spec.routingDepartment});}
 return {roles:all,templates:Object.entries(templates).map(([key,label])=>({key,label})),nurseDepartments:builtins.find(([name])=>name==='Nurse')[2]};
}
async function add(kind,body,auth) {
 return prisma.$transaction(async tx=>{
  await tx.$queryRawUnsafe('SELECT true AS locked FROM pg_advisory_xact_lock($1)',2077461120);
  const current=await catalog(tx);
  const name=cleanName(body?.name,kind==='role'?60:80);
  if(kind==='role') {
   if(!Object.hasOwn(templates,body?.accessTemplate||''))throw fail('Select an existing staff access template.');
   if(current.roles.length>=105)throw fail('Role limit reached. Contact the system administrator.',409);
   if(['admin','administrator','patient','staff'].includes(name.toLowerCase())||current.roles.some(role=>role.name.toLowerCase()===name.toLowerCase()))throw fail('That role name already exists or is reserved.',409);
   const [role]=await tx.$queryRawUnsafe('INSERT INTO public.staff_registration_roles(name,access_template,created_by) VALUES($1,$2,$3) RETURNING id::text',name,body.accessTemplate,auth.email);
   await recordActivity(tx,auth,{action:'Create Staff Role',target:role.id,details:`Created role: ${name}. Access template: ${body.accessTemplate}.`});
   return {id:role.id,name};
  }
  const role=current.roles.find(role=>role.id===body?.roleId);
  if(!role)throw fail('Select a valid role first.');
  if(role.specializations.length>=100)throw fail('Specialization limit reached for this role.',409);
  if(role.specializations.some(spec=>spec.name.toLowerCase()===name.toLowerCase()))throw fail('That specialization already exists for this role.',409);
  const grouped={ 'Office Staff':['staff','cashier','doctor_secretary'], 'Clinical Staff':['medtech','radiographer','ecg_operator','physical_therapist'] };
  const accessTemplate=grouped[role.id]?body.accessTemplate:role.accessTemplate;
  if(grouped[role.id]&&!grouped[role.id].includes(accessTemplate))throw fail('Choose an access template for this specialization.');
  const routingDepartment=accessTemplate==='nurse'?body.routingDepartment:null;
  if(accessTemplate==='nurse'&&!current.nurseDepartments.includes(routingDepartment))throw fail('Choose an existing nursing department.');
  await tx.$executeRawUnsafe('INSERT INTO public.staff_registration_specializations(role_key,name,access_template,routing_department,created_by) VALUES($1,$2,$3,$4,$5)',role.id,name,accessTemplate,routingDepartment,auth.email);
  await recordActivity(tx,auth,{action:'Create Staff Specialization',target:role.id,details:`Created specialization: ${name} for ${role.name}.`});
  return {roleId:role.id,name};
 },{maxWait:5000,timeout:15000});
}
async function resolve(body) {
 if(!body.registrationRoleId) {
  if(!['admin',...Object.keys(templates)].includes(String(body.accountType||'')))throw fail('Choose a supported staff account type.');
  // Legacy clients retain supported canonical roles; custom labels require IDs.
  if(body.role && !builtins.some(([name])=>name===body.role) && !['Staff','Admin'].includes(body.role))throw fail('Refresh registration options and select the role again.');
  return null;
 }
 const data=await catalog();
 const role=data.roles.find(role=>role.id===body.registrationRoleId);
 const spec=role?.specializations.find(spec=>spec.name===body.specialization);
 if(!role||!spec)throw fail('The role and specialization do not match. Refresh the registration options.');
 if(body.accountType && body.accountType!==spec.accessTemplate)throw fail('The requested access does not match this role and specialization.');
 return {roleId:role.id,roleName:role.name,specialization:spec.name,accessTemplate:spec.accessTemplate,routingDepartment:spec.routingDepartment};
}
async function create(db,kind,args,classification,auth,linkedDoctorId) {
 return db.$transaction(async tx=>{
  const saved=await tx[kind].create(args);
  if(kind==='accounts'&&classification?.accessTemplate==='doctor_secretary') {
   await tx.$executeRawUnsafe('UPDATE public.accounts SET linked_doctor_id=$1::uuid WHERE id=$2',linkedDoctorId,saved.id);
  }
  if(classification)await tx.$executeRawUnsafe('INSERT INTO public.staff_registration_assignments(account_kind,account_id,role_key,role_name,specialization,access_template,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',kind,String(saved.id),classification.roleId,classification.roleName,classification.specialization,classification.accessTemplate,auth.email);
  await recordActivity(tx,auth,{action:'Create Staff',target:`${kind}:${saved.id}`,details:`Registered ${classification?.roleName || saved.account_type || saved.roles || kind} account. Invitation delivery is handled separately.`});
  return saved;
 },{maxWait:5000,timeout:15000});
}
async function decorate(groups) {
 const keys=groups.flatMap(([kind,rows])=>rows.map(row=>`${kind}:${row.id}`));
 if(!keys.length)return;
 const assignments=await prisma.$queryRawUnsafe(`SELECT account_kind||':'||account_id AS key,role_name,specialization,access_template FROM public.staff_registration_assignments WHERE account_kind||':'||account_id=ANY($1::text[])`,keys);
 const byKey=new Map(assignments.map(row=>[row.key,row]));
 for(const [kind,rows] of groups)for(const row of rows){const found=byKey.get(`${kind}:${row.id}`);if(found&&found.access_template===String(row.account_type||row.roles)) {row.registrationRoleName=found.role_name;row.registrationSpecialization=found.specialization;}}
}
module.exports={catalog,add,resolve,create,decorate};

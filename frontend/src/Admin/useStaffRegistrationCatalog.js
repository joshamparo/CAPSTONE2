import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { API_BASE, buildAuthHeaders, fetchJson, getCurrentUser } from '../utils/api';
import './StaffRegistrationCatalog.css';

const request = (path='', body) => fetchJson('/api/staff-registration-options'+path, { apiBase:API_BASE, method:body?'POST':'GET', headers:{...buildAuthHeaders(getCurrentUser()),'Content-Type':'application/json'}, body:body?JSON.stringify(body):undefined });

function OptionDialog({ kind, role, data, onClose, onSaved }) {
 const ref=useRef(null);
 const [name,setName]=useState('');
 const [template,setTemplate]=useState('');
 const [department,setDepartment]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const grouped={'Office Staff':['staff','cashier','doctor_secretary'],'Clinical Staff':['medtech','radiographer','ecg_operator','physical_therapist']};
 const needsTemplate=kind==='role'||Boolean(grouped[role?.id]);
 const options=data.templates.filter(item=>kind==='role'||!grouped[role?.id]||grouped[role.id].includes(item.key));
 useEffect(()=>{ref.current?.showModal();},[]);
 const save=async event=>{
  event.preventDefault();event.stopPropagation();if(busy)return;
  setBusy(true);setError('');
  try{
   const saved=await request(kind==='role'?'/roles':'/specializations',{name,accessTemplate:needsTemplate?template:role.accessTemplate,roleId:role?.id,routingDepartment:department});
   onSaved(saved);
  }catch(err){setError(err.message||'Unable to save. Please try again.');}finally{setBusy(false);}
 };
 return createPortal(<dialog ref={ref} className="staff-catalog-dialog" aria-labelledby="staff-catalog-title" onClose={onClose} onCancel={event=>{if(busy)event.preventDefault();}}>
  <h2 id="staff-catalog-title">Add {kind==='role'?'role':'specialization'}</h2>
  <p>{kind==='role'?'Choose the existing access this role will use. This does not create a new dashboard.':`Add an option under ${role.name}.`}</p>
  <form onSubmit={save}>
   <label>Name<input autoFocus required minLength={2} maxLength={kind==='role'?60:80} value={name} disabled={busy} onChange={event=>setName(event.target.value)} placeholder={kind==='role'?'e.g. Receptionist':'e.g. Cardiology'} /></label>
   {needsTemplate&&<label>Access template<select required value={template} disabled={busy} onChange={event=>setTemplate(event.target.value)}><option value="">Select existing access</option>{options.map(item=><option key={item.key} value={item.key}>{item.label}</option>)}</select></label>}
   {kind==='specialization'&&role.accessTemplate==='nurse'&&<label>Nursing department access<select required value={department} disabled={busy} onChange={event=>setDepartment(event.target.value)}><option value="">Select existing department</option>{data.nurseDepartments.map(item=><option key={item}>{item}</option>)}</select></label>}
   <p className="staff-catalog-note">{needsTemplate?(template?`Uses existing ${options.find(item=>item.key===template)?.label} dashboard permissions. Review this access before saving.`:'An access template must be selected explicitly.'):'Inherits the selected role’s existing dashboard permissions.'} Saved access mappings cannot be changed here.</p>
   {error&&<p className="staff-catalog-error" role="alert">{error}</p>}
   <div className="staff-catalog-actions"><button type="button" disabled={busy} onClick={()=>ref.current.close()}>Cancel</button><button type="submit" className="staff-catalog-primary" disabled={busy}>{busy?'Saving…':'Save '+kind}</button></div>
  </form>
 </dialog>,document.body);
}

export default function useStaffRegistrationCatalog(active,form,setForm) {
 const [data,setData]=useState({roles:[],templates:[],nurseDepartments:[]});
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(false);
 const [modal,setModal]=useState(null);
 const [refresh,setRefresh]=useState(0);
 const [notice,setNotice]=useState('');
 const [selection,setSelection]=useState(null);
 useEffect(()=>{
  if(!active)return;
  let mounted=true;setLoading(true);setError('');
  request().then(value=>{if(mounted){setData(value);if(selection){setForm(prev=>({...prev,role:selection.role||prev.role,specialization:selection.specialization||'',department:'',linkedDoctorId:''}));setSelection(null);}}})
   .catch(err=>{if(mounted)setError(err.message||'Unable to load registration options.');})
   .finally(()=>{if(mounted)setLoading(false);});
  return ()=>{mounted=false;};
 },[active,refresh,setForm]);
 const selectedRole=data.roles.find(role=>role.name===form.role);
 const selectedSpec=selectedRole?.specializations.find(spec=>spec.name===form.specialization);
 const accessFor=useCallback((name,spec)=>{const role=data.roles.find(role=>role.name===name);return role?.specializations.find(item=>item.name===spec)?.accessTemplate||role?.accessTemplate||'';},[data]);
 const access=accessFor(form.role,form.specialization);
 const family={doctor:'Doctor',nurse:'Nurse',pharmacist:'Pharmacist',cashier:'Office Staff',doctor_secretary:'Office Staff',staff:'Office Staff',medtech:'Clinical Staff',radiographer:'Clinical Staff',ecg_operator:'Clinical Staff',physical_therapist:'Clinical Staff'}[access]||'';
 const openRole=()=>{setNotice('');setModal('role');};
 const openSpecialization=()=>{if(selectedRole){setNotice('');setModal('specialization');}};
 const dialog=modal&&<OptionDialog kind={modal} role={selectedRole} data={data} onClose={()=>setModal(null)} onSaved={saved=>{setModal(null);setNotice('Saved. Available for future staff registrations.');setSelection(modal==='role'?{role:saved.name}:{specialization:saved.name});setRefresh(value=>value+1);}} />;
 return {data,selectedRole,selectedSpec,access,family,accessFor,loading,error,notice,ready:!loading&&!error&&Boolean(selectedRole&&selectedSpec),openRole,openSpecialization,dialog,reload:()=>setRefresh(value=>value+1),specializations:Object.fromEntries(data.roles.map(role=>[role.name,role.specializations.map(spec=>spec.name)]))};
}

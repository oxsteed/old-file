import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';

export default function ServiceScheduleControls({businessId,service,timezone,canAssignStaff,canManageCalendar,onSaved}){
  const {t,i18n}=useTranslation();
  const initial=()=>Object.fromEntries(service.availability.map(a=>[a.day_of_week,{start_time:String(a.start_time).slice(0,5),end_time:String(a.end_time).slice(0,5)}]));
  const [open,setOpen]=useState(false),[days,setDays]=useState(initial),[staff,setStaff]=useState([]),[chosen,setChosen]=useState(''),[error,setError]=useState(false),[busy,setBusy]=useState(false),[removeError,setRemoveError]=useState('');
  const lock=useRef(false),alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{if(!open||!canAssignStaff)return;const c=new AbortController();setError(false);
    api.get(`/businesses/${businessId}/members`,{signal:c.signal}).then(({data})=>{
      if(!Array.isArray(data?.members))throw Error('Invalid roster');
      if(!c.signal.aborted)setStaff(data.members.filter(m=>m.status==='active'&&m.user_id&&(!m.expires_at||new Date(m.expires_at)>new Date())));
    }).catch(()=>{if(!c.signal.aborted)setError(true);});
    return()=>c.abort();
  },[open,businessId,canAssignStaff]);
  const submit=async(kind)=>{
    if(lock.current)return;
    const availability=Object.entries(days).map(([day,row])=>({day_of_week:Number(day),...row}));
    if(kind==='availability'&&availability.some(a=>!a.start_time||!a.end_time||a.start_time>=a.end_time)){toast.error(t('businessServices.toastBlockInvalid'));return;}
    if(kind==='staff'&&!chosen)return;
    lock.current=true;setBusy(true);
    try{
      await api.post(`/businesses/${businessId}/services/${service.id}/${kind}`,kind==='staff'?{staff_id:chosen}:{availability});
      if(alive.current){toast.success(t(kind==='staff'?'businessServices.staffAssignedSuccess':'businessServices.scheduleSaved'));setChosen('');await onSaved();}
    }catch{if(alive.current)toast.error(t('businessServices.toastSaveFailed'));}
    finally{lock.current=false;if(alive.current)setBusy(false);}
  };
  const remove=async staffRow=>{
    if(!canAssignStaff||lock.current||!staffRow?.id)return;
    if(!window.confirm(t('businessServices.confirmRemoveStaff',{name:staffRow.name||t('common.unavailable'),service:service.name})))return;
    lock.current=true;setBusy(true);setRemoveError('');
    try{
      const {data}=await api.delete(`/businesses/${businessId}/services/${service.id}/staff/${encodeURIComponent(staffRow.id)}`,{data:{confirmed:true}});
      if(data?.removed!==true)throw Error('Unconfirmed removal');
      if(alive.current){toast.success(t('businessServices.staffRemoved'));await onSaved();}
    }catch(err){
      if(alive.current){const key={service_staff_has_bookings:'staffRemovalBlocked',service_staff_last_online:'staffLastOnline'}[err?.response?.data?.code]||'toastSaveFailed';
        setRemoveError(t('businessServices.'+key));}
    }finally{lock.current=false;if(alive.current)setBusy(false);}
  };
  if(!canAssignStaff&&!canManageCalendar)return null;
  return <details className="bst-service-schedule" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{t('businessServices.weeklyAvailability')} / {t('businessServices.assignStaff')}</summary>
    {open&&canManageCalendar&&<div>
      <p>{timezone||t('common.unavailable')}</p>
      {[0,1,2,3,4,5,6].map(day=>{
        const name=new Intl.DateTimeFormat(i18n.language,{weekday:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2026,0,4+day)));
        return <div key={day} className="bst-schedule-day">
          <label><input type="checkbox" checked={Boolean(days[day])} disabled={busy} onChange={e=>setDays(prev=>{const next={...prev};if(e.target.checked)next[day]={start_time:'09:00',end_time:'17:00'};else delete next[day];return next;})} data-track-private data-track="ui.3820f415ae.1"/>{name}</label>
          {days[day]&&<><input aria-label={`${name}: ${t('businessServices.timeOffStart')}`} type="time" disabled={busy} value={days[day].start_time} onChange={e=>setDays(prev=>({...prev,[day]:{...prev[day],start_time:e.target.value}}))}/><input aria-label={`${name}: ${t('businessServices.timeOffEnd')}`} type="time" disabled={busy} value={days[day].end_time} onChange={e=>setDays(prev=>({...prev,[day]:{...prev[day],end_time:e.target.value}}))}/></>}
        </div>;
      })}
      {!Object.keys(days).length&&<p>{t('businessServices.inheritBusinessHours')}</p>}
      <button type="button" disabled={busy||!timezone} onClick={()=>submit('availability')} data-track-private>{t('businessServices.btnSave')}</button>
    </div>}
    {open&&canAssignStaff&&<div>
      {removeError&&<p role="alert">{removeError}</p>}
      <ul className="bst-assigned-staff">{service.assigned_staff.map(s=><li key={s.id}><bdi>{s.name||t('common.unavailable')}</bdi><button type="button" disabled={busy} onClick={()=>remove(s)} aria-label={`${t('common.remove')} ${s.name||t('common.unavailable')}`} data-track-private>{t('common.remove')}</button></li>)}</ul>
      {error&&<p role="alert">{t('businessServices.toastLoadFailed')}</p>}
      <label>{t('businessServices.assignStaff')}<select disabled={error||busy} value={chosen} onChange={e=>setChosen(e.target.value)}><option value="">—</option>{staff.filter(m=>!service.assigned_staff.some(x=>String(x.id)===String(m.user_id))).map(m=><option key={m.user_id} value={m.user_id}>{[m.first_name,m.last_name].filter(Boolean).join(' ')||t('common.unavailable')}</option>)}</select></label>
      <button type="button" disabled={busy||!chosen} onClick={()=>submit('staff')} data-track-private>{t('businessServices.assignStaff')}</button>
    </div>}
  </details>;
}

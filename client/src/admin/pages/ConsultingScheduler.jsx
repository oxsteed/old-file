import React,{useRef,useState} from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from '../../api/axios';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { useHasGrant } from '../lib/GrantGuard';
import { ConsultingBadge,ConsultingModal,localConsultingDateTime,safeConsultingLink,useConsultingCurrent,useConsultingScopeKey } from '../lib/ConsultingAdminScope';
import '../../styles/ConsultingExperience.css';
import './ConsultingAdminExperience.css';

const TIME_SLOTS=['09:00','09:30','10:00','10:30','11:00','11:30','13:00','13:30','14:00','14:30','15:00','15:30','16:00','16:30','17:00'];
const statuses=['pending','scheduled','confirmed','completed','cancelled','no_show'];
const tierKeys={initial:'tierInitial',foundation:'tierFoundation',implementation:'tierImplementation',transformation:'tierTransformation'};
const statusKey=status=>status==='no_show'?'noShow':status==='in_progress'?'inProgress':status;
const name=s=>[s.first_name,s.last_name].filter(Boolean).join(' ')||'—';
const localDateISO=(d=new Date())=>[String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const localTimeISO=d=>[String(d.getHours()).padStart(2,'0'),String(d.getMinutes()).padStart(2,'0')].join(':');
const actualDate=v=>{const d=v?new Date(v):null;return d&&!Number.isNaN(d.getTime())?d:null;};
function parseLocalDate(value){return actualDate(/^\d{4}-\d{2}-\d{2}$/.test(value||'')?value+'T12:00:00':value);}
const monday=d=>{const x=new Date(d);x.setDate(x.getDate()-((x.getDay()+6)%7));x.setHours(0,0,0,0);return x;};
const plusDays=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x;};
function SessionStatus({status}){const {t}=useTranslation();return <ConsultingBadge status={status} label={status==='confirmed'?t('consultingUx.confirmed'):t('adminConsultingSessions.status.'+statusKey(status),{defaultValue:status||'—'})}/>;}

function ScheduleModal({session,consultants,allowed,onClose,onScheduled}){
 const {t}=useTranslation();
 const appointment=useAbortableFetch(async signal=>{try{const {data}=await axios.get('/scheduling/sessions/by-consulting/'+encodeURIComponent(session.id),{signal});if(!data||!Object.hasOwn(data,'scheduled'))throw Error('Appointment status unavailable');return data;}catch(err){if(err.response?.status===404)return {scheduled:null};throw err;}},[session.id]);
 const appointmentReady=!appointment.loading&&!appointment.error&&!!appointment.data;
 const initial=appointmentReady&&['pending','contacted'].includes(session.status)&&!appointment.data.scheduled;
 const statusOnly=appointmentReady&&session.status==='scheduled';
 const scheduled=actualDate(session.scheduled_at);
 const [selectedDate,setSelectedDate]=useState(scheduled?localDateISO(scheduled):''),[selectedTime,setSelectedTime]=useState(scheduled?localTimeISO(scheduled):'');
 const [meetingUrl,setMeetingUrl]=useState(session.meeting_url||''),[consultant,setConsultant]=useState(session.consultant_id==null?'':String(session.consultant_id));
 const [busy,setBusy]=useState(''),[confirmDeclineOpen,setConfirmDeclineOpen]=useState(false),[confirmInvite,setConfirmInvite]=useState(false);
 const lock=useRef(false),current=useConsultingCurrent(allowed);
 const proposed=localConsultingDateTime(selectedDate,selectedTime),eligibleConsultant=!consultant||consultants.some(c=>String(c.id)===consultant);
 const unchangedConsultant=consultant===String(session.consultant_id??'');
 const valid=(initial?proposed&&proposed>=new Date():statusOnly)&&(!meetingUrl||safeConsultingLink(meetingUrl))&&(eligibleConsultant||unchangedConsultant);
 async function run(key,fn,onDone,errorKey){
  if(lock.current||!current())return false;lock.current=true;setBusy(key);
  try{await fn();if(!current())return false;onDone();return true;}catch{if(current())toast.error(t(errorKey));return false;}finally{lock.current=false;if(current())setBusy('');}
 }
 async function doSchedule(e){
  e.preventDefault();if(!valid||!current())return;
  await run('schedule',()=>axios.patch('/consulting/admin/requests/'+encodeURIComponent(session.id)+'/status',{
   status:'scheduled',...(initial?{scheduled_at:proposed.toISOString()}:{}),meeting_url:meetingUrl,...(consultant&&eligibleConsultant?{consultant_id:consultant}:{})
  }),()=>{toast.success(t('adminConsultingScheduler.toast.sessionScheduled'));onScheduled();onClose();},'adminConsultingScheduler.toast.scheduleFailed');
 }
 async function sendCalendarInvite(){
  const done=await run('invite',()=>axios.post('/consulting/admin/sessions/'+encodeURIComponent(session.id)+'/send-invite'),()=>toast.success(t('adminConsultingScheduler.toast.reminderSent')),'adminConsultingScheduler.toast.inviteFailed');
  if(!done)throw Error(t('adminConsultingScheduler.toast.inviteFailed'));
 }
 async function confirmDecline(){
  const done=await run('decline',()=>axios.post('/consulting/admin/sessions/'+encodeURIComponent(session.id)+'/cancel',{reason:null,refund_requested:false}),()=>{toast.success(t('adminConsultingScheduler.toast.requestDeclined'));onScheduled();onClose();},'adminConsultingScheduler.toast.declineFailed');
  if(!done)throw Error(t('adminConsultingScheduler.toast.declineFailed'));
 }
 const slots=selectedTime&&!TIME_SLOTS.includes(selectedTime)?[selectedTime,...TIME_SLOTS]:TIME_SLOTS;
 return <ConsultingModal title={t('adminConsultingScheduler.scheduleModal.title',{name:name(session)})} onClose={onClose} busy={!!busy||confirmDeclineOpen||confirmInvite}>
  <form className="co-stack co-schedule-form" data-track-private onSubmit={doSchedule}>
   <p className="co-muted">{session.email||'—'} · {session.service_tier==='initial'?t('consultingUx.initialTier'):t('adminConsultingScheduler.'+(tierKeys[session.service_tier]||'tierLabel'),{defaultValue:session.service_tier})} · {session.phone||t('adminConsultingScheduler.scheduleModal.noPhone')}</p>
   {session.description&&<div className="co-panel">{session.description}</div>}
   {appointment.loading&&<p role="status">{t('common.loading')}</p>}{appointment.error&&<AdminErrorState onRetry={appointment.reload}/>}
   {!initial&&appointmentReady&&<div className="co-state"><p>{t('consultingUx.changeRequestOnly')}</p><p>{scheduled?scheduled.toLocaleString():t('adminConsultingScheduler.scheduled.notSet')}</p><Link className="co-secondary" to="/admin/consulting/sessions">{t('adminConsultingSessions.title')}</Link></div>}
   {initial&&<><p className="co-muted">{t('consultingUx.localTime')} · {t('consultingUx.timeChoices')}</p>
   <label>{t('adminConsultingScheduler.scheduleModal.selectDate')}<input type="date" className="co-input" required min={localDateISO()} value={selectedDate} disabled={!!busy} onChange={e=>setSelectedDate(e.target.value)}/></label>
   <fieldset><legend>{t('adminConsultingScheduler.scheduleModal.selectTime')}</legend><div className="co-slot-grid">{slots.map(slot=><button type="button" key={slot} className="co-secondary" aria-pressed={selectedTime===slot} disabled={!!busy} onClick={()=>setSelectedTime(slot)}>{slot}</button>)}</div></fieldset></>}
   <label>{t('adminConsultingScheduler.scheduleModal.meetingUrlLabel')}<input type="url" className="co-input" placeholder={t('adminConsultingScheduler.scheduleModal.meetingUrlPlaceholder')} value={meetingUrl} disabled={!!busy} onChange={e=>setMeetingUrl(e.target.value)}/></label>
   <label>{t('adminConsultingScheduler.scheduleModal.assignConsultant')}<select className="co-input" value={consultant} disabled={!!busy} onChange={e=>setConsultant(e.target.value)}>
    <option value="">{t('adminConsultingScheduler.scheduleModal.selectConsultantPlaceholder')}</option>
    {consultant&&!consultants.some(c=>String(c.id)===consultant)&&<option value={consultant}>{t('consultingUx.currentAssignment')}</option>}
    {consultants.map(c=><option key={c.id} value={c.id}>{name(c)} ({c.role||'—'})</option>)}
   </select></label>
   <div className="co-actions"><button type="submit" className="co-primary" disabled={!!busy||!valid||!allowed}>{busy==='schedule'?t('adminConsultingScheduler.scheduleModal.scheduling'):initial?t('adminConsultingScheduler.scheduleModal.confirm'):t('consultingUx.saveSessionDetails')}</button>
    <button type="button" className="co-secondary" disabled={!!busy||!allowed} onClick={()=>setConfirmInvite(true)}>{t('adminConsultingScheduler.scheduled.remind')}</button>
    <button type="button" className="co-danger" disabled={!!busy||!allowed} onClick={()=>setConfirmDeclineOpen(true)}>{t('adminConsultingScheduler.scheduleModal.decline')}</button></div>
  </form>
  <ConfirmDialog open={confirmInvite} title={t('consultingUx.confirmReminder',{name:name(session)})} onConfirm={sendCalendarInvite} onClose={()=>setConfirmInvite(false)}/>
  <ConfirmDialog open={confirmDeclineOpen} danger title={t('adminConsultingScheduler.confirm.decline')} onConfirm={confirmDecline} onClose={()=>setConfirmDeclineOpen(false)}/>
 </ConsultingModal>;
}

function NewSessionModal({consultants,allowed,onClose,onCreated}){
 const {t}=useTranslation(),current=useConsultingCurrent(allowed),lock=useRef(false);
 const [form,setForm]=useState({first_name:'',last_name:'',email:'',service_tier:'initial',scheduled_date:'',scheduled_time:'',meeting_url:'',consultant_id:'',description:''}),[saving,setSaving]=useState(false);
 const set=(key,value)=>setForm(f=>({...f,[key]:value}));
 const date=localConsultingDateTime(form.scheduled_date,form.scheduled_time),valid=date&&date>=new Date()&&form.email.trim()&&(!form.meeting_url||safeConsultingLink(form.meeting_url))&&(!form.consultant_id||consultants.some(c=>String(c.id)===form.consultant_id));
 async function handleSubmit(e){
  e.preventDefault();if(!valid||lock.current||!current())return;lock.current=true;setSaving(true);
  try{
   // Existing API creates a pending parent request; confirmation is a
   // separate scheduling action and must not be described as booked.
   await axios.post('/consulting/admin/sessions/create',{...form,email:form.email.trim(),scheduled_at:date.toISOString()});
   if(current()){toast.success(t('adminConsultingScheduler.toast.sessionCreated'));onCreated();onClose();}
  }catch{if(current())toast.error(t('adminConsultingScheduler.toast.createFailed'));}
  finally{lock.current=false;if(current())setSaving(false);}
 }
 const fields='adminConsultingScheduler.newSessionModal.fields.';
 return <ConsultingModal title={t('consultingUx.createSessionRequest')} onClose={onClose} busy={saving}>
  <form className="co-stack co-schedule-form" onSubmit={handleSubmit} data-track-private>
   <p className="co-muted">{t('consultingUx.createRequestDetail')}</p>
   <div className="co-form-grid"><label>{t(fields+'firstName')}<input className="co-input" value={form.first_name} disabled={saving} onChange={e=>set('first_name',e.target.value)}/></label><label>{t(fields+'lastName')}<input className="co-input" value={form.last_name} disabled={saving} onChange={e=>set('last_name',e.target.value)}/></label></div>
   <label>{t(fields+'email')}<input className="co-input" type="email" required value={form.email} disabled={saving} onChange={e=>set('email',e.target.value)}/></label>
   <label>{t(fields+'serviceTier')}<select className="co-input" value={form.service_tier} disabled={saving} onChange={e=>set('service_tier',e.target.value)}>{Object.entries(tierKeys).map(([tier,key])=><option key={tier} value={tier}>{tier==='initial'?t('consultingUx.initialTier'):t('adminConsultingScheduler.'+key)}</option>)}</select></label>
   <div className="co-form-grid"><label>{t(fields+'date')}<input className="co-input" type="date" required min={localDateISO()} value={form.scheduled_date} disabled={saving} onChange={e=>set('scheduled_date',e.target.value)}/></label><label>{t(fields+'time')}<select required className="co-input" value={form.scheduled_time} disabled={saving} onChange={e=>set('scheduled_time',e.target.value)}><option value="">{t(fields+'timePlaceholder')}</option>{TIME_SLOTS.map(slot=><option key={slot} value={slot}>{slot}</option>)}</select></label></div>
   <p className="co-muted">{t('consultingUx.localTime')} · {t('consultingUx.timeChoices')}</p>
   <label>{t(fields+'meetingUrl')}<input className="co-input" type="url" value={form.meeting_url} disabled={saving} onChange={e=>set('meeting_url',e.target.value)}/></label>
   <label>{t(fields+'assignConsultant')}<select className="co-input" value={form.consultant_id} disabled={saving} onChange={e=>set('consultant_id',e.target.value)}><option value="">{t(fields+'unassigned')}</option>{consultants.map(c=><option key={c.id} value={c.id}>{name(c)} ({c.role||'—'})</option>)}</select></label>
   <label>{t(fields+'notes')}<textarea className="co-input" rows={3} value={form.description} disabled={saving} onChange={e=>set('description',e.target.value)}/></label>
   <div className="co-actions"><button type="button" className="co-secondary" disabled={saving} onClick={onClose}>{t('adminConsultingScheduler.actions.cancel')}</button><button type="submit" className="co-primary" disabled={saving||!valid||!allowed}>{saving?t('adminConsultingScheduler.newSessionModal.actions.creating'):t('consultingUx.createSessionRequest')}</button></div>
  </form>
 </ConsultingModal>;
}

export default function ConsultingScheduler(){const scope=useConsultingScopeKey();return <SchedulerBody key={scope}/>;}
function SchedulerBody(){
 const {t,i18n}=useTranslation(),locale=i18n.resolvedLanguage||i18n.language||'en';
 const ops=useHasGrant('manage_operations'),allowed=ops.allowed&&!ops.loading;
 const current=useConsultingCurrent(allowed),reminderLock=useRef(false);
 const [weekStart,setWeekStart]=useState(()=>monday(new Date())),[selectedId,setSelectedId]=useState(null),[showNewSession,setShowNewSession]=useState(false),[reminderTarget,setReminderTarget]=useState(null);
 const requestRead=useAbortableFetch(async signal=>{
  const {data}=await axios.get('/consulting/admin/requests?limit=200',{signal});
  if(!Array.isArray(data?.requests))throw Error('Invalid session records');return data;
 },[]);
 const consultantRead=useAbortableFetch(async signal=>{const {data}=await axios.get('/consulting/admin/consultants',{signal});if(!Array.isArray(data))throw Error('Invalid consultants');return data;},[]);
 const ready=!requestRead.loading&&!requestRead.error&&!!requestRead.data;
 const consultantsReady=!consultantRead.loading&&!consultantRead.error&&Array.isArray(consultantRead.data);
 const sessions=ready?requestRead.data.requests:[],consultants=consultantsReady?consultantRead.data:[];
 const selectedSession=sessions.find(s=>String(s.id)===String(selectedId)),pendingSessions=sessions.filter(s=>['pending','contacted'].includes(s.status)),scheduledSessions=sessions.filter(s=>['scheduled','confirmed'].includes(s.status));
 const weekDays=Array.from({length:7},(_,i)=>plusDays(weekStart,i)),today=localDateISO();
 const canSchedule=ready&&consultantsReady&&allowed;
 const reload=()=>{setSelectedId(null);setReminderTarget(null);setShowNewSession(false);requestRead.reload();consultantRead.reload();};
 const reminder=async()=>{
  if(reminderLock.current||!current()||!ready||!reminderTarget||!sessions.some(s=>String(s.id)===String(reminderTarget.id)))throw Error(t('consultingUx.actionUnavailable'));
  reminderLock.current=true;
  try{await axios.post('/consulting/admin/sessions/'+encodeURIComponent(reminderTarget.id)+'/send-reminder');if(current())toast.success(t('adminConsultingScheduler.toast.reminderSent'));}
  catch{if(current())toast.error(t('adminConsultingScheduler.toast.reminderFailed'));throw Error(t('adminConsultingScheduler.toast.reminderFailed'));}
  finally{reminderLock.current=false;}
 };
 const dateTime=v=>actualDate(v)?.toLocaleString(locale,{dateStyle:'medium',timeStyle:'short'})||'—';
 const tier=s=>s.service_tier==='initial'?t('consultingUx.initialTier'):tierKeys[s.service_tier]?t('adminConsultingScheduler.'+tierKeys[s.service_tier]):s.service_tier||'—';
 const cols=['client','dateTime','tier','consultant','meeting','status','reminders','actions'];
 const label=k=>t('adminConsultingScheduler.scheduled.table.'+k);
 return <main className="consulting-experience co-admin-scheduler"><div className="co-shell">
  <nav className="co-nav" aria-label={t('adminConsultingScheduler.breadcrumb.scheduling')}><Link className="co-tertiary" to="/admin">{t('adminConsultingScheduler.breadcrumb.admin')}</Link><Link className="co-tertiary" to="/admin/consulting">{t('adminConsultingScheduler.breadcrumb.consulting')}</Link><Link className="co-secondary" to="/admin/consulting/sessions">{t('adminConsultingSessions.title')}</Link></nav>
  <header className="co-header"><div><h1>{t('adminConsultingScheduler.title')}</h1><p>{t('consultingUx.schedulerIntro')}</p></div><div className="co-actions"><button className="co-secondary" type="button" onClick={reload}>{t('common.refresh')}</button><button className="co-primary" type="button" disabled={!canSchedule} onClick={()=>setShowNewSession(true)}>{t('consultingUx.createSessionRequest')}</button></div></header>
  {!consultantsReady&&<div className="co-state">{consultantRead.error?<AdminErrorState onRetry={consultantRead.reload}/>:<p role="status">{t('common.loading')}</p>}</div>}
  {requestRead.loading?<div className="co-state" role="status">{t('adminConsultingScheduler.loading')}</div>:requestRead.error?<div className="co-state"><AdminErrorState onRetry={requestRead.reload}/></div>:ready&&<>
  <section className="co-grid"><article className="co-card"><p className="co-muted">{t('consultingUx.loadedRecords',{count:sessions.length,total:requestRead.data.total??'—'})}</p><h2 className="co-amount">{sessions.length}</h2></article><article className="co-card"><p className="co-muted">{t('consultingUx.pendingLoaded')}</p><h2>{pendingSessions.length}</h2></article><article className="co-card"><p className="co-muted">{t('consultingUx.scheduledLoaded')}</p><h2>{scheduledSessions.length}</h2></article></section>
  <section className="co-card co-stack">
   <div className="co-actions"><button type="button" className="co-secondary" onClick={()=>setWeekStart(d=>plusDays(d,-7))}>{t('adminConsultingScheduler.prevWeek')}</button><button type="button" className="co-secondary" onClick={()=>setWeekStart(monday(new Date()))}>{t('adminConsultingScheduler.today')}</button><button type="button" className="co-secondary" onClick={()=>setWeekStart(d=>plusDays(d,7))}>{t('adminConsultingScheduler.nextWeek')}</button></div>
   <h2>{t('consultingUx.weekOf',{date:weekStart.toLocaleDateString(locale,{dateStyle:'long'})})}</h2><p className="co-muted">{t('consultingUx.localTime')}</p>
   <div className="co-actions">{statuses.map(s=><SessionStatus key={s} status={s}/>)}</div>
   <div className="co-calendar">{weekDays.map(day=>{
    const key=localDateISO(day),daySessions=scheduledSessions.filter(s=>actualDate(s.scheduled_at)&&localDateISO(new Date(s.scheduled_at))===key);
    return <article key={key} className="co-calendar-day" data-today={key===today}><h3>{day.toLocaleDateString(locale,{weekday:'short',day:'numeric',month:'short'})}</h3>{daySessions.length===0?<p className="co-muted">—</p>:daySessions.map(s=><button type="button" key={s.id} className="co-calendar-event" disabled={!canSchedule} onClick={()=>setSelectedId(s.id)}><span>{actualDate(s.scheduled_at)?.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'})||'—'}</span><strong>{name(s)}</strong><SessionStatus status={s.status}/></button>)}</article>;
   })}</div>
  </section>
  <section className="co-stack"><h2 className="co-section-title">{t('consultingUx.pendingLoaded')} ({pendingSessions.length})</h2>
   {pendingSessions.length===0?<div className="co-state">{t('consultingUx.noPendingLoaded')}</div>:<div className="co-grid">{pendingSessions.map(s=><article key={s.id} className="co-card co-stack" data-track-private><SessionStatus status={s.status}/><h3>{name(s)}</h3><p className="co-muted">{s.email||'—'} · {tier(s)}</p><p className="co-muted">{t('adminConsultingScheduler.phoneLabel')}: {s.phone||'—'}</p><p className="co-muted">{t('adminConsultingSessions.table.submitted')}: {dateTime(s.created_at)}</p>{s.preferred_date&&<p>{t('consultingUx.preferredTime')}: {parseLocalDate(s.preferred_date)?.toLocaleDateString(locale)||'—'} {s.preferred_time_slot||''}</p>}<div className="co-actions"><button type="button" className="co-primary" disabled={!canSchedule} onClick={()=>setSelectedId(s.id)}>{t('adminConsultingScheduler.scheduleModal.confirm')}</button><button className="co-secondary" type="button" disabled={!allowed} onClick={()=>setReminderTarget(s)}>{t('adminConsultingScheduler.scheduled.remind')}</button></div></article>)}</div>}
  </section>
  <section className="co-stack"><h2 className="co-section-title">{t('consultingUx.scheduledLoaded')} ({scheduledSessions.length})</h2>
   {scheduledSessions.length===0?<div className="co-state">{t('consultingUx.noScheduledLoaded')}</div>:<div className="co-table-wrap co-table-mobile" data-track-private><table className="co-table" role="table"><thead><tr>{cols.map(c=><th key={c} scope="col">{label(c)}</th>)}</tr></thead><tbody>{scheduledSessions.map(s=>{
    const url=safeConsultingLink(s.meeting_url);
    return <tr key={s.id}>
     <td data-label={label('client')}><span><strong>{name(s)}</strong><p className="co-muted">{s.email||'—'}</p></span></td><td data-label={label('dateTime')}>{dateTime(s.scheduled_at)}</td><td data-label={label('tier')}>{tier(s)}</td><td data-label={label('consultant')}>{s.consultant_name||(s.consultant_id?t('adminConsultingScheduler.scheduled.assigned'):t('adminConsultingScheduler.scheduled.unassigned'))}</td>
     <td data-label={label('meeting')}>{url?<a className="co-tertiary" href={url} target="_blank" rel="noopener noreferrer">{t('adminConsultingScheduler.scheduled.join')}</a>:t('adminConsultingScheduler.scheduled.noLink')}</td><td data-label={label('status')}><SessionStatus status={s.status}/></td><td data-label={label('reminders')}>{s.reminder_sent===true?t('adminConsultingScheduler.scheduled.reminderSent'):s.reminder_sent===false?t('adminConsultingScheduler.scheduled.reminderNotSent'):'—'}</td>
     <td data-label={label('actions')}><div className="co-actions"><button className="co-secondary" type="button" disabled={!canSchedule} onClick={()=>setSelectedId(s.id)}>{t('adminConsultingScheduler.scheduled.edit')}</button><button className="co-secondary" type="button" disabled={!allowed} onClick={()=>setReminderTarget(s)}>{t('adminConsultingScheduler.scheduled.remind')}</button></div></td>
    </tr>;})}</tbody></table></div>}
  </section>
  </>}
  {selectedSession&&canSchedule&&<ScheduleModal key={selectedSession.id} session={selectedSession} consultants={consultants} allowed={canSchedule} onClose={()=>setSelectedId(null)} onScheduled={reload}/>}
  {showNewSession&&canSchedule&&<NewSessionModal consultants={consultants} allowed={canSchedule} onClose={()=>setShowNewSession(false)} onCreated={reload}/>}
  <ConfirmDialog open={!!reminderTarget&&ready} title={t('consultingUx.confirmReminder',{name:reminderTarget?name(reminderTarget):''})} confirmDisabled={!allowed||!ready} onConfirm={reminder} onClose={()=>setReminderTarget(null)}/>
 </div></main>;
}

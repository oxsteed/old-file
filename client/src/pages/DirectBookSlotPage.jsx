import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarClock, LogIn } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { useAuth } from '../context/AuthContext';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { bookDirectServiceSlot, getDirectCatalog, getDirectServiceSlots, holdDirectServiceSlot } from '../api/direct';
import '../styles/ExploreExperience.css';
import '../styles/DirectCustomerExperience.css';

function formatSlot(iso,locale) {
  try{return new Intl.DateTimeFormat(locale||undefined,{weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}).format(new Date(iso));}catch{return '—';}
}
function groupSlotsByDay(slots,locale) {
  const groups=new Map();
  for(const slot of slots){
    const day=new Date(slot.start);
    if(!Number.isFinite(day.getTime()))continue;
    const key=[day.getFullYear(),day.getMonth(),day.getDate()].join('-');
    const label=new Intl.DateTimeFormat(locale||undefined,{weekday:'long',month:'long',day:'numeric'}).format(day);
    if(!groups.has(key))groups.set(key,{key,label,slots:[]});
    groups.get(key).slots.push(slot);
  }
  return [...groups.values()];
}

export default function DirectBookSlotPage() {
  const {user,initialized}=useAuth();
  const [params]=useSearchParams();
  const {t}=useTranslation();
  if(initialized===false)return <PageShell><p role="status" className="ox-explore-state">{t('common.loading')}</p></PageShell>;
  return <BookingForm key={JSON.stringify([user?.id??null,currentAuthEpoch(),params.get('serviceId')])} user={user} serviceId={params.get('serviceId')||''}/>;
}
function BookingForm({user,serviceId}) {
  const {t,i18n}=useTranslation();
  const navigate=useNavigate();
  const location=useLocation();
  const signInFrom=`${location.pathname}${location.search}`;
  const [service,setService]=useState(null);
  const [slots,setSlots]=useState([]);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [slotError,setSlotError]=useState(false);
  const [bookError,setBookError]=useState(false);
  const [selected,setSelected]=useState(null);
  const [submitting,setSubmitting]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const [form,setForm]=useState({firstName:user?.first_name||'',lastName:user?.last_name||'',email:user?.email||'',phone:user?.phone||'',serviceLocation:'',serviceCity:'',serviceZipCode:'',details:''});
  const mounted=useRef(false),lock=useRef(false);
  useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const validServiceId=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(serviceId);
  const requestHref=service?`/direct/request-quote?${new URLSearchParams({service:service.name,serviceSlug:service.slug,serviceId})}`:'/direct/request-quote';
  useEffect(()=>{
    let active=true;setLoading(true);setSlots([]);setSelected(null);setSlotError(false);setError('');setService(null);
    if(!validServiceId){setLoading(false);setError(t('directCatalog.bookMissingService'));return;}
    Promise.all([getDirectCatalog(i18n.resolvedLanguage),getDirectServiceSlots(serviceId)]).then(([catalog,slotData])=>{
      if(!active)return;
      const actual=(catalog?.catalog?.categories||[]).flatMap(category=>category.services||[]).find(row=>String(row.id).toLowerCase()===serviceId.toLowerCase());
      if(!actual||String(slotData?.serviceId).toLowerCase()!==serviceId.toLowerCase())throw new Error('Unconfirmed service');
      setService(actual);
      const rows=(slotData.slots||[]).filter(row=>Number.isFinite(new Date(row.start).getTime())&&Number.isFinite(new Date(row.end).getTime())&&new Date(row.end)>new Date(row.start));
      setSlots(actual.bookable===true?rows:[]);
    }).catch(()=>{if(active){setSlotError(true);setError(t('directCatalog.loadSlotsError'));}}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[serviceId,validServiceId,i18n.resolvedLanguage,attempt]);
  const groups=useMemo(()=>groupSlotsByDay(slots,i18n.resolvedLanguage),[slots,i18n.resolvedLanguage]);
  const update=field=>event=>setForm(current=>({...current,[field]:event.target.value}));
  const refresh=()=>{setSelected(null);setAttempt(n=>n+1);};
  async function handleSubmit(event) {
    event.preventDefault();
    if(lock.current||!user||loading||!service||!selected||!slots.some(row=>row.start===selected.start&&row.end===selected.end))return;
    const epoch=currentAuthEpoch(),current=()=>mounted.current&&isCurrentAuthEpoch(epoch);
    lock.current=true;setSubmitting(true);setError('');setBookError(false);
    try{
      let holdToken=null;
      try{const hold=await holdDirectServiceSlot(serviceId,{startsAt:selected.start,endsAt:selected.end});holdToken=hold?.hold?.holdToken||null;}catch{/* Existing optional hold; authoritative book validates capacity. */}
      if(!current())return;
      const result=await bookDirectServiceSlot(serviceId,{startsAt:selected.start,endsAt:selected.end,holdToken,...form,details:form.details||`Booked slot for ${service.name}`});
      if(!current())return;
      if(!result?.requestId)throw new Error('Booking unconfirmed');
      navigate(`/direct/request-quote/thanks?booked=1&requestId=${encodeURIComponent(result.requestId)}`);
    }catch(err){
      if(!current())return;
      setBookError(true);
      if(['slot_conflict','capacity_exhausted'].includes(err?.response?.data?.code)){refresh();}
    }finally{lock.current=false;if(current())setSubmitting(false);}
  }
  const fields=[
    ['firstName','firstName',{required:true,autoComplete:'given-name'}],['lastName','lastName',{autoComplete:'family-name'}],
    ['email','email',{required:true,type:'email',autoComplete:'email'}],['phone','phone',{type:'tel',autoComplete:'tel'}],
    ['serviceLocation','workLocation',{required:true,autoComplete:'street-address'}],['serviceCity','serviceCity',{autoComplete:'address-level2'}],
    ['serviceZipCode','serviceZipCode',{inputMode:'numeric',maxLength:5,autoComplete:'postal-code'}],
  ];
  return <PageShell><PageMeta title={t('directCatalog.bookTitle')}/>
    <div className="ox-explore-container direct-booking">
      <div className="direct-portal-nav"><Link to="/direct" className="ox-explore-action ox-explore-action--tertiary">{t('directCatalog.backToDirect')}</Link></div>
      <header className="ox-explore-hero"><p className="direct-portal-kicker">OxSteed Direct</p><h1 className="ox-explore-title">{t('directCatalog.bookTitle')}</h1>
        <p className="ox-explore-subtitle">{service?t('directCatalog.bookingFor',{service:service.name}):loading?t('directCatalog.loadingSlots'):t('directCatalog.bookMissingService')}</p>
        <Link to={requestHref} className="ox-explore-action ox-explore-action--secondary">{t('directCatalog.requestInstead')}</Link>
      </header>
      {loading?<p role="status" className="ox-explore-state">{t('directCatalog.loadingSlots')}</p>:<div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="ox-explore-panel direct-booking-form">
          <h2 className="ox-explore-section-title flex gap-2 items-center"><CalendarClock size={20} aria-hidden="true"/>{t('directCatalog.openSlots')}</h2>
          {bookError&&<p className="direct-portal-notice" role="alert">{t('directCatalog.bookFailed')}</p>}
          {error&&<div className="direct-portal-notice" role="alert">{error}{slotError&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={refresh} data-track="ui.f859045943.4">{t('common.retry')}</button>}</div>}
          {!groups.length&&!error&&<p role="status" className="ox-explore-state">{t('directCatalog.noSlotsFallback')}</p>}
          {groups.map(group=><div key={group.key}><h3 className="font-semibold mb-2">{group.label}</h3><div className="ox-explore-toolbar">{group.slots.map(slot=><button key={`${slot.start}-${slot.end}`} type="button" aria-pressed={selected?.start===slot.start&&selected?.end===slot.end} disabled={submitting} className="ox-explore-filter" onClick={()=>{setSelected(slot);setBookError(false);}} data-track="ui.f859045943.1">{formatSlot(slot.start,i18n.resolvedLanguage)}{slot.freeAssigneeCount!=null&&<span>×{slot.freeAssigneeCount}</span>}</button>)}</div></div>)}
          {!groups.length&&<Link to={requestHref} className="ox-explore-action ox-explore-action--primary">{t('directCatalog.request')}</Link>}
        </section>
        {!user?<section className="ox-explore-panel direct-booking-form"><h2 className="ox-explore-section-title">{t('directCatalog.signInToBook')}</h2><p className="ox-explore-subtitle">{t('directCatalog.signInToBookCopy')}</p><Link to="/login" state={{ from: signInFrom }} className="ox-explore-action ox-explore-action--primary"><LogIn size={16} aria-hidden="true"/>{t('auth.signIn')}</Link></section>:
        <form onSubmit={handleSubmit} className="ox-explore-panel direct-booking-form" data-track="ui.f859045943.2">
          <h2 className="ox-explore-section-title">{t('directCatalog.confirmBooking')}</h2>
          <p role="status">{selected?formatSlot(selected.start,i18n.resolvedLanguage):t('directCatalog.pickSlotFirst')}</p>
          <fieldset disabled={submitting} className="direct-booking-form">
            {fields.map(([name,label,props])=><label key={name}>{t(`directPortal.request.fields.${label}`)}<input {...props} value={form[name]} onChange={update(name)} className="ox-explore-control direct-portal-control"/></label>)}
            <label>{t('directPortal.request.fields.details')}<textarea rows={3} value={form.details} onChange={update('details')} className="ox-explore-control direct-portal-control"/></label>
            <button type="submit" disabled={!selected||submitting||!slots.length||!service} className="ox-explore-action ox-explore-action--primary" data-track="ui.f859045943.3">{t(submitting?'common.loading':'directCatalog.confirmBook')}</button>
          </fieldset>
        </form>}
      </div>}
    </div>
  </PageShell>;
}

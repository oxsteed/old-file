import { lazy, Suspense, useEffect, useState } from 'react';
import api from '../../api/axios';
import { calendarZone, civilDate, civilBoundary } from '../../utils/businessCalendarTime.mjs';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CalendarDays, MessageSquare, Receipt, RefreshCw, Clock } from 'lucide-react';
import { useBusinessOperations } from '../../hooks/useBusinessOperations';
import '../../styles/BusinessOperationsOverview.css';

const BusinessRevenueSnapshot=lazy(()=>import('./BusinessAnalyticsTab').then(module=>({default:module.BusinessRevenueSnapshot})));

const CARDS = [
  { section: 'bookings', field: 'today', label: 'todayBookings', panel: 'calendar', icon: CalendarDays },
  { section: 'messages', field: 'unanswered', label: 'unansweredMessages', panel: 'messages', icon: MessageSquare },
  { section: 'invoices', field: 'overdue', label: 'overdueInvoices', panel: 'invoices', icon: Receipt },
];


// Use the same participant-scoped calendar route as the full calendar. The
// summary is never inferred from mock data; stale tenant/viewer results cannot
// appear while permissions or the business change.
function TodaySchedule({ businessId, generatedAt, timezone, onOpen }) {
  const {t,i18n}=useTranslation();
  const [snapshot,setSnapshot]=useState(null);
  const zone=calendarZone(timezone);
  const key=JSON.stringify([businessId,generatedAt,zone]);
  useEffect(()=>{
    const controller=new AbortController();
    (async()=>{
      try {
        const day=civilDate(new Date(generatedAt),zone);
        const next=new Date(day);next.setUTCDate(day.getUTCDate()+1);
        const from=civilBoundary(day,zone).toISOString(),to=civilBoundary(next,zone).toISOString();
        const {data}=await api.get(`/businesses/${businessId}/appointments/calendar`,{signal:controller.signal,params:{from,to},timeout:15000});
        const rows=(data?.data||data)?.appointments;
        if(!Array.isArray(rows)||rows.some(row=>!row||row.id==null||typeof row.service_name!=='string'||typeof row.status!=='string'||!Number.isFinite(Date.parse(row.start_time))))throw new Error('Calendar unavailable');
        const items=rows.filter(row=>Date.parse(row.start_time)>=Date.parse(from)&&Date.parse(row.start_time)<Date.parse(to))
          .sort((a,b)=>Date.parse(a.start_time)-Date.parse(b.start_time));
        if(!controller.signal.aborted)setSnapshot({key,items,error:false});
      } catch {if(!controller.signal.aborted)setSnapshot({key,items:[],error:true});}
    })();
    return()=>controller.abort();
  },[businessId,generatedAt,zone,key]);
  const current=snapshot?.key===key?snapshot:null;
  const statusLabel=status=>status==='in_progress'?t('businessOperations.inProgress'):t(`businessAppointments.status.${status==='no_show'?'no-show':status}`,{defaultValue:status.replace(/_/g,' ')});
  return <section className="business-operations__schedule" aria-label={t('businessOperations.todayBookings')}>
    <header><h3>{t('businessOperations.todayBookings')}</h3><button type="button" onClick={()=>onOpen('calendar')} data-track-private>{t('businessOperations.open.bookings')} <ArrowRight size={15} aria-hidden="true" /></button></header>
    {!current?<p role="status">{t('businessOperations.loading')}</p>:current.error?<p role="alert">{t('businessAppointments.loadFailed')}</p>:current.items.length?
      <ul>{current.items.slice(0,5).map(row=><li key={row.id}><Clock size={17} aria-hidden="true"/><div><strong>{row.service_name}</strong><span>{new Intl.DateTimeFormat(i18n.language,{hour:'numeric',minute:'2-digit',timeZone:zone}).format(new Date(row.start_time))}</span></div><span className="business-operations__schedule-status">{statusLabel(row.status)}</span></li>)}</ul>
      :<p>{t('businessOperations.todayBookings')}: <strong>0</strong></p>}
    {current?.items.length>5 && <p><button type="button" onClick={()=>onOpen('calendar')} data-track-private>{t('businessOperations.showDayBookings',{count:current.items.length,date:new Intl.DateTimeFormat(i18n.language,{dateStyle:'medium',timeZone:zone}).format(new Date(generatedAt))})}</button></p>}
  </section>;
}

function OverviewRevenuePanel({businessId,onOpen}) {
  const {t}=useTranslation();
  const [showRevenue,setShowRevenue]=useState(false);
  return <section className="business-operations__revenue" aria-label={t('businessAnalytics.revenueTrend')}>
        <header><h3>{t('businessAnalytics.revenueTrend')}</h3><button type="button" className="business-operations__analytics" onClick={() => onOpen('analytics')} data-track="business.operations.analytics">
          {t('businessOperations.viewAnalytics')}<ArrowRight size={15} aria-hidden="true" />
        </button></header>
        <details onToggle={event=>setShowRevenue(event.currentTarget.open)}>
          <summary className="bh-details-summary">{t('businessAnalytics.mtdRevenue')}</summary>
          {showRevenue&&<Suspense fallback={<p role="status">{t('businessAnalytics.loading')}</p>}><BusinessRevenueSnapshot businessId={businessId}/></Suspense>}
        </details>
      </section>;
}

export default function BusinessOperationsOverview({ businessId, viewerId, role, onOpen, availablePanels, scopeKey = role }) {
  const { t, i18n } = useTranslation();
  const { data, error, loading, retry } = useBusinessOperations(businessId, viewerId, scopeKey);
  const tr = (key, options) => t(`businessOperations.${key}`, options);
  const number = value => new Intl.NumberFormat(i18n.language).format(value);
  const canOpen = panel => !availablePanels || availablePanels.includes(panel);
  const tasks = data?.tasks || [];
  return <section className="business-operations" aria-busy={loading}>
    <header className="business-operations__heading">
      <div><h2>{tr('title')}</h2><p>{tr('description')}</p></div>
      <button type="button" onClick={retry} disabled={loading} className="business-operations__refresh" data-track="business.operations.refresh">
        <RefreshCw size={16} aria-hidden="true" />{tr('refresh')}
      </button>
    </header>
    {loading && <p role="status">{tr('loading')}</p>}
    {error && <p role="alert">{tr('loadError')}</p>}
    {data && <>
      <p className="business-operations__zone">{tr('timezone', { timezone: data.timezone })}</p>
      {data.partial && <p role="status">{tr('partial')}</p>}
      <dl className="business-operations__cards">
        {CARDS.filter(card => data.sections[card.section]?.available).map(({ section, field, label, panel, icon: Icon }) => {
          const status = data.sections[section];
          const labelKey = section === 'bookings' && status.scope === 'self' ? 'yourTodayBookings' : label;
          return <div key={section} className="business-operations__card">
            <dt><Icon size={18} aria-hidden="true" />{tr(labelKey)}</dt>
            <dd>{status.status === 'ready' ? number(status[field]) : tr('unavailable')}</dd>
            {canOpen(panel) && <button type="button" onClick={() => onOpen(panel)} data-track="business.operations.open">
              {tr(`open.${section}`)}<ArrowRight size={15} aria-hidden="true" />
            </button>}
          </div>;
        })}
      </dl>
      <div className="business-operations__work-grid">
      <section className="business-operations__attention" aria-label={tr('needsAttention')}>
        <h3>{tr('needsAttention')}</h3>
        {tasks.length ? <ul>{tasks.map(task => <li key={task.type}>
          <span>{tr(`tasks.${task.type}`, { count: task.count })}</span>
          {canOpen(task.panel) && <button type="button" onClick={() => onOpen(task.panel, task)} data-track="business.operations.task">
            {tr('review')}<ArrowRight size={15} aria-hidden="true" />
          </button>}
        </li>)}</ul> : <p>{tr(data.partial ? 'attentionUnavailable' : 'nothingPending')}</p>}
      </section>
      {data.sections.bookings?.available && data.sections.bookings.status==='ready' && canOpen('calendar') && data.generatedAt && <TodaySchedule key={scopeKey} businessId={businessId} generatedAt={data.generatedAt} timezone={data.timezone} onOpen={onOpen} />}
      </div>
      {data.canViewAnalytics && canOpen('analytics') && <OverviewRevenuePanel key={JSON.stringify([scopeKey,viewerId,businessId])} businessId={businessId} onOpen={onOpen} />}
    </>}
  </section>;
}

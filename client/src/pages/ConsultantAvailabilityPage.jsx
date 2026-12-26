import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  Clock3,
  Loader2,
  MapPinned,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import axios from '../api/axios';
import { useAuth } from '../context/AuthContext';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import '../styles/ConsultingExperience.css';
import './ConsultantWorkspace.css';

const DAYS_OF_WEEK = [
  { value: 0, labelKey: 'consultantAvailabilityPage.dayLabels.sunday' },
  { value: 1, labelKey: 'consultantAvailabilityPage.dayLabels.monday' },
  { value: 2, labelKey: 'consultantAvailabilityPage.dayLabels.tuesday' },
  { value: 3, labelKey: 'consultantAvailabilityPage.dayLabels.wednesday' },
  { value: 4, labelKey: 'consultantAvailabilityPage.dayLabels.thursday' },
  { value: 5, labelKey: 'consultantAvailabilityPage.dayLabels.friday' },
  { value: 6, labelKey: 'consultantAvailabilityPage.dayLabels.saturday' },
];

function formatTimeRange(startTime, endTime, t, locale) {
  if (!startTime || !endTime) return t('consultantAvailabilityPage.notSet');
  const start = new Date(`2000-01-01T${startTime}`);
  const end = new Date(`2000-01-01T${endTime}`);
  return `${start.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })} - ${end.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}`;
}

function SummaryCard({ icon: Icon, label, value, hint, accent = 'text-fg-white' }) {
  return (
    <div className="co-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-gray-muted">{label}</span>
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
          <Icon className="h-4.5 w-4.5 text-fg-gray" />
        </div>
      </div>
      <div className={`text-3xl font-semibold ${accent}`}>{value}</div>
      <p className="mt-2 text-sm leading-6 text-fg-gray-muted">{hint}</p>
    </div>
  );
}

function SectionPanel({ icon: Icon, eyebrow, title, children, aside = null }) {
  return (
    <section className="co-card p-5 lg:p-6">
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
            <Icon className="h-5 w-5 text-fg-gray" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{eyebrow}</p>
            <h2 className="text-2xl font-semibold text-fg-white">{title}</h2>
          </div>
        </div>
        {aside}
      </div>
      {children}
    </section>
  );
}

export default function ConsultantAvailabilityPage() {
  const { user } = useAuth();
  return <AvailabilityWorkspace key={JSON.stringify([user?.id, user?.role, currentAuthEpoch()])} consultantId={user?.id} />;
}
function AvailabilityWorkspace({consultantId}) {
  const { t, i18n } = useTranslation();
  const [availability, setAvailability] = useState([]);
  const [blockedDates, setBlockedDates] = useState([]);
  const [availabilityState, setAvailabilityState] = useState('loading');
  const [blockedState, setBlockedState] = useState('loading');
  const [loading, setLoading] = useState(false);
  const mounted=useRef(true), epoch=useRef(currentAuthEpoch()), lock=useRef(false), sequence=useRef({availability:0,blocked:0});
  const current=()=>mounted.current&&isCurrentAuthEpoch(epoch.current);
  const [newAvailability, setNewAvailability] = useState({
    dayOfWeek: 1,
    startTime: '09:00',
    endTime: '17:00',
    isActive: true,
  });
  const [newBlockedDate, setNewBlockedDate] = useState({
    blockedDate: '',
    reason: '',
  });

  useEffect(() => {
    mounted.current=true;
    if (consultantId) { loadAvailability(); loadBlockedDates(); }
    return () => { mounted.current=false; sequence.current.availability++; sequence.current.blocked++; };
  }, [consultantId]);

  async function loadAvailability() {
    if (!consultantId || !current()) return;
    const ticket=++sequence.current.availability;
    setAvailabilityState('loading');
    try {
      const {data}=await axios.get(`/scheduling/consultants/${consultantId}/availability`);
      if(!current()||ticket!==sequence.current.availability)return;
      if(!Array.isArray(data))throw new Error('Invalid response');
      setAvailability(data);
      setAvailabilityState('ready');
    } catch {
      if(current()&&ticket===sequence.current.availability)setAvailabilityState('error');
    }
  }
  async function loadBlockedDates() {
    if (!consultantId || !current()) return;
    const ticket=++sequence.current.blocked;
    setBlockedState('loading');
    try {
      const {data}=await axios.get(`/scheduling/consultants/${consultantId}/blocked-dates`);
      if(!current()||ticket!==sequence.current.blocked)return;
      if(!Array.isArray(data))throw new Error('Invalid response');
      setBlockedDates(data);
      setBlockedState('ready');
    } catch {
      if(current()&&ticket===sequence.current.blocked)setBlockedState('error');
    }
  }
  const chooseDay=day=>{
    const existing=availability.find(slot=>Number(slot.day_of_week)===day);
    setNewAvailability({dayOfWeek:day,startTime:existing?.start_time?.slice(0,5)||'09:00',endTime:existing?.end_time?.slice(0,5)||'17:00',isActive:existing?.is_active??true});
  };
  useEffect(()=>{
    if(availabilityState==='ready')chooseDay(newAvailability.dayOfWeek);
  },[availabilityState]);

  async function mutate(action,reload,success,error) {
    if(!consultantId||lock.current||!current())return;
    lock.current=true;setLoading(true);
    try {
      await action();
      if(!current())return;
      toast.success(t(success));
      await reload();
    } catch {
      if(current())toast.error(t(error));
    } finally {
      lock.current=false;
      if(current())setLoading(false);
    }
  }
  const handleSaveAvailability=()=>{
    if(availabilityState!=='ready')return;
    if(!newAvailability.startTime||!newAvailability.endTime||newAvailability.startTime>=newAvailability.endTime) {
      toast.error(t('consultingWorkspace.endAfterStart')); return;
    }
    return mutate(()=>axios.post(`/scheduling/consultants/${consultantId}/availability`,newAvailability),loadAvailability,'scheduling.availabilitySaved','consultantAvailabilityPage.errorSavingAvailability');
  };
  const handleAddBlockedDate=()=>{
    if(blockedState!=='ready')return;
    if(!newBlockedDate.blockedDate){toast.error(t('consultantAvailabilityPage.dateRequired'));return;}
    return mutate(async()=>{
      await axios.post(`/scheduling/consultants/${consultantId}/blocked-dates`,newBlockedDate);
      if(current())setNewBlockedDate({blockedDate:'',reason:''});
    },loadBlockedDates,'scheduling.blockedDateAdded','consultantAvailabilityPage.errorAddingBlockedDate');
  };
  const handleRemoveBlockedDate=dateId=>{
    if(blockedState!=='ready'||!blockedDates.some(date=>date.id===dateId))return;
    return mutate(()=>axios.delete(`/scheduling/consultants/${consultantId}/blocked-dates/${dateId}`),loadBlockedDates,'scheduling.blockedDateRemoved','consultantAvailabilityPage.errorRemovingBlockedDate');
  };
  const unavailable=value=>value==='error'?'—':'…';
  const dateLabel=(date,options)=>new Date(String(date).slice(0,10)+'T00:00:00Z').toLocaleDateString(i18n.language,{timeZone:'UTC',...options});

  const slotsByDay = useMemo(() => {
    const grouped = new Map();
    DAYS_OF_WEEK.forEach((day) => grouped.set(day.value, []));
    availability.forEach((slot) => {
      const daySlots = grouped.get(slot.day_of_week) || [];
      daySlots.push(slot);
      grouped.set(slot.day_of_week, daySlots);
    });
    return grouped;
  }, [availability]);

  const activeDaysCount = useMemo(
    () => DAYS_OF_WEEK.filter((day) => (slotsByDay.get(day.value) || []).some((slot) => slot.is_active)).length,
    [slotsByDay]
  );

  const nextBlockedDate = useMemo(() => {
    const sorted = [...blockedDates].sort((a, b) => String(a.blocked_date).localeCompare(String(b.blocked_date)));
    const today=new Date().toISOString().slice(0,10);
    return sorted.find(row=>String(row.blocked_date).slice(0,10)>=today) || null;
  }, [blockedDates]);

  return (
    <PageShell>
      <PageMeta
        title={t('consultantAvailabilityPage.metaTitle')}
        description={t('consultantAvailabilityPage.metaDescription')}
        url={`${window.location.origin}/consultant-availability`}
      />

      <div className="consulting-experience co-availability min-h-screen">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <section className="co-header co-card p-5 lg:p-8">
            <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
              <div className="max-w-3xl">
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-line-orange-500/60 bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-fg-orange-strong">
                  <CalendarClock className="h-3.5 w-3.5" />
                  {t('consultantAvailabilityPage.badge')}
                </div>
                <h1 className="text-3xl font-semibold tracking-tight text-fg-white lg:text-4xl">
                  {t('consultantAvailabilityPage.heading')}
                </h1>
                <p className="mt-4 text-sm leading-7 text-fg-gray lg:text-base">
                  {t('consultantAvailabilityPage.intro')}
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <Link
                  to="/consulting/contractor-dashboard"
                  className="co-secondary inline-flex items-center gap-2"
                >
                  <ArrowLeft className="h-4 w-4" />
                  {t('consultantAvailabilityPage.backToDashboard')}
                </Link>
              </div>
            </div>
          </section>

          <section className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <SummaryCard
              icon={Clock3}
              label={t('consultantAvailabilityPage.summaryActiveDays')}
              value={availabilityState==='ready' ? activeDaysCount : unavailable(availabilityState)}
              hint={t('consultantAvailabilityPage.summaryActiveDaysHint')}
            />
            <SummaryCard
              icon={CalendarDays}
              label={t('consultantAvailabilityPage.summaryWeeklySlots')}
              value={availabilityState==='ready' ? availability.length : unavailable(availabilityState)}
              hint={t('consultantAvailabilityPage.summaryWeeklySlotsHint')}
            />
            <SummaryCard
              icon={ShieldCheck}
              label={t('consultantAvailabilityPage.summaryBlockedDates')}
              value={blockedState==='ready' ? blockedDates.length : unavailable(blockedState)}
              hint={t('consultantAvailabilityPage.summaryBlockedDatesHint')}
            />
            <SummaryCard
              icon={MapPinned}
              label={t('consultantAvailabilityPage.nextTimeOff')}
              value={
                blockedState!=='ready'
                  ? unavailable(blockedState)
                  : nextBlockedDate
                    ? dateLabel(nextBlockedDate.blocked_date, {
                      month: 'short',
                      day: 'numeric',
                    })
                    : t('consultantAvailabilityPage.none')
              }
              hint={t('consultantAvailabilityPage.summaryNextTimeOffHint')}
              accent="text-fg-orange"
            />
          </section>

          <div className="mt-6 grid gap-5 xl:grid-cols-[1.05fr_1.35fr]">
              <SectionPanel
              icon={CalendarClock}
              eyebrow={t('consultantAvailabilityPage.scheduleBuilder')}
              title={t('scheduling.recurringSchedule')}
              aside={
                <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultantAvailabilityPage.controlsHeading')}</p>
                  <p className="mt-1 max-w-xs text-sm leading-6 text-fg-gray-muted">
                    {t('consultantAvailabilityPage.controlsBody')}
                  </p>
                </div>
              }
            >
              <p className="mb-5 text-sm leading-6 text-fg-gray-muted">
                {t('scheduling.recurringDesc')}
              </p>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
                    {t('scheduling.dayOfWeek')}
                  </label>
                  <select
                    value={newAvailability.dayOfWeek}
                    onChange={(e) => chooseDay(parseInt(e.target.value,10))} disabled={loading||availabilityState!=='ready'} aria-label={t('scheduling.dayOfWeek')}
                    className="co-input w-full"
                  >
                    {DAYS_OF_WEEK.map((day) => (
                      <option key={day.value} value={day.value}>{t(day.labelKey)}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
                      {t('scheduling.startTime')}
                    </label>
                    <input
                      type="time" aria-label={t("scheduling.startTime")} disabled={loading||availabilityState!=='ready'}
                      value={newAvailability.startTime}
                      onChange={(e) => setNewAvailability({ ...newAvailability, startTime: e.target.value })}
                      className="co-input w-full"
                    />
                  </div>
                  <div>
                    <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
                      {t('scheduling.endTime')}
                    </label>
                    <input
                      type="time" aria-label={t("scheduling.endTime")} disabled={loading||availabilityState!=='ready'}
                      value={newAvailability.endTime}
                      onChange={(e) => setNewAvailability({ ...newAvailability, endTime: e.target.value })}
                      className="co-input w-full"
                    />
                  </div>
                </div>
              </div>

              <label className="mt-4 flex items-center justify-between rounded-2xl border border-line-gray-800 bg-surf-hex-111318 px-4 py-3 text-sm text-fg-white">
                <span>{t('scheduling.active')}</span>
                <input
                  type="checkbox"
                  checked={newAvailability.isActive} disabled={loading||availabilityState!=='ready'}
                  onChange={(e) => setNewAvailability({ ...newAvailability, isActive: e.target.checked })}
                  className="h-4 w-4 accent-orange-500" data-track="ui.b5abfc3c26.1"
                />
              </label>

              <div className="mt-5">
                <button
                onClick={handleSaveAvailability}
                  disabled={loading||availabilityState!=='ready'}
                  className="co-primary inline-flex items-center gap-2" data-track="ui.b5abfc3c26.2"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  {loading ? t('common.saving') : t('consultantAvailabilityPage.saveAvailability')}
                </button>
              </div>
            </SectionPanel>

            <SectionPanel
              icon={Clock3}
              eyebrow={t('consultantAvailabilityPage.liveWeeklyView')}
              title={t('scheduling.currentSchedule')}
              aside={
                <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3 text-right">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultantAvailabilityPage.loadedNow')}</p>
                  <p className="mt-1 text-xl font-semibold text-fg-white">{availabilityState==='ready' ? availability.length : unavailable(availabilityState)}</p>
                </div>
              }
            >
              {availabilityState==='loading'?<p role="status" className="co-state">{t('common.loading')}</p>:availabilityState==='error'?<div className="co-state"><p role="alert">{t('consultantAvailabilityPage.errorLoadingAvailability')}</p><button type="button" className="co-secondary" onClick={loadAvailability} data-track="ui.b5abfc3c26.5">{t('common.retry')}</button></div>:availability.length ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {DAYS_OF_WEEK.map((day) => {
                    const daySlots = slotsByDay.get(day.value) || [];
                    const hasActive = daySlots.some((slot) => slot.is_active);

                    return (
                      <article key={day.value} className="co-card p-4">
                        <div className="mb-3 flex items-center justify-between gap-3">
                            <h3 className="text-lg font-semibold text-fg-white">{t(day.labelKey)}</h3>
                          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] ${hasActive ? 'border border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald' : 'border border-line-gray-700 bg-surf-gray-900/70 text-fg-gray-muted'}`}>
                          {hasActive ? t('scheduling.active') : t('scheduling.inactive')}
                          </span>
                        </div>

                        {daySlots.length ? (
                          <div className="space-y-2">
                            {daySlots.map((slot) => (
                              <div key={slot.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/70 px-3 py-2.5">
                            <div className="text-sm font-medium text-fg-white">
                                  {formatTimeRange(slot.start_time, slot.end_time, t, i18n.language)}
                                </div>
                                <div className="mt-1 text-xs text-fg-gray-muted">
                                  {slot.is_active
                                    ? t('consultantAvailabilityPage.slotActiveDesc')
                                    : t('consultantAvailabilityPage.slotInactiveDesc')}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="rounded-2xl border border-dashed border-line-gray-700 bg-surf-gray-900/40 px-3 py-5 text-sm text-fg-gray-muted">
                            {t('consultantAvailabilityPage.noRecurringHours')}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-[26px] border border-dashed border-line-gray-700 bg-surf-hex-111318 px-5 py-10 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl border border-line-gray-800 bg-surf-gray-900/80">
                    <CalendarClock className="h-6 w-6 text-fg-gray-muted" />
                  </div>
                  <h3 className="text-lg font-semibold text-fg-white">{t('consultantAvailabilityPage.noScheduleSaved')}</h3>
                  <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                    {t('consultantAvailabilityPage.noScheduleSavedBody')}
                  </p>
                </div>
              )}
            </SectionPanel>
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-[1.05fr_1.35fr]">
            <SectionPanel
              icon={ShieldCheck}
              eyebrow={t('consultantAvailabilityPage.timeOff')}
              title={t('scheduling.blockedDates')}
              aside={
                <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultantAvailabilityPage.useFor')}</p>
                  <p className="mt-1 max-w-xs text-sm leading-6 text-fg-gray-muted">
                    {t('consultantAvailabilityPage.useForBody')}
                  </p>
                </div>
              }
            >
              <p className="mb-5 text-sm leading-6 text-fg-gray-muted">
                {t('scheduling.blockedDatesDesc')}
              </p>

              <div className="grid gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
                    {t('scheduling.date')}
                  </label>
                  <input
                    type="date" aria-label={t("scheduling.date")} disabled={loading||blockedState!=='ready'}
                    value={newBlockedDate.blockedDate}
                    onChange={(e) => setNewBlockedDate({ ...newBlockedDate, blockedDate: e.target.value })}
                    className="co-input w-full"
                  />
                </div>

                <div>
                  <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
                    {t('scheduling.reason')}
                  </label>
                  <input
                    type="text" aria-label={t("scheduling.reason")} disabled={loading||blockedState!=='ready'}
                    placeholder={t('consultantAvailabilityPage.reasonPlaceholder')}
                    value={newBlockedDate.reason}
                    onChange={(e) => setNewBlockedDate({ ...newBlockedDate, reason: e.target.value })}
                    className="co-input w-full"
                  />
                </div>
              </div>

              <div className="mt-5">
                <button
                  onClick={handleAddBlockedDate}
                  disabled={loading||blockedState!=='ready'}
                  className="co-primary inline-flex items-center gap-2" data-track="ui.b5abfc3c26.3"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  {loading ? t('common.saving') : t('scheduling.addBlockedDate')}
                </button>
              </div>
            </SectionPanel>

            <SectionPanel
              icon={CalendarDays}
              eyebrow={t('consultantAvailabilityPage.protectedDates')}
              title={t('scheduling.timeOff')}
              aside={
                <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3 text-right">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultantAvailabilityPage.protectedDates')}</p>
                  <p className="mt-1 text-xl font-semibold text-fg-white">{blockedState==='ready' ? blockedDates.length : unavailable(blockedState)}</p>
                </div>
              }
            >
              {blockedState==='loading'?<p role="status" className="co-state">{t('common.loading')}</p>:blockedState==='error'?<div className="co-state"><p role="alert">{t('consultantAvailabilityPage.errorLoadingBlockedDates')}</p><button className="co-secondary" type="button" onClick={loadBlockedDates} data-track="ui.b5abfc3c26.6">{t('common.retry')}</button></div>:blockedDates.length ? (
                <div className="space-y-3">
                  {[...blockedDates]
                    .sort((a, b) => new Date(a.blocked_date) - new Date(b.blocked_date))
                    .map((blocked) => (
                      <article key={blocked.id} className="flex flex-col gap-3 co-card p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <div className="text-base font-semibold text-fg-white">
                            {dateLabel(blocked.blocked_date, {
                              weekday: 'long',
                              month: 'long',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </div>
                          <div className="mt-1 text-sm text-fg-gray-muted">{blocked.reason || t('consultantAvailabilityPage.noReasonAdded')}</div>
                        </div>
                        <button
                          onClick={() => handleRemoveBlockedDate(blocked.id)}
                          disabled={loading||blockedState!=='ready'}
                          className="inline-flex items-center justify-center gap-2 rounded-2xl border border-line-red-500/65 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-fg-red-strong transition hover:bg-red-500/20 disabled:opacity-85" data-track="ui.b5abfc3c26.4"
                        >
                          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          {t('common.remove')}
                        </button>
                      </article>
                    ))}
                </div>
              ) : (
                <div className="rounded-[26px] border border-dashed border-line-gray-700 bg-surf-hex-111318 px-5 py-10 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl border border-line-gray-800 bg-surf-gray-900/80">
                    <ShieldCheck className="h-6 w-6 text-fg-gray-muted" />
                  </div>
                  <h3 className="text-lg font-semibold text-fg-white">{t('consultantAvailabilityPage.noBlockedDates')}</h3>
                  <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                    {t('consultantAvailabilityPage.noBlockedDatesBody')}
                  </p>
                </div>
              )}
            </SectionPanel>
          </div>
        </div>
      </div>
    </PageShell>
  );
}

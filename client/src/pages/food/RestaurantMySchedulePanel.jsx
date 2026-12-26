// My schedule — portal schedule/pay checkpoint (D-2334). The schedule
// contract: the employee's own published shifts with store, role,
// expected hours, changed-after-publish evidence, and acknowledgement.
// Server truth only: drafts and other employees' shifts never arrive.
// Acknowledging records that these exact terms were seen; a later
// manager edit re-opens it (changed_since_acknowledgement) and never
// hides the shift or blocks clock-in.
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronLeft, ChevronRight, ArrowLeftRight, MapPin } from 'lucide-react';
import './RestaurantScheduleExperience.css';
import { useTranslation } from 'react-i18next';
import { acknowledgeMyShift, getMySchedule } from '../../api/restaurants';
import { apiErrorMessage, formatMinorUnits } from './foodShared';
import { formatPortalDay, todayInTimeZone } from './RestaurantEmployeePortalShared';

const ACK_LABEL_KEYS = {
  acknowledged: 'food.employeePortal.schedule.acknowledged',
  needs_acknowledgement: 'food.employeePortal.schedule.needsAcknowledgement',
  changed_since_acknowledgement: 'food.employeePortal.schedule.changedSinceAcknowledgement',
};

const dayOffset = (iso, amount) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};
const mondayOf = (iso) => dayOffset(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));
const wallClock = (value, locale) => {
  const text = String(value || '').slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(text)) return text;
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone:'UTC' }).format(new Date(`2000-01-01T${text}:00Z`));
};
const shiftDay = (shift) => String(shift.shift_date || '').slice(0,10);
function upcoming(shift, defaultZone) {
  const zone = shift.timezone || defaultZone;
  const currentDay = todayInTimeZone(zone);
  if (shiftDay(shift) !== currentDay) return shiftDay(shift) > currentDay;
  try {
    const now = new Intl.DateTimeFormat('en-GB',{timeZone:zone || undefined,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
    return String(shift.start_time || '').slice(0,5) >= now;
  } catch { return true; }
}

export default function RestaurantMySchedulePanel({ restaurant }) {
  const { t, i18n } = useTranslation();
  const restaurantId = restaurant?.id;
  const [shifts, setShifts] = useState(null);
  const [error, setError] = useState('');
  const [ackError, setAckError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const [week, setWeek] = useState(null);
  const [searchParams] = useSearchParams();

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setError('');
    try {
      setShifts(await getMySchedule(restaurantId));
    } catch (err) {
      setError(apiErrorMessage(err, t('food.employeePortal.shared.loadError')));
    }
  }, [restaurantId, t]);

  useEffect(() => { load(); }, [load]);

  const acknowledge = async (shiftId) => {
    setBusyId(shiftId);
    setAckError('');
    try {
      const ack = await acknowledgeMyShift(restaurantId, shiftId);
      setShifts((rows) => (rows || []).map((row) => (row.id === shiftId
        ? { ...row, acknowledgement_state: ack.acknowledgement_state, acknowledged_at: ack.acknowledged_at, version_number: ack.version_number ?? row.version_number }
        : row)));
    } catch (err) {
      setAckError(apiErrorMessage(err, t('food.employeePortal.schedule.acknowledgeError')));
    } finally {
      setBusyId(null);
    }
  };

  const hours = (value) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(Number(value) || 0);
  const today = todayInTimeZone(restaurant?.timezone);
  const thisWeek = mondayOf(today);
  const nextShift = (shifts || []).find(shift => upcoming(shift, restaurant?.timezone));
  const defaultWeek = (shifts || []).some(shift => shiftDay(shift) >= thisWeek && shiftDay(shift) <= dayOffset(thisWeek, 6))
    ? thisWeek : nextShift ? mondayOf(shiftDay(nextShift)) : thisWeek;
  const displayWeek = week || defaultWeek;
  const weekDays = Array.from({length:7}, (_,i) => dayOffset(displayWeek,i));
  const firstWeek = mondayOf(dayOffset(today,-7));
  const lastWeek = mondayOf(dayOffset(today,60));
  const visible = showAll ? (shifts || []) : (shifts || []).filter(shift => weekDays.includes(shiftDay(shift)));
  const routeFor = (tab) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', tab);
    return `?${params.toString()}`;
  };
  const timeRange = (shift) => `${wallClock(shift.start_time,i18n.language)} – ${wallClock(shift.end_time,i18n.language)}`;
  const renderShift = (shift) => (
    <li key={shift.id} className="ep-shift-row ep-list-row">
      <div className="ep-shift-detail">
        <strong><bdi dir="ltr">{timeRange(shift)}</bdi></strong>
        <span>{shift.location_name && <>{shift.location_name} · </>}{shift.role_label || ''}</span>
        {shift.timezone && <span className="ep-timezone"><bdi>{shift.timezone}</bdi></span>}
        <span className="ep-note">{t('food.employeePortal.schedule.expectedHours', { hours: hours(shift.expected_hours) })}</span>
      </div>
      <div className="ep-shift-evidence">
        {shift.version_number != null && <span className="ep-status">{t('food.employeePortal.schedule.version',{version:shift.version_number})}{shift.hourly_wage_cents != null ? ` · ${t('food.employeePortal.schedule.versionRate',{rate:formatMinorUnits(shift.hourly_wage_cents,shift.currency_code || restaurant?.currency_code || 'USD',i18n.language)})}` : ''}{shift.jurisdiction_code ? ` · ${t('food.employeePortal.schedule.versionRules',{code:shift.jurisdiction_code})}` : ''}</span>}
        {shift.changed_after_publish && <span className="ep-status food-workforce-status" data-tone="warn">{t('food.employeePortal.schedule.changedAfterPublish')}</span>}
        {shift.premium_due && <span className="ep-status food-workforce-status" data-tone="warn">{t('food.employeePortal.schedule.premiumDue')}</span>}
        <span className={`ep-status ep-status-${shift.acknowledgement_state} food-workforce-status`} data-tone={shift.acknowledgement_state === 'acknowledged' ? 'ok' : 'info'}>{t(ACK_LABEL_KEYS[shift.acknowledgement_state] || ACK_LABEL_KEYS.needs_acknowledgement)}</span>
        {shift.acknowledgement_state !== 'acknowledged' && <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" disabled={busyId === shift.id} onClick={() => acknowledge(shift.id)}>{t('food.employeePortal.schedule.acknowledge')}</button>}
      </div>
    </li>
  );

  return (
    <div className="ep-panel ep-scheduling ep-week-schedule">
      <header className="ep-schedule-heading">
        <h2 className="food-workforce-heading">{t('food.employeePortal.schedule.title')}</h2>
        <p className="ep-note">{t('food.employeePortal.schedule.intro')}</p>
      </header>
      {ackError && <p className="ep-empty" role="alert">{ackError}</p>}
      {shifts == null && !error ? (
        <div role="status"><p className="sr-only">{t('food.common.loading')}</p><div className="ep-skeleton" aria-hidden="true"/><div className="ep-skeleton" aria-hidden="true"/></div>
      ) : error ? (
        <div className="ep-section" role="alert">{error}<button type="button" className="fd-btn fd-btn-secondary" onClick={load}>{t('food.common.retry')}</button></div>
      ) : shifts.length === 0 ? (
        <section className="ep-section ep-schedule-empty"><CalendarDays size={28} aria-hidden="true"/><p className="ep-empty">{t('food.employeePortal.schedule.noShifts')}</p></section>
      ) : <>
        {nextShift && <section className="ep-upcoming-shift">
          <CalendarDays size={27} aria-hidden="true"/>
          <div><p>{t('food.employeePortal.scheduleRedesign.upcoming')}</p>
            <strong>{formatPortalDay(nextShift.shift_date,i18n.language)} · <bdi dir="ltr">{timeRange(nextShift)}</bdi></strong>
            <span>{nextShift.location_name && <><MapPin size={14} aria-hidden="true"/>{nextShift.location_name}</>}{nextShift.timezone && <bdi>{nextShift.timezone}</bdi>}</span>
          </div>
        </section>}
        <section className="ep-section ep-week-card">
          <header className="ep-week-heading">
            <div><h3>{showAll ? t('food.employeePortal.scheduleRedesign.allPublished') : displayWeek === thisWeek ? t('food.employeePortal.scheduleRedesign.thisWeek') : t('food.employeePortal.scheduleRedesign.week')}</h3>
            {!showAll && <p>{formatPortalDay(displayWeek,i18n.language)} – {formatPortalDay(weekDays[6],i18n.language)}</p>}</div>
            {!showAll && <div className="ep-week-nav">
              <button type="button" className="fd-btn fd-btn-secondary" aria-label={t('food.employeePortal.scheduleRedesign.previousWeek')} disabled={displayWeek <= firstWeek} onClick={()=>setWeek(dayOffset(displayWeek,-7))}><ChevronLeft size={20} aria-hidden="true"/></button>
              <button type="button" className="fd-btn fd-btn-secondary" aria-label={t('food.employeePortal.scheduleRedesign.nextWeek')} disabled={displayWeek >= lastWeek} onClick={()=>setWeek(dayOffset(displayWeek,7))}><ChevronRight size={20} aria-hidden="true"/></button>
            </div>}
          </header>
          <div className="ep-week-rows">
          {(showAll ? [...new Set(visible.map(shiftDay))] : weekDays).map(day => {
            const rows=visible.filter(shift=>shiftDay(shift)===day);
            const withinLoadedDates = day >= dayOffset(today,-6) && day <= dayOffset(today,59);
            return <section key={day} className={`ep-week-day${day===today?' ep-week-day--today':''}`}>
              <div className="ep-week-date"><strong>{formatPortalDay(day,i18n.language)}</strong>{day===today && <small>{t('food.employeePortal.scheduleRedesign.today')}</small>}</div>
              {rows.length ? <ul className="ep-list">{rows.map(renderShift)}</ul> : <p className="ep-note">{withinLoadedDates ? t('food.employeePortal.scheduleRedesign.noPublishedShift') : '—'}</p>}
            </section>;
          })}
          </div>
          <button type="button" className="fd-btn fd-btn-secondary ep-week-all" onClick={()=>setShowAll(value=>!value)}>{showAll?t('food.employeePortal.scheduleRedesign.weekView'):t('food.employeePortal.shared.showAll',{count:shifts.length})}</button>
        </section>
      </>}
      <nav className="ep-schedule-links" aria-label={t('food.employeePortal.schedule.title')}>
        <Link className="fd-btn fd-btn-secondary" to={routeFor('availability')}><CalendarDays size={18} aria-hidden="true"/>{t('food.employeePortal.availability.title')}</Link>
        <Link className="fd-btn fd-btn-secondary" to={routeFor('swaps')}><ArrowLeftRight size={18} aria-hidden="true"/>{t('food.employeePortal.swaps.requestTitle')}</Link>
      </nav>
    </div>
  );
}

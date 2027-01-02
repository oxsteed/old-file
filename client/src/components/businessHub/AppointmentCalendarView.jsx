import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { ChevronLeft, ChevronRight, Clock, User, Phone, Mail, AlertCircle, Plus } from 'lucide-react';
import { formatDate as formatLocalizedDate, formatDateTime } from '../../lib/format';
import { StaffCreateAppointmentModal } from './StaffCreateAppointmentModal';
import '../../styles/AppointmentCalendarView.css';
import {calendarZone,civilDate,civilBoundary,wallInstant,wallInput} from '../../utils/businessCalendarTime.mjs';

export function AppointmentCalendarView({ businessId, initialFilter = 'all', currency = null, timezone='UTC', refreshKey=0 }) {
  const { t } = useTranslation();
  const [appointments, setAppointments] = useState([]);
  const [services, setServices] = useState([]);
  const [servicesState, setServicesState] = useState('loading');
  const [serviceReload, setServiceReload] = useState(0);
  const zone=calendarZone(timezone);
  const [currentDate, setCurrentDate] = useState(()=>civilDate(new Date(),zone));
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState(initialFilter); // 'all', 'pending', 'confirmed', 'completed', 'cancelled'
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showReschedule, setShowReschedule] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [reassignStaffId, setReassignStaffId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  // G5-12 (257): ranked candidates for the selected appointment, with
  // availability / time-off / overlap flags. null = not loaded (or the
  // viewer cannot see matches); the picker falls back to plain names.
  const [matchCandidates, setMatchCandidates] = useState(null);
  const [access, setAccess] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [pendingPage, setPendingPage] = useState(0);
  const [pendingTotal, setPendingTotal] = useState(0);
  const [selectedDay, setSelectedDay] = useState(null);
  const [requestKey, setRequestKey] = useState(null);
  const expectedRequestKey = JSON.stringify([businessId,currentDate.getUTCFullYear(),currentDate.getUTCMonth(),filter,pendingPage,reload,zone,refreshKey]);
  const isLoading = loading || requestKey !== expectedRequestKey;
  const agendaHeading = useRef(null);
  const detailHeading = useRef(null);
  const detailReturn = useRef(null);
  const [mutating, setMutating] = useState(false);
  const mutationLock = useRef(false);
  const loadAppointments = () => setReload(value=>value+1);
  const refreshAfterMutation = () => {loadAppointments();window.dispatchEvent(new CustomEvent('business:operations-changed',{detail:{businessId,source:'appointment-calendar'}}));};

  useEffect(()=>{const refresh=e=>{if(String(e.detail?.businessId)===String(businessId)&&e.detail?.source!=='appointment-calendar')setReload(v=>v+1);};window.addEventListener('business:operations-changed',refresh);return()=>window.removeEventListener('business:operations-changed',refresh);},[businessId]);
  useEffect(() => { setFilter(initialFilter); setPendingPage(0); }, [initialFilter]);
  useEffect(() => { setSelectedDay(null); }, [businessId, currentDate, filter]);
  useEffect(() => { if (selectedDay !== null) agendaHeading.current?.focus(); }, [selectedDay]);

  useEffect(() => {
    const controller = new AbortController();
    setRequestKey(expectedRequestKey); setLoading(true); setLoadError(false); setAppointments([]); setSelectedAppointment(null); setAccess(null);
    const start = new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), 1));
    const end = new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth() + 1, 1));
    const pending = filter === 'pending';
    api.get(`/businesses/${businessId}/appointments${pending ? '' : '/calendar'}`, {
      signal: controller.signal,
      params: pending ? { status: 'pending', limit: 25, offset: pendingPage * 25 }
        : { from: civilBoundary(start,zone).toISOString(), to: civilBoundary(end,zone).toISOString() },
    }).then(response => {
      if (controller.signal.aborted) return;
      const payload = response.data?.data || response.data;
      if (!Array.isArray(payload?.appointments)) throw new Error('invalid appointments response');
      const items = payload.appointments;
      setAppointments(pending || filter === 'all' ? items : items.filter(item => item.status === filter));
      setPendingTotal(Number(payload?.total) || 0);
      setAccess(payload?.permissions || null);
    }).catch(() => { if (!controller.signal.aborted) setLoadError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [businessId, currentDate, filter, pendingPage, reload, expectedRequestKey]);

  useEffect(() => {
    const controller = new AbortController();
    setServices([]); setServicesState('loading');
    api.get(`/businesses/${businessId}/services`, { signal: controller.signal }).then(({ data }) => {
      if (controller.signal.aborted) return;
      if (!Array.isArray(data)) throw new Error('invalid service response');
      // Staff can create appointments for offline-only services; only hide
      // inactive services that the API will reject for new appointments.
      setServices(data.filter(service => service?.is_active !== false)); setServicesState('ready');
    }).catch(() => { if (!controller.signal.aborted) setServicesState('error'); });
    return () => controller.abort();
  }, [businessId, serviceReload]);

  const openAppointment = event => {
    detailReturn.current = document.activeElement;
    setSelectedAppointment(event);
  };
  useEffect(() => {
    if (selectedAppointment) detailHeading.current?.focus();
  }, [selectedAppointment?.id]);
  const closeAppointment = () => {
    setSelectedAppointment(null);
    detailReturn.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    setShowReschedule(false);
    setReassignStaffId(selectedAppointment?.staff_id ? String(selectedAppointment.staff_id) : '');
  }, [selectedAppointment?.id]);

  // G5-12 (257): load the ranked matches for the selected appointment when
  // the viewer can manage the calendar. A 403 (no jobs.assign) leaves the
  // picker unannotated instead of breaking the reassign flow.
  useEffect(() => {
    if (!selectedAppointment || !access?.canManageAll) {
      setMatchCandidates(null);
      return undefined;
    }
    let cancelled = false;
    api.get(`/businesses/${businessId}/owner/appointments/${selectedAppointment.id}/matches`)
      .then(({ data }) => { if (!cancelled) setMatchCandidates(Array.isArray(data?.candidates) ? data.candidates : []); })
      .catch(() => { if (!cancelled) setMatchCandidates(null); });
    return () => { cancelled = true; };
  }, [selectedAppointment?.id, access?.canManageAll, businessId]);

  const getDaysInMonth = (date) => {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  };

  const getFirstDayOfMonth = (date) => {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)).getUTCDay();
  };

  const formatDate = (dateStr, dateZone=zone) => {
    return formatLocalizedDate(dateStr, {
      month: 'short', timeZone:dateZone,
      day: 'numeric',
      year: 'numeric'
    });
  };

  const formatTime = (dateStr) => {
    return formatDateTime(dateStr, {
      hour: 'numeric',timeZone:zone,
      minute: '2-digit',
      month: undefined,
      day: undefined,
      year: undefined,
    });
  };

  const formatMoney = (cents, code) =>
    code && cents!=null ? new Intl.NumberFormat(undefined, { style: 'currency', currency:code }).format(cents / 100) : '—';

  const statusTone = status => ({
    pending: 'warning', confirmed: 'success', completed: 'info', cancelled: 'error',
    in_progress: 'primary', 'no-show': 'violet', no_show: 'violet',
  })[status] || 'neutral';

  const statusLabel = (status) => status === 'in_progress' ? t('businessOperations.inProgress') : t(`businessAppointments.status.${status === 'no_show' ? 'no-show' : status || 'unknown'}`, {
    defaultValue: String(status || '').replace(/_/g, ' '),
  });

  const getAppointmentsForDate = (day) => {
    const start = new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), day));
    const end = new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), day + 1));
    return appointments.filter(apt => new Date(apt.start_time) < civilBoundary(end,zone) && new Date(apt.end_time) > civilBoundary(start,zone));
  };

  const handlePrevMonth = () => {
    setCurrentDate(new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth() - 1, 1)));
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth() + 1, 1)));
  };

  const handleUpdateStatus = async (appointmentId, newStatus) => {
    if (mutationLock.current) return;
    mutationLock.current = true; setMutating(true);
    try {
      await api.put(`/businesses/${businessId}/appointments/${appointmentId}/status`, {
        status: newStatus
      });
      toast.success(t('businessAppointments.statusUpdated', { status: statusLabel(newStatus) }));
      setSelectedAppointment(null);
      refreshAfterMutation();
    } catch (error) {
      toast.error(error.response?.data?.message || t('businessAppointments.updateFailed'));
    } finally {
      mutationLock.current = false; setMutating(false);
    }
  };

  // P3-8-F09: the hub cancelled through PUT .../status, leaving the dedicated
  // POST .../cancel endpoint (cancellation policy, cancelled_by audit) with
  // zero callers. Cancel through the dedicated endpoint now.
  const handleCancel = async (appointmentId) => {
    if (mutationLock.current) return;
    mutationLock.current = true; setMutating(true);
    try {
      const res = await api.post(`/businesses/${businessId}/appointments/${appointmentId}/cancel`, {
        cancelled_by: 'business'
      });
      if (res.data?.late_cancellation && res.data?.cancellation_fee_cents > 0) {
        toast.success(t('businessAppointments.lateFeeApplied', {
          amount: formatMoney(res.data.cancellation_fee_cents,selectedAppointment?.currency_code),
        }));
      } else {
        toast.success(t('businessAppointments.cancelSuccess'));
      }
      setSelectedAppointment(null);
      refreshAfterMutation();
    } catch (error) {
      toast.error(error.response?.data?.message || t('businessAppointments.cancelFailed'));
    } finally {
      mutationLock.current = false; setMutating(false);
    }
  };

  // P3-8-F09: reschedule through the dedicated POST .../reschedule endpoint.
  const handleReschedule = async (appointment) => {
    if (!rescheduleDate || !rescheduleTime) {
      toast.error(t('businessAppointments.fillRequired'));
      return;
    }
    if (mutationLock.current) return;
    mutationLock.current = true; setMutating(true);
    try {
      const durationMs = new Date(appointment.end_time).getTime() - new Date(appointment.start_time).getTime();
      const newStart = new Date(wallInstant(`${rescheduleDate}T${rescheduleTime}`,zone));
      const newEnd = new Date(newStart.getTime() + durationMs);
      await api.post(`/businesses/${businessId}/appointments/${appointment.id}/reschedule`, {
        new_start_time: newStart.toISOString(),
        new_end_time: newEnd.toISOString(),
      });
      toast.success(t('businessAppointments.rescheduled'));
      setShowReschedule(false);
      setSelectedAppointment(null);
      refreshAfterMutation();
    } catch (error) {
      toast.error(error.response?.data?.message || t('businessAppointments.rescheduleFailed'));
    } finally {
      mutationLock.current = false; setMutating(false);
    }
  };

  // P3-8-F07: reassign staff in place (no cancel + recreate).
  const handleReassignStaff = async (appointment) => {
    if (mutationLock.current) return;
    mutationLock.current = true; setMutating(true);
    try {
      await api.put(`/businesses/${businessId}/appointments/${appointment.id}/staff`, {
        staff_id: reassignStaffId || null,
      });
      toast.success(t('businessAppointments.staffReassigned'));
      setSelectedAppointment(null);
      refreshAfterMutation();
    } catch (error) {
      toast.error(error.response?.data?.message || t('businessAppointments.reassignFailed'));
    } finally {
      mutationLock.current = false; setMutating(false);
    }
  };

  // P3-8-F05: record an off-platform payment collection for an upfront-
  // payment appointment.
  const handleRecordPayment = async (appointment) => {
    if (mutationLock.current) return;
    mutationLock.current = true; setMutating(true);
    try {
      await api.post(`/businesses/${businessId}/appointments/${appointment.id}/record-payment`, {
        amount_cents: appointment.final_price_cents,
        payment_method: paymentMethod,
      });
      toast.success(t('businessAppointments.paymentRecorded'));
      setSelectedAppointment(null);
      refreshAfterMutation();
    } catch (error) {
      toast.error(error.response?.data?.message || t('businessAppointments.paymentFailed'));
    } finally {
      mutationLock.current = false; setMutating(false);
    }
  };

  const renderCalendarDays = () => {
    const daysInMonth = getDaysInMonth(currentDate);
    const firstDay = getFirstDayOfMonth(currentDate);
    const days = [];

    // Empty cells for days before month starts
    for (let i = 0; i < firstDay; i++) {
      days.push(<div key={`empty-${i}`} className="acv-day acv-day-empty"></div>);
    }

    // Cells for each day of the month
    for (let day = 1; day <= daysInMonth; day++) {
      const dayAppointments = getAppointmentsForDate(day);
      const isToday = day === civilDate(new Date(),zone).getUTCDate() &&
                     currentDate.getUTCMonth() === civilDate(new Date(),zone).getUTCMonth() &&
                     currentDate.getUTCFullYear() === civilDate(new Date(),zone).getUTCFullYear();

      days.push(
        <div 
          key={day} 
          className={`acv-day ${isToday ? 'acv-day-today' : ''} ${dayAppointments.length > 0 ? 'acv-day-has-appointments' : ''}`}
        >
          {dayAppointments.length ? <button type="button" className="acv-day-number acv-day-select"
            aria-label={t('businessOperations.showDayBookings', { date: formatDate(new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), day)),'UTC'), count: dayAppointments.length })}
            onClick={() => setSelectedDay(day)} data-track="ui.5b1136a2d6.15">{day}</button> : <div className="acv-day-number">{day}</div>}
          <div className="acv-day-appointments">
            {dayAppointments.slice(0, 2).map(apt => (
              <button type="button"
                key={apt.id} 
                className={`acv-day-apt-badge ox-tone-${statusTone(apt.status)}`}
                onClick={() => openAppointment(apt)}
                title={apt.service_name}
                aria-label={`${apt.service_name} · ${formatTime(apt.start_time)} · ${statusLabel(apt.status)}`} data-track="ui.5b1136a2d6.16"
              >
                {formatTime(apt.start_time)}
              </button>
            ))}
            {dayAppointments.length > 2 && (
              <button type="button" className="acv-day-more" onClick={() => setSelectedDay(day)}
                aria-label={t('businessOperations.showDayBookings', { date: formatDate(new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), day)),'UTC'), count: dayAppointments.length })} data-track="ui.5b1136a2d6.17">+{dayAppointments.length - 2}</button>
            )}
          </div>
        </div>
      );
    }

    return days;
  };

  const monthYear = formatLocalizedDate(currentDate, { month: 'long', year: 'numeric', day: undefined,timeZone:'UTC' });
  const staffOptions = (() => {
    if (!selectedAppointment) return [];
    const svc = services.find((s) => String(s.id) === String(selectedAppointment.service_id));
    return Array.isArray(svc?.staff) ? svc.staff : [];
  })();
  // G5-12 (257): annotate each reassign option with the member's fit for
  // this appointment's window. Flags warn; the server still fails closed
  // on a real overlap, so a flagged member stays selectable.
  const staffLabel = (st) => {
    const base = st.name || st.id;
    const fit = (matchCandidates || []).find((c) => String(c.user_id) === String(st.id));
    if (!fit) return base;
    const flags = [];
    if (fit.time_off) flags.push(t('calendar.candidateTimeOff'));
    if (fit.conflict) flags.push(t('calendar.candidateOverlap'));
    if (fit.available === false) flags.push(t('calendar.candidateUnavailable'));
    return flags.length ? `${base} — ${flags.join(', ')}` : base;
  };
  const canModify = selectedAppointment && ['pending', 'confirmed', 'in_progress'].includes(selectedAppointment.status)
    && (access?.canManageAll || (access?.canManageSelf && String(selectedAppointment.staff_id) === String(access.userId)));

  return (
    <div className="acv-container">
      <div className="acv-header">
        <h3>{t('businessAppointments.title')}</h3>
        <div className="acv-header-controls">
          <div className="acv-filter-buttons">
            {['all', 'pending', 'confirmed', 'in_progress', 'completed', 'cancelled'].map(status => (
              <button
                key={status}
                type="button" aria-pressed={filter === status}
                className={`acv-filter-btn ${filter === status ? 'active' : ''}`}
                onClick={() => { setFilter(status); setPendingPage(0); }} data-track="ui.5b1136a2d6.1"
              >
                {statusLabel(status)}
              </button>
            ))}
          </div>
          {!isLoading && !loadError && access?.canCreate && <button type="button" disabled={servicesState !== 'ready' || !services.length} className="acv-btn acv-btn-primary" onClick={() => setShowCreateModal(true)} data-track="ui.5b1136a2d6.2">
            <Plus size={16} />
            {t('businessAppointments.newAppointment')}
          </button>}
        </div>
      </div>

      {!isLoading && !loadError && (access?.canCreate || access?.canManageAll) && servicesState === 'error' && <div className="acv-state" role="alert">
        <p>{t('businessHub.errorLoadServices')}</p>
        <button type="button" className="acv-btn acv-btn-secondary" onClick={() => setServiceReload(value => value + 1)} data-track="business.calendar.services.retry">{t('common.retry')}</button>
      </div>}
      {!isLoading && !loadError && access?.canCreate && servicesState === 'ready' && !services.length && <p className="acv-state">{t('businessHub.noServicesYet')}</p>}
      {isLoading && <div className="acv-state" role="status">{t('businessOperations.loading')}</div>}
      {!isLoading && loadError && <div className="acv-state" role="alert"><p>{t('businessAppointments.loadFailed')}</p>
        <button type="button" className="acv-btn acv-btn-secondary" onClick={loadAppointments} data-track="business.calendar.retry">{t('common.retry')}</button></div>}
      {!isLoading && !loadError && filter === 'pending' && <section className="acv-pending-list" aria-label={t('businessOperations.needsAttention')}>
        <h4>{t('businessOperations.pendingCount', { count: pendingTotal })}</h4>
        {appointments.length ? <ul>{appointments.map(appointment => <li key={appointment.id}>
          <button type="button" onClick={() => openAppointment(appointment)} data-track="business.calendar.pending.select">
            <span>{appointment.service_name} · {appointment.customer_name}</span>
            <span>{formatDate(appointment.start_time)} · {formatTime(appointment.start_time)}</span>
          </button>
        </li>)}</ul> : <p>{t('businessOperations.noPendingBookings')}</p>}
        <div className="acv-pending-pagination">
          <button type="button" disabled={pendingPage === 0} onClick={() => setPendingPage(page => page - 1)} data-track="business.calendar.pending.previous">{t('businessOperations.previous')}</button>
          <button type="button" disabled={(pendingPage + 1) * 25 >= pendingTotal} onClick={() => setPendingPage(page => page + 1)} data-track="business.calendar.pending.next">{t('businessOperations.next')}</button>
        </div>
      </section>}
      {!isLoading && !loadError && filter !== 'pending' && <div className="acv-calendar">
        <div className="acv-calendar-header">
          <button onClick={handlePrevMonth} className="acv-nav-btn" aria-label={t('businessOperations.previous')} data-track="ui.5b1136a2d6.3">
            <ChevronLeft size={18} />
          </button>
          <h4>{monthYear} · {zone}</h4>
          <button onClick={handleNextMonth} className="acv-nav-btn" aria-label={t('businessOperations.next')} data-track="ui.5b1136a2d6.4">
            <ChevronRight size={18} />
          </button>
        </div>

        <div className="acv-grid-scroll" role="region" aria-label={monthYear} tabIndex={0}>
        <div className="acv-weekdays">
          {['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map(day => (
            <div key={day} className="acv-weekday">{t(`businessAppointments.weekdays.${day}`)}</div>
          ))}
        </div>

        <div className="acv-days-grid">
          {renderCalendarDays()}
        </div>
        </div>
        {selectedDay !== null && <section className="acv-day-agenda acv-pending-list" aria-labelledby="acv-agenda-title">
          <h4 id="acv-agenda-title" ref={agendaHeading} tabIndex={-1}>{t('businessOperations.dayBookings', { date: formatDate(new Date(Date.UTC(currentDate.getUTCFullYear(), currentDate.getUTCMonth(), selectedDay)),'UTC') })}</h4>
          <ul>{getAppointmentsForDate(selectedDay).map(appointment => <li key={appointment.id}>
            <button type="button" onClick={() => openAppointment(appointment)} data-track="ui.5b1136a2d6.18">
              <span>{appointment.service_name} · {appointment.customer_name}</span>
              <span>{formatTime(appointment.start_time)} · {statusLabel(appointment.status)}</span>
            </button>
          </li>)}</ul>
        </section>}
      </div>}

      {!isLoading && !loadError && showCreateModal && access?.canCreate && (
        <StaffCreateAppointmentModal
          businessId={businessId}
          services={services}
          currency={currency} timezone={zone}
          onClose={() => setShowCreateModal(false)}
          onCreated={refreshAfterMutation}
        />
      )}

      {!isLoading && !loadError && selectedAppointment && (
        <div className="acv-detail-panel">
          <div className="acv-detail-header">
            <h4 ref={detailHeading} tabIndex={-1}>{t('businessAppointments.detailsTitle')}</h4>
            <button type="button" onClick={closeAppointment} disabled={mutating} className="acv-detail-close" aria-label={t('businessOperations.closeBooking')} data-track="ui.5b1136a2d6.5">×</button>
          </div>

          <fieldset className="acv-detail-content" disabled={mutating}>
            <div className="acv-detail-section">
              <h5>{selectedAppointment.service_name}</h5>
              <div className="acv-detail-row">
                <Clock size={16} />
                <div>
                  <div className="label">{t('businessAppointments.dateTime')}</div>
                  <div className="value">
                    {t('businessAppointments.dateTimeValue', {
                      date: formatDate(selectedAppointment.start_time),
                      time: formatTime(selectedAppointment.start_time),
                    })}
                  </div>
                </div>
              </div>
            </div>

            <div className="acv-detail-section">
              <div className="label">{t('businessAppointments.statusLabel')}</div>
              <div 
                className={`acv-status-badge ox-tone-${statusTone(selectedAppointment.status)}`}
              >
                {statusLabel(selectedAppointment.status)}
              </div>
            </div>

            {selectedAppointment.customer_name && (
              <div className="acv-detail-section">
                <h5>{t('businessAppointments.customer')}</h5>
                <div className="acv-detail-row">
                  <User size={16} />
                  <div>
                    <div className="label">{t('businessAppointments.name')}</div>
                    <div className="value">{selectedAppointment.customer_name}</div>
                  </div>
                </div>
                {selectedAppointment.customer_email && (
                  <div className="acv-detail-row">
                    <Mail size={16} />
                    <div>
                      <div className="label">{t('businessAppointments.email')}</div>
                      <div className="value">{selectedAppointment.customer_email}</div>
                    </div>
                  </div>
                )}
                {selectedAppointment.customer_phone && (
                  <div className="acv-detail-row">
                    <Phone size={16} />
                    <div>
                      <div className="label">{t('businessAppointments.phone')}</div>
                      <div className="value">{selectedAppointment.customer_phone}</div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {selectedAppointment.customer_notes && (
              <div className="acv-detail-section">
                <div className="label">{t('businessAppointments.customerNotes')}</div>
                <div className="acv-notes">{selectedAppointment.customer_notes}</div>
              </div>
            )}

            {selectedAppointment.cancellation_fee_cents > 0 && (
              <div className="acv-detail-section">
                <div className="label">{t('businessAppointments.lateFee')}</div>
                <div className="value">
                  <AlertCircle size={16} /> {formatMoney(selectedAppointment.cancellation_fee_cents,selectedAppointment.currency_code)}
                </div>
              </div>
            )}

            {canModify && access?.canManageAll && (
              <div className="acv-detail-section">
                <div className="label">{t('businessAppointments.reassignStaff')}</div>
                <div className="acv-inline-form">
                  <select
                    aria-label={t('businessAppointments.reassignStaff')}
                    value={reassignStaffId}
                    onChange={(e) => setReassignStaffId(e.target.value)}
                    disabled={staffOptions.length === 0}
                  >
                    <option value="">{t('businessAppointments.anyStaff')}</option>
                    {staffOptions.map((st) => (
                      <option key={st.id} value={st.id}>{staffLabel(st)}</option>
                    ))}
                  </select>
                  <button
                    className="acv-btn acv-btn-secondary"
                    onClick={() => handleReassignStaff(selectedAppointment)} data-track="ui.5b1136a2d6.6"
                  >
                    {t('businessAppointments.reassign')}
                  </button>
                </div>
              </div>
            )}

            {canModify && access?.canRecordPayment && selectedAppointment.payment_status === 'pending' && (
              <div className="acv-detail-section">
                <div className="label">
                  {t('businessAppointments.paymentDue', { amount: formatMoney(selectedAppointment.final_price_cents, selectedAppointment.currency_code) })}
                </div>
                <div className="acv-inline-form">
                  <select aria-label={t('businessAppointments.recordPayment')} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                    {['cash', 'card', 'transfer', 'other'].map((m) => (
                      <option key={m} value={m}>{t(`businessAppointments.paymentMethods.${m}`)}</option>
                    ))}
                  </select>
                  <button
                    className="acv-btn acv-btn-secondary"
                    onClick={() => handleRecordPayment(selectedAppointment)} data-track="ui.5b1136a2d6.7"
                  >
                    {t('businessAppointments.recordPayment')}
                  </button>
                </div>
              </div>
            )}

            {canModify && !showReschedule && (
              <div className="acv-detail-section">
                <button
                  className="acv-btn acv-btn-secondary"
                  onClick={() => {
                    const [date,time]=wallInput(selectedAppointment.start_time,zone).split('T');
                    setRescheduleDate(date);setRescheduleTime(time);
                    setShowReschedule(true);
                  }} data-track="ui.5b1136a2d6.8"
                >
                  {t('businessAppointments.reschedule')}
                </button>
              </div>
            )}

            {canModify && showReschedule && (
              <div className="acv-detail-section">
                <div className="label">{t('businessAppointments.rescheduleTitle')}</div>
                <div className="acv-inline-form">
                  <input
                    type="date" aria-label={t('businessAppointments.date')}
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                  />
                  <input
                    type="time" aria-label={t('businessAppointments.startTime')}
                    value={rescheduleTime}
                    onChange={(e) => setRescheduleTime(e.target.value)}
                  />
                </div>
                <div className="acv-detail-actions">
                  <button
                    className="acv-btn acv-btn-confirm"
                    onClick={() => handleReschedule(selectedAppointment)} data-track="ui.5b1136a2d6.9"
                  >
                    {t('businessAppointments.confirmReschedule')}
                  </button>
                  <button
                    className="acv-btn acv-btn-secondary"
                    onClick={() => setShowReschedule(false)} data-track="ui.5b1136a2d6.10"
                  >
                    {t('businessAppointments.cancel')}
                  </button>
                </div>
              </div>
            )}

            <div className="acv-detail-actions">
              {canModify && selectedAppointment.status === 'pending' && (
                <>
                  <button 
                    className="acv-btn acv-btn-confirm"
                    onClick={() => handleUpdateStatus(selectedAppointment.id, 'confirmed')} data-track="ui.5b1136a2d6.11"
                  >
                    {t('businessAppointments.confirm')}
                  </button>
                  <button 
                    className="acv-btn acv-btn-cancel"
                    onClick={() => handleCancel(selectedAppointment.id)} data-track="ui.5b1136a2d6.12"
                  >
                    {t('businessAppointments.decline')}
                  </button>
                </>
              )}
              {canModify && ['confirmed', 'in_progress'].includes(selectedAppointment.status) && (
                <>
                  <button 
                    className="acv-btn acv-btn-confirm"
                    onClick={() => handleUpdateStatus(selectedAppointment.id, selectedAppointment.status === 'confirmed' ? 'in_progress' : 'completed')} data-track="ui.5b1136a2d6.13"
                  >
                    {selectedAppointment.status === 'confirmed' ? t('businessOperations.startBooking') : t('businessAppointments.complete')}
                  </button>
                  <button 
                    className="acv-btn acv-btn-cancel"
                    onClick={() => handleCancel(selectedAppointment.id)} data-track="ui.5b1136a2d6.14"
                  >
                    {t('businessAppointments.cancel')}
                  </button>
                </>
              )}
            </div>
          </fieldset>
        </div>
      )}
    </div>
  );
}

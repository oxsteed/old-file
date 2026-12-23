import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  ExternalLink,
  MapPin,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import RescheduleModal from '../components/calendar/RescheduleModal';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime } from '../lib/format';

function normalizeAppointment(responseData) {
  return responseData?.data || responseData || null;
}

function statusClass(status) {
  const map = {
    requested: 'bg-yellow-500/15 text-fg-yellow border-line-yellow-500/55',
    confirmed: 'bg-emerald-500/15 text-fg-emerald border-line-emerald-500/55',
    in_progress: 'bg-sky-500/15 text-fg-sky border-line-sky-500/55',
    completed: 'bg-veil/5 text-fg-slate-strong border-veil/10',
    cancelled: 'bg-rose-500/15 text-fg-rose border-line-rose-500/55',
    rescheduled: 'bg-violet-500/15 text-fg-violet border-line-violet-500/55',
  };
  return map[status] || 'bg-veil/5 text-fg-slate border-veil/10';
}

function Section({ title, children }) {
  return (
    <section className="rounded-3xl border border-veil/10 bg-surf-slate-950/75 p-5 shadow-sm">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-semibold text-fg-white">
        <CalendarDays size={18} className="text-fg-orange" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function buildGoogleCalendarUrl(appointment) {
  const title = encodeURIComponent(appointment.service_description || 'OxSteed Appointment');
  const location = encodeURIComponent(appointment.location_address || '');
  const start = new Date(appointment.scheduled_start_time).toISOString().replace(/[-:]/g, '').replace('.000', '');
  const end = new Date(appointment.scheduled_end_time).toISOString().replace(/[-:]/g, '').replace('.000', '');
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${start}/${end}&location=${location}`;
}

export default function CalendarAppointmentDetailPage() {
  const { t } = useTranslation();
  const { appointmentId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [appointment, setAppointment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [showReschedule, setShowReschedule] = useState(false);

  const loadAppointment = async () => {
    try {
      setLoading(true);
      setError('');
      const response = await api.get(`/calendar/appointments/${appointmentId}`);
      setAppointment(normalizeAppointment(response.data));
    } catch (err) {
      setError(err.response?.data?.error || t('calendar.errorLoading', { defaultValue: 'Failed to load appointment.' }));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (appointmentId) loadAppointment();
  }, [appointmentId]);

  const isCustomer = String(appointment?.customer_id || '') === String(user?.id || '');
  const isHelper = String(appointment?.helper_id || '') === String(user?.id || '');
  const canConfirm = appointment?.status === 'requested' && isHelper;
  const canCancel = appointment && ['requested', 'confirmed'].includes(appointment.status);
  const canReschedule = canCancel;

  const startTime = useMemo(() => (appointment?.scheduled_start_time ? new Date(appointment.scheduled_start_time) : null), [appointment]);
  const endTime = useMemo(() => (appointment?.scheduled_end_time ? new Date(appointment.scheduled_end_time) : null), [appointment]);

  const handleConfirm = async () => {
    if (!canConfirm) return;
    try {
      setSaving(true);
      await api.post(`/calendar/appointments/${appointmentId}/confirm`);
      toast.success(t('calendar.appointmentConfirmed', { defaultValue: 'Appointment confirmed.' }));
      await loadAppointment();
    } catch (err) {
      toast.error(err.response?.data?.error || t('calendar.errorConfirming', { defaultValue: 'Failed to confirm appointment.' }));
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (!canCancel) return;
    if (!cancelReason.trim()) {
      toast.error(t('calendar.provideCancelReason', { defaultValue: 'Please provide a cancellation reason.' }));
      return;
    }
    try {
      setSaving(true);
      await api.post(`/calendar/appointments/${appointmentId}/cancel`, { cancellation_reason: cancelReason.trim() });
      toast.success(t('calendar.appointmentCancelled', { defaultValue: 'Appointment cancelled.' }));
      setCancelReason('');
      setShowCancel(false);
      await loadAppointment();
    } catch (err) {
      toast.error(err.response?.data?.error || t('calendar.errorCancelling', { defaultValue: 'Failed to cancel appointment.' }));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-surf-slate-950 text-fg-white">
        <div className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4">
          <div className="animate-pulse rounded-3xl border border-veil/10 bg-veil/5 p-8 text-center">
            <div className="mx-auto mb-4 h-12 w-12 rounded-2xl bg-veil/10" />
            <div className="h-5 w-52 rounded bg-veil/10" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !appointment) {
    return (
      <div className="min-h-screen bg-surf-slate-950 text-fg-white">
        <PageMeta title={t('calendar.appointmentDetails', { defaultValue: 'Appointment Details' })} noIndex />
        <div className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4 py-12">
          <div className="w-full max-w-xl rounded-3xl border border-veil/10 bg-surf-slate-950/80 p-8 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-rose-500/10 text-fg-rose">
              <CalendarDays size={28} />
            </div>
            <h1 className="text-2xl font-semibold text-fg-white">{t('calendar.appointmentUnavailable', { defaultValue: 'Appointment unavailable' })}</h1>
            <p className="mt-3 text-fg-slate">{error || t('calendar.appointmentUnavailableBody', { defaultValue: 'We could not load this appointment.' })}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={loadAppointment}
                className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-5 py-3 font-semibold text-on-solid transition hover:bg-solid-orange-hover" data-track="ui.5cb56f180c.1"
              >
                <RefreshCw size={16} />
                {t('common.retry', { defaultValue: 'Retry' })}
              </button>
              <button
                type="button"
                onClick={() => navigate('/calendar')}
                className="inline-flex items-center gap-2 rounded-full bg-veil/5 px-5 py-3 font-semibold text-fg-slate-strong transition hover:bg-veil/10" data-track="ui.5cb56f180c.2"
              >
                <ArrowLeft size={16} />
                {t('nav.calendar', { defaultValue: 'Calendar' })}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const icalUrl = `/api/calendar/appointments/${appointment.id}/ical`;
  const googleUrl = buildGoogleCalendarUrl(appointment);
  const durationMinutes = endTime && startTime ? Math.max(0, Math.round((endTime - startTime) / 60000)) : 0;

  return (
    <div className="min-h-screen bg-gradient-to-b from-surf-slate-950 via-surf-slate-950 to-surf-slate-900 text-fg-white">
      <PageMeta title={t('calendar.appointmentDetails', { defaultValue: 'Appointment Details' })} noIndex />

      <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        <div className="mb-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate('/calendar')}
            className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10" data-track="ui.5cb56f180c.3"
          >
            <ArrowLeft size={16} />
            {t('common.back', { defaultValue: 'Back' })}
          </button>
          <span className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] ${statusClass(appointment.status)}`}>
            {String(appointment.status || 'requested').replace(/_/g, ' ')}
          </span>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.95fr)]">
          <div className="space-y-6">
            <Section title={appointment.service_description || t('calendar.appointmentDetails', { defaultValue: 'Appointment Details' })}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.date', { defaultValue: 'Date' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{startTime ? startTime.toLocaleDateString() : t('common.notSet', { defaultValue: 'Not set' })}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.time', { defaultValue: 'Time' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">
                    {startTime && endTime
                      ? `${startTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} – ${endTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : t('common.notSet', { defaultValue: 'Not set' })}
                  </div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.duration', { defaultValue: 'Duration' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{durationMinutes ? `${durationMinutes} ${t('calendar.minutes', { defaultValue: 'minutes' })}` : t('common.notSet', { defaultValue: 'Not set' })}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.paymentExpectation', { defaultValue: 'Payment' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">
                    {(appointment.payment_expectation || 'direct_to_helper').replace(/_/g, ' ')}
                  </div>
                </div>
              </div>
            </Section>

            <Section title={isCustomer ? t('calendar.helperInfo', { defaultValue: 'Helper' }) : t('calendar.customerInfo', { defaultValue: 'Customer' })}>
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-orange-500/15 text-sm font-semibold text-fg-orange-strong">
                  {(isCustomer ? appointment.helper_name : appointment.customer_name || '?').split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase() || '?'}
                </div>
                <div>
                  <div className="font-semibold text-fg-white">{isCustomer ? appointment.helper_name : appointment.customer_name}</div>
                  <div className="text-sm text-fg-slate-muted">
                    {isCustomer ? appointment.helper_email || '' : appointment.customer_email || ''}
                  </div>
                </div>
              </div>
            </Section>

            <Section title={t('calendar.serviceDetails', { defaultValue: 'Service details' })}>
              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.location', { defaultValue: 'Location' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{appointment.location_address || t('common.none', { defaultValue: 'None' })}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.job', { defaultValue: 'Job' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{appointment.job_title || t('common.none', { defaultValue: 'None' })}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.customerNotes', { defaultValue: 'Customer notes' })}</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-fg-slate-strong">{appointment.customer_notes || t('common.none', { defaultValue: 'None' })}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('calendar.helperNotes', { defaultValue: 'Helper notes' })}</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-fg-slate-strong">{appointment.helper_notes || t('common.none', { defaultValue: 'None' })}</dd>
                </div>
              </dl>
            </Section>

            {(showCancel || !canCancel) && (
              <Section title={t('calendar.cancelReason', { defaultValue: 'Cancel appointment' })}>
                {!canCancel ? (
                  <p className="text-fg-slate">{t('calendar.cancelUnavailable', { defaultValue: 'This appointment can no longer be cancelled.' })}</p>
                ) : (
                  <div className="space-y-3">
                    <textarea
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      rows={4}
                      className="w-full rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-fg-slate-strong outline-none placeholder:text-fg-slate-muted focus:border-line-orange-400/90"
                      placeholder={t('calendar.cancelReasonPlaceholder', { defaultValue: 'Tell the other party why you need to cancel.' })}
                    />
                    <div className="flex gap-3">
                      <button
                        type="button"
                        onClick={() => { setShowCancel(false); setCancelReason(''); }}
                        className="rounded-full border border-veil/10 bg-veil/5 px-4 py-2 text-sm font-semibold text-fg-slate-strong hover:bg-veil/10" data-track="ui.5cb56f180c.4"
                      >
                        {t('common.close', { defaultValue: 'Close' })}
                      </button>
                      <button
                        type="button"
                        onClick={handleCancel}
                        disabled={saving}
                        className="rounded-full bg-solid-rose px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-rose-hover disabled:opacity-85" data-track="ui.5cb56f180c.5"
                      >
                        {saving ? t('common.saving', { defaultValue: 'Saving…' }) : t('calendar.cancelAppointment', { defaultValue: 'Cancel appointment' })}
                      </button>
                    </div>
                  </div>
                )}
              </Section>
            )}
          </div>

          <div className="space-y-6">
            <Section title={t('calendar.quickActions', { defaultValue: 'Quick actions' })}>
              <div className="flex flex-wrap gap-3">
                {canConfirm && (
                  <button
                    type="button"
                    onClick={handleConfirm}
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-full bg-solid-emerald px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:opacity-85" data-track="ui.5cb56f180c.6"
                  >
                    <CheckCircle2 size={15} />
                    {saving ? t('common.saving', { defaultValue: 'Saving…' }) : t('calendar.confirmAppointment', { defaultValue: 'Confirm' })}
                  </button>
                )}
                {canCancel && !showCancel && (
                  <button
                    type="button"
                    onClick={() => setShowCancel(true)}
                    className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10" data-track="ui.5cb56f180c.7"
                  >
                    <XCircle size={15} />
                    {t('calendar.cancelAppointment', { defaultValue: 'Cancel' })}
                  </button>
                )}
                {canReschedule && (
                  <button
                    type="button"
                    onClick={() => setShowReschedule(true)}
                    className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10" data-track="ui.5cb56f180c.8"
                  >
                    <Clock3 size={15} />
                    {t('calendar.reschedule', { defaultValue: 'Reschedule' })}
                  </button>
                )}
                {appointment.job_id && (
                  <Link
                    to={`/jobs/${appointment.job_id}`}
                    className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
                  >
                    {t('calendar.viewJob', { defaultValue: 'View job' })}
                    <ExternalLink size={15} />
                  </Link>
                )}
              </div>
            </Section>

            <Section title={t('calendar.export', { defaultValue: 'Export' })}>
              <div className="flex flex-col gap-3">
                <a
                  href={icalUrl}
                  download={`oxsteed-appointment-${appointment.id}.ics`}
                  className="inline-flex items-center justify-between rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10" data-track="ui.5cb56f180c.9"
                >
                  <span>{t('calendar.downloadIcal', { defaultValue: 'Download .ics' })}</span>
                  <ExternalLink size={15} />
                </a>
                <a
                  href={googleUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center justify-between rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10" data-track="ui.5cb56f180c.10"
                >
                  <span>{t('calendar.addToGoogle', { defaultValue: 'Add to Google Calendar' })}</span>
                  <ExternalLink size={15} />
                </a>
              </div>
            </Section>
          </div>
        </div>
      </div>

      {showReschedule && (
        <RescheduleModal
          appointment={appointment}
          isCustomer={isCustomer}
          onClose={() => setShowReschedule(false)}
          onRescheduled={loadAppointment}
        />
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, CalendarClock, Loader2, LogIn } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { useAuth } from '../context/AuthContext';
import { bookDirectServiceSlot, getDirectServiceSlots, holdDirectServiceSlot } from '../api/direct';

function formatSlot(iso, locale) {
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function groupSlotsByDay(slots, locale) {
  const groups = new Map();
  for (const slot of slots || []) {
    const dayKey = new Date(slot.start).toISOString().slice(0, 10);
    const label = (() => {
      try {
        return new Intl.DateTimeFormat(locale || undefined, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        }).format(new Date(slot.start));
      } catch {
        return dayKey;
      }
    })();
    if (!groups.has(dayKey)) groups.set(dayKey, { label, slots: [] });
    groups.get(dayKey).slots.push(slot);
  }
  return [...groups.values()];
}

export default function DirectBookSlotPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const serviceId = params.get('serviceId') || '';
  const serviceName = params.get('service') || '';
  const serviceSlug = params.get('serviceSlug') || '';
  // Instant booking creates a scheduled booking record, so it is an
  // authenticated action: send anonymous visitors to sign in first and
  // return them to this page afterwards.
  const signInFrom = `${location.pathname}${location.search}`;

  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    serviceLocation: '',
    serviceCity: '',
    serviceZipCode: '',
    details: '',
  });

  const requestHref = `/direct/request-quote?service=${encodeURIComponent(serviceName || '')}&serviceSlug=${encodeURIComponent(serviceSlug || '')}&serviceId=${encodeURIComponent(serviceId || '')}`;

  async function loadSlots() {
    if (!serviceId) {
      setLoading(false);
      setError(t('directCatalog.bookMissingService'));
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await getDirectServiceSlots(serviceId);
      setSlots(data.slots || []);
      if (!(data.slots || []).length) {
        setError(t('directCatalog.noSlotsFallback'));
      }
    } catch (err) {
      setError(err?.response?.data?.error || t('directCatalog.loadSlotsError'));
      setSlots([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadSlots(); }, [serviceId]);

  const dayGroups = useMemo(() => groupSlotsByDay(slots, i18n.resolvedLanguage), [slots, i18n.resolvedLanguage]);

  function update(field) {
    return (event) => setForm((current) => ({ ...current, [field]: event.target.value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    // Belt and braces: the form only renders for signed-in users, but an
    // expired session must not attempt the now-authenticated book endpoint.
    if (!user || !selected || !serviceId) return;
    setSubmitting(true);
    setError('');
    try {
      let holdToken = null;
      try {
        const hold = await holdDirectServiceSlot(serviceId, {
          startsAt: selected.start,
          endsAt: selected.end,
        });
        holdToken = hold?.hold?.holdToken || null;
      } catch (_) {
        // Hold is optional; transactional book still guards capacity.
      }
      const result = await bookDirectServiceSlot(serviceId, {
        startsAt: selected.start,
        endsAt: selected.end,
        holdToken,
        firstName: form.firstName,
        lastName: form.lastName,
        email: form.email,
        phone: form.phone,
        serviceLocation: form.serviceLocation,
        serviceCity: form.serviceCity,
        serviceZipCode: form.serviceZipCode,
        details: form.details || `Booked slot for ${serviceName || 'Direct service'}`,
      });
      navigate(`/direct/request-quote/thanks?booked=1&requestId=${encodeURIComponent(result.requestId || '')}`);
    } catch (err) {
      const code = err?.response?.data?.code;
      const message = err?.response?.data?.error || t('directCatalog.bookFailed');
      setError(message);
      if (code === 'slot_conflict' || code === 'capacity_exhausted') {
        setSelected(null);
        await loadSlots();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageShell>
      <PageMeta title={t('directCatalog.bookTitle')} />
      <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.2em] text-orange-800 dark:text-orange-300">OxSteed Direct</div>
            <h1 className="mt-2 text-3xl font-bold text-fg-white">{t('directCatalog.bookTitle')}</h1>
            <p className="mt-2 text-sm text-fg-slate dark:text-slate-400">
              {serviceName
                ? t('directCatalog.bookingFor', { service: serviceName, defaultValue: 'Booking for {{service}}' })
                : t('directCatalog.bookMissingService')}
            </p>
          </div>
          <Link to={requestHref} className="rounded-full border border-veil/10 px-4 py-2 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-veil/10">
            {t('directCatalog.requestInstead')}
          </Link>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 rounded-2xl border border-veil/10 bg-surf-slate-900/70 p-6 text-slate-700 dark:text-slate-300">
            <Loader2 className="animate-spin" size={18} />
            {t('directCatalog.loadingSlots')}
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
            <section className="rounded-3xl border border-veil/10 bg-surf-slate-900/70 p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-fg-white">
                <CalendarClock size={18} className="text-orange-800 dark:text-orange-300" />
                {t('directCatalog.openSlots')}
              </div>
              {error && (
                <div className="mt-4 rounded-2xl border border-line-amber-400/55 bg-amber-400/10 p-4 text-sm text-amber-800 dark:text-amber-100">
                  {error}
                  {!slots.length && (
                    <div className="mt-3">
                      <Link to={requestHref} className="inline-flex items-center gap-1 rounded-lg bg-solid-orange px-3 py-2 text-xs font-bold text-on-solid hover:bg-solid-orange-hover">
                        {t('directCatalog.request')} <ArrowRight size={14} />
                      </Link>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-4 space-y-5">
                {dayGroups.map((group) => (
                  <div key={group.label}>
                    <div className="text-xs font-bold uppercase tracking-[0.16em] text-fg-slate-muted">{group.label}</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {group.slots.map((slot) => {
                        const active = selected?.start === slot.start;
                        return (
                          <button
                            key={`${slot.start}-${slot.end}`}
                            type="button"
                            onClick={() => setSelected(slot)}
                            className={`rounded-xl border px-3 py-2 text-sm font-semibold ${active ? 'border-line-orange-400 bg-solid-orange text-on-solid' : 'border-veil/10 bg-veil/5 text-slate-800 dark:text-slate-200 hover:border-line-orange-400/75'}`} data-track="ui.f859045943.1"
                          >
                            {formatSlot(slot.start, i18n.resolvedLanguage)}
                            {slot.freeAssigneeCount != null && (
                              <span className="ms-2 text-[10px] opacity-80">×{slot.freeAssigneeCount}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {!dayGroups.length && !error && (
                  <p className="text-sm text-fg-slate-muted">{t('directCatalog.noSlotsFallback')}</p>
                )}
              </div>
            </section>

            {!authLoading && !user ? (
              <section className="rounded-3xl border border-veil/10 bg-surf-slate-900/70 p-5">
                <h2 className="text-lg font-semibold text-fg-white">{t('directCatalog.signInToBook')}</h2>
                <p className="mt-2 text-sm text-fg-slate dark:text-slate-400">{t('directCatalog.signInToBookCopy')}</p>
                <Link
                  to="/login"
                  state={{ from: signInFrom }}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-bold text-on-solid"
                >
                  <LogIn size={16} />
                  {t('auth.signIn')}
                </Link>
              </section>
            ) : (
            <form onSubmit={handleSubmit} className="rounded-3xl border border-veil/10 bg-surf-slate-900/70 p-5" data-track="ui.f859045943.2">
              <h2 className="text-lg font-semibold text-fg-white">{t('directCatalog.confirmBooking')}</h2>
              <p className="mt-1 text-xs text-fg-slate-muted">
                {selected
                  ? formatSlot(selected.start, i18n.resolvedLanguage)
                  : t('directCatalog.pickSlotFirst')}
              </p>
              <div className="mt-4 grid gap-3">
                <input required value={form.firstName} onChange={update('firstName')} placeholder={t('directPortal.request.fields.firstName')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
                <input value={form.lastName} onChange={update('lastName')} placeholder={t('directPortal.request.fields.lastName')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
                <input required type="email" value={form.email} onChange={update('email')} placeholder={t('directPortal.request.fields.email')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
                <input value={form.phone} onChange={update('phone')} placeholder={t('directPortal.request.fields.phone')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
                <input required value={form.serviceLocation} onChange={update('serviceLocation')} placeholder={t('directPortal.request.fields.workLocation')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
                <div className="grid grid-cols-2 gap-3">
                  <input value={form.serviceCity} onChange={update('serviceCity')} placeholder={t('directPortal.request.fields.serviceCity')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
                  <input value={form.serviceZipCode} onChange={update('serviceZipCode')} placeholder={t('directPortal.request.fields.serviceZipCode')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" maxLength={5} />
                </div>
                <textarea rows={3} value={form.details} onChange={update('details')} placeholder={t('directPortal.request.fields.details')} className="rounded-xl border border-veil/10 bg-surf-slate-950/80 px-3 py-2.5 text-sm text-fg-white" />
              </div>
              <button
                type="submit"
                disabled={!selected || submitting || !slots.length}
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-bold text-on-solid disabled:opacity-85" data-track="ui.f859045943.3"
              >
                {submitting ? <Loader2 size={16} className="animate-spin" /> : null}
                {t('directCatalog.confirmBook')}
              </button>
            </form>
            )}
          </div>
        )}
      </div>
    </PageShell>
  );
}

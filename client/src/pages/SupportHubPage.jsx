import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { SUPPORT_AREAS, supportAreaById } from '../shared/supportAreas';

// Support hub (D-2749/D-2750): choose an area, see honest staffing
// and queue truth from /api/support/areas, then send. An area with no
// specialist online routes to the general queue and says so; no wait
// is shown unless the server measured one.
export default function SupportHubPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [areas, setAreas] = useState(null);
  const [areasError, setAreasError] = useState(false);
  const [areasReload, setAreasReload] = useState(0);
  const [selected, setSelected] = useState(() => supportAreaById(searchParams.get('area'))?.id || '');
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '', priority: 'normal' });
  const [busy, setBusy] = useState(false);
  const [sentNumber, setSentNumber] = useState(null);

  useEffect(() => {
    let live = true;
    setAreasError(false);
    api.get('/support/areas')
      .then((res) => { if (live) setAreas(res.data.areas || []); })
      // D-2961: staffing truth unknown is not "no staff online".
      .catch(() => { if (live) { setAreas([]); setAreasError(true); } });
    return () => { live = false; };
  }, [areasReload]);

  useEffect(() => {
    if (!user) return;
    setForm((prev) => ({
      ...prev,
      name: prev.name || [user.first_name, user.last_name].filter(Boolean).join(' '),
      email: prev.email || user.email || '',
    }));
  }, [user]);

  const truth = (areas || []).find((area) => area.id === selected) || null;
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (!selected) { toast.error(t('support.hub.chooseArea')); return; }
    setBusy(true);
    try {
      const res = await api.post('/support/request', {
        ...form,
        area: selected,
        sender_language: i18n.language?.slice(0, 2) || 'en',
      });
      setSentNumber(res.data.ticket_number);
      toast.success(t('support.hub.sent', { number: res.data.ticket_number }));
    } catch {
      toast.error(t('support.hub.sendFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-surf-slate-950 text-fg-white">
      <PageMeta title={t('support.hub.title')} />
      <Navbar />
      <main className="mx-auto w-full max-w-3xl px-4 py-10">
        <h1 className="text-3xl font-bold">{t('support.hub.title')}</h1>
        <p className="mt-2 text-fg-slate">{t('support.hub.subtitle')}</p>

        {areasError && (
          <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-line-red-500/60 bg-red-500/10 p-4 text-sm">
            <p>{t('support.hub.areasUnavailable')}</p>
            <button type="button" onClick={() => setAreasReload((n) => n + 1)} className="min-h-11 rounded-xl border border-line-slate-700 px-4 py-2 font-semibold">{t('common.retry')}</button>
          </div>
        )}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('support.hub.title')}>
          {SUPPORT_AREAS.map((area) => {
            const row = (areas || []).find((entry) => entry.id === area.id);
            return (
              <button
                key={area.id}
                type="button"
                role="radio"
                aria-checked={selected === area.id}
                onClick={() => setSelected(area.id)}
                className={`min-h-11 rounded-2xl border p-4 text-start ${selected === area.id ? 'border-line-orange-400 bg-orange-500/10' : 'border-line-slate-700 bg-surf-slate-900'}`}
                data-track-private
              >
                <span className="font-semibold">{t(`support.hub.areas.${area.id}`)}</span>
                {row && (
                  <span className="mt-1 block text-xs text-fg-slate">
                    {row.staffed ? t('support.hub.staffed') : row.fallbackStaffed ? t('support.hub.generalFallback') : t('support.hub.noStaff')}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {truth && (
          <div className="mt-4 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4 text-sm text-fg-slate-strong" aria-live="polite">
            <p>{truth.staffed ? t('support.hub.staffed') : truth.fallbackStaffed ? t('support.hub.generalFallback') : t('support.hub.noStaff')}</p>
            <p className="mt-1">{t('support.hub.queueAhead', { count: truth.openQueue })}</p>
            {truth.medianWaitMinutes != null && (
              <p className="mt-1">{t('support.hub.medianWait', { minutes: truth.medianWaitMinutes })}</p>
            )}
            <p className="mt-1">{t('support.hub.slaTarget', { hours: truth.slaHours[form.priority] })}</p>
          </div>
        )}

        {sentNumber ? (
          <p className="mt-6 rounded-2xl border border-line-emerald-500/65 bg-emerald-500/10 p-4">
            {t('support.hub.sent', { number: sentNumber })}
          </p>
        ) : (
          <form onSubmit={submit} className="mt-6 space-y-3" data-track-private>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">{t('support.hub.name')}
                <input required value={form.name} onChange={set('name')} className="mt-1 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2" />
              </label>
              <label className="block text-sm">{t('support.hub.email')}
                <input required type="email" value={form.email} onChange={set('email')} className="mt-1 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2" />
              </label>
            </div>
            <label className="block text-sm">{t('support.hub.subject')}
              <input value={form.subject} onChange={set('subject')} className="mt-1 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2" />
            </label>
            <label className="block text-sm">{t('support.hub.message')}
              <textarea required rows={5} value={form.message} onChange={set('message')} className="mt-1 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2" />
            </label>
            <label className="block text-sm">{t('support.hub.priority')}
              <select value={form.priority} onChange={set('priority')} className="mt-1 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2">
                {['low', 'normal', 'high', 'urgent'].map((level) => (
                  <option key={level} value={level}>{t(`support.hub.priorityLevels.${level}`)}</option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={busy} className="min-h-11 rounded-xl bg-solid-orange px-5 py-2.5 font-semibold text-on-solid disabled:opacity-85" data-track-private>
              {busy ? t('support.hub.sending') : t('support.hub.send')}
            </button>
          </form>
        )}

        <nav className="mt-8 flex flex-wrap gap-4 text-sm text-fg-orange [&>a]:inline-flex [&>a]:min-h-11 [&>a]:items-center">
          <Link to="/support/chat">{t('support.hub.chat')}</Link>
          <Link to="/support/escalation">{t('support.hub.escalation')}</Link>
        </nav>
      </main>
      <Footer />
    </div>
  );
}

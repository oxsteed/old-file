import { useCallback, useEffect, useRef, useState } from 'react';
import SectionLoadError from '../SectionLoadError';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { SUPPORT_AREAS, supportAreaById } from '../../shared/supportAreas';
import { createMessageRequestId } from '../../lib/messageRequestId';
import { supportTicketIdentity } from './supportTicketState';

export const SUPPORT_EMAIL = 'support@oxsteed.com';

const INPUT_CLASS = 'mt-1 w-full min-h-[44px] rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-400';

// One Case intake (Phase 2): the single completable path at the one
// door, rendered by the hub page and by the panel when chat is
// unavailable. One send creates a Case through POST /support/request;
// there is no second form. Priority is derived on the server (safety
// starts high, everything else normal), so there is no priority
// selector, and the subject is optional because the case takes its
// subject from the first line of the message. Staffing truth comes
// from /api/support/areas; when that read fails the form says
// staffing is unknown and still sends, and email is always offered.
// Identity: a signed-in session sends as itself (fields locked, the
// server overrides anyway); a guest types name and email, stays
// unlinked, and gets an emailed case link. Parents key this form by
// storage scope so one person's typed words never carry into another
// person's session.
export default function SupportTicketForm({ user, initialArea = '', initialMessage = '', idPrefix = 'support-ticket', areaQuery = '', linkJobId = null, accessRequestId = null, bookingId = null, toolBookingId = null }) {
  const { t, i18n } = useTranslation();
  const identity = supportTicketIdentity(user);
  const [areas, setAreas] = useState(null);
  const [areasError, setAreasError] = useState(false);
  const [selected, setSelected] = useState(() => supportAreaById(initialArea)?.id || '');
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: initialMessage || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null);
  // One idempotency key per case attempt: a retry after a failed or
  // lost response reuses it, so the server returns the existing case
  // instead of opening a second one.
  const requestIdRef = useRef(null);
  if (!requestIdRef.current) requestIdRef.current = createMessageRequestId();

  const loadAreas = useCallback(() => {
    let live = true;
    api.get('/support/areas')
      .then((res) => { if (live) { setAreas(res.data.areas || []); setAreasError(false); } })
      // Staffing truth failure warns with exact retry and keeps stale
      // area rows; it never reads as no staffed areas.
      .catch(() => { if (live) setAreasError(true); });
    return () => { live = false; };
  }, []);
  useEffect(() => loadAreas(), [loadAreas]);

  const truth = (areas || []).find((area) => area.id === selected) || null;
  // Mirrors the server derivation so the SLA line tells the truth:
  // safety starts high, everything else normal.
  const derivedPriority = selected === 'safety' ? 'high' : 'normal';
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (!selected) { setError(t('support.hub.chooseArea')); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/support/request', {
        name: identity.signedIn ? identity.name : form.name,
        email: identity.signedIn ? identity.email : form.email,
        subject: form.subject,
        message: form.message,
        area: selected,
        clientRequestId: requestIdRef.current,
        sender_language: i18n.language?.slice(0, 2) || 'en',
        // Contextual-door linkage: the server party-checks the job
        // before linking it; the rest ride as case context.
        ...(linkJobId ? { job_id: linkJobId } : {}),
        ...(accessRequestId ? { accessRequestId } : {}),
        ...(bookingId ? { bookingId } : {}),
        ...(toolBookingId ? { toolBookingId } : {}),
      });
      setSent({ number: res.data.case_number ?? res.data.ticket_number, id: res.data.case_id ?? res.data.ticket_id });
    } catch (err) {
      // The complaint barrier is a named outcome, not a send failure:
      // a job with a signed work agreement goes to a warranty claim
      // first, and the form says so instead of failing silently.
      if (err?.response?.data?.code === 'warranty_claim_required') {
        setError(t('support.hub.warrantyClaimRequired'));
      } else {
        setError(t('support.hub.sendFailed'));
      }
    } finally {
      setBusy(false);
    }
  }

  function sendAnother() {
    requestIdRef.current = createMessageRequestId();
    setSent(null);
    setError('');
    setForm((prev) => ({ ...prev, subject: '', message: '' }));
  }

  const emailFallback = (
    <p className="mt-4 text-sm text-fg-slate">
      {t('support.hub.emailFallback')}{' '}
      <a href={`mailto:${SUPPORT_EMAIL}`} className="text-fg-orange underline underline-offset-2" data-track-private>
        <bdi dir="ltr">{SUPPORT_EMAIL}</bdi>
      </a>
    </p>
  );

  if (sent) {
    return (
      <div>
        <p className="rounded-2xl border border-line-emerald-500/65 bg-emerald-500/10 p-4 text-fg-white" role="status">
          {identity.signedIn
            ? t('support.hub.sentCase', { number: sent.number })
            : t('support.hub.sentGuestCase', { number: sent.number, email: form.email })}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          {identity.signedIn && sent.id && (
            <Link
              to={`/support/cases/${sent.id}`}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-solid-orange hover:bg-solid-orange-hover px-5 py-2.5 font-semibold text-on-solid"
              data-track-private
            >
              {t('support.hub.viewCase')}
            </Link>
          )}
          <button
            type="button"
            onClick={sendAnother}
            className="min-h-[44px] rounded-xl border border-line-slate-700 px-5 py-2.5 font-semibold text-fg-white"
            data-track-private
          >
            {t('support.hub.sendAnotherCase')}
          </button>
        </div>
        {emailFallback}
      </div>
    );
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3" role="radiogroup" aria-label={t('support.hub.title')}>
        {SUPPORT_AREAS.filter((area) => {
          const query = areaQuery.trim().toLowerCase();
          if (!query) return true;
          return t(`support.hub.areas.${area.id}`).toLowerCase().includes(query);
        }).map((area) => {
          const row = (areas || []).find((entry) => entry.id === area.id);
          return (
            <button
              key={area.id}
              type="button"
              role="radio"
              aria-checked={selected === area.id}
              onClick={() => { setSelected(area.id); setError(''); }}
              className={`min-h-[44px] rounded-2xl border p-4 text-left ${selected === area.id ? 'border-line-orange-400 bg-orange-500/10' : 'border-line-slate-700 bg-surf-slate-900'}`}
              data-track-private
            >
              <span className="font-semibold text-fg-white">{t(`support.hub.areas.${area.id}`)}</span>
              {row && (
                <span className="mt-1 block text-xs text-fg-slate">
                  {row.staffed ? t('support.hub.staffed') : row.fallbackStaffed ? t('support.hub.generalFallback') : t('support.hub.noStaff')}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {areas === null && (
        <p className="mt-4 text-sm text-fg-slate" role="status">{t('support.hub.loading')}</p>
      )}
      {areasError && (
        <div className="mt-4">
          <p className="mb-2 text-sm text-fg-slate-strong" role="status">{t('support.hub.areasUnavailable')}</p>
          <SectionLoadError compact onRetry={loadAreas} />
        </div>
      )}
      {truth && (
        <div className="mt-4 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4 text-sm text-fg-slate-strong" aria-live="polite">
          <p>{truth.staffed ? t('support.hub.staffed') : truth.fallbackStaffed ? t('support.hub.generalFallback') : t('support.hub.noStaff')}</p>
          <p className="mt-1">{t('support.hub.queueAhead', { count: truth.openQueue })}</p>
          {truth.medianWaitMinutes != null && (
            <p className="mt-1">{t('support.hub.medianWait', { minutes: truth.medianWaitMinutes })}</p>
          )}
          <p className="mt-1">{t('support.hub.slaTarget', { hours: truth.slaHours[derivedPriority] })}</p>
        </div>
      )}

      {selected === 'safety' && (
        <p className="mt-4 rounded-2xl border border-line-red-800/85 bg-red-500/14 p-4 text-sm text-fg-red-strong" role="alert">
          {t('support.hub.safetyEmergency')}
        </p>
      )}

      <p className="mt-4 text-sm text-fg-slate" role="status">
        {identity.signedIn
          ? t('support.hub.sendingAs', { email: identity.email })
          : t('support.hub.guestNotice')}
      </p>

      <form onSubmit={submit} className="mt-3 space-y-3" data-track-private>
        {error && (
          <p className="rounded-xl border border-line-red-800/85 bg-red-500/14 p-3 text-sm text-fg-red-strong" role="alert">{error}</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <label htmlFor={`${idPrefix}-name`} className="block text-sm text-fg-white">{t('support.hub.name')}
            <input
              id={`${idPrefix}-name`}
              required
              autoComplete="name"
              readOnly={identity.signedIn}
              value={identity.signedIn ? identity.name : form.name}
              onChange={set('name')}
              className={INPUT_CLASS}
            />
          </label>
          <label htmlFor={`${idPrefix}-email`} className="block text-sm text-fg-white">{t('support.hub.email')}
            <input
              id={`${idPrefix}-email`}
              required
              type="email"
              autoComplete="email"
              readOnly={identity.signedIn}
              value={identity.signedIn ? identity.email : form.email}
              onChange={set('email')}
              className={INPUT_CLASS}
            />
          </label>
        </div>
        <label htmlFor={`${idPrefix}-subject`} className="block text-sm text-fg-white">{t('support.hub.subjectOptional')}
          <input id={`${idPrefix}-subject`} value={form.subject} onChange={set('subject')} maxLength={500} className={INPUT_CLASS} />
        </label>
        <label htmlFor={`${idPrefix}-message`} className="block text-sm text-fg-white">{t('support.hub.message')}
          <textarea id={`${idPrefix}-message`} required rows={5} maxLength={5000} value={form.message} onChange={set('message')} className={INPUT_CLASS} />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="min-h-[44px] rounded-xl bg-solid-orange hover:bg-solid-orange-hover px-5 py-2.5 font-semibold text-on-solid disabled:opacity-85"
          data-track-private
        >
          {busy ? t('support.hub.sending') : t('support.hub.send')}
        </button>
      </form>
      {emailFallback}
    </div>
  );
}

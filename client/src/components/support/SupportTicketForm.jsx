import { useCallback, useEffect, useRef, useState } from 'react';
import SectionLoadError from '../SectionLoadError';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import { actualTotal } from '../../lib/creditCustomerRead';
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
// selector, and there is no subject field: the case takes its
// subject from the first line of the message. Staffing truth comes
// from /api/support/areas; when that read fails the form says
// staffing is unknown and still sends, and email is always offered.
// Identity: a signed-in session sends as itself (fields locked, the
// server overrides anyway); a guest types name and email, stays
// unlinked, and gets an emailed case link. Parents key this form by
// storage scope so one person's typed words never carry into another
// person's session.
export default function SupportTicketForm(props) {
  const scope=JSON.stringify([props.user?.id??null,currentAuthEpoch(),props.linkJobId,props.accessRequestId,props.bookingId,props.toolBookingId]);
  return <SupportTicketFormContent key={scope} {...props}/>;
}
function SupportTicketFormContent({ user, initialArea = '', initialMessage = '', idPrefix = 'support-ticket', areaQuery = '', linkJobId = null, accessRequestId = null, bookingId = null, toolBookingId = null, selectedArea, onSelectedAreaChange }) {
  const { t, i18n } = useTranslation();
  const identity = supportTicketIdentity(user);
  const [areas, setAreas] = useState(null);
  const [areasError, setAreasError] = useState(false);
  // The picker defaults to the first area (the mockup opens on Money
  // and Credit); a contextual door presets its own area, and the hub
  // can control the selection for its Popular shortcuts.
  const [internalSelected, setInternalSelected] = useState(() => supportAreaById(initialArea)?.id || SUPPORT_AREAS[0].id);
  const selected = selectedArea !== undefined ? selectedArea : internalSelected;
  const setSelected = (areaId) => {
    if (onSelectedAreaChange) onSelectedAreaChange(areaId);
    else setInternalSelected(areaId);
  };
  const [form, setForm] = useState({ name: '', email: '', message: initialMessage || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(null);
  // One idempotency key per case attempt: a retry after a failed or
  // lost response reuses it, so the server returns the existing case
  // instead of opening a second one.
  const requestIdRef = useRef(null), submitLock=useRef(false), areaSeq=useRef(0), mounted=useRef(false);
  const epoch=currentAuthEpoch();
  const current=useCallback(()=>mounted.current&&isCurrentAuthEpoch(epoch),[epoch]);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;areaSeq.current++;};},[]);

  const loadAreas = useCallback(async () => {
    if(!current())return;
    const version=++areaSeq.current;
    setAreas(null);setAreasError(false);
    try {
      const {data}=await api.get('/support/areas');
      if(!current()||version!==areaSeq.current)return;
      if(!Array.isArray(data?.areas))throw new Error('Invalid support areas');
      setAreas(data.areas);
    }catch{if(current()&&version===areaSeq.current)setAreasError(true);}
  },[current]);
  useEffect(()=>{loadAreas();},[loadAreas]);

  const truth = !areasError?(areas || []).find((area) => area.id === selected) || null:null;
  // Mirrors the server derivation so the SLA line tells the truth:
  // safety starts high, everything else normal.
  const derivedPriority = selected === 'safety' ? 'high' : 'normal';
  const replyMinutes = actualTotal(truth?.firstReplyMinutes?.[derivedPriority]);
  const replyTarget = replyMinutes != null && replyMinutes > 0
    ? replyMinutes % 60 === 0
      ? t('support.hub.slaTarget', { hours: new Intl.NumberFormat(i18n.language).format(replyMinutes / 60) })
      : t('support.hub.slaTargetMinutes', { minutes: new Intl.NumberFormat(i18n.language).format(replyMinutes) })
    : null;
  const set = (key) => (event) => setForm((prev) => ({ ...prev, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    if(submitLock.current||!current()||sent)return;
    if (!supportAreaById(selected)) { setError(t('support.hub.chooseArea')); return; }
    if(!form.message.trim())return;
    submitLock.current=true;setBusy(true);
    setError('');
    try {
      const body={
        name: identity.signedIn ? identity.name : form.name,
        email: identity.signedIn ? identity.email : form.email,
        message: form.message,
        area: selected,
        sender_language: i18n.language?.slice(0, 2) || 'en',
        // Contextual-door linkage: the server party-checks the job
        // before linking it; the rest ride as case context.
        ...(linkJobId ? { job_id: linkJobId } : {}),
        ...(accessRequestId ? { accessRequestId } : {}),
        ...(bookingId ? { bookingId } : {}),
        ...(toolBookingId ? { toolBookingId } : {}),
      };
      const signature=JSON.stringify(body);
      if(requestIdRef.current?.signature!==signature)requestIdRef.current={signature,id:createMessageRequestId()};
      const res=await api.post('/support/request',{...body,clientRequestId:requestIdRef.current.id});
      if(!current())return;
      const number=res.data?.case_number??res.data?.ticket_number,id=res.data?.case_id??res.data?.ticket_id;
      if(!number||!id)throw new Error('Invalid case receipt');
      setSent({number,id,email:body.email});
    } catch (err) {
      if(!current())return;
      // The complaint barrier is a named outcome, not a send failure:
      // a job with a signed work agreement goes to a warranty claim
      // first, and the form says so instead of failing silently.
      if (err?.response?.data?.code === 'warranty_claim_required') {
        setError(t('support.hub.warrantyClaimRequired'));
      } else {
        setError(t('support.hub.sendFailed'));
      }
    } finally {
      submitLock.current=false;if(current())setBusy(false);
    }
  }

  function sendAnother() {
    requestIdRef.current = null;
    setSent(null);
    setError('');
    setForm((prev) => ({ ...prev, message: '' }));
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
            : t('support.hub.sentGuestCase', { number: sent.number, email: sent.email })}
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

  const query = areaQuery.trim().toLowerCase();
  const visibleAreas = SUPPORT_AREAS.filter((area) => (
    !query || t(`support.hub.areas.${area.id}`).toLowerCase().includes(query)
  ));
  const pickerAreas = visibleAreas.some((area) => area.id === selected)
    ? visibleAreas
    : [...visibleAreas, supportAreaById(selected)].filter(Boolean);

  return (
    <div>
      <h2 className="text-xl font-bold">{t('support.hub.formHeading')}</h2>
      <p className="mt-2 text-sm text-fg-slate" role="status">
        {identity.signedIn
          ? t('support.hub.sendingAs', { email: identity.email })
          : t('support.hub.guestNotice')}
      </p>

      <label htmlFor={`${idPrefix}-area`} className="mt-5 block text-sm text-fg-white">
        {t('support.hub.areaLabel')} *
        <select
          id={`${idPrefix}-area`}
          value={selected}
          disabled={busy}
          onChange={(event) => { setSelected(event.target.value); setError(''); }}
          className={INPUT_CLASS}
          data-track-private
        >
          {pickerAreas.map((area) => (
            <option key={area.id} value={area.id}>{t(`support.hub.areas.${area.id}`)}</option>
          ))}
        </select>
      </label>

      {areas === null && !areasError && (
        <p className="mt-4 text-sm text-fg-slate" role="status">{t('support.hub.loading')}</p>
      )}
      {areasError && (
        <div className="mt-4">
          <p className="mb-2 text-sm text-fg-slate-strong" role="status">{t('support.hub.areasUnavailable')}</p>
          <SectionLoadError compact onRetry={loadAreas} />
        </div>
      )}
      {truth && typeof truth.staffed==='boolean'&&typeof truth.fallbackStaffed==='boolean'&&actualTotal(truth.openQueue)!=null ? (
        <div className="mt-4 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4 text-sm text-fg-slate-strong" aria-live="polite">
          <p>{truth.staffed ? t('support.hub.staffed') : truth.fallbackStaffed ? t('support.hub.generalFallback') : t('support.hub.noStaff')}</p>
          <p className="mt-1">{t('support.hub.queueAhead', { count: truth.openQueue })}</p>
          {actualTotal(truth.medianWaitMinutes)!=null && (
            <p className="mt-1">{t('support.hub.medianWait', { minutes: truth.medianWaitMinutes })}</p>
          )}
          <p className="mt-1">{replyTarget || `${t('support.workspace.firstResponse')}: ${t('common.unavailable')}`}</p>
        </div>
      ) : areas&&!areasError?<p className="mt-4 text-sm text-fg-slate" role="status">{t('support.hub.areasUnavailable')}</p>:null}

      {selected === 'safety' && (
        <p className="mt-4 rounded-2xl border border-line-red-800/85 bg-red-500/14 p-4 text-sm text-fg-red-strong" role="alert">
          {t('support.hub.safetyEmergency')}
        </p>
      )}

      <form onSubmit={submit} className="mt-4 space-y-3" data-track-private>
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
              disabled={busy}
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
              disabled={busy}
              value={identity.signedIn ? identity.email : form.email}
              onChange={set('email')}
              className={INPUT_CLASS}
            />
          </label>
        </div>
        <label htmlFor={`${idPrefix}-message`} className="block text-sm text-fg-white">{t('support.hub.message')}
          <textarea id={`${idPrefix}-message`} required rows={5} maxLength={5000} disabled={busy} value={form.message} onChange={set('message')} className={INPUT_CLASS} />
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

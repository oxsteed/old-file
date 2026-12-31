import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import '../styles/FoodExperience.css';
import './RestaurantSupportExperience.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Clock3,
  ExternalLink,
  FileText,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime } from '../lib/format';
import { createMessageRequestId } from '../lib/messageRequestId';
import SectionLoadError from '../components/SectionLoadError';
import { formatMinorUnits, isValidCurrencyCode } from './food/foodShared';
import { positiveId, supportLabel, supportTitle } from './restaurantSupportPresentation';

function normalizeCase(responseData) {
  return responseData?.data || responseData || null;
}

function tone(status) {
  const map = {
    new: 'bg-emerald-500/15 text-fg-emerald border-line-emerald-500/55',
    awaiting_restaurant: 'bg-blue-500/15 text-fg-blue border-line-blue-500/55',
    awaiting_customer: 'bg-yellow-500/15 text-fg-yellow border-line-yellow-500/55',
    awaiting_oxsteed: 'bg-violet-500/15 text-fg-violet border-line-violet-500/55',
    awaiting_runner: 'bg-sky-500/15 text-fg-sky border-line-sky-500/55',
    investigating: 'bg-orange-500/15 text-fg-orange border-line-orange-500/55',
    resolution_offered: 'bg-amber-500/15 text-fg-amber border-line-amber-500/55',
    resolved: 'bg-emerald-500/15 text-fg-emerald border-line-emerald-500/55',
    closed: 'bg-slate-500/15 text-fg-slate border-slate-500/20',
    reopened: 'bg-rose-500/15 text-fg-rose border-line-rose-500/55',
    escalated: 'bg-fuchsia-500/15 text-fg-fuchsia border-line-fuchsia-500/55',
  };
  return map[status] || 'bg-veil/5 text-fg-slate border-veil/10';
}

function Section({ title, icon: Icon, children }) {
  return (
    <section className="restaurant-support-panel">
      <div className="mb-4 flex items-center gap-2 text-fg-white">
        {Icon && <Icon size={18} className="text-fg-orange" />}
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function parseMaybeJson(value) {
  if (!value || typeof value !== 'string') return value || null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export default function RestaurantSupportCasePage() {
  const { t } = useTranslation();
  const { caseId } = useParams();
  const { user } = useAuth();
  if (!user?.id) return <p role="status">{t('common.loading')}</p>;
  return <CustomerCaseDetail key={JSON.stringify([user.id,caseId])} caseId={caseId} userId={user.id} />;
}

function CustomerCaseDetail({ caseId, userId }) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage || i18n?.language;
  const navigate = useNavigate();
  const alive = useRef(false);
  const loadGeneration = useRef(0);
  const mutation = useRef(false);
  const downloadRef=useRef(null);
  const [downloading,setDownloading]=useState(null);
  useEffect(()=>()=>{downloadRef.current?.abort();downloadRef.current=null;},[]);
  const downloadAttachment=async attachment=>{
    const id=String(attachment.id??''),routeCase=String(caseId??'');
    if(!attachment.download_authenticated||!/^([1-9][0-9]{0,18})$/.test(id)
      ||!/^([1-9][0-9]{0,18})$/.test(routeCase)||String(attachment.case_id)!==routeCase||downloadRef.current)return;
    const expectedSize=Number(attachment.file_size);
    if(!Number.isSafeInteger(expectedSize)||expectedSize<=0||expectedSize>10*1024*1024)return;
    const controller=new AbortController(),epoch=currentAuthEpoch(),generation=loadGeneration.current;
    downloadRef.current=controller;setDownloading(id);
    const current=()=>alive.current&&!controller.signal.aborted&&downloadRef.current===controller&&loadGeneration.current===generation&&isCurrentAuthEpoch(epoch);
    try{
      const response=await api.get(`/restaurants/support/cases/${routeCase}/attachments/${id}/download`,{responseType:'blob',signal:controller.signal,timeout:120000});
      if(!current())return;
      const blob=response.data;
      if(!(blob instanceof Blob)||blob.size!==expectedSize)throw Error('invalid_attachment');
      const url=URL.createObjectURL(blob),anchor=document.createElement('a');
      try{
        anchor.href=url;
        anchor.download=String(attachment.file_name||'support-attachment').replace(/[\/\\\u0000-\u001f\u007f]/g,'_');
        document.body.appendChild(anchor);anchor.click();
      }finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }catch{if(current())toast.error(t('common.failedToLoad'));}
    finally{if(downloadRef.current===controller){downloadRef.current=null;if(alive.current)setDownloading(null);}}
  };
  useLayoutEffect(() => {
    alive.current = true;
    return () => { alive.current = false; loadGeneration.current += 1; };
  }, []);

  const [supportCase, setSupportCase] = useState(null);
  const [messages, setMessages] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [acting, setActing] = useState(false);
  const [actionNotice, setActionNotice] = useState('');
  const pendingMessageIdRef = useRef(null);
  const fileInputRef = useRef(null);

  const loadCase = async () => {
    if (!alive.current) return;
    const generation = ++loadGeneration.current;
    downloadRef.current?.abort();downloadRef.current=null;setDownloading(null);
    const current = () => alive.current && generation === loadGeneration.current;
    setLoading(true); setError('');
    setSupportCase(null); setMessages([]); setAttachments([]); setEvents([]);
    try {
      const expected = positiveId(caseId);
      if (!expected) throw new Error('Invalid case');
      const response = await api.get(`/restaurants/support/cases/${caseId}`);
      if (!current()) return;
      const data = normalizeCase(response.data);
      if (positiveId(data?.case?.id) !== expected
        || String(data?.case?.customer_user_id ?? '') !== String(userId)
        || !Array.isArray(data.messages) || !Array.isArray(data.attachments) || !Array.isArray(data.events)) throw new Error('Case scope mismatch');
      setSupportCase(data.case);
      setMessages(data.messages);
      setAttachments(data.attachments);
      setEvents(data.events);
    } catch {
      if (current()) setError(t('support.errorLoading'));
    } finally {
      if (current()) setLoading(false);
    }
  };

  useEffect(() => { loadCase(); }, []); // keyed by exact actor/case above

  const ready = !!supportCase && !loading && !error;
  const canMutate = () => alive.current && ready && !mutation.current;

  // Preserve the customer-only routes and server-controlled state transitions.
  const runCustomerAction = async (action, successKey) => {
    if (!canMutate()) return;
    if (action === 'accept-resolution' && supportCase.status !== 'resolution_offered') return;
    if (action === 'reopen' && !['resolved','closed'].includes(supportCase.status)) return;
    mutation.current = true;
    setActing(true); setActionNotice(''); setSendError('');
    try {
      await api.post(`/restaurants/support/cases/${caseId}/${action}`, {});
      if (!alive.current) return;
      setActionNotice(t(successKey));
      await loadCase();
    } catch {
      if (alive.current) setActionNotice(t('restaurantSupport.actionFailed'));
    } finally {
      if (alive.current) { mutation.current = false; setActing(false); }
    }
  };

  const caseStatus = supportLabel(t,'status',supportCase?.status);
  const caseTitle = supportTitle(t,supportCase);
  const orderSnapshot = useMemo(() => parseMaybeJson(supportCase?.order_snapshot), [supportCase?.order_snapshot]);
  const relatedOrderId = positiveId(supportCase?.order_id || orderSnapshot?.id);
  const resolutionAmount = supportCase?.resolution_amount_cents ?? supportCase?.approved_refund_amount_cents;
  const resolutionMoney = resolutionAmount != null && resolutionAmount !== '' && Number.isSafeInteger(Number(resolutionAmount))
    && isValidCurrencyCode(supportCase?.currency_code)
    ? formatMinorUnits(Number(resolutionAmount),supportCase.currency_code,locale)
    : null;

  const handleSubmit = async () => {
    if (!canMutate()) return;
    const text = message.trim();
    if (!text && !attachmentFile) {
      toast.error(t('support.caseActionRequired'));
      return;
    }
    mutation.current = true;
    try {
      setSending(true); setSendError('');
      if (text) {
        const language = localStorage.getItem('oxs:language') || 'en';
        const signature = JSON.stringify([userId,caseId,text,language]);
        if (pendingMessageIdRef.current?.signature !== signature) {
          pendingMessageIdRef.current = { signature, key:createMessageRequestId() };
        }
        await api.post(`/restaurants/support/cases/${caseId}/messages`, {
          message: text, language, clientMessageId: pendingMessageIdRef.current.key,
        });
        if (!alive.current) return;
        pendingMessageIdRef.current = null;
        setMessage('');
      }
      if (attachmentFile) {
        if (!alive.current) return;
        const form = new FormData();
        form.append('file', attachmentFile);
        form.append('attachmentType', 'proof');
        await api.post(`/restaurants/support/cases/${caseId}/attachments`, form);
        if (!alive.current) return;
      }
      toast.success(t('support.replySent'));
      setAttachmentFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadCase();
    } catch {
      if (alive.current) {
        setSendError(t('support.replyError'));
        toast.error(t('support.replyError'));
      }
    } finally {
      if (alive.current) { mutation.current = false; setSending(false); }
    }
  };

  if (loading && !supportCase) {
    return (
      <div className="min-h-screen food-experience restaurant-support-experience restaurant-customer-support">
        <div className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4">
          <div role="status" className="restaurant-support-loading animate-pulse rounded-3xl border border-veil/10 bg-veil/5 p-8 text-center">
            <p>{t('common.loading')}</p><div aria-hidden="true" className="mx-auto mb-4 h-12 w-12 rounded-2xl bg-veil/10" />
            <div className="h-5 w-52 rounded bg-veil/10" />
          </div>
        </div>
      </div>
    );
  }

  if (!supportCase) {
    return (
      <div className="min-h-screen food-experience restaurant-support-experience restaurant-customer-support">
        <PageMeta title={t('support.case')} noIndex />
        <div className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4 py-12">
          <div className="w-full max-w-xl rounded-3xl border border-veil/10 bg-surf-slate-950/80 p-8 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-rose-500/10 text-fg-rose">
              <ShieldAlert size={28} />
            </div>
            <h1 className="text-2xl font-semibold text-fg-white">{t('support.caseUnavailable')}</h1>
            <p className="mt-3 text-fg-slate">{error || t('support.caseUnavailableBody')}</p>
            {error && <div className="mt-3"><SectionLoadError onRetry={loadCase} /></div>}
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {!error && <button
                type="button"
                onClick={loadCase}
                className="inline-flex items-center gap-2 rounded-lg bg-solid-orange px-5 py-3 font-semibold text-on-solid transition hover:bg-solid-orange-hover"
              >
                <RefreshCw size={16} />
                {t('common.retry')}
              </button>}
              <button
                type="button"
                onClick={() => navigate('/support')}
                className="inline-flex items-center gap-2 rounded-full bg-veil/5 px-5 py-3 font-semibold text-fg-slate-strong transition hover:bg-veil/10"
              >
                <ArrowLeft size={16} />
                {t('support.supportCenter')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen food-experience restaurant-support-experience restaurant-customer-support">
      <PageMeta title={caseTitle} noIndex />

      <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate('/restaurants/support/cases')}
            className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10"
          >
            <ArrowLeft size={16} />
            {t('restaurantSupport.myCases')}
          </button>
          <span data-case-status={supportCase.status} className={`restaurant-support-status border ${tone(supportCase.status)}`}>
            {caseStatus}
          </span>
        </div>

        <header className="restaurant-support-case-header">
          {supportCase.restaurant_name && <TenantIdentity name={supportCase.restaurant_name} logoUrl={supportCase.restaurant_logo_url} headingLevel={null} size="md" />}
          <h1 className="text-2xl font-bold">{caseTitle}</h1>
        </header>
        {actionNotice && <p role="status" className="restaurant-support-inline-notice">{actionNotice}</p>}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.95fr)]">
          <div className="space-y-6">
            <Section title={t('restaurantSupport.caseSummary')} icon={FileText}>
              <div className="restaurant-support-summary-grid">
                <div className="rounded-xl border border-veil/10 bg-veil/5 p-3">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.caseNumber')}</div>
                  <div className="mt-1 text-base font-semibold text-fg-white">{supportCase.public_case_number}</div>
                </div>
                <div className="rounded-xl border border-veil/10 bg-veil/5 p-3">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.restaurant')}</div>
                  <div className="mt-1 text-base font-semibold text-fg-white">{supportCase.restaurant_name || t('common.none')}</div>
                </div>
                <div className="rounded-xl border border-veil/10 bg-veil/5 p-3">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.priority')}</div>
                  <div className="mt-1 text-base font-semibold text-fg-white">{supportLabel(t,'priority',supportCase.priority)}</div>
                </div>
                <div className="rounded-xl border border-veil/10 bg-veil/5 p-3">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.due')}</div>
                  <div className="mt-1 text-base font-semibold text-fg-white">{formatDateTime(supportCase.due_at, { locale, fallback: t('restaurantSupport.unknown') })}</div>
                </div>
              </div>
            </Section>

            <Section title={t('support.messages')} icon={MessageSquare}>
              <div className="space-y-3">
                {messages.map((msg) => (
                  <article
                    key={msg.id}
                    className={`rounded-2xl border p-4 ${
                      msg.sender_type === 'restaurant'
                        ? 'border-line-blue-500/55 bg-blue-500/10'
                        : msg.sender_type === 'customer'
                          ? 'border-veil/10 bg-veil/5'
                          : 'border-line-violet-500/55 bg-violet-500/10'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{supportLabel(t,'sender',msg.sender_type)}</div>
                        <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">
                          {msg.internal_note ? t('support.internalNote') : t('support.message')}
                        </div>
                      </div>
                      <span className="text-xs text-fg-slate-muted">{formatDateTime(msg.created_at, { locale, fallback: t('restaurantSupport.unknown') })}</span>
                    </div>
                    <p dir="auto" className="mt-3 whitespace-pre-wrap leading-7 text-fg-slate-strong">{msg.message}</p>
                  </article>
                ))}
                {!messages.length && (
                  <div className="rounded-2xl border border-veil/10 bg-veil/5 p-5 text-fg-slate">
                    {t('support.noMessages')}
                  </div>
                )}
              </div>
            </Section>
            <Section title={t('support.attachmentAndReply')} icon={Paperclip}>
              <div data-mobile-composer="dock" className="space-y-3">
                <textarea
                  value={message}
                  onChange={(e) => { setMessage(e.target.value); setSendError(''); }}
                  disabled={sending || acting || !ready}
                  aria-label={t('support.replyPlaceholder')}
                  rows={4}
                  className="w-full rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-fg-slate-strong outline-none placeholder:text-fg-slate-muted focus:border-line-orange-400/90"
                  placeholder={t('support.replyPlaceholder')}
                />
                {sendError && <div role="alert" className="rounded-2xl border border-line-rose-400/65 bg-rose-500/10 p-3 text-sm text-fg-rose-strong"><div>{sendError}</div><button type="button" onClick={handleSubmit} disabled={sending || acting || !ready || (!message.trim() && !attachmentFile)} className="mt-2 inline-flex items-center gap-2 font-semibold text-fg-white underline disabled:opacity-85"><RefreshCw size={14} /> {t('common.retry')}</button></div>}
                <div>
                  <label htmlFor="restaurant-support-proof" className="mb-1 block text-sm text-fg-slate">{t('support.uploadProofFile')}</label>
                  <input
                    id="restaurant-support-proof"
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                    disabled={sending || acting || !ready}
                    hidden tabIndex={-1}
                  />
                  <button type="button" className="restaurant-support-secondary" disabled={sending || acting || !ready}
                    onClick={() => fileInputRef.current?.click()}>
                    <Paperclip size={16} aria-hidden="true" />{t('restaurantSupport.chooseFile')}
                  </button>
                </div>
                {attachmentFile && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-veil/10 bg-veil/5 px-4 py-2 text-sm text-fg-slate-strong">
                    <span className="truncate">{attachmentFile.name}</span>
                    <button
                      type="button"
                      disabled={sending || acting || !ready}
                      onClick={() => { setAttachmentFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                      className="shrink-0 font-semibold text-fg-orange hover:text-fg-orange-strong"
                    >
                      {t('support.removeAttachment')}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={sending || acting || !ready || (!message.trim() && !attachmentFile)}
                  className="inline-flex items-center gap-2 rounded-lg bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:opacity-85"
                >
                  <Send size={15} />
                  {sending ? t('common.sending') : t('support.saveUpdate')}
                </button>
              </div>
            </Section>

          </div>

          <div className="space-y-6">
            <Section title={t('support.caseDetails')} icon={Clock3}>
              <dl className="space-y-4">
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.issueType')}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{supportLabel(t,'issue',supportCase.issue_type)}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.status')}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{caseStatus}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.created')}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{formatDateTime(supportCase.created_at, { locale, fallback: t('restaurantSupport.unknown') })}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.description')}</dt>
                  <dd dir="auto" className="mt-1 whitespace-pre-wrap text-fg-slate-strong">{supportCase.description}</dd>
                </div>
              </dl>
            </Section>

            {relatedOrderId && (
              <Section title={t('support.relatedOrder')} icon={ExternalLink}>
                <Link
                  to={`/food/orders/${relatedOrderId}`}
                  className="restaurant-support-secondary"
                >
                  {t('support.viewOrder')}
                  <ExternalLink size={15} />
                </Link>
              </Section>
            )}

            {(supportCase.status === 'resolution_offered' || ['resolved', 'closed'].includes(supportCase.status)) && (
              <Section title={t('restaurantSupport.caseActions')} icon={ShieldAlert}>
                <div className="space-y-3">
                  {supportCase.status === 'resolution_offered' && (
                    <>
                      {supportCase.final_resolution && (
                        <p className="text-sm text-fg-slate">{t('restaurantSupport.offeredResolution', { resolution: supportLabel(t,'resolution',supportCase.final_resolution) })}</p>
                      )}
                      {resolutionMoney && <p className="font-semibold">{resolutionMoney}</p>}
                      <button
                        type="button"
                        disabled={acting || sending || !ready}
                        onClick={() => { if (window.confirm(t('restaurantSupport.confirmAccept'))) runCustomerAction('accept-resolution', 'restaurantSupport.accepted'); }}
                        className="restaurant-support-primary bg-solid-orange"
                      >
                        {t('restaurantSupport.acceptResolution')}
                      </button>
                    </>
                  )}
                  {['resolved', 'closed'].includes(supportCase.status) && (
                    <button
                      type="button"
                      disabled={acting || sending || !ready}
                      onClick={() => runCustomerAction('reopen', 'restaurantSupport.reopened')}
                      className="inline-flex items-center gap-2 rounded-full bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10 disabled:opacity-85"
                    >
                      {t('restaurantSupport.reopen')}
                    </button>
                  )}
                </div>
              </Section>
            )}

            <Section title={t('support.attachments')} icon={Paperclip}>
              <div className="space-y-3">
                {attachments.map((attachment) => (
                  <article key={attachment.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{attachment.file_name || attachment.file_url}</div>
                        <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{supportLabel(t,'attachment',attachment.attachment_type)}</div>
                      </div>
                      {attachment.download_authenticated ? (
                        <button type="button" className="restaurant-support-secondary" disabled={downloading!==null}
                          onClick={()=>downloadAttachment(attachment)}>
                          {downloading===String(attachment.id)?t('common.loading'):t('support.escalation.downloadAttachment')}
                        </button>
                      ) : attachment.file_url ? (
                        <a href={attachment.file_url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">
                          {t('common.open')}
                        </a>
                      ) : attachment.download_authenticated===false ? <span className="text-sm text-fg-slate-muted">{t('common.unavailable')}</span> : null}
                    </div>
                  </article>
                ))}
                {!attachments.length && (
                  <div className="rounded-2xl border border-veil/10 bg-veil/5 p-5 text-fg-slate">
                    {t('support.noAttachments')}
                  </div>
                )}
              </div>
            </Section>

            {events.length > 0 && (
              <Section title={t('support.timeline')} icon={Clock3}>
                <div className="space-y-3">
                  {events.slice(-10).map((event) => (
                    <div key={event.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="font-semibold text-fg-white">{supportLabel(t,'event',event.event_type)}</div>
                        <div className="text-xs text-fg-slate-muted">{formatDateTime(event.created_at, { locale, fallback: t('restaurantSupport.unknown') })}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            )}
          </div>
        </div>
        <PoweredByOxSteed />
      </div>
    </div>
  );
}

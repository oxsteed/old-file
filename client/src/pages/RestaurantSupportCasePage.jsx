import { useEffect, useMemo, useRef, useState } from 'react';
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
import PageMeta from '../components/PageMeta';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime } from '../lib/format';
import { createMessageRequestId } from '../lib/messageRequestId';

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
    <section className="rounded-3xl border border-veil/10 bg-surf-slate-950/75 p-5 shadow-sm">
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
  const navigate = useNavigate();
  const { user } = useAuth();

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
    try {
      setLoading(true);
      setError('');
      const response = await api.get(`/restaurants/support/cases/${caseId}`);
      const data = normalizeCase(response.data);
      setSupportCase(data?.case || null);
      setMessages(data?.messages || []);
      setAttachments(data?.attachments || []);
      setEvents(data?.events || []);
    } catch (err) {
      setError(err.response?.data?.error || t('support.errorLoading', { defaultValue: 'Failed to load support case.' }));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (caseId) loadCase();
  }, [caseId]);

  // Track D (finding 7): the customer actions the old page lacked. This
  // page is the customer surface, so it keeps calling the customer
  // endpoints; operators and admins have their own detail surfaces.
  const runCustomerAction = async (action, successKey) => {
    setActing(true);
    setActionNotice('');
    try {
      await api.post(`/restaurants/support/cases/${caseId}/${action}`, {});
      setActionNotice(t(successKey));
      await loadCase();
    } catch (err) {
      setSendError(err.response?.data?.error || t('support.replyError', { defaultValue: 'Failed to save update.' }));
    } finally {
      setActing(false);
    }
  };

  const caseStatus = String(supportCase?.status || '').replace(/_/g, ' ');
  const caseTitle = supportCase?.title || supportCase?.public_case_number || t('support.case', { defaultValue: 'Support case' });
  const orderSnapshot = useMemo(() => parseMaybeJson(supportCase?.order_snapshot), [supportCase?.order_snapshot]);
  const relatedOrderId = supportCase?.order_id || orderSnapshot?.id || null;

  const handleSubmit = async () => {
    if (!message.trim() && !attachmentFile) {
      toast.error(t('support.caseActionRequired', { defaultValue: 'Add a message or attachment first.' }));
      return;
    }
    try {
      setSending(true);
      setSendError('');
      if (message.trim()) {
        const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
        pendingMessageIdRef.current = clientMessageId;
        await api.post(`/restaurants/support/cases/${caseId}/messages`, {
          message: message.trim(),
          language: localStorage.getItem('oxs:language') || 'en',
          clientMessageId,
        });
        pendingMessageIdRef.current = null;
        setMessage('');
      }
      if (attachmentFile) {
        const form = new FormData();
        form.append('file', attachmentFile);
        form.append('attachmentType', 'proof');
        await api.post(`/restaurants/support/cases/${caseId}/attachments`, form);
      }
      toast.success(t('support.replySent', { defaultValue: 'Saved.' }));
      setAttachmentFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadCase();
    } catch (err) {
      setSendError(err.response?.data?.error || t('support.replyError', { defaultValue: 'Failed to save update.' }));
      toast.error(err.response?.data?.error || t('support.replyError', { defaultValue: 'Failed to save update.' }));
    } finally {
      setSending(false);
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

  if (error || !supportCase) {
    return (
      <div className="min-h-screen bg-surf-slate-950 text-fg-white">
        <PageMeta title={t('support.case', { defaultValue: 'Support case' })} noIndex />
        <div className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4 py-12">
          <div className="w-full max-w-xl rounded-3xl border border-veil/10 bg-surf-slate-950/80 p-8 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-rose-500/10 text-fg-rose">
              <ShieldAlert size={28} />
            </div>
            <h1 className="text-2xl font-semibold text-fg-white">{t('support.caseUnavailable', { defaultValue: 'Support case unavailable' })}</h1>
            <p className="mt-3 text-fg-slate">{error || t('support.caseUnavailableBody', { defaultValue: 'We could not load this support case.' })}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={loadCase}
                className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-5 py-3 font-semibold text-on-solid transition hover:bg-solid-orange-hover"
              >
                <RefreshCw size={16} />
                {t('common.retry', { defaultValue: 'Retry' })}
              </button>
              <button
                type="button"
                onClick={() => navigate('/support')}
                className="inline-flex items-center gap-2 rounded-full bg-veil/5 px-5 py-3 font-semibold text-fg-slate-strong transition hover:bg-veil/10"
              >
                <ArrowLeft size={16} />
                {t('support.supportCenter', { defaultValue: 'Support' })}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-surf-slate-950 via-surf-slate-950 to-surf-slate-900 text-fg-white">
      <PageMeta title={caseTitle} noIndex />

      <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        <div className="mb-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate('/restaurants/support/cases')}
            className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10"
          >
            <ArrowLeft size={16} />
            {t('restaurantSupport.myCases')}
          </button>
          <span className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] ${tone(supportCase.status)}`}>
            {caseStatus || 'new'}
          </span>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.95fr)]">
          <div className="space-y-6">
            <Section title={caseTitle} icon={FileText}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.caseNumber', { defaultValue: 'Case number' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{supportCase.public_case_number}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.restaurant', { defaultValue: 'Restaurant' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{supportCase.restaurant_name || t('common.none', { defaultValue: 'None' })}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.priority', { defaultValue: 'Priority' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{supportCase.priority || 'normal'}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.due', { defaultValue: 'Due' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{formatDateTime(supportCase.due_at)}</div>
                </div>
              </div>
            </Section>

            <Section title={t('support.messages', { defaultValue: 'Messages' })} icon={MessageSquare}>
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
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{msg.sender_type || 'system'}</div>
                        <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">
                          {msg.internal_note ? t('support.internalNote', { defaultValue: 'Internal note' }) : t('support.message', { defaultValue: 'Message' })}
                        </div>
                      </div>
                      <span className="text-xs text-fg-slate-muted">{formatDateTime(msg.created_at)}</span>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap leading-7 text-fg-slate-strong">{msg.message}</p>
                  </article>
                ))}
                {!messages.length && (
                  <div className="rounded-2xl border border-veil/10 bg-veil/5 p-5 text-fg-slate">
                    {t('support.noMessages', { defaultValue: 'No messages yet.' })}
                  </div>
                )}
              </div>
            </Section>
          </div>

          <div className="space-y-6">
            <Section title={t('support.caseDetails', { defaultValue: 'Case details' })} icon={Clock3}>
              <dl className="space-y-4">
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.issueType', { defaultValue: 'Issue type' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{String(supportCase.issue_type || 'other').replace(/_/g, ' ')}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.status', { defaultValue: 'Status' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{String(supportCase.status || '').replace(/_/g, ' ')}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.created', { defaultValue: 'Created' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{formatDateTime(supportCase.created_at)}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.description', { defaultValue: 'Description' })}</dt>
                  <dd className="mt-1 whitespace-pre-wrap text-fg-slate-strong">{supportCase.description}</dd>
                </div>
              </dl>
            </Section>

            {relatedOrderId && (
              <Section title={t('support.relatedOrder', { defaultValue: 'Related order' })} icon={ExternalLink}>
                <Link
                  to={`/food/orders/${relatedOrderId}`}
                  className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
                >
                  {t('support.viewOrder', { defaultValue: 'View order' })}
                  <ExternalLink size={15} />
                </Link>
              </Section>
            )}

            {(supportCase.status === 'resolution_offered' || ['resolved', 'closed'].includes(supportCase.status)) && (
              <Section title={t('restaurantSupport.caseActions')} icon={ShieldAlert}>
                <div className="space-y-3">
                  {actionNotice && <p role="status" className="rounded-2xl border border-line-emerald-400/65 bg-emerald-500/10 p-3 text-sm text-fg-emerald-strong">{actionNotice}</p>}
                  {supportCase.status === 'resolution_offered' && (
                    <>
                      {supportCase.final_resolution && (
                        <p className="text-sm text-fg-slate">{t('restaurantSupport.offeredLine', { resolution: String(supportCase.final_resolution).replace(/_/g, ' '), amount: supportCase.resolution_amount_cents ?? supportCase.approved_refund_amount_cents ?? '' })}</p>
                      )}
                      <button
                        type="button"
                        disabled={acting}
                        onClick={() => { if (window.confirm(t('restaurantSupport.confirmAccept'))) runCustomerAction('accept-resolution', 'restaurantSupport.accepted'); }}
                        className="inline-flex items-center gap-2 rounded-full bg-solid-emerald px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:opacity-85"
                      >
                        {t('restaurantSupport.acceptResolution')}
                      </button>
                    </>
                  )}
                  {['resolved', 'closed'].includes(supportCase.status) && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => runCustomerAction('reopen', 'restaurantSupport.reopened')}
                      className="inline-flex items-center gap-2 rounded-full bg-veil/5 px-4 py-2.5 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10 disabled:opacity-85"
                    >
                      {t('restaurantSupport.reopen')}
                    </button>
                  )}
                </div>
              </Section>
            )}

            <Section title={t('support.attachmentAndReply', { defaultValue: 'Message or proof' })} icon={Paperclip}>
              <div className="space-y-3">
                <textarea
                  value={message}
                  onChange={(e) => { setMessage(e.target.value); if (sendError) { setSendError(''); pendingMessageIdRef.current = null; } }}
                  rows={4}
                  className="w-full rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-fg-slate-strong outline-none placeholder:text-fg-slate-muted focus:border-line-orange-400/90"
                  placeholder={t('support.replyPlaceholder', { defaultValue: 'Add a message for the restaurant or OxSteed team…' })}
                />
                {sendError && <div role="alert" className="rounded-2xl border border-line-rose-400/65 bg-rose-500/10 p-3 text-sm text-fg-rose-strong"><div>{sendError}</div><button type="button" onClick={handleSubmit} disabled={sending || (!message.trim() && !attachmentFile)} className="mt-2 inline-flex items-center gap-2 font-semibold text-fg-white underline disabled:opacity-85"><RefreshCw size={14} /> {t('common.retry', { defaultValue: 'Retry' })}</button></div>}
                <label className="block">
                  <span className="mb-1 block text-sm text-fg-slate">{t('support.uploadProofFile')}</span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,.pdf"
                    onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
                    className="w-full rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-sm text-fg-slate-strong outline-none file:mr-3 file:rounded-full file:border-0 file:bg-orange-500 file:px-4 file:py-1.5 file:text-sm file:font-semibold file:text-fg-white focus:border-line-orange-400/90"
                  />
                </label>
                {attachmentFile && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-veil/10 bg-veil/5 px-4 py-2 text-sm text-fg-slate-strong">
                    <span className="truncate">{attachmentFile.name}</span>
                    <button
                      type="button"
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
                  disabled={sending}
                  className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:opacity-85"
                >
                  <Send size={15} />
                  {sending ? t('common.sending', { defaultValue: 'Sending…' }) : t('support.saveUpdate', { defaultValue: 'Save update' })}
                </button>
              </div>
            </Section>

            <Section title={t('support.attachments', { defaultValue: 'Attachments' })} icon={Paperclip}>
              <div className="space-y-3">
                {attachments.map((attachment) => (
                  <article key={attachment.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">{attachment.file_name || attachment.file_url}</div>
                        <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{attachment.attachment_type || 'proof'}</div>
                      </div>
                      {attachment.file_url ? (
                        <a href={attachment.file_url} target="_blank" rel="noreferrer" className="text-sm font-semibold text-fg-orange hover:text-fg-orange-strong">
                          {t('common.open', { defaultValue: 'Open' })}
                        </a>
                      ) : null}
                    </div>
                  </article>
                ))}
                {!attachments.length && (
                  <div className="rounded-2xl border border-veil/10 bg-veil/5 p-5 text-fg-slate">
                    {t('support.noAttachments', { defaultValue: 'No attachments yet.' })}
                  </div>
                )}
              </div>
            </Section>

            {events.length > 0 && (
              <Section title={t('support.timeline', { defaultValue: 'Timeline' })} icon={Clock3}>
                <div className="space-y-3">
                  {events.slice(-10).map((event) => (
                    <div key={event.id} className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <div className="font-semibold text-fg-white">{String(event.event_type || 'event').replace(/_/g, ' ')}</div>
                        <div className="text-xs text-fg-slate-muted">{formatDateTime(event.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </Section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

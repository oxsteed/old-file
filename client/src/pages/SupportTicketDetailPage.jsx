import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, BadgeAlert, Clock3, MessageSquare, RefreshCw, Send, Ticket } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../hooks/useAuth';
import { formatDateTime } from '../lib/format';
import { createMessageRequestId } from '../lib/messageRequestId';
import SectionLoadError from '../components/SectionLoadError';

function normalizeTicket(responseData) {
  return responseData?.data || responseData || null;
}

function statusTone(status) {
  const map = {
    open: 'bg-emerald-500/15 text-fg-emerald border-line-emerald-500/55',
    assigned: 'bg-blue-500/15 text-fg-blue border-line-blue-500/55',
    in_progress: 'bg-sky-500/15 text-fg-sky border-line-sky-500/55',
    waiting_user: 'bg-yellow-500/15 text-fg-yellow border-line-yellow-500/55',
    resolved: 'bg-violet-500/15 text-fg-violet border-line-violet-500/55',
    closed: 'bg-slate-500/15 text-fg-slate border-slate-500/20',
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

export default function SupportTicketDetailPage() {
  const { t } = useTranslation();
  const { ticketId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [ticket, setTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [replyError, setReplyError] = useState('');
  const pendingMessageIdRef = useRef(null);

  const loadTicket = async () => {
    try {
      setLoading(true);
      setError('');
      const response = await api.get(`/support/my-tickets/${ticketId}`);
      const data = normalizeTicket(response.data);
      setTicket(data?.ticket || null);
      setMessages(data?.messages || []);
    } catch (err) {
      setError(t('support.errorLoading')); // D-3152: translated only, stale ticket stays
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (ticketId) loadTicket();
  }, [ticketId]);

  const isClosed = useMemo(() => ['resolved', 'closed'].includes(String(ticket?.status || '').toLowerCase()), [ticket?.status]);

  const handleReopen = async () => {
    setSending(true);
    setReplyError('');
    try {
      await api.post(`/support/my-tickets/${ticketId}/reopen`);
      toast.success(t('reviewW11.reopened'));
      await loadTicket();
    } catch {
      setReplyError(t('reviewW11.reopenFailed'));
    } finally {
      setSending(false);
    }
  };

  const handleReply = async () => {
    if (!reply.trim()) {
      toast.error(t('support.replyRequired', { defaultValue: 'Please write a reply first.' }));
      return;
    }
    const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
    pendingMessageIdRef.current = clientMessageId;
    try {
      setSending(true);
      setReplyError('');
      await api.post(`/support/my-tickets/${ticketId}/reply`, {
        content: reply.trim(),
        sender_language: localStorage.getItem('oxs:language') || 'en',
        clientMessageId,
      });
      pendingMessageIdRef.current = null;
      setReply('');
      toast.success(t('support.replySent', { defaultValue: 'Reply sent.' }));
      await loadTicket();
    } catch (err) {
      setReplyError(t('support.replyError'));
      toast.error(t('support.replyError'));
    } finally {
      setSending(false);
    }
  };

  if (loading && !ticket) {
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

  if (!ticket) {
    return (
      <div className="min-h-screen bg-surf-slate-950 text-fg-white">
        <PageMeta title={t('support.ticketDetails', { defaultValue: 'Support Ticket' })} noIndex />
        <div className="mx-auto flex min-h-screen max-w-4xl items-center justify-center px-4 py-12">
          <div className="w-full max-w-xl rounded-3xl border border-veil/10 bg-surf-slate-950/80 p-8 text-center shadow-2xl">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-rose-500/10 text-fg-rose">
              <Ticket size={28} />
            </div>
            <h1 className="text-2xl font-semibold text-fg-white">{t('support.ticketUnavailable', { defaultValue: 'Support ticket unavailable' })}</h1>
            <p className="mt-3 text-fg-slate">{error || t('support.ticketUnavailableBody', { defaultValue: 'We could not load this ticket.' })}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                type="button"
                onClick={loadTicket}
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
      <PageMeta title={`${t('support.ticket', { defaultValue: 'Ticket' })} #${ticket.ticket_number}`} noIndex />

      <div className="mx-auto max-w-5xl px-4 py-6 sm:py-10">
        <div className="mb-6 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigate('/support')}
            className="inline-flex items-center gap-2 rounded-full border border-veil/10 bg-veil/5 px-4 py-2 text-sm font-semibold text-fg-slate-strong transition hover:bg-veil/10"
          >
            <ArrowLeft size={16} />
            {t('common.back', { defaultValue: 'Back' })}
          </button>
          <span className={`rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] ${statusTone(ticket.status)}`}>
            {String(ticket.status || 'open').replace(/_/g, ' ')}
          </span>
        </div>

        {error && <div className="mb-6"><SectionLoadError onRetry={loadTicket} /></div>}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.95fr)]">
          <div className="space-y-6">
            <Section title={ticket.subject || t('support.ticket', { defaultValue: 'Ticket' })} icon={Ticket}>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.ticketNumber', { defaultValue: 'Ticket #' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">#{ticket.ticket_number}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.category', { defaultValue: 'Category' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{String(ticket.category || 'general').replace(/_/g, ' ')}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.priority', { defaultValue: 'Priority' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{ticket.priority}</div>
                </div>
                <div className="rounded-2xl border border-veil/10 bg-veil/5 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.updated', { defaultValue: 'Updated' })}</div>
                  <div className="mt-2 text-lg font-semibold text-fg-white">{formatDateTime(ticket.updated_at || ticket.created_at)}</div>
                </div>
              </div>
            </Section>

            {ticket.information_requested && !isClosed && (
              <div className="rounded-3xl border border-line-yellow-500/65 bg-yellow-500/10 p-5" role="status">
                <h2 className="text-lg font-semibold text-fg-yellow-strong">{t('support.informationRequestedTitle')}</h2>
                <p className="mt-2 leading-7 text-fg-yellow-strong/90">{t('support.informationRequestedBody')}</p>
              </div>
            )}

            <Section title={t('support.messages', { defaultValue: 'Messages' })} icon={MessageSquare}>
              <div className="space-y-3">
                {messages.map((message) => (
                  <article
                    key={message.id}
                    className={`rounded-2xl border p-4 ${
                      message.is_from_admin
                        ? 'border-line-blue-500/55 bg-blue-500/10'
                        : 'border-veil/10 bg-veil/5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="font-semibold text-fg-white">
                          {message.is_from_admin ? t('support.team', { defaultValue: 'OxSteed Support' }) : (message.sender_name || ticket.name || user?.name || t('common.you', { defaultValue: 'You' }))}
                        </div>
                        <div className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">
                          {message.is_from_admin ? t('support.replyFromTeam', { defaultValue: 'Support reply' }) : t('support.yourMessage', { defaultValue: 'Your message' })}
                        </div>
                      </div>
                      <span className="text-xs text-fg-slate-muted">{formatDateTime(message.created_at)}</span>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap leading-7 text-fg-slate-strong">{message.content}</p>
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
            <Section title={t('support.ticketInfo', { defaultValue: 'Ticket info' })} icon={BadgeAlert}>
              <dl className="space-y-4">
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.subject', { defaultValue: 'Subject' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{ticket.subject}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.created', { defaultValue: 'Created' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{formatDateTime(ticket.created_at)}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.18em] text-fg-slate-muted">{t('support.status', { defaultValue: 'Status' })}</dt>
                  <dd className="mt-1 text-fg-slate-strong">{String(ticket.status || '').replace(/_/g, ' ')}</dd>
                </div>
              </dl>
            </Section>

            <Section title={t('support.reply', { defaultValue: 'Reply' })} icon={Clock3}>
              {isClosed ? (
                <div className="space-y-3">
                  <p className="text-fg-slate">
                    {t('support.closedReplyNotice', { defaultValue: 'This ticket is closed. Reopen it from the support center if you need to add more details.' })}
                  </p>
                  {replyError && <p role="alert" className="text-fg-rose">{replyError}</p>}
                  <button type="button" onClick={handleReopen} disabled={sending || Boolean(error)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full bg-solid-orange px-5 py-3 font-semibold text-on-solid focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-85">
                    <RefreshCw size={16} aria-hidden="true" />
                    {t(sending ? 'reviewW11.reopening' : 'reviewW11.reopenTicket')}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <textarea
                    value={reply}
                    onChange={(e) => { setReply(e.target.value); if (replyError) { setReplyError(''); pendingMessageIdRef.current = null; } }}
                    rows={5}
                    className="w-full rounded-2xl border border-veil/10 bg-veil/5 px-4 py-3 text-fg-slate-strong outline-none placeholder:text-fg-slate-muted focus:border-line-orange-400/90"
                    placeholder={t('support.replyPlaceholder', { defaultValue: 'Write your reply…' })}
                  />
                  {replyError && <div role="alert" className="rounded-2xl border border-line-rose-400/65 bg-rose-500/10 p-3 text-sm text-fg-rose-strong"><div>{replyError}</div><button type="button" onClick={handleReply} disabled={sending || !reply.trim()} className="mt-2 inline-flex items-center gap-2 font-semibold text-fg-white underline disabled:opacity-85"><RefreshCw size={14} /> {t('common.retry', { defaultValue: 'Retry' })}</button></div>}
                  <button
                    type="button"
                    onClick={handleReply}
                    disabled={sending || Boolean(error)}
                    className="inline-flex items-center gap-2 rounded-full bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:opacity-85"
                  >
                    <Send size={15} />
                    {sending ? t('common.sending', { defaultValue: 'Sending…' }) : t('support.sendReply', { defaultValue: 'Send reply' })}
                  </button>
                </div>
              )}
            </Section>
          </div>
        </div>
      </div>
    </div>
  );
}

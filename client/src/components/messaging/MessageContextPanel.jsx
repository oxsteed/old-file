import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Bell, Calculator, ChevronLeft, ChevronRight, FileText, Folder, Image, Phone, ShieldCheck } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import useMoneyContext from './useMoneyContext';
import { dispatchThreadPanelAction } from './messengerShellState';
import BookingTimeline from './BookingTimeline';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import { attachmentTypeLabel, formatFileSize } from '../../utils/msgMedia';
import { formatReplyDuration } from '../../utils/msgNotify';
import PayWithCreditModal from '../helperProfile/chat/PayWithCreditModal.jsx';
import './MsgMoney.css';
import './MsgTrust.css';
import './MsgNotify.css';

const TIP_PRESETS_CENTS = [500, 1000, 2000];
const PANEL_FILES_LIMIT = 5;

/** '09:00:00' -> '09:00'; anything else passes through unchanged. */
function formatTimeOfDay(value) {
  const text = String(value || '');
  return /^\d{2}:\d{2}/.test(text) ? text.slice(0, 5) : text;
}

/**
 * Date-only '2026-12-14' (or an ISO timestamp, or a Date instance) ->
 * a short local date. A full "Tue Dec 15 2026 ..." string (what pg DATE
 * columns serialize to without server normalization) is parsed as a
 * fallback, never rendered raw.
 */
function formatPanelDate(value, locale) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return value.toLocaleDateString(locale || 'en', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const text = String(value || '').slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const parsed = new Date(`${text}T00:00:00`);
    if (Number.isNaN(parsed.getTime())) return text;
    return parsed.toLocaleDateString(locale || 'en', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const parsed = new Date(value);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleDateString(locale || 'en', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  return String(value || '');
}

// D-1638: booking status label from existing catalog keys only (no new
// keys, no invented text). bookingStatus covers the request lifecycle;
// the timeline keys cover the derived stages; confirmed reads as accepted.
const BOOKING_STATUS_KEY = {
  pending: 'helperProfile.messenger.bookingStatus.pending',
  accepted: 'helperProfile.messenger.bookingStatus.accepted',
  confirmed: 'helperProfile.messenger.bookingStatus.accepted',
  declined: 'helperProfile.messenger.bookingStatus.declined',
  expired: 'helperProfile.messenger.bookingStatus.expired',
  cancelled: 'helperProfile.messenger.bookingStatus.cancelled',
  accepted_cancelled: 'helperProfile.messenger.bookingStatus.accepted_cancelled',
  counter_proposed: 'helperProfile.messenger.bookingStatus.counter_proposed',
  scheduled: 'msgMoney.timeline.scheduled',
  in_progress: 'msgMoney.timeline.in_progress',
  completed: 'msgMoney.timeline.completed',
};

function bookingStatusLabel(t, status) {
  const key = BOOKING_STATUS_KEY[String(status || '').toLowerCase()];
  return key ? t(key) : String(status || '');
}

// D-1639: quote status label from the existing quoteStatus catalog (the
// same keys QuoteCard renders); approved reads as accepted, anything
// unknown falls back to the stored status text.
function quoteStatusLabel(t, status) {
  const normalized = String(status || '').toLowerCase();
  if (normalized === 'approved') return t('helperProfile.messenger.quoteStatus.accepted');
  const known = ['draft', 'sent', 'accepted', 'declined', 'expired', 'superseded', 'scheduled', 'withdrawn', 'converted'];
  if (known.includes(normalized)) return t(`helperProfile.messenger.quoteStatus.${normalized}`);
  return String(status || '');
}

/**
 * Slice E (item 41): persistent right-hand context panel for the thread.
 * Serves both roles: contact, linked job, booking status and timeline,
 * quote/payment totals, quote history (D-1639), shared files (D-1639),
 * and the provider payout line. Replaces the provider-only contact
 * drawer for signed-in threads.
 */
export default function MessageContextPanel({ conversationId, role = 'customer', onOpenQuoteHistory = null, collapsed = false, onToggleCollapsed = null, providerMode = false, isBusinessConversation = false, isArchived = false }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const { data, loading, error, refresh } = useMoneyContext(conversationId);
  const [tipAmount, setTipAmount] = useState('');
  const [tipBusy, setTipBusy] = useState(false);
  const [tipRequest, setTipRequest] = useState(null);
  const [showTipPay, setShowTipPay] = useState(false);
  // D-1639: compact shared-files section, fetched from the existing
  // attachments endpoint (same shape SharedFilesPanel renders, with size).
  const [files, setFiles] = useState([]);
  const [filesTotal, setFilesTotal] = useState(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesError, setFilesError] = useState(false);

  useEffect(() => {
    if (!conversationId) return undefined;
    let cancelled = false;
    setFilesLoading(true);
    setFilesError(false);
    api.get(`/messages/conversations/${conversationId}/attachments`)
      .then(({ data: payload }) => {
        if (cancelled) return;
        setFiles(Array.isArray(payload?.attachments) ? payload.attachments : []);
        setFilesTotal(Number(payload?.total) || 0);
      })
      .catch(() => {
        if (cancelled) return;
        setFilesError(true);
        setFiles([]);
        setFilesTotal(0);
      })
      .finally(() => { if (!cancelled) setFilesLoading(false); });
    return () => { cancelled = true; };
  }, [conversationId]);

  // D-1636: reply-time line, reusing the same reply-stats endpoint and
  // applicability as the thread header (customer side only; the endpoint
  // is participant-checked and returns a null median when the provider
  // side has no replies, e.g. business conversations, so no line renders).
  const [replyStats, setReplyStats] = useState(null);
  useEffect(() => {
    if (!conversationId || role === 'helper') {
      setReplyStats(null);
      return undefined;
    }
    let cancelled = false;
    api.get(`/messages/notify/conversations/${conversationId}/reply-stats`)
      .then(({ data }) => { if (!cancelled) setReplyStats(data || null); })
      .catch(() => { if (!cancelled) setReplyStats(null); });
    return () => { cancelled = true; };
  }, [conversationId, role]);
  const replyDuration = replyStats?.medianMinutes != null
    ? formatReplyDuration(replyStats.medianMinutes)
    : null;

  if (!conversationId) return null;

  // v2 slice 3 (D-1667): collapsed to a slim rail; the center pane expands
  // into the freed column (the workspace switches its grid). The rail keeps
  // the one action that matters: expand the panel back.
  if (collapsed) {
    return (
      <aside className="msg-money-panel msg-money-panel--collapsed" aria-label={t('msgMoney.panel.title')}>
        <button
          type="button"
          className="msg-money-panel-expand"
          onClick={onToggleCollapsed}
          aria-label={t('cancellationStats.expandDetails')}
          title={t('cancellationStats.expandDetails')}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
      </aside>
    );
  }

  // Provider side for the create actions (D-1669/D-1670): the quote share
  // and booking-request endpoints are provider-gated on the server, and the
  // thread only opens those panels in provider mode, so a customer never
  // sees a button that cannot complete (orderable-only rule). Archived
  // threads are excluded too: the thread's canUseProviderTools needs
  // !isArchived, so the buttons would be dead there. Business threads are
  // excluded as well; their quote/schedule path stays in the thread's
  // provider toolbar, which already handles the business kind.
  const isProviderSide = (role === 'helper' || Boolean(data?.isProvider)) && providerMode && !isBusinessConversation && !isArchived;

  const submitTip = async () => {
    const dollars = Number(tipAmount);
    if (!Number.isFinite(dollars) || dollars < 1 || dollars > 1000) {
      toast.error(t('msgMoney.tip.invalidAmount'));
      return;
    }
    setTipBusy(true);
    try {
      const { data: payload } = await api.post(`/messages/conversations/${conversationId}/tip`, {
        amountCents: Math.round(dollars * 100),
        currency: 'USD',
        idempotencyKey: crypto.randomUUID(),
      });
      if (payload?.paymentRequest) {
        setTipRequest(payload.paymentRequest);
        setShowTipPay(true);
        setTipAmount('');
        refresh();
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || t('msgMoney.tip.failed'));
    } finally {
      setTipBusy(false);
    }
  };

  return (
    <aside className="msg-money-panel" aria-label={t('msgMoney.panel.title')}>
      <header className="msg-money-panel-head">
        <h2>{t('msgMoney.panel.title')}</h2>
        {/* v2 slice 3 (D-1667): collapse chevron by the title, as in the
            picture. It points right, toward the edge the panel collapses
            to; the collapsed rail points back left. */}
        <button
          type="button"
          className="msg-money-panel-collapse"
          onClick={onToggleCollapsed}
          aria-label={t('cancellationStats.collapseDetails')}
          title={t('cancellationStats.collapseDetails')}
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </header>
      {loading ? <p className="msg-money-note">{t('common.loading')}</p> : null}
      {error ? (
        <p className="msg-money-error" role="alert">
          {t('msgMoney.panel.loadFailed')}
          <button type="button" className="msg-money-link" onClick={refresh} data-track-private>{t('messages.retry')}</button>
        </p>
      ) : null}
      {data ? (
        <div className="msg-money-panel-body">
          <section className="msg-money-section" aria-label={t('msgMoney.panel.contact')}>
            <h3>{t('msgMoney.panel.contact')}</h3>
            <p className="msg-money-contact-name">
              {data.contact?.name || t('msgMoney.panel.unknownContact')}
              {/* D-1636: Verified badge from money-context contact.verified
                  (Didit verified + fresh). Same badge class and key as the
                  thread header; the panel previously showed no badge. */}
              {data.contact?.verified ? (
                <span className="msg-trust-verified-badge">{t('msgTrust.verifiedBadge')}</span>
              ) : null}
            </p>
            {data.contact?.businessName ? (
              <p className="msg-money-note">{data.contact.businessName}</p>
            ) : null}
            {replyDuration ? (
              <p className="msg-notify-reply-time">
                {replyDuration.unit === 'minutes' && t('msgNotify.typicallyRepliesMinutes', { count: replyDuration.value })}
                {replyDuration.unit === 'hours' && t('msgNotify.typicallyRepliesHours', { count: replyDuration.value })}
                {replyDuration.unit === 'days' && t('msgNotify.typicallyRepliesDays', { count: replyDuration.value })}
              </p>
            ) : null}
            {/* D-1634: same Call action as the header, same data. Shown
                only when money-context returns an entitled callable phone. */}
            {data.contact?.callablePhone ? (
              <a
                className="msg-money-call"
                href={`tel:${String(data.contact.callablePhone).replace(/[^+\d]/g, '')}`}
                data-track-private
              >
                <Phone size={14} aria-hidden />
                {t('msgMoney.call')}
              </a>
            ) : null}
            {/* v2 slice 3 (D-1668): the picture's Contact links, wired to
                the thread's existing surfaces via panel events (D-1673).
                Safety & Trust, Notifications, and Media open thread panels
                that do not exist for business-workspace threads, so those
                links hide there; Shared files exists for every thread. */}
            <div className="msg-money-contact-links">
              {!isBusinessConversation ? (
                <button
                  type="button"
                  className="msg-money-link"
                  onClick={() => dispatchThreadPanelAction('trust')} data-track-private
                >
                  <ShieldCheck size={14} aria-hidden />
                  {t('msgTrust.panel.title')}
                </button>
              ) : null}
              {!isBusinessConversation ? (
                <button
                  type="button"
                  className="msg-money-link"
                  onClick={() => dispatchThreadPanelAction('notify')} data-track-private
                >
                  <Bell size={14} aria-hidden />
                  {t('msgNotify.conversationNotifications')}
                </button>
              ) : null}
              <button
                type="button"
                className="msg-money-link"
                onClick={() => dispatchThreadPanelAction('files')} data-track-private
              >
                <Folder size={14} aria-hidden />
                {t('msgMedia.sharedFiles.title')}
              </button>
              {!isBusinessConversation ? (
                <button
                  type="button"
                  className="msg-money-link"
                  onClick={() => dispatchThreadPanelAction('gallery')} data-track-private
                >
                  <Image size={14} aria-hidden />
                  {t('msgThread.gallery')}
                </button>
              ) : null}
            </div>
          </section>

          <section className="msg-money-section" aria-label={t('msgMoney.panel.booking')}>
            <h3>{t('msgMoney.panel.booking')}</h3>
            {data.job ? (
              <p>
                <Link to={`/jobs/${data.job.id}`} className="msg-money-link">{data.job.title}</Link>
              </p>
            ) : (
              <p className="msg-money-note">{t('msgMoney.panel.noJob')}</p>
            )}
            {/* v2 slice 3 (D-1669): the picture's "+ Create booking or link
                job" in the no-job state. Only the create half exists: it
                opens the thread's inbox schedule picker, which creates a
                durable booking request through the existing provider-gated
                endpoint. There is no link-an-existing-job flow anywhere, so
                no "link job" button is rendered; a customer sees no button
                at all, since the endpoint refuses non-providers. */}
            {!data.job && isProviderSide ? (
              <button
                type="button"
                className="msg-money-link"
                onClick={() => dispatchThreadPanelAction('schedule')} data-track-private
              >
                {'+ '}{t('msgMoney.panel.createBooking')}
              </button>
            ) : null}
            {data.booking ? (
              <>
                <p className="msg-money-note">{data.booking.serviceName}</p>
                {/* D-1638: When / Status / Where, all from real payload
                    data (date/start/end/status/serviceLocation). The When
                    row is omitted when the booking carries no date or time. */}
                <dl className="msg-money-booking">
                  {data.booking.date || data.booking.start || data.booking.end ? (
                    <div>
                      <dt>{t('msgMoney.panel.bookingWhen')}</dt>
                      <dd>
                        {data.booking.date ? formatPanelDate(data.booking.date, locale) : ''}
                        {data.booking.date && (data.booking.start || data.booking.end) ? ' · ' : ''}
                        {data.booking.start ? formatTimeOfDay(data.booking.start) : ''}
                        {data.booking.start && data.booking.end ? '–' : ''}
                        {data.booking.end ? formatTimeOfDay(data.booking.end) : ''}
                      </dd>
                    </div>
                  ) : null}
                  {data.booking.status ? (
                    <div>
                      <dt>{t('msgMoney.panel.bookingStatus')}</dt>
                      <dd>{bookingStatusLabel(t, data.booking.status)}</dd>
                    </div>
                  ) : null}
                  {data.booking.serviceLocation ? (
                    <div>
                      <dt>{t('msgMoney.panel.bookingWhere')}</dt>
                      <dd>{data.booking.serviceLocation}</dd>
                    </div>
                  ) : null}
                </dl>
              </>
            ) : null}
            <BookingTimeline stage={data.bookingStage?.stage} compact />
            {!data.bookingStage?.stage ? (
              <p className="msg-money-note">{t('msgMoney.panel.noBookingYet')}</p>
            ) : null}
          </section>

          <section className="msg-money-section" aria-label={t('msgMoney.panel.totals')}>
            <h3>{t('msgMoney.panel.totals')}</h3>
            <dl className="msg-money-totals">
              <div>
                <dt>{t('msgMoney.panel.quoted')}</dt>
                <dd>{formatCents(data.totals?.quotedCents || 0, locale)}</dd>
              </div>
              <div>
                <dt>{t('msgMoney.panel.accepted')}</dt>
                <dd>{formatCents(data.totals?.acceptedCents || 0, locale)}</dd>
              </div>
              <div>
                <dt>{t('msgMoney.panel.paid')}</dt>
                <dd>{formatCents(data.totals?.paidCents || 0, locale)}</dd>
              </div>
              <div>
                <dt>{t('msgMoney.panel.open')}</dt>
                <dd>{formatCents(data.totals?.openCents || 0, locale)}</dd>
              </div>
            </dl>
            {data.unpaidPaymentRequest ? (
              <p className="msg-money-note">
                {t('msgMoney.panel.unpaid', {
                  amount: formatCents(data.unpaidPaymentRequest.amountCents, locale),
                })}
              </p>
            ) : null}
            {/* v2 slice 3 (D-1670): the picture's "+ Create Quote" under the
                totals. It opens the existing QuoteSharePanel in the thread
                (provider-gated on the server); customers never see it. */}
            {isProviderSide ? (
              <button
                type="button"
                className="msg-money-create-quote"
                onClick={() => dispatchThreadPanelAction('quote')} data-track-private
              >
                {'+ '}{t('businessQuotes.form.createQuote')}
              </button>
            ) : null}
          </section>

          {/* v2 slice 3 (D-1668/D-1671): the picture's share link row. POP
              and the finance calculator open the thread's existing panels
              for either side; Agreement is provider-gated on the server, so
              its link is provider-only. Client Intake has no signed-in
              share surface (ClientIntakeSharePanel takes a guestSessionId
              and is used only by the guest panel), so no link is rendered
              for it instead of a dead one. */}
          <div className="msg-money-links">
            {!isBusinessConversation && !isArchived ? (
              <button
                type="button"
                className="msg-money-link"
                onClick={() => dispatchThreadPanelAction('pop')} data-track-private
              >
                <FileText size={14} aria-hidden />
                {t('messages.popShare.button')}
              </button>
            ) : null}
            {isProviderSide ? (
              <button
                type="button"
                className="msg-money-link"
                onClick={() => dispatchThreadPanelAction('agreement')} data-track-private
              >
                <FileText size={14} aria-hidden />
                {t('messages.agreementShare.button')}
              </button>
            ) : null}
            <button
              type="button"
              className="msg-money-link"
              onClick={() => dispatchThreadPanelAction('advisor')} data-track-private
            >
              <Calculator size={14} aria-hidden />
              {t('messages.shell.aiAdvisorAria')}
            </button>
          </div>

          {/* D-1639: quote history list, rendered from the money-context
              quotes array (status, total, valid date, version). The link
              opens the existing quote-history view in the workspace. */}
          <section className="msg-money-section" aria-label={t('msgMoney.panel.quoteHistory')}>
            <h3>{t('msgMoney.panel.quoteHistory')}</h3>
            {data.quotes?.length ? (
              <>
                <ul className="msg-money-quote-list">
                  {data.quotes.map((quote) => (
                    <li key={`${quote.kind}:${quote.id}`} className="msg-money-quote-row">
                      <span className="msg-money-quote-main">
                        {quoteStatusLabel(t, quote.status)}
                        {` · v${quote.version}`}
                      </span>
                      <span className="msg-money-quote-total">{formatCents(quote.totalCents || 0, locale)}</span>
                      {quote.validUntil ? (
                        <span className="msg-money-quote-valid">
                          {t('msgMoney.panel.quoteValidUntil', { date: formatPanelDate(quote.validUntil, locale) })}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {onOpenQuoteHistory ? (
                  <button type="button" className="msg-money-link" onClick={onOpenQuoteHistory} data-track-private>
                    {t('msgMoney.panel.viewQuoteHistory')}
                  </button>
                ) : null}
              </>
            ) : (
              <p className="msg-money-note">{t('messages.quoteHistory.empty')}</p>
            )}
          </section>

          {role === 'helper' || data.isProvider ? (
            <section className="msg-money-section" aria-label={t('msgMoney.panel.payout')}>
              <h3>{t('msgMoney.panel.payout')}</h3>
              {data.payouts?.length ? data.payouts.map((payout) => (
                <p key={payout.id} className="msg-money-note">
                  {t(`msgMoney.payout.${payout.payoutStatus}`, {
                    amount: formatCents(payout.shareCents, locale),
                  })}
                </p>
              )) : (
                <p className="msg-money-note">{t('msgMoney.payout.none')}</p>
              )}
            </section>
          ) : null}

          {/* D-1639: compact shared-files section (first 5 files with
              sizes and download links, plus the total count). Not a second
              files manager: search, filters, and download-all stay in
              SharedFilesPanel. */}
          <section className="msg-money-section" aria-label={t('msgMedia.sharedFiles.title')}>
            <h3>{t('msgMedia.sharedFiles.title')}</h3>
            {filesLoading ? (
              <p className="msg-money-note">{t('msgMedia.sharedFiles.loading')}</p>
            ) : filesError ? (
              <p className="msg-money-note">{t('msgMedia.sharedFiles.loadFailed')}</p>
            ) : files.length === 0 ? (
              <p className="msg-money-note">{t('msgMedia.sharedFiles.empty')}</p>
            ) : (
              <>
                <ul className="msg-money-files-list">
                  {files.slice(0, PANEL_FILES_LIMIT).map((file, position) => (
                    <li
                      key={`${file.messageId || 'msg'}-${file.index ?? position}-${file.filename || file.url}`}
                      className="msg-money-files-row"
                    >
                      <a
                        href={file.url}
                        download={file.filename || undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="msg-money-link msg-money-files-name"
                        data-track-private
                      >
                        {file.filename || t('msgMedia.sharedFiles.unnamed')}
                      </a>
                      <span className="msg-money-files-meta">
                        {attachmentTypeLabel(file)}
                        {file.size ? ` · ${formatFileSize(file.size)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="msg-money-note">{t('msgMedia.sharedFiles.count', { count: filesTotal })}</p>
              </>
            )}
          </section>

          {data.tipEligible ? (
            <section className="msg-money-section" aria-label={t('msgMoney.tip.title')}>
              <h3>{t('msgMoney.tip.title')}</h3>
              <p className="msg-money-note">{t('msgMoney.tip.hint')}</p>
              <div className="msg-money-tip-presets" role="group" aria-label={t('msgMoney.tip.title')}>
                {TIP_PRESETS_CENTS.map((cents) => (
                  <button
                    key={cents}
                    type="button"
                    className="msg-money-btn"
                    onClick={() => setTipAmount(String(cents / 100))} data-track-private
                  >
                    {formatCents(cents, locale)}
                  </button>
                ))}
              </div>
              <div className="msg-money-tip-row">
                <label className="msg-money-field">
                  <span>{t('msgMoney.tip.amountLabel')}</span>
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    step="1"
                    inputMode="decimal"
                    value={tipAmount}
                    onChange={(event) => setTipAmount(event.target.value)}
                    placeholder="10"
                  />
                </label>
                <button
                  type="button"
                  className="msg-money-btn msg-money-btn--primary"
                  disabled={tipBusy || !tipAmount}
                  onClick={submitTip} data-track-private
                >
                  {t('msgMoney.tip.add')}
                </button>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      <PayWithCreditModal
        open={showTipPay && Boolean(tipRequest)}
        onClose={() => { setShowTipPay(false); setTipRequest(null); }}
        conversationId={conversationId}
        amountCents={tipRequest?.amount_cents || 0}
        currency={tipRequest?.currency || 'USD'}
        paymentRequestId={tipRequest?.id || null}
        memo={tipRequest?.memo || null}
        isAuthenticated
        onPaid={() => { setShowTipPay(false); setTipRequest(null); refresh(); }}
      />
    </aside>
  );
}

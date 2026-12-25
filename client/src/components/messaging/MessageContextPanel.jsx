import { InboxContact, InboxJobDetails } from './InboxJobDetails';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Bell, Calculator, ChevronDown, ChevronLeft, ChevronRight, FileText, Folder, Image, Phone, ShieldCheck } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import useMoneyContext from './useMoneyContext';
import { dispatchThreadPanelAction, resolveStageContext } from './messengerShellState';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import { attachmentTypeLabel, formatFileSize } from '../../utils/msgMedia';
import { formatReplyDuration } from '../../utils/msgNotify';
import PayWithCreditModal from '../helperProfile/chat/PayWithCreditModal.jsx';
import { useCapabilities } from '../../hooks/useCapabilities';
import './MsgMoney.css';
import './MsgTrust.css';
import './MsgNotify.css';
import SectionLoadError from '../SectionLoadError';
import JobChecklistCard from './JobChecklistCard';

const TIP_PRESETS_CENTS = [500, 1000, 2000];
const PANEL_FILES_LIMIT = 5;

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
export default function MessageContextPanel({ conversationId, sharedMoney = null, role = 'customer', onOpenQuoteHistory = null, collapsed = false, onToggleCollapsed = null, providerMode = false, isBusinessConversation = false, isArchived = false, exceptionCount = 0, showInboxSummary = false, checklistJobId = null, onJobAction }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const localMoney = useMoneyContext(sharedMoney ? null : conversationId);
  const { data, loading, error, refresh } = sharedMoney ?? localMoney;
  const { isAvailable: capabilityAvailable } = useCapabilities();
  const aiAvailable = capabilityAvailable('aiSupport');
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
  const [filesRetry, setFilesRetry] = useState(0);
  const [replyStatsError, setReplyStatsError] = useState(false);
  const [replyRetry, setReplyRetry] = useState(0);
  // Mobile refactor v2: details sections are collapsed, single-open.
  const [openDetailSection, setOpenDetailSection] = useState(showInboxSummary ? null : 'contact');
  const panelBody = useRef(null);
  const openSection = (section) => {
    setOpenDetailSection(section);
    requestAnimationFrame(() => panelBody.current?.querySelector(`[data-section="${section}"]`)?.focus());
  };
  const sectionClass = (id) => `msg-money-section${openDetailSection === id ? '' : ' is-closed'}`;
  const sectionHead = (id, label) => (
    <h3>
      <button
        type="button"
        className="msg-money-section-toggle"
        data-section={id}
        aria-expanded={openDetailSection === id}
        onClick={() => setOpenDetailSection(openDetailSection === id ? null : id)}
        data-track-private
      >
        <span>{label}</span>
        <ChevronDown size={15} aria-hidden className={openDetailSection === id ? 'is-open' : ''} />
      </button>
    </h3>
  );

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
        // D-3142: stale files stay under the named warning.
        setFilesError(true);
      })
      .finally(() => { if (!cancelled) setFilesLoading(false); });
    return () => { cancelled = true; };
  }, [conversationId, filesRetry]);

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
      .then(({ data }) => { if (!cancelled) { setReplyStats(data || null); setReplyStatsError(false); } })
      .catch(() => { if (!cancelled) setReplyStatsError(true); });
    return () => { cancelled = true; };
  }, [conversationId, role, replyRetry]);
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
          aria-label={exceptionCount > 0
            ? t('msgShell.detailsExceptions', { count: exceptionCount })
            : t('cancellationStats.expandDetails')}
          title={t('cancellationStats.expandDetails')} data-track-private
        >
          <ChevronLeft size={16} aria-hidden />
          {exceptionCount > 0 ? (
            <span className="msg-details-exception-badge" aria-hidden>{exceptionCount}</span>
          ) : null}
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
      toast.error(t('msgMoney.tip.failed'));
    } finally {
      setTipBusy(false);
    }
  };

  return (
    <aside className="msg-money-panel" aria-label={t('msgMoney.panel.title')}>
      <header className="msg-money-panel-head">
        <h2>{t(showInboxSummary && data?.isCustomer && data.job ? 'msgShell.inbox.details' : 'msgMoney.panel.title')}</h2>
        {/* v2 slice 3 (D-1667): collapse chevron by the title, as in the
            picture. It points right, toward the edge the panel collapses
            to; the collapsed rail points back left. */}
        <button
          type="button"
          className="msg-money-panel-collapse"
          onClick={onToggleCollapsed}
          aria-label={t('cancellationStats.collapseDetails')}
          title={t('cancellationStats.collapseDetails')} data-track-private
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
        <div className="msg-money-panel-body" ref={panelBody}>
          {showInboxSummary && <>
            <InboxContact key={data.contact?.userId} contact={data.contact} isCustomer={data.isCustomer} />
            {data.job && <InboxJobDetails data={data} archived={isArchived} openSection={openSection} onJobAction={onJobAction} />}
            {(checklistJobId || data.job?.id) && (
              <JobChecklistCard conversationId={conversationId} jobId={checklistJobId || data.job.id} compact />
            )}
          </>}
          {(() => {
            const stageContext = resolveStageContext(data, { isProviderSide });
            if (showInboxSummary && data.job && !stageContext.primary) return null;
            return (
              <section className="msg-stage-context" aria-label={t('msgShell.stageContext')}>
                <span className="msg-stage-label">{t(`msgShell.stage.${stageContext.stage}`)}</span>
                {stageContext.primary ? (
                  <button type="button" className="msg-stage-primary"
                    onClick={() => (stageContext.primary.id === 'quoteHistory' ? onOpenQuoteHistory?.() : dispatchThreadPanelAction(stageContext.primary.id))} data-track-private>
                    {t(stageContext.primary.labelKey)}
                  </button>
                ) : null}
              </section>
            );
          })()}
          <section className={sectionClass('contact')} aria-label={t('msgMoney.panel.contact')}>
            {sectionHead('contact', t('msgMoney.panel.contact'))}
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
            {replyStatsError ? <SectionLoadError compact onRetry={() => setReplyRetry((n) => n + 1)} /> : null}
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



          {/* Additional booking details are shown for the helper or business. */}
          {!data.job || (data.booking?.serviceLocation && (role === 'helper' || isBusinessConversation)) ? (
            <section className={sectionClass('booking')} aria-label={t('msgMoney.panel.booking')}>
              {sectionHead('booking', t('msgMoney.panel.booking'))}
              {!data.job ? (
                <p className="msg-money-note">{t('msgMoney.panel.noJob')}</p>
              ) : null}
              {!data.job && isProviderSide ? (
                <button
                  type="button"
                  className="msg-money-link"
                  onClick={() => dispatchThreadPanelAction('schedule')} data-track-private
                >
                  {'+ '}{t('msgMoney.panel.createBooking')}
                </button>
              ) : null}
              {data.booking?.serviceLocation && (role === 'helper' || isBusinessConversation) ? (
                <dl className="msg-money-booking">
                  <div>
                    <dt>{t('msgMoney.panel.bookingWhere')}</dt>
                    <dd>{data.booking.serviceLocation}</dd>
                  </div>
                </dl>
              ) : null}
            </section>
          ) : null}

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
                {t('messages.popShare.title')}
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
            {aiAvailable ? (
              <button
                type="button"
                className="msg-money-link"
                onClick={() => dispatchThreadPanelAction('advisor')} data-track-private
              >
                <Calculator size={14} aria-hidden />
                {t('messages.shell.aiAdvisorAria')}
              </button>
            ) : null}
          </div>

          {/* D-1639: quote history list, rendered from the money-context
              quotes array (status, total, valid date, version). The link
              opens the existing quote-history view in the workspace. */}
          <section className={sectionClass('quoteHistory')} aria-label={t('msgMoney.panel.quoteHistory')}>
            {sectionHead('quoteHistory', t('msgMoney.panel.quoteHistory'))}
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
            {/* v2 slice 4 (D-1676): "+ Create Quote" moves here from the
                removed Totals section (D-1670's provider gate is unchanged).
                The panel keeps the provider create action without the
                $0.00 totals rows; per-quote totals stay in the list above. */}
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

          {role === 'helper' || data.isProvider ? (
            <section className={sectionClass('payout')} aria-label={t('msgMoney.panel.payout')}>
              {sectionHead('payout', t('msgMoney.panel.payout'))}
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
          <section className={sectionClass('files')} aria-label={t('msgMedia.sharedFiles.title')}>
            {sectionHead('files', t('msgMedia.sharedFiles.title'))}
            {filesError ? <SectionLoadError compact onRetry={() => setFilesRetry((n) => n + 1)} /> : null}
            {filesLoading && !files.length ? (
              <p className="msg-money-note">{t('msgMedia.sharedFiles.loading')}</p>
            ) : files.length === 0 && !filesError ? (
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
            <section className={sectionClass('tip')} aria-label={t('msgMoney.tip.title')}>
              {sectionHead('tip', t('msgMoney.tip.title'))}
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
          <section className={sectionClass('support')} aria-label={t('msgShell.support')}>
            {sectionHead('support', t('msgShell.support'))}
            <button
              type="button"
              className="msg-money-link"
              onClick={() => window.dispatchEvent(new CustomEvent('oxs:msg-open-help'))}
              data-track-private
            >
              {t('msgShell.help')}
            </button>
          </section>
        </div>
      ) : null}

      {!data && checklistJobId && <JobChecklistCard conversationId={conversationId} jobId={checklistJobId} compact />}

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

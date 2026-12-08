import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Phone } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import useMoneyContext from './useMoneyContext';
import BookingTimeline from './BookingTimeline';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import { formatReplyDuration } from '../../utils/msgNotify';
import PayWithCreditModal from '../helperProfile/chat/PayWithCreditModal.jsx';
import './MsgMoney.css';
import './MsgTrust.css';
import './MsgNotify.css';

const TIP_PRESETS_CENTS = [500, 1000, 2000];

/**
 * Slice E (item 41): persistent right-hand context panel for the thread.
 * Serves both roles: contact, linked job, booking status and timeline,
 * quote/payment totals, and the provider payout line. Replaces the
 * provider-only contact drawer for signed-in threads.
 */
export default function MessageContextPanel({ conversationId, role = 'customer' }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const { data, loading, error, refresh } = useMoneyContext(conversationId);
  const [tipAmount, setTipAmount] = useState('');
  const [tipBusy, setTipBusy] = useState(false);
  const [tipRequest, setTipRequest] = useState(null);
  const [showTipPay, setShowTipPay] = useState(false);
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
            {data.booking ? (
              <p className="msg-money-note">
                {data.booking.serviceName}
                {data.booking.date ? ` · ${data.booking.date}` : ''}
              </p>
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

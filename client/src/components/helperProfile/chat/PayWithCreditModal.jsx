import ChatActionDialog from '../../messaging/ChatActionDialog';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Wallet, X } from 'lucide-react';
import api from '../../../api/axios';
import {
  CREDIT_PAY_METHOD,
  canPayWithOxsteedCredit,
  formatCreditBalanceHint,
  makeCreditPayIdempotencyKey,
  validateCreditPayAmount,
} from './messengerCreditPay.js';
import './MessengerDock.css';

/**
 * Confirm modal: pay amount with OxSteed Credit from live chat.
 */
export default function PayWithCreditModal({
  open = false,
  onClose,
  conversationId,
  amountCents,
  currency = 'USD',
  quoteKind = null,
  quoteId = null,
  paymentRequestId = null,
  payeeBusinessId = null,
  payeeHelperId = null,
  memo = null,
  isAuthenticated = false,
  onRequestSignIn,
  onPaid,
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const [hint, setHint] = useState(null);
  const [loadingHint, setLoadingHint] = useState(false);
  const pending = useRef(null);
  const submitting = useRef(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open || !isAuthenticated || !conversationId) return undefined;
    let cancelled = false;
    setHint(null);
    setLoadingHint(true);
    api
      .get('/chat/payments/credit-hint', {
        params: {
          conversationId,
          businessId: payeeBusinessId || undefined,
          // Group 13, item 667 (D-365): the hint also returns the remainder
          // (order total minus Credit applied) for this amount.
          amountCents: Number.isSafeInteger(amountCents) && amountCents > 0 ? amountCents : undefined,
        },
      })
      .then(({ data }) => {
        if (!cancelled) setHint(data);
      })
      .catch(() => {
        if (!cancelled) setHint(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingHint(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isAuthenticated, conversationId, payeeBusinessId, amountCents, retry]);

  if (!open) return null;

  const gate = canPayWithOxsteedCredit({ isAuthenticated });
  const amountCheck = validateCreditPayAmount(amountCents);
  const balanceLabel = formatCreditBalanceHint(
    hint?.balanceCents,
    locale,
    hint?.currency || currency,
  );

  const pay = async () => {
    if (!gate.ok) {
      onRequestSignIn?.();
      return;
    }
    if (!amountCheck.ok) {
      setError(t('helperProfile.messenger.creditPayInvalidAmount'));
      return;
    }
    if (submitting.current || loadingHint || hint?.canPay !== true || hint?.partnerEligible !== true) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const payload = {
        conversationId,
        amountCents: amountCheck.amountCents,
        currency,
        quoteKind: quoteKind || undefined,
        quoteId: quoteId || undefined,
        paymentRequestId: paymentRequestId || undefined,
        payeeBusinessId: payeeBusinessId || undefined,
        payeeHelperId: payeeHelperId || undefined,
        memo: memo || undefined,
      };
      // An interrupted response may follow a committed debit. The same
      // confirmation must reuse its key until a receipt is authoritative.
      const signature = JSON.stringify(payload);
      if (pending.current?.signature !== signature) {
        pending.current = { signature, key: makeCreditPayIdempotencyKey(payload) };
      }
      const { data } = await api.post('/chat/payments/oxsteed-credit', {
        ...payload, idempotencyKey: pending.current.key,
      });
      if (!data?.creditTransactionId || !data?.pop?.id) throw new Error();
      onPaid?.(data);
      onClose?.();
    } catch (err) {
      const code = err?.response?.data?.code;
      const msg = err?.response?.data?.error;
      if (code === 'auth_required_for_credit' || code === 'auth_required') {
        onRequestSignIn?.();
        setError(t('helperProfile.messenger.creditPaySignIn'));
      } else if (code === 'credit_provider_not_eligible') {
        setError(msg || t('helperProfile.messenger.creditPayProviderIneligible'));
      } else {
        setError(msg || t('helperProfile.messenger.creditPayFailed'));
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <ChatActionDialog busy={busy} onClose={onClose} className="messenger-share-panel" aria-label={t('helperProfile.messenger.creditPayTitle')}>
      <div className="messenger-share-panel-head">
        <Wallet size={16} aria-hidden />
        <strong>{t('helperProfile.messenger.creditPayTitle')}</strong>
        <button
          type="button"
          className="messenger-share-close"
          onClick={onClose} disabled={busy}
          aria-label={t('common.close')} data-track-private
        >
          <X size={16} />
        </button>
      </div>
      <div className="messenger-share-panel-body">
        <p className="artifact-amount">
          {formatCreditBalanceHint(amountCents, locale, currency) || `$${((amountCents || 0) / 100).toFixed(2)}`}
        </p>
        {loadingHint ? (
          <p className="artifact-meta">
            <Loader2 className="spin" size={14} /> {t('helperProfile.messenger.creditPayLoadingBalance')}
          </p>
        ) : balanceLabel ? (
          <p className="artifact-meta">
            {t('helperProfile.messenger.creditPayBalanceHint', { balance: balanceLabel })}
          </p>
        ) : null}
        {/* Group 13, item 667 (D-365/D-366): remainder before confirming —
            order total minus Credit applied, with what it means. */}
        {Number.isSafeInteger(hint?.remainderCents) && Number.isSafeInteger(hint?.creditAppliedCents) ? (
          <p className="artifact-meta">
            {hint.remainderCents === 0
              ? t('helperProfile.messenger.creditPayRemainderCovered')
              : t('helperProfile.messenger.creditPayRemainder', {
                  credit: formatCreditBalanceHint(hint.creditAppliedCents, locale, hint.currency || currency),
                  total: formatCreditBalanceHint(amountCents, locale, currency),
                  remainder: formatCreditBalanceHint(hint.remainderCents, locale, hint.currency || currency),
                })}
          </p>
        ) : null}
        {Number.isSafeInteger(hint?.remainderCents) && hint.remainderCents > 0 ? (
          <p className="artifact-meta">{t('helperProfile.messenger.creditPayRemainderShortfall')}</p>
        ) : null}
        {hint && hint.partnerEligible === false ? (
          <p className="artifact-error" role="alert">
            {hint.partnerError || t('helperProfile.messenger.creditPayProviderIneligible')}
          </p>
        ) : null}
        {gate.ok && !loadingHint && !hint?.canPay && !hint?.partnerError && (
          <p role="alert">{t('helperProfile.messenger.creditPayFailed')}
            <button type="button" onClick={() => setRetry(n => n + 1)} data-track-private>{t('common.retry')}</button>
          </p>
        )}
        {!gate.ok ? (
          <p className="artifact-meta">{t('helperProfile.messenger.creditPaySignIn')}</p>
        ) : null}
        {error ? (
          <p className="artifact-error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="messenger-share-panel-foot artifact-card-actions">
          {!gate.ok ? (
            <button type="button" className="artifact-btn primary" onClick={() => onRequestSignIn?.()} data-track-private>
              {t('helperProfile.messenger.creditPaySignInCta')}
            </button>
          ) : (
            <button
              type="button"
              className="artifact-btn primary"
              disabled={busy || loadingHint || !hint?.canPay || !hint?.partnerEligible || !amountCheck.ok}
              onClick={pay} data-track-private
            >
              {busy ? <Loader2 className="spin" size={14} /> : <Wallet size={14} />}{' '}
              {t('helperProfile.messenger.creditPayConfirm', { method: CREDIT_PAY_METHOD })}
            </button>
          )}
          <button type="button" className="artifact-btn" onClick={onClose} disabled={busy} data-track-private>
            {t('common.cancel')}
          </button>
      </div>
    </ChatActionDialog>
  );
}

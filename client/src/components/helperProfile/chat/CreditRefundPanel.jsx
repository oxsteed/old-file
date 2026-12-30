import ChatActionDialog from '../../messaging/ChatActionDialog';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../../api/axios';

function makeIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `refund-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function CreditRefundPanel({
  open,
  onClose,
  conversationId,
  paymentRequestId = null,
  popId = null,
  creditTxnId = null,
  maxAmountCents = null,
  currency = 'USD',
  onRefunded,
}) {
  const { t } = useTranslation();
  const maxDollars = maxAmountCents != null ? (Number(maxAmountCents) / 100).toFixed(2) : '';
  const [amount, setAmount] = useState(maxDollars);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const [error, setError] = useState('');
  const pending = useRef(null);
  const submitting = useRef(false);
  const amountInput = useRef(null);
  const reasonInput = useRef(null);

  if (!open) return null;
  const invalid = (ref, message) => {
    setError(message);
    ref.current?.focus();
    ref.current?.scrollIntoView({ block: 'nearest' });
  };

  const submit = async (event) => {
    event.preventDefault();
    if (submitting.current) return;
    const amountCents = Math.round(Number(amount) * 100);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      return invalid(amountInput, t('messages.creditRefund.amountRequired'));
    }
    if (maxAmountCents != null && amountCents > Number(maxAmountCents)) {
      return invalid(amountInput, t('messages.creditRefund.amountTooHigh'));
    }
    if (!reason.trim()) return invalid(reasonInput, t('messages.creditRefund.reasonRequired'));
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const id = paymentRequestId || 'by-pop';
      const payload = { conversationId, paymentRequestId, popId, creditTxnId, amountCents, reason: reason.trim() };
      const signature = JSON.stringify(payload);
      if (signature !== pending.current?.signature) pending.current = { signature, key: makeIdempotencyKey() };
      const { data } = await api.post(`/chat/payments/${id}/refund`, {
        ...payload, idempotencyKey: pending.current.key,
      });
      const receipt = data?.refund;
      if (!receipt?.id || !receipt.refundTxnId || receipt.status !== 'posted'
          || String(receipt.conversationId) !== String(conversationId)
          || (popId && String(receipt.popId) !== String(popId))
          || (paymentRequestId && String(receipt.paymentRequestId) !== String(paymentRequestId))
          || receipt.amountCents !== amountCents || receipt.currency !== currency) throw new Error();
      pending.current = null;
      toast.success(t('messages.creditRefund.success'));
      onRefunded?.();
      onClose?.();
    } catch (err) {
      const code = err?.response?.data?.code;
      const msg =
        code === 'already_refunded'
          ? t('messages.creditRefund.alreadyRefunded')
          : err?.response?.data?.error || t('messages.creditRefund.failed');
      setError(msg);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <ChatActionDialog onClose={onClose} busy={busy} className="messenger-share-panel credit-refund-panel" aria-label={t('messages.creditRefund.title')}>
      <header>
        <h3>{t('messages.creditRefund.title')}</h3>
        <button type="button" disabled={busy} onClick={onClose} data-track-private>{t('common.close')}</button>
      </header>
      <form onSubmit={submit} data-track-private>
        <label>
          {t('messages.creditRefund.amount')} ({currency})
          <input
            ref={amountInput} type="number"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={busy}
          />
        </label>
        <label>
          {t('messages.creditRefund.reason')}
          <textarea
            ref={reasonInput} value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            disabled={busy}
            required
          />
        </label>
        {error && <p className="artifact-error" role="alert">{error}</p>}
        <div className="messenger-share-actions">
          <button type="button" onClick={onClose} disabled={busy} data-track-private>{t('common.cancel')}</button>
          <button type="submit" disabled={busy} data-track-private>
            {busy ? t('common.saving') : t('messages.creditRefund.submit')}
          </button>
        </div>
      </form>
    </ChatActionDialog>
  );
}

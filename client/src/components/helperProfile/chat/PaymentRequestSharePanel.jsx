import ChatActionDialog from '../../messaging/ChatActionDialog';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Send, Wallet, X } from 'lucide-react';
import api from '../../../api/axios';
import { createMessageRequestId } from '../../../lib/messageRequestId';
import './MessengerDock.css';

export default function PaymentRequestSharePanel({
  open = false,
  onClose,
  conversationId = null,
  guestSessionId = null,
  businessId = null,
  quoteKind = null,
  quoteId = null,
  defaultAmount = '',
  onShared,
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(defaultAmount || '');
  const [memo, setMemo] = useState('');
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState(null);
  const amountInput = useRef(null);
  const submitting = useRef(false);
  const pendingRequestIdRef = useRef(null);

  useEffect(() => {
    if (!open) pendingRequestIdRef.current = null;
  }, [open]);

  if (!open) return null;

  const share = async () => {
    if (submitting.current) return;
    const amountCents = Math.round(Number(amount) * 100);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(amountCents) || amountCents <= 0) {
      setError(t('messages.paymentRequestShare.amountRequired'));
      amountInput.current?.focus();
      amountInput.current?.scrollIntoView({ block: 'nearest' });
      return;
    }
    submitting.current = true;
    setSharing(true);
    setError(null);
    try {
      const payload = {
        conversationId: conversationId || undefined,
        guestSessionId: guestSessionId || undefined,
        businessId: businessId || undefined,
        amountCents,
        currency: 'USD',
        memo: memo || undefined,
        quoteKind: quoteKind || undefined,
        quoteId: quoteId || undefined,
      };
      const signature = JSON.stringify(payload);
      if (signature !== pendingRequestIdRef.current?.signature) {
        pendingRequestIdRef.current = { signature, id: createMessageRequestId() };
      }
      const { data } = await api.post('/chat/payments/request', {
        ...payload, idempotencyKey: pendingRequestIdRef.current.id,
      });
      if (!data?.paymentRequest?.id || !data.message?.id) throw new Error();
      pendingRequestIdRef.current = null;
      onShared?.(data);
      onClose?.();
    } catch (err) {
      const code = err?.response?.data?.code;
      setError(
        code === 'quote_thread_mismatch'
          ? t('messages.paymentRequestShare.quoteMismatch')
          : err?.response?.data?.error || t('messages.paymentRequestShare.failed'),
      );
    } finally {
      submitting.current = false;
      setSharing(false);
    }
  };

  return (
    <ChatActionDialog onClose={onClose} busy={sharing}
      className="messenger-share-panel"
      aria-label={t('messages.paymentRequestShare.title')}
    >
      <div className="messenger-share-panel-head">
        <Wallet size={16} aria-hidden />
        <strong>{t('messages.paymentRequestShare.title')}</strong>
        <button
          type="button"
          className="messenger-share-close"
          onClick={onClose} disabled={sharing}
          aria-label={t('common.close')} data-track-private
        >
          <X size={16} />
        </button>
      </div>
      <div className="messenger-share-panel-body">
        <label>
          {t('messages.paymentRequestShare.amount')}
          <input disabled={sharing}
            ref={amountInput} type="number"
            min="0"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          {t('messages.paymentRequestShare.memo')}
          <input disabled={sharing}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder={t('messages.paymentRequestShare.memoPh')}
            maxLength={500}
          />
        </label>
        {error ? <p className="artifact-error" role="alert">{error}</p> : null}
      </div>
      <div className="messenger-share-panel-foot">
        <button type="button" className="artifact-btn primary" disabled={sharing} onClick={share} data-track-private>
          {sharing ? <Loader2 className="spin" size={14} /> : <Send size={14} />}{' '}
          {t('messages.paymentRequestShare.send')}
        </button>
      </div>
    </ChatActionDialog>
  );
}

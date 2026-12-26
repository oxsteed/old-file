import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../api/axios';
import { uploadAppAsset } from '../api/uploads';
import i18next from 'i18next';
import { moneyMinor } from '../lib/moneyExact';
import AccessibleModal from './AccessibleModal';

// Minor units in the currency's own precision (JPY 0 decimals, KWD 3), so a
// non-USD consulting amount (D-1450) reads correctly.
function currencyLabel(amountCents, currencyCode = 'USD') {
  const value = Number(amountCents || 0);
  return moneyMinor(Number.isSafeInteger(value) ? value : 0, String(currencyCode || 'USD').toUpperCase(), i18next.language || 'en');
}

const PROVIDERS = [
  { value: 'cash', key: 'cash', fallback: 'Cash' },
  { value: 'bank_transfer', key: 'bankTransfer', fallback: 'Bank transfer' },
  { value: 'mobile_money', key: 'mobileMoney', fallback: 'Mobile money' },
  { value: 'payment_link', key: 'paymentLink', fallback: 'Payment link' },
  { value: 'other', key: 'other', fallback: 'Other' },
];

// Provider values retired in favor of brand-neutral options. Historical
// records keep their stored values and still render via the old locale keys.
const RETIRED_PROVIDERS = new Set(['cash_app', 'venmo', 'zelle']);

function normalizeProvider(value) {
  if (RETIRED_PROVIDERS.has(value)) return 'cash';
  return PROVIDERS.some((p) => p.value === value) ? value : 'cash';
}

export function providerLabel(value, t) {
  const opt = PROVIDERS.find((p) => p.value === value);
  if (opt) return t(`payment.providers.${opt.key}`, opt.fallback);
  // Retired brand-specific values: render through the legacy locale keys.
  const legacy = { cash_app: 'cashApp', venmo: 'venmo', zelle: 'zelle' }[value];
  if (legacy) return t(`payment.providers.${legacy}`, value);
  return t('payment.providers.other', 'Other');
}

export default function DirectPaymentRecordModal({
  isOpen,
  title,
  subtitle,
  sourceType,
  sourceId,
  sourceLabel,
  amountCents,
  currencyCode = 'USD',
  payerId = null,
  payeeId = null,
  businessId = null,
  promoCode = null,
  promoDiscountCents = null,
  checkoutBody = null,
  checkoutCart = false,
  requireProof = false,
  formatRecordError,
  defaultProvider = 'cash',
  onClose,
  onSuccess,
}) {
  const { t } = useTranslation();
  const [provider, setProvider] = useState(() => normalizeProvider(defaultProvider));
  const [confirmationCode, setConfirmationCode] = useState('');
  const [proofLink, setProofLink] = useState('');
  const [proofAttachment, setProofAttachment] = useState(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const idempotencyRef = useRef(null);
  const [error, setError] = useState('');

  const displayAmount = useMemo(() => currencyLabel(amountCents, currencyCode), [amountCents, currencyCode]);

  useEffect(() => {
    if (!isOpen) return;
    setProvider(normalizeProvider(defaultProvider));
    setConfirmationCode('');
    setProofLink('');
    setProofAttachment(null);
    setNote('');
    setError('');
    setLoading(false);
    setUploadingProof(false);
    // One idempotency key per open: a retry of this record replays
    // instead of reserving the promo (or recording the proof) twice.
    idempotencyRef.current = window.crypto?.randomUUID
      ? window.crypto.randomUUID()
      : `manual-proof-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }, [isOpen, defaultProvider, sourceId, sourceType]);

  if (!isOpen) return null;

  const handleProofUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setError('');
    setUploadingProof(true);
    try {
      const uploaded = await uploadAppAsset(file, 'main-payment-proof');
      const attachment = {
        url: uploaded.url,
        key: uploaded.key || null,
        name: file.name,
        type: uploaded.content_type || file.type || null,
        sizeBytes: uploaded.size_bytes || file.size || null,
      };
      setProofAttachment(attachment);
      if (!proofLink.trim()) {
        setProofLink(uploaded.url);
      }
      toast.success(t('payment.proofUploaded', 'Proof attachment uploaded.'));
    } catch (err) {
      const message = err?.response?.data?.error?.message
        || err?.response?.data?.error
        || err?.response?.data?.message
        || t('payment.proofUploadFailed', 'Unable to upload proof attachment.');
      setError(message);
      toast.error(message);
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading || uploadingProof) return;
    if (requireProof && !confirmationCode.trim() && !proofLink.trim() && !proofAttachment) {
      setError(t('checkout.manualProofRequired'));
      return;
    }
    setError('');
    setLoading(true);
    try {
      const { data } = await api.post('/main-app/payment-requests', {
        sourceType,
        sourceId,
        amountCents,
        currencyCode,
        payerId,
        payeeId,
        businessId,
        description: sourceLabel || title || t('payment.directRecordKicker', 'Direct payment record'),
        settlementMode: 'manual_direct',
        externalProvider: provider,
        idempotencyKey: idempotencyRef.current,
        ...(checkoutCart ? { checkoutCart: true, ...(checkoutBody || {}) } : {}),
        ...(promoCode ? { promoCode, ...(checkoutBody || {}) } : {}),
        metadata: {
          confirmationCode: confirmationCode.trim() || null,
          proofLink: proofLink.trim() || proofAttachment?.url || null,
          proofAttachment: proofAttachment || null,
          note: note.trim() || null,
          sourceLabel: sourceLabel || title || null,
          directPayment: true,
        },
      });

      toast.success(t('payment.directRecordSaved', 'Payment record saved.'));
      onSuccess?.(data);
      onClose?.();
    } catch (err) {
      const message = formatRecordError?.(err)
        || err?.response?.data?.error?.message
        || (typeof err?.response?.data?.error === 'string' ? err.response.data.error : '')
        || (typeof err?.response?.data?.message === 'string' ? err.response.data.message : '')
        || t('payment.directRecordFailed', 'Unable to save payment record.');
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AccessibleModal isOpen={isOpen} onClose={onClose} labelledBy="direct-payment-title"
      closeDisabled={loading || uploadingProof}>
      <form onSubmit={handleSubmit} style={{ display: 'contents' }} data-track-private>
      <div className="ox-modal-scroll">
        <div style={{ marginBottom: '1rem', paddingInlineEnd: '3rem' }}>
          <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 800, letterSpacing: '0.08em', color: 'var(--color-primary)' }}>
            {t('payment.directRecordKicker', 'Direct payment record')}
          </p>
          <h2 id="direct-payment-title" style={{ margin: '0.35rem 0 0', fontSize: '1.5rem', color: 'var(--color-text)' }}>
            {title || t('payment.recordDirectTitle', 'Record a direct payment')}
          </h2>
          {subtitle && (
            <p style={{ margin: '0.5rem 0 0', color: 'var(--color-text-muted)', lineHeight: 1.5 }}>
              {subtitle}
            </p>
          )}
        </div>

        <div style={{ padding: '0.9rem 1rem', borderRadius: 14, background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.18)', marginBottom: '1rem' }}>
          <div style={{ fontWeight: 700, color: 'var(--color-text)' }}>
            {sourceLabel || t('payment.selectedRecord', 'Selected record')}
          </div>
          <div style={{ marginTop: 4, color: 'var(--color-text-muted)', fontSize: '0.92rem' }}>
            {t('payment.amountStatus', 'Amount:')} <strong style={{ color: 'var(--color-text)' }}>{displayAmount}</strong> · {t('payment.directRecordDescription', 'This creates a record in the app so both sides can keep proof and follow up later.')}
          </div>
          {checkoutCart && (
            <div style={{ marginTop: 6, color: 'var(--color-text-muted)', fontSize: '0.92rem' }} role="note">
              {t('checkout.manualNotGuaranteed')}
            </div>
          )}
          {promoCode && (
            <div style={{ marginTop: 6, color: 'var(--color-text-muted)', fontSize: '0.92rem' }} role="status">
              {t('payment.promoManualHeld', {
                code: promoCode,
                amount: currencyLabel(promoDiscountCents || 0, currencyCode),
              })}
            </div>
          )}
        </div>

          <div style={{ display: 'grid', gap: '1rem' }}>
          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--color-text)' }}>{t('payment.methodUsed', 'Payment method used')}</span>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              style={{ padding: '0.85rem 0.9rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)' }}
            >
              {PROVIDERS.map((opt) => (
                <option key={opt.value} value={opt.value}>{t(`payment.providers.${opt.key}`, opt.fallback)}</option>
              ))}
            </select>
          </label>

          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--color-text)' }}>{t('payment.confirmationReference', 'Confirmation number or reference')}</span>
            <input
              value={confirmationCode}
              onChange={(e) => setConfirmationCode(e.target.value)}
              placeholder={t('payment.directConfirmationPlaceholder', 'Last 4, confirmation code, receipt number, or message ID')}
              style={{ padding: '0.85rem 0.9rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)' }}
            />
          </label>

          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--color-text)' }}>{t('payment.proofLinkLabel', 'Proof link or attachment URL')}</span>
            <input
              value={proofLink}
              onChange={(e) => setProofLink(e.target.value)}
              placeholder={t('payment.proofLinkPlaceholder', 'Link to screenshot, PDF, receipt image, or shared file')}
              style={{ padding: '0.85rem 0.9rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)' }}
            />
          </label>

          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--color-text)' }}>{t('payment.proofUploadLabel', 'Upload proof attachment')}</span>
            <input
              type="file"
              accept="image/*,application/pdf"
              onChange={handleProofUpload}
              disabled={uploadingProof}
              style={{ padding: '0.85rem 0.9rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)' }}
            />
            <div style={{ fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
              {uploadingProof
                ? t('payment.uploadingProof', 'Uploading proof attachment…')
                : proofAttachment
                  ? t('payment.attachedFile', 'Attached: {{name}}', { name: proofAttachment.name })
                  : t('payment.directProofUploadHint', 'Attach a receipt image, PDF, or screenshot so the proof is stored in the app history.')}
            </div>
            {proofAttachment && (
              <button
                type="button"
                onClick={() => setProofAttachment(null)}
                style={{ width: 'fit-content', padding: '0.45rem 0.7rem', borderRadius: 999, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontSize: '0.82rem', fontWeight: 700 }} data-track-private
              >
                {t('payment.removeAttachment', 'Remove attachment')}
              </button>
            )}
          </label>

          <label style={{ display: 'grid', gap: 6 }}>
            <span style={{ fontSize: '0.88rem', fontWeight: 700, color: 'var(--color-text)' }}>{t('payment.notesForOtherParty', 'Notes for the other party')}</span>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={4}
              placeholder={t('payment.directNotePlaceholder', 'Add context, payment timing, or anything the other party should confirm.')}
              style={{ padding: '0.85rem 0.9rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)', resize: 'vertical' }}
            />
          </label>

          {error && (
            <div style={{ padding: '0.75rem 0.9rem', borderRadius: 10, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.25)', color: 'var(--color-error, #b42318)' }}>
              {error}
            </div>
          )}

          </div>
      </div>
      <div className="ox-modal-footer">
            <button type="button" onClick={onClose} disabled={loading} style={{ padding: '0.8rem 1rem', borderRadius: 10, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', fontWeight: 700 }} data-track-private>
              {t('common.cancel')}
            </button>
            <button type="submit" disabled={loading || uploadingProof} style={{ padding: '0.8rem 1rem', borderRadius: 10, border: 'none', background: 'var(--color-primary)', color: '#fff', fontWeight: 800 }} data-track-private>
              {loading ? t('payment.saving', 'Saving…') : t('payment.saveRecord', 'Save payment record')}
            </button>
      </div>
      </form>
    </AccessibleModal>
  );
}

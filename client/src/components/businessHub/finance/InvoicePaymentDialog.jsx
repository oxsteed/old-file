import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getInvoice, markInvoicePaid, submitInvoicePaymentProof } from '../../../api/businesses';
import useWorkspaceResource from '../../../hooks/useWorkspaceResource';
import { invoiceActions } from '../../../utils/businessHubFinanceAccess';
import { formatHubMajor } from '../../../utils/businessHubMoney';
import BusinessWorkspaceDialog, { WorkspaceDialogLoading } from '../BusinessWorkspaceDialog';
import SectionLoadError from '../../SectionLoadError';
import { hubMajor } from './financePresentation';

// The existing writer stores numeric(12,2). Never round an input into a
// different payment, or display more precision than the currency supports.
function hundredths(value, invoice) {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(String(value));
  if (!match || formatHubMajor(value, invoice.currency_code, 'en', invoice.currencyMinorUnits) == null) return null;
  return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
}

function nativeMinor(value, invoice) {
  const h = hundredths(value, invoice);
  if (h == null || !Number.isInteger(invoice.currencyMinorUnits) ||
      invoice.currencyMinorUnits < 0 || invoice.currencyMinorUnits > 3) return null;
  const minor = h * (10 ** invoice.currencyMinorUnits) / 100;
  return Number.isSafeInteger(minor) ? minor : null;
}
function storedMinor(value) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{1,13}$/.test(String(value))) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}
function scoped(invoice, businessId, invoiceId) {
  return invoice && String(invoice.id) === String(invoiceId) && String(invoice.business_id) === String(businessId);
}

export default function InvoicePaymentDialog({ businessId, invoiceId, userId, onClose, onComplete }) {
  const { t } = useTranslation();
  const [reference, setReference] = useState('');
  const [attachment, setAttachment] = useState('');
  const [amount, setAmount] = useState(null);
  const [error, setError] = useState('');
  const [reloadRequired, setReloadRequired] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const read = useCallback(async () => {
    const invoice = await getInvoice(businessId, invoiceId);
    if (!scoped(invoice, businessId, invoiceId) || !userId) throw new Error('Unavailable invoice');
    if (['cancelled', 'paid'].includes(invoice.status)) return { invoice, mode: 'closed' };
    if (!invoiceActions(invoice, true).pay || typeof invoice.payment_review_version !== 'string' ||
        !invoice.payment_review_version || !Number.isInteger(invoice.currencyMinorUnits)) {
      throw new Error('Unavailable invoice review');
    }
    const total = hundredths(invoice.total, invoice);
    const paid = hundredths(invoice.amount_paid, invoice);
    if (total == null || paid == null || total <= paid) throw new Error('Unavailable invoice balance');
    const submitted = invoice.payment_proof_submitted_by;
    const hasProof = Boolean(invoice.payment_proof_reference?.trim());
    if (hasProof !== Boolean(submitted) || (!hasProof && invoice.payment_proof_attachment)) {
      throw new Error('Incomplete payment proof');
    }
    const totalMinor = nativeMinor(invoice.total, invoice);
    const paidMinor = nativeMinor(invoice.amount_paid, invoice);
    if (totalMinor == null || paidMinor == null) throw new Error('Unavailable invoice currency');
    const boundMinor = storedMinor(invoice.payment_proof_amount_minor);
    const boundMajor = boundMinor == null ? null :
      (boundMinor / (10 ** invoice.currencyMinorUnits)).toFixed(Math.min(2, invoice.currencyMinorUnits));
    const bound = typeof invoice.payment_proof_binding_id === 'string' && !!invoice.payment_proof_binding_id && boundMinor != null && boundMinor > 0 && boundMinor <= totalMinor - paidMinor &&
      nativeMinor(boundMajor, invoice) === boundMinor &&
      storedMinor(invoice.payment_proof_previous_paid_minor) === paidMinor &&
      storedMinor(invoice.payment_proof_total_minor) === totalMinor &&
      invoice.payment_proof_currency_code === invoice.currency_code &&
      invoice.payment_proof_currency_minor_units === invoice.currencyMinorUnits;
    // An old/unbound proof cannot be confirmed. A finance member must submit
    // fresh evidence and its exact amount. The server independently checks
    // historical rows and will not manufacture an opening balance.
    const pending = hasProof && bound && invoice.payment_proof_submitted_at &&
      !invoice.mark_paid_confirmed_by && !invoice.mark_paid_confirmed_at;
    const mode = !pending ? 'submit' : String(submitted) === String(userId) ? 'waiting' : 'confirm';
    return { invoice, mode, total, paid, totalMinor, paidMinor, boundMinor, boundMajor,
      remaining: ((total - paid) / 100).toFixed(Math.min(2, invoice.currencyMinorUnits)) };
  }, [businessId, invoiceId, userId]);
  const review = useWorkspaceResource({ scopeKey: JSON.stringify([businessId, invoiceId, userId]), enabled: true, read });
  const title = t('businessHub.paymentReview');
  if (review.status === 'loading') return <WorkspaceDialogLoading onClose={onClose} />;
  if (reloadRequired) return (
    <BusinessWorkspaceDialog title={title} onClose={onClose}>
      <p role="alert">{t('businessHub.paymentReviewRefresh')}</p>
      <div className="bh-modal-actions">
        <button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('common.close')}</button>
        <button type="button" className="bh-btn primary" data-track-private onClick={() => {
          setReference(''); setAttachment(''); setAmount(null); setError(''); setReloadRequired(false);
          review.reload();
        }}>{t('common.retry')}</button>
      </div>
    </BusinessWorkspaceDialog>
  );
  if (!review.data) return (
    <BusinessWorkspaceDialog title={title} onClose={onClose}>
      <SectionLoadError onRetry={review.reload} />
      <div className="bh-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('businessHub.btnCancel')}</button></div>
    </BusinessWorkspaceDialog>
  );

  const { invoice, mode, total, paid, totalMinor, paidMinor, boundMinor, boundMajor, remaining } = review.data;
  if (mode === 'closed') return (
    <BusinessWorkspaceDialog title={title} onClose={onClose}>
      <p role="status">{invoice.invoice_number} · {invoice.status === 'paid' ? t('businessHub.invoiceStatusPaid') : t('businessHub.statusCancelled')}</p>
      <div className="bh-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('common.close')}</button></div>
    </BusinessWorkspaceDialog>
  );
  const money = value => hubMajor(value, invoice.currency_code, t, invoice.currencyMinorUnits);
  const received = mode === 'submit' ? (amount ?? remaining).replace(',', '.') : boundMajor;
  const dirty = mode === 'submit' && Boolean(reference || attachment || received !== remaining);

  async function save() {
    if (sending.current || mode === 'waiting') return;
    const version = { expectedPaymentVersion: invoice.payment_review_version };
    const units = nativeMinor(received, invoice);
    if (mode === 'submit' && !reference.trim()) return setError(t('businessHub.invoicePaymentProofRequired'));
    if (units == null || units <= 0 || units > totalMinor - paidMinor || (mode === 'confirm' && units !== boundMinor)) {
      return setError(t('businessHub.paymentInvalidAmount', { remaining: money(remaining) }));
    }
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      if (mode === 'submit') {
        const result = await submitInvoicePaymentProof(businessId, invoiceId, {
          ...version, amount: received, paymentProofReference: reference.trim(), paymentProofAttachment: attachment.trim() || undefined,
        });
        if (!scoped(result?.invoice, businessId, invoiceId) || result.pendingApproval !== true ||
            String(result.invoice.payment_proof_submitted_by) !== String(userId) ||
            result.invoice.payment_proof_reference !== reference.trim() || !result.invoice.payment_proof_binding_id ||
            storedMinor(result.invoice.payment_proof_amount_minor) !== units ||
            storedMinor(result.invoice.payment_proof_previous_paid_minor) !== paidMinor ||
            storedMinor(result.invoice.payment_proof_total_minor) !== totalMinor ||
            result.invoice.payment_proof_currency_code !== invoice.currency_code ||
            result.invoice.payment_proof_currency_minor_units !== invoice.currencyMinorUnits) throw new Error('Unverified proof submission');
        if (mounted.current) onComplete(t('businessHub.paymentProofSubmitted'));
      } else {
        const result = await markInvoicePaid(businessId, invoiceId, { ...version, amount: received });
        if (!scoped(result, businessId, invoiceId) || !['partial', 'paid'].includes(result.status) ||
            result.currency_code !== invoice.currency_code || String(result.mark_paid_confirmed_by) !== String(userId) ||
            nativeMinor(result.amount_paid, invoice) !== paidMinor + units ||
            result.status !== (paidMinor + units === totalMinor ? 'paid' : 'partial')) {
          throw new Error('Unverified confirmation');
        }
        if (mounted.current) onComplete(t(result.status === 'paid' ? 'businessHub.toastInvoicePaid' : 'businessHub.paymentPartial'));
      }
    } catch {
      // A lost response can mean the write committed. Force a fresh review.
      if (mounted.current) setReloadRequired(true);
    } finally {
      sending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <BusinessWorkspaceDialog title={title} onClose={onClose} dirty={dirty} busy={busy}>
      <p className="mb-2">{t('businessHub.invoiceTotalLabel', { num: invoice.invoice_number, total: money(invoice.total) })}</p>
      <p className="mb-4">{t('businessHub.paymentBalance', { paid: money(invoice.amount_paid), remaining: money(remaining) })}</p>
      {mode === 'submit' ? <>
        <p className="text-sm mb-3">{t('businessHub.invoiceMarkPaidMakerCheckerNote')}</p>
        <div className="bh-field">
          <label htmlFor="bh-invoice-amount">{t('businessHub.paymentReceived', { currency: invoice.currency_code })}</label>
          <input type="text" inputMode="decimal" id="bh-invoice-amount" data-track-private autoComplete="off"
            value={amount ?? remaining} onChange={event => setAmount(event.target.value)} required />
        </div>
        <div className="bh-field">
          <label htmlFor="bh-invoice-proof">{t('businessHub.fieldPaymentProofReference')}</label>
          <input id="bh-invoice-proof" data-track-private autoComplete="off" maxLength={200} required
            value={reference} onChange={event => setReference(event.target.value)} placeholder={t('businessHub.placeholderPaymentProof')} />
        </div>
        <div className="bh-field">
          <label htmlFor="bh-invoice-attachment">{t('businessHub.fieldPaymentProofAttachment')}</label>
          <input id="bh-invoice-attachment" data-track-private autoComplete="off" maxLength={2000}
            value={attachment} onChange={event => setAttachment(event.target.value)} placeholder={t('businessHub.placeholderPaymentProofAttachment')} />
        </div>
      </> : <>
        <div data-track-private style={{ overflowWrap: 'anywhere' }} className="mb-3">
          <strong>{t('businessHub.paymentProofLabel')}</strong>
          <p dir="auto">{invoice.payment_proof_reference}</p>
          {invoice.payment_proof_attachment && <p dir="auto">{invoice.payment_proof_attachment}</p>}
        </div>
        <div className="bh-field">
          <label htmlFor="bh-invoice-amount">{t('businessHub.paymentReceived', { currency: invoice.currency_code })}</label>
          <input type="text" id="bh-invoice-amount" data-track-private autoComplete="off"
            value={boundMajor || ''} readOnly />
        </div>
        {mode === 'waiting' && <p role="status">{t('businessHub.invoiceMarkPaidSecondApprover')}</p>}
      </>}
      {error && <p role="alert" className="bh-invpay-error">{error}</p>}
      <div className="bh-modal-actions">
        <button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('common.close')}</button>
        {mode !== 'waiting' && <button type="button" className="bh-btn primary" data-track-private onClick={save} disabled={busy}>
          {busy ? t('businessHub.btnSaving') : mode === 'submit' ? t('businessHub.paymentSubmit') : t('businessHub.paymentConfirm')}
        </button>}
      </div>
    </BusinessWorkspaceDialog>
  );
}

import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getInvoicePayments, linkInvoicePayment, unlinkInvoicePayment } from '../../../api/businesses';
import useWorkspaceResource from '../../../hooks/useWorkspaceResource';
import SectionLoadError from '../../SectionLoadError';
import { invoiceActions } from '../../../utils/businessHubFinanceAccess';
import { validFinancialRows, hubMajor, fmtDate } from './financePresentation';

// ── Matched payments for one invoice (706, D-423) ─────────────────────────
// Manual links only, never auto-matching: the owner names an existing
// payment record (a Stripe intent, a Credit transaction, or a manual
// bank/cheque reference) and the server verifies the link. Linking never
// changes amount_paid, status, or paid_at — POST .../pay stays the only
// writer of those.
const INVOICE_PAYMENT_TYPES = ['stripe_payment_intent', 'credit_transaction', 'manual_reference'];

export default function InvoiceMatchedPayments({ businessId, invoice, canWrite, scopeKey }) {
  const { t } = useTranslation();
  const [paymentType, setPaymentType] = useState('manual_reference');
  const [paymentReference, setPaymentReference] = useState('');
  const [amount, setAmount] = useState('');
  const [linkError, setLinkError] = useState('');
  const [linking, setLinking] = useState(false);
  const [notice, setNotice] = useState('');

  const read = useCallback(async () => {
    const result = await getInvoicePayments(businessId, invoice.id);
    if (!result?.invoice || String(result.invoice.id) !== String(invoice.id) || !validFinancialRows(result.payments)) throw new Error('Invalid invoice matching response');
    return result;
  }, [businessId, invoice.id]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, invoice.id]), enabled: true, read });
  const data = resource.data;
  const actions = invoiceActions(data?.invoice, canWrite && resource.status === 'ready');
  const canLink = actions.link && data?.matchingAmountsAvailable === true;
  const canUnlink = actions.unlink;
  const operation = useRef(false);

  const handleLink = async (event) => {
    event.preventDefault();
    if (!canLink || operation.current) return;
    setLinkError('');
    setNotice('');
    const parsed = parseFloat(amount);
    if (!paymentReference.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      setLinkError(t('businessHub.invoiceLinkPaymentInvalid'));
      return;
    }
    operation.current = true; setLinking(true);
    try {
      await linkInvoicePayment(businessId, invoice.id, {
        paymentType,
        paymentReference: paymentReference.trim(),
        amount: parsed,
      });
      setPaymentReference('');
      setAmount('');
      setNotice(t('businessHub.invoiceLinkPaymentSuccess'));
      await resource.reload();
    } catch (e) {
      setLinkError(e?.response?.data?.error || t('businessHub.invoiceLinkPaymentFailed'));
    } finally {
      operation.current = false; setLinking(false);
    }
  };

  const paymentTypeLabel = (type) => {
    if (type === 'stripe_payment_intent') return t('businessHub.invoiceLinkPaymentTypeStripe');
    if (type === 'credit_transaction') return t('businessHub.invoiceLinkPaymentTypeCredit');
    return t('businessHub.invoiceLinkPaymentTypeManual');
  };

  // G14-A4 (D-853): a wrong link is reversible — unlink deletes only
  // the link row (never amount_paid/status/paid_at) and is audit-logged
  // server-side. Same confirm pattern as the invoice delete on this page.
  const handleUnlink = async (payment) => {
    if (!canUnlink || operation.current) return;
    if (!window.confirm(t('businessHub.confirmUnlinkPayment', { num: invoice.invoice_number }))) return;
    setLinkError('');
    setNotice('');
    operation.current = true; setLinking(true);
    try {
      await unlinkInvoicePayment(businessId, invoice.id, payment.id);
      setNotice(t('businessHub.invoiceUnlinkPaymentSuccess'));
      await resource.reload();
    } catch (e) {
      setLinkError(e?.response?.data?.error || t('businessHub.invoiceUnlinkPaymentFailed'));
    } finally { operation.current = false; setLinking(false); }
  };

  return (
    <div className="bh-invpay-panel">
      <h3 className="bh-invpay-title">{t('businessHub.invoiceMatchedPaymentsTitle', { num: invoice.invoice_number })}</h3>
      {resource.status === 'loading' ? <p role="status">{t('businessHub.invoiceMatchedPaymentsLoading')}</p> : resource.status !== 'ready' ? <SectionLoadError compact onRetry={resource.reload} /> : data && (
        <>
          <p className="bh-invpay-totals">
            {t('businessHub.invoiceLinkedTotal', { amount: hubMajor(data.linkedTotal, data.invoice?.currencyCode, t, data.invoice?.currencyMinorUnits) })}
            {' · '}
            {t('businessHub.invoicePaidTotal', { amount: hubMajor(data.invoice?.amountPaid, data.invoice?.currencyCode, t, data.invoice?.currencyMinorUnits) })}
            {' · '}
            {t('businessHub.invoiceRemaining', { amount: hubMajor(data.remaining, data.invoice?.currencyCode, t, data.invoice?.currencyMinorUnits) })}
            {' · '}
            {data.matchingAmountsAvailable === false || typeof data.fullyMatched !== 'boolean' ? t('businessHub.financialAmountUnavailable') : data.fullyMatched ? t('businessHub.invoiceFullyMatched') : t('businessHub.invoiceNotFullyMatched')}
          </p>
          {(data.payments || []).length === 0 ? (
            <p className="bh-invpay-empty">{t('businessHub.invoiceNoLinkedPayments')}</p>
          ) : (
            <div className="bh-table-wrap"><table className="bh-table">
              <thead>
                <tr>
                  <th>{t('businessHub.invoiceLinkPaymentType')}</th>
                  <th>{t('businessHub.invoiceLinkPaymentReference')}</th>
                  <th className="num">{t('businessHub.colTotal')}</th>
                  <th>{t('businessHub.colDue')}</th>
                  {canUnlink && <th>{t('businessHub.colActions')}</th>}
                </tr>
              </thead>
              <tbody>
                {data.payments.map((payment) => (
                  <tr key={payment.id}>
                    <td>{paymentTypeLabel(payment.paymentType)}</td>
                    <td className="bh-invpay-ref">{payment.paymentReference}</td>
                    <td className="num">{hubMajor(payment.amount, payment.currencyCode, t, payment.currencyMinorUnits)}</td>
                    <td className="bh-invpay-date">{fmtDate(payment.createdAt)}</td>
                    {canUnlink && (
                      <td>
                        <button type="button" className="bh-btn danger sm" onClick={() => handleUnlink(payment)} disabled={linking} data-track="ui.83b215c0c9.118" data-track-private>
                          {t('businessHub.invoiceUnlinkPayment')}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}
      {canLink && (
        <form onSubmit={handleLink} className="bh-invpay-form" data-track="ui.83b215c0c9.113" data-track-private>
          <div className="bh-field bh-invpay-type-field">
            <label htmlFor="bh-link-payment-type">{t('businessHub.invoiceLinkPaymentType')}</label>
            <select id="bh-link-payment-type" value={paymentType} onChange={(event) => setPaymentType(event.target.value)} disabled={linking}>
              {INVOICE_PAYMENT_TYPES.map((type) => (
                <option key={type} value={type}>{paymentTypeLabel(type)}</option>
              ))}
            </select>
          </div>
          <div className="bh-field bh-invpay-ref-field">
            <label htmlFor="bh-link-payment-reference">{t('businessHub.invoiceLinkPaymentReference')}</label>
            <input id="bh-link-payment-reference" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} disabled={linking} maxLength={255} />
          </div>
          <div className="bh-field bh-invpay-amount-field">
            <label htmlFor="bh-link-payment-amount">{t('businessHub.invoiceLinkPaymentAmount')}</label>
            <input id="bh-link-payment-amount" type="number" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={linking} min="0.01" step="0.01" />
          </div>
          <button type="submit" className="bh-btn primary sm" disabled={linking} data-track="ui.83b215c0c9.114" data-track-private>{t('businessHub.invoiceLinkPaymentSubmit')}</button>
        </form>
      )}
      {linkError && <p role="alert" className="bh-invpay-error">{linkError}</p>}
      {notice && <p role="status" className="bh-invpay-notice">{notice}</p>}
    </div>
  );
}

// ── Invoices tab ──────────────────────────────────────────────────────────────

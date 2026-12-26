import { createContext, useContext, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import axios from '../../api/axios';
import toast from 'react-hot-toast';
import i18next from 'i18next';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import { reportMinor, reportCount, statusTone } from '../lib/creditPaymentAdminView';
import { adminLocale } from '../lib/formatters';
import { getCreditMinorUnits } from '../../lib/creditCurrency';
import { exactAdminInteger } from '../lib/creditAdminAmounts';
import PaymentAdminDialog from '../lib/PaymentAdminDialog';
import '../../styles/CreditAdminExperience.css';
import '../../styles/CreditAdminPaymentPages.css';
import AdminErrorState from '../lib/AdminErrorState';
import './ConsultingPayments.css';

// The manual invoice accepts the established tier enum even when no package
// rows are returned. Never substitute historical catalog prices.
const FALLBACK_PACKAGE_TIERS = ['initial', 'foundation', 'implementation', 'transformation'].map(tier => ({ tier }));

const NS = 'adminConsultingPayments';
const ConsultingMutationContext = createContext(null);
const useMutationLock = () => useContext(ConsultingMutationContext);

// Review P3-1070: reconcile an off-platform payment against an invoice.
const MARK_PAID_METHODS = ['bank_transfer', 'check', 'cash', 'card_terminal', 'other'];
// G10-7 (D-768): a mark-paid needs two distinct admins to approve it
// first. The approval count rides on the invoice row (listInvoices selects
// ci.*); the approve button records this admin's approval, and the mark-paid
// form only opens once both approvals are recorded. The payment reference
// is required: the server refuses a mark-paid without one.
function MarkInvoicePaid({ invoice, onDone }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  if (!['sent', 'overdue'].includes(invoice.status)) return null;
  const approvals = (invoice.mark_paid_first_approver ? 1 : 0) + (invoice.mark_paid_second_approver ? 1 : 0);
  const approve = async () => {
    if (!acquire()) return;
    setApproving(true);
    try {
      const { data: result } = await axios.post(`/consulting/admin/invoices/${invoice.id}/approve-mark-paid`, {});
      if (String(result?.invoiceId) !== String(invoice.id) || ![1, 2].includes(Number(result?.approvals))) throw new Error(t(`${NS}.markPaidApprovalFailed`));
      toast.success(t(`${NS}.markPaidApproved`));
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidApprovalFailed`));
    } finally {
      release();
      setApproving(false);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!reference.trim() || !acquire()) return;
    setSaving(true);
    try {
      const { data: result } = await axios.patch(`/consulting/admin/invoices/${invoice.id}/mark-paid`, { method, reference: reference.trim() });
      if (String(result?.id) !== String(invoice.id) || result?.status !== 'paid') throw new Error(t(`${NS}.markPaidFailed`));
      toast.success(t(`${NS}.markPaidDone`));
      setOpen(false);
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidFailed`));
    } finally {
      release();
      setSaving(false);
    }
  };
  return (
    <>
      <span className={`consulting-mark-paid-approvals${approvals === 2 ? ' is-complete' : ''}`}>
        {t(`${NS}.markPaidApprovals`, { count: approvals })}
      </span>
      {approvals < 2 ? (
        <button type="button" onClick={approve} disabled={busy || approving} className="consulting-approve-mark-paid">
          {t(`${NS}.approveMarkPaid`)}
        </button>
      ) : !open ? (
        <button type="button" disabled={busy} onClick={() => setOpen(true)} className="consulting-mark-paid-button">
          {t(`${NS}.markPaid`)}
        </button>
      ) : (
        <form onSubmit={submit} className="consulting-mark-paid-form">
          <label className="consulting-mark-paid-label">
            {t(`${NS}.markPaidMethod`)}{' '}
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {MARK_PAID_METHODS.map((m) => <option key={m} value={m}>{t(`${NS}.method_${m}`)}</option>)}
            </select>
          </label>
          <input aria-label={t(`${NS}.markPaidReference`)} placeholder={t(`${NS}.markPaidReference`)} value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} required className="consulting-mark-paid-input" />
          <button type="submit" disabled={busy || saving} className="consulting-mark-paid-small">{t(`${NS}.markPaidConfirm`)}</button>
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="consulting-mark-paid-small">{t(`${NS}.cancel`)}</button>
        </form>
      )}
    </>
  );
}

// B-1: a draft invoice (an approved additional fee whose engagement
// was not scheduled yet, or a legacy draft) is sent from here; the
// server links it to the scheduled row and restores the fee currency,
// or refuses until the engagement is scheduled.
function SendDraftInvoice({ invoice, onDone }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [saving, setSaving] = useState(false);
  if (invoice.status !== 'draft') return null;
  const send = async () => {
    if (!acquire()) return;
    setSaving(true);
    try {
      const { data: result } = await axios.post(`/consulting/admin/invoices/${invoice.id}/send`, {});
      if (String(result?.id) !== String(invoice.id) || result?.status !== 'sent') throw new Error(t(`${NS}.sendInvoiceFailed`));
      toast.success(t(`${NS}.sendInvoiceDone`));
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.sendInvoiceFailed`));
    } finally {
      release();
      setSaving(false);
    }
  };
  return (
    <>
      {invoice.fee_session_id && !invoice.fee_session_scheduled && (
        <span className="consulting-mark-paid-approvals">{t(`${NS}.feeInvoiceAwaitingSchedule`)}</span>
      )}
      <button type="button" onClick={send} disabled={busy || saving} className="consulting-approve-mark-paid">
        {t(`${NS}.sendInvoice`)}
      </button>
    </>
  );
}

const SESSION_PAYOUT_STATUS_I18N = { pending: 'statusPending', paid: 'statusPaid', void: 'statusVoid' };

// G10-1 manual settlement leg (D-1449): a session payout is settled only
// by two distinct admins approving a mark-paid with a reference — the
// same maker-checker flow as MarkInvoicePaid, against the
// /session-payouts endpoints. Nothing moves automatically.
function MarkSessionPayoutPaid({ payout, onDone }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  if (payout.status !== 'pending' || payout.refund_review_required_at) return null;
  const approvals = payout.approvals ?? ((payout.mark_paid_first_approver ? 1 : 0) + (payout.mark_paid_second_approver ? 1 : 0));
  const approve = async () => {
    if (!acquire()) return;
    setApproving(true);
    try {
      const { data: result } = await axios.post(`/consulting/admin/session-payouts/${payout.id}/approve-mark-paid`, {});
      if (String(result?.payoutId) !== String(payout.id) || ![1, 2].includes(Number(result?.approvals))) throw new Error(t(`${NS}.markPaidApprovalFailed`));
      toast.success(t(`${NS}.markPaidApproved`));
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidApprovalFailed`));
    } finally {
      release();
      setApproving(false);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!reference.trim() || !acquire()) return;
    setSaving(true);
    try {
      const { data: result } = await axios.patch(`/consulting/admin/session-payouts/${payout.id}/mark-paid`, { method, reference: reference.trim() });
      if (String(result?.id) !== String(payout.id) || result?.status !== 'paid') throw new Error(t(`${NS}.markPaidFailed`));
      toast.success(t(`${NS}.markPaidDone`));
      setOpen(false);
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidFailed`));
    } finally {
      release();
      setSaving(false);
    }
  };
  return (
    <>
      <span className={`consulting-mark-paid-approvals${approvals === 2 ? ' is-complete' : ''}`}>
        {t(`${NS}.markPaidApprovals`, { count: approvals })}
      </span>
      {approvals < 2 ? (
        <button type="button" onClick={approve} disabled={busy || approving} className="consulting-approve-mark-paid">
          {t(`${NS}.approveMarkPaid`)}
        </button>
      ) : !open ? (
        <button type="button" disabled={busy} onClick={() => setOpen(true)} className="consulting-mark-paid-button">
          {t(`${NS}.markPaid`)}
        </button>
      ) : (
        <form onSubmit={submit} className="consulting-mark-paid-form">
          <label className="consulting-mark-paid-label">
            {t(`${NS}.markPaidMethod`)}{' '}
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {MARK_PAID_METHODS.map((m) => <option key={m} value={m}>{t(`${NS}.method_${m}`)}</option>)}
            </select>
          </label>
          <input aria-label={t(`${NS}.markPaidReference`)} placeholder={t(`${NS}.markPaidReference`)} value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} required className="consulting-mark-paid-input" />
          <button type="submit" disabled={busy || saving} className="consulting-mark-paid-small">{t(`${NS}.markPaidConfirm`)}</button>
          <button type="button" disabled={busy} onClick={() => setOpen(false)} className="consulting-mark-paid-small">{t(`${NS}.cancel`)}</button>
        </form>
      )}
    </>
  );
}

// D-2066: a pending payable can be voided with a reason, and a
// refund-review hold (partial refund) or flag (refund after payment)
// can be cleared after review with a reason. While the hold stands
// the server refuses approve and mark-paid, so the settle controls
// above stay honest: this panel is the way out, never a bypass.
function SessionPayoutReviewActions({ payout, onDone }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [mode, setMode] = useState(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const held = Boolean(payout.refund_review_required_at);
  if (payout.status !== 'pending' && !held && payout.status !== 'void') return null;
  const submit = async (e) => {
    e.preventDefault();
    if (!reason.trim() || !acquire()) return;
    setSaving(true);
    try {
      const path = mode === 'void'
        ? `/consulting/admin/session-payouts/${payout.id}/void`
        : `/consulting/admin/session-payouts/${payout.id}/clear-refund-review`;
      await axios.post(path, { reason: reason.trim() });
      toast.success(t(`${NS}.${mode === 'void' ? 'voidPayoutDone' : 'clearRefundReviewDone'}`));
      setMode(null);
      setReason('');
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.${mode === 'void' ? 'voidPayoutFailed' : 'clearRefundReviewFailed'}`));
    } finally {
      release();
      setSaving(false);
    }
  };
  return (
    <>
      {held && (
        <span className="consulting-payments-refund-note">
          {t(`${NS}.${payout.status === 'paid' ? 'refundReviewFlag' : 'refundReviewHold'}`)}
          {payout.refund_review_reason ? `: ${payout.refund_review_reason}` : ''}
        </span>
      )}
      {payout.status === 'void' && payout.void_reason && (
        <span className="consulting-payments-refund-note">
          {t(`${NS}.voidReasonLabel`)}: {payout.void_reason}
        </span>
      )}
      {mode === null ? (
        <>
          {payout.status === 'pending' && (
            <button type="button" disabled={busy} onClick={() => setMode('void')} className="consulting-mark-paid-small">
              {t(`${NS}.voidPayout`)}
            </button>
          )}
          {held && (
            <button type="button" disabled={busy} onClick={() => setMode('clear')} className="consulting-mark-paid-small">
              {t(`${NS}.clearRefundReview`)}
            </button>
          )}
        </>
      ) : (
        <form onSubmit={submit} className="consulting-mark-paid-form">
          <input
            aria-label={t(`${NS}.${mode === 'void' ? 'voidPayoutReason' : 'clearRefundReviewReason'}`)}
            placeholder={t(`${NS}.${mode === 'void' ? 'voidPayoutReason' : 'clearRefundReviewReason'}`)}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            required
            className="consulting-mark-paid-input"
          />
          <button type="submit" disabled={busy || saving || !reason.trim()} className="consulting-mark-paid-small">
            {t(`${NS}.${mode === 'void' ? 'voidPayoutConfirm' : 'clearRefundReview'}`)}
          </button>
          <button type="button" disabled={busy} onClick={() => setMode(null)} className="consulting-mark-paid-small">
            {t(`${NS}.cancel`)}
          </button>
        </form>
      )}
    </>
  );
}

const TIER_I18N = {
  initial: { labelKey: 'tierInitialLabel', descKey: 'tierInitialDesc' },
  foundation: { labelKey: 'tierFoundationLabel', descKey: 'tierFoundationDesc' },
  implementation: { labelKey: 'tierImplementationLabel', descKey: 'tierImplementationDesc' },
  transformation: { labelKey: 'tierTransformationLabel', descKey: 'tierTransformationDesc' },
};

const PURCHASE_STATUS_I18N = { completed: 'statusCompleted', active: 'statusActive' };
const INVOICE_STATUS_I18N = { sent: 'statusSent', paid: 'statusPaid', overdue: 'statusOverdue', pending: 'statusPending', cancelled: 'statusCancelled' };
const PAYMENT_STATUS_I18N = { completed: 'statusCompleted', refunded: 'statusRefunded', pending: 'statusPending', processing: 'statusProcessing' };

// G10-39 residual (D-1430): POST /consulting/refund existed server-side
// with no admin UI calling it. Completed session payments get a refund
// action here; the server requires the issue_refunds grant and refuses
// anything that is not a completed Stripe payment, so a refund can never
// be issued twice or against a payment that never settled.
function RefundPaymentButton({ payment, onDone }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [refunding, setRefunding] = useState(false);
  if (payment.status !== 'completed' || !payment.stripe_payment_intent_id) return null;
  const submit = async (e) => {
    e.preventDefault();
    if (!reason.trim() || !acquire()) return;
    setRefunding(true);
    try {
      const res = await axios.post('/consulting/refund', { paymentId: payment.id, reason: reason.trim() });
      if (res.data?.status === 'refund_pending' && String(res.data.id) === String(payment.id)) toast.success(t(`${NS}.refundPending`));
      else if (res.data?.status === 'refunded' && String(res.data.id) === String(payment.id)) toast.success(t(`${NS}.refundDone`));
      else throw new Error(t(`${NS}.refundFailed`));
      setOpen(false);
      setReason('');
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.refundFailed`));
    } finally {
      release();
      setRefunding(false);
    }
  };
  if (!open) {
    return (
      <button type="button" disabled={busy} onClick={() => setOpen(true)} className="consulting-refund-button">
        {t(`${NS}.refund`)}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="consulting-refund-form">
      <input aria-label={t(`${NS}.refundReasonPlaceholder`)} placeholder={t(`${NS}.refundReasonPlaceholder`)} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required className="consulting-refund-input" />
      <button type="submit" disabled={busy || refunding || !reason.trim()} className="consulting-refund-confirm">{t(`${NS}.refundConfirm`)}</button>
      <button type="button" disabled={busy} onClick={() => setOpen(false)} className="consulting-refund-cancel">{t(`${NS}.cancel`)}</button>
    </form>
  );
}


// D-1450: amounts are integer minor units in their own currency (JPY has
// no decimals, KWD three); formatted in the admin's language, never summed
// or labelled across currencies.
function formatMoney(cents, currency) {
  return reportMinor(cents, currency, adminLocale(i18next.language || 'en'));
}

// Package prices in other currencies (D-1450). Amounts are typed in major
// units (9.50) and sent as minor units for that currency's precision.
function currencyDecimals(code) { return getCreditMinorUnits(code); }
function majorToMinor(text, code) {
  const decimals = currencyDecimals(code);
  const match = new RegExp(`^\\d+(?:[.,]\\d{0,${decimals}})?$`).exec(String(text).trim());
  if (!match || (decimals === 0 && /[.,]/.test(text))) return null;
  const [whole, frac = ''] = String(text).trim().replace(',', '.').split('.');
  const minor = BigInt(whole) * (10n ** BigInt(decimals)) + BigInt(frac.padEnd(decimals, '0') || '0');
  return minor > 0n && minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null;
}
function minorToMajor(minor, code) {
  const decimals = currencyDecimals(code);
  const n = exactAdminInteger(minor);
  if (n === null || n < 0n) return '';
  const scale = 10n ** BigInt(decimals);
  return String(n / scale) + (decimals ? `.${String(n % scale).padStart(decimals, '0')}` : '');
}

function PackagePricesEditor({ pkg, onSave }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const initial = (pkg.prices || []).map((p) => ({ currency: p.currency, amount: minorToMajor(p.amount_minor, p.currency) }));
  const [rows, setRows] = useState(initial);
  const [saving, setSaving] = useState(false);
  const update = (i, patch) => setRows((r) => r.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));
  async function save() {
    const prices = {};
    for (const row of rows) {
      const code = String(row.currency || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || code === 'USD' || prices[code] !== undefined) { toast.error(t(`${NS}.pricesInvalidCurrency`)); return; }
      const minor = majorToMinor(row.amount, code);
      if (minor == null) { toast.error(t(`${NS}.pricesInvalidAmount`, { currency: code })); return; }
      prices[code] = minor;
    }
    for (const old of pkg.prices || []) if (prices[old.currency] === undefined) prices[old.currency] = null;
    if (!acquire()) return;
    try {
      setSaving(true);
      await onSave(pkg.id, { prices });
    } catch { /* parent surfaced the failed save */ } finally {
      release();
      setSaving(false);
    }
  }
  return (
    <div className="consulting-package-prices">
      <p className="consulting-package-prices-heading">{t(`${NS}.pricesHeading`)}</p>
      <p className="consulting-package-prices-help">{t(`${NS}.pricesHelp`)}</p>
      {rows.map((row, i) => (
        <div key={i} className="consulting-package-prices-row">
          <input aria-label={t(`${NS}.pricesCurrency`)} placeholder="EUR" maxLength={3} className="consulting-price-control consulting-price-currency" value={row.currency} onChange={(e) => update(i, { currency: e.target.value.toUpperCase() })} />
          <input aria-label={t(`${NS}.pricesAmount`)} inputMode="decimal" className="consulting-price-control consulting-price-amount" value={row.amount} onChange={(e) => update(i, { amount: e.target.value })} />
          <button type="button" onClick={() => setRows((r) => r.filter((_, idx) => idx !== i))} className="consulting-price-control consulting-price-button">{t(`${NS}.pricesRemove`)}</button>
        </div>
      ))}
      <div className="consulting-package-prices-actions">
        <button type="button" onClick={() => setRows((r) => [...r, { currency: '', amount: '' }])} className="consulting-price-control consulting-price-button">{t(`${NS}.pricesAdd`)}</button>
        <button type="button" onClick={save} disabled={busy || saving} className="consulting-price-control consulting-price-button is-primary">{saving ? t(`${NS}.savingEllipsis`) : t(`${NS}.pricesSave`)}</button>
      </div>
    </div>
  );
}

// D-1451: sessions whose payment completed after the session have no payout
// row. An admin with the operations grant creates it here; settlement is
// still the two-approver mark-paid.
function MissingPayoutsPanel({ rows, onDone }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [busyId, setBusyId] = useState(null);
  if (!rows.length) return null;
  async function backfill(sessionId) {
    if (!acquire()) return;
    setBusyId(sessionId);
    try {
      const res = await axios.post(`/consulting/admin/sessions/${sessionId}/payout-backfill`, {});
      if (typeof res.data?.created !== 'boolean') throw new Error(t(`${NS}.backfillFailed`));
      toast.success(res.data.created ? t(`${NS}.backfillCreated`) : t(`${NS}.backfillAlreadyExists`));
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.backfillFailed`));
    } finally {
      release();
      setBusyId(null);
    }
  }
  return (
    <div className="consulting-missing-payouts">
      <h3 className="consulting-missing-payouts-title">{t(`${NS}.missingPayoutsTitle`)}</h3>
      <p className="consulting-payments-note">{t(`${NS}.missingPayoutsNote`)}</p>
      <div className="consulting-payments-table-wrap ca-table-wrap ca-table-mobile">
        <table className="consulting-payments-table ca-table min-w-[720px]">
          <thead>
            <tr>
              {['thClient', 'thGross', 'thLastPayment', 'thActions'].map((h) => (
                <th key={h} className="consulting-payments-th">{t(`${NS}.${h}`)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.session_id}>
                <td data-label={t(`${NS}.thClient`)} className="consulting-payments-td consulting-payments-td-strong">{row.client_name || row.client_email || '-'}</td>
                <td data-label={t(`${NS}.thGross`)} className="consulting-payments-td">
                  {row.currency ? formatMoney(row.gross_cents, row.currency) : t(`${NS}.mixedCurrencies`, { currencies: (row.currencies || []).join(', ') })}
                </td>
                <td data-label={t(`${NS}.thLastPayment`)} className="consulting-payments-td consulting-payments-td-muted">{row.last_payment_at ? new Date(row.last_payment_at).toLocaleDateString(i18next.language || undefined) : '-'}</td>
                <td data-label={t(`${NS}.thActions`)} className="consulting-payments-td">
                  <button type="button" className="consulting-approve-mark-paid" disabled={busy || busyId === row.session_id} onClick={() => backfill(row.session_id)}>
                    {t(`${NS}.backfillPayout`)}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Totals in currencies other than USD (the stat cards are USD).
function OtherCurrencyTotals({ revenueStats }) {
  const { t } = useTranslation();
  const others = (revenueStats?.revenue_by_currency || []).filter((r) => r.currency !== 'USD');
  const payoutOthers = (revenueStats?.session_payouts_by_currency || []).filter((r) => r.currency !== revenueStats?.session_payout_currency);
  if (!others.length && !payoutOthers.length) return null;
  return (
    <div className="consulting-other-currencies">
      <p className="consulting-other-currencies-title">{t(`${NS}.currencyBreakdown`)}</p>
      <ul className="consulting-other-currencies-list">
        {others.map((r) => (
          <li key={`rev-${r.currency}`}>
            {r.currency}: {t(`${NS}.statTotalRevenue`)} {formatMoney(r.total_revenue_cents, r.currency)} · {t(`${NS}.statPendingPayments`)} {formatMoney(r.pending_revenue_cents, r.currency)} · {t(`${NS}.statRefundsIssued`)} {formatMoney(r.refunded_cents, r.currency)}
          </li>
        ))}
        {payoutOthers.map((r) => (
          <li key={`pay-${r.currency}`}>
            {r.currency}: {t(`${NS}.statSettledPayouts`)} {formatMoney(r.settled_cents, r.currency)} · {t(`${NS}.statAwaitingSettlement`)} {formatMoney(r.pending_cents, r.currency)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PackageCard({ pkg, onEdit, onToggle }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: pkg.package_name || pkg.name || pkg.tier, description: pkg.description || '', base_price: pkg.base_price ?? '', session_count: pkg.session_count ?? pkg.duration_hours ?? '', is_active: pkg.is_active !== false });
  const [saving, setSaving] = useState(false);

  async function saveEdit() {
    // Guard against invalid package data before it ever reaches the server.
    const price = Number(form.base_price);
    const sessionCount = Number(form.session_count);
    if (!form.name.trim()) { toast.error(t(`${NS}.toastNameRequired`)); return; }
    if (!Number.isSafeInteger(price) || price <= 0) { toast.error(t(`${NS}.toastPricePositive`)); return; }
    if (!Number.isInteger(sessionCount) || sessionCount <= 0) { toast.error(t(`${NS}.toastSessionsWhole`)); return; }
    if (!acquire()) return;
    try {
      setSaving(true);
      await onEdit(pkg.id, { ...form, name: form.name.trim(), base_price: price, session_count: sessionCount });
      setEditing(false);
    } catch { /* parent surfaced the failed save */ } finally {
      release();
      setSaving(false);
    }
  }

  // Optimistic toggle with rollback: if the PATCH fails, revert the card to
  // the real server state instead of showing a stale activation state.
  async function toggleActive() {
    if (!acquire()) return;
    const next = !form.is_active;
    setForm(f => ({ ...f, is_active: next }));
    try {
      await onToggle(pkg.id, next);
    } catch {
      setForm(f => ({ ...f, is_active: !next }));
    } finally { release(); }
  }


  return (
    <div className="ca-card ca-list-card">
      {!form.is_active && (
        <span className="ca-badge">{t(`${NS}.inactive`)}</span>
      )}
      {editing ? (
        <div className="ca-consulting-form">
          <label className="ca-muted font-semibold">{t(`${NS}.editName`)}
          <input className="ca-input" disabled={busy} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
          <label className="ca-muted font-semibold">{t(`${NS}.editPrice`)}
          <input type="number" className="ca-input" disabled={busy} value={form.base_price} onChange={e => setForm({ ...form, base_price: e.target.value })} /></label>
          <label className="ca-muted font-semibold">{t(`${NS}.editSessions`)}
          <input type="number" className="ca-input" disabled={busy} value={form.session_count} onChange={e => setForm({ ...form, session_count: e.target.value })} /></label>
          <label className="ca-muted font-semibold">{t(`${NS}.editDescription`)}
          <textarea className="ca-input" rows={3} disabled={busy} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
          {pkg.id && <PackagePricesEditor pkg={pkg} onSave={onEdit} />}
          <div className="ca-actions">
            <button onClick={saveEdit} disabled={busy || saving} className="ca-primary">
              {saving ? t(`${NS}.savingEllipsis`) : t(`${NS}.save`)}
            </button>
            <button onClick={() => setEditing(false)} disabled={busy} className="ca-secondary">
              {t(`${NS}.cancel`)}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="ca-record-head">
            <h3 className="ca-section-heading">{pkg.package_name || pkg.name || pkg.tier}</h3>
            <span className="ca-amount">{formatMoney(pkg.base_price, 'USD')}</span>
          </div>
          {(pkg.prices || []).length > 0 && (
            <p className="consulting-package-other-prices">
              {(pkg.prices || []).map((p) => formatMoney(p.amount_minor, p.currency)).join(' · ')}
            </p>
          )}
          <p className="ca-muted">
            {pkg.session_count ?? pkg.duration_hours ?? '—'} {((pkg.duration_hours || pkg.session_count) === 1) ? t(`${NS}.sessionSingular`) : t(`${NS}.sessionPlural`)}
          </p>
          <p className="ca-muted">{pkg.description || t(`${NS}.noDescription`)}</p>
          <div className="ca-actions">
            {pkg.id && (
              <button onClick={() => setEditing(true)} disabled={busy} className="ca-secondary">
                {t(`${NS}.edit`)}
              </button>
            )}
            <button onClick={toggleActive} disabled={busy} className={form.is_active ? "ca-danger" : "ca-secondary"}>
              {form.is_active ? t(`${NS}.disable`) : t(`${NS}.enable`)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ManualInvoiceModal({ onClose, onCreated, packages = [] }) {
  const { t } = useTranslation();
  const { busy, acquire, release } = useMutationLock();
  const tiers = packages.length > 0 ? packages.map(p => ({
    tier: p.tier, label: p.package_name || p.name || p.tier,
    price: p.price_cents ?? p.base_price ?? '',
  })) : FALLBACK_PACKAGE_TIERS.map(p => ({ tier: p.tier, label: t(`${NS}.${TIER_I18N[p.tier].labelKey}`), price: '' }));
  const first = tiers.find(p => p.tier === 'initial') || tiers[0];
  const [form, setForm] = useState({ client_email: '', client_name: '', package_tier: first.tier, amount_cents: first.price, notes: '' });
  const attempts = useRef(new Map());
  const [saving, setSaving] = useState(false);
  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.client_email.trim() || !form.client_name.trim()) { toast.error(t(`${NS}.toastClientRequired`)); return; }
    const amount = String(form.amount_cents);
    if (!/^\d+$/.test(amount) || !Number.isSafeInteger(Number(amount)) || Number(amount) <= 0) { toast.error(t(`${NS}.toastAmountPositive`)); return; }
    if (!acquire()) return;
    const payload = { ...form, amount_cents: Number(amount), client_name: form.client_name.trim(), client_email: form.client_email.trim(), currency: 'USD' };
    const fingerprint = JSON.stringify(payload);
    try {
      if (!attempts.current.has(fingerprint)) attempts.current.set(fingerprint, crypto.randomUUID());
      setSaving(true);
      const { data: body } = await axios.post('/consulting/admin/invoices/generate-manual', { ...payload, idempotency_key: attempts.current.get(fingerprint) });
      if (!body?.id || body.status !== 'sent') throw new Error(t(`${NS}.toastInvoiceFailed`));
      toast.success(t(`${NS}.toastInvoiceSent`));
      onCreated();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.toastInvoiceFailed`));
    } finally {
      release();
      setSaving(false);
    }
  }
  return (
    <PaymentAdminDialog title={t(`${NS}.modalTitle`)} closeLabel={t(`${NS}.cancel`)} onClose={onClose} busy={busy}>
      <form className="ca-consulting-form" onSubmit={handleSubmit}>
        <label>{t(`${NS}.clientName`)}<input className="ca-input" value={form.client_name} onChange={e => setForm({ ...form, client_name: e.target.value })} required disabled={busy} /></label>
        <label>{t(`${NS}.clientEmail`)}<input type="email" className="ca-input" value={form.client_email} onChange={e => setForm({ ...form, client_email: e.target.value })} required disabled={busy} /></label>
        <label>{t(`${NS}.package`)}<select className="ca-input" value={form.package_tier} disabled={busy} onChange={e => {
          const pkg = tiers.find(p => p.tier === e.target.value);
          setForm({ ...form, package_tier: e.target.value, amount_cents: pkg?.price ?? '' });
        }}>{tiers.map(p => <option key={p.tier} value={p.tier}>{p.label} ({formatMoney(p.price, 'USD')})</option>)}</select></label>
        <label>{t(`${NS}.amountCents`)} (USD)<input type="number" min="1" step="1" className="ca-input" value={form.amount_cents} onChange={e => setForm({ ...form, amount_cents: e.target.value })} required disabled={busy} /></label>
        <p className="ca-amount">{formatMoney(form.amount_cents, 'USD')}</p>
        <label>{t(`${NS}.notesOptional`)}<textarea className="ca-input" rows={3} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} disabled={busy} /></label>
        <div className="ca-actions"><button type="button" className="ca-secondary" disabled={busy} onClick={onClose}>{t(`${NS}.cancel`)}</button><button type="submit" className="ca-primary" disabled={busy || saving}>{saving ? t(`${NS}.generating`) : t(`${NS}.generateAndSend`)}</button></div>
      </form>
    </PaymentAdminDialog>
  );
}

export default function ConsultingPayments() {
  const { t } = useTranslation();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const acquire = () => {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    return true;
  };
  const release = () => { lock.current = false; setBusy(false); };
  const [activeTab, setActiveTab] = useState('packages');
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);

  const statusLabel = (map, value, fallbackKey) => {
    const key = map[value];
    return key ? t(`${NS}.${key}`) : (value || (fallbackKey ? t(`${NS}.${fallbackKey}`) : ''));
  };

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    // All six requests must succeed together; a partial dashboard with
    // silently missing purchases, payments, invoices, or session payouts
    // would be worse than an error state.
    const [pkgRes, dashRes, purchRes, invRes, payRes, sessPayRes, missingRes] = await Promise.all([
      axios.get('/consulting/packages', { signal }),
      axios.get('/consulting/admin/dashboard-stats', { signal }),
      axios.get('/consulting/admin/purchases', { signal }),
      axios.get('/consulting/admin/invoices', { signal }),
      axios.get('/consulting/admin/payments', { signal }),
      axios.get('/consulting/admin/session-payouts', { signal }),
      axios.get('/consulting/admin/session-payouts/missing', { signal }),
    ]);
    if (![pkgRes, purchRes, invRes, payRes, sessPayRes, missingRes].every(res => Array.isArray(res.data)) || !dashRes.data || typeof dashRes.data !== 'object') throw new Error(t(`${NS}.loadingData`));
    return {
      packages: pkgRes.data,
      revenueStats: dashRes.data,
      purchases: purchRes.data || [],
      invoices: invRes.data || [],
      payments: payRes.data || [],
      sessionPayouts: sessPayRes.data || [],
      missingPayouts: missingRes.data || [],
    };
  }, []);

  const packages = data?.packages ?? [];
  const purchases = data?.purchases ?? [];
  const invoices = data?.invoices ?? [];
  const payments = data?.payments ?? [];
  const sessionPayouts = data?.sessionPayouts ?? [];
  const missingPayouts = data?.missingPayouts ?? [];
  const revenueStats = data?.revenueStats ?? null;

  async function handleEditPackage(id, form) {
    try {
      await axios.patch(`/consulting/admin/packages/${id}`, form);
      toast.success(t(`${NS}.toastPackageUpdated`));
      reload();
    } catch {
      toast.error(t(`${NS}.toastUpdateFailed`));
      throw new Error(t(`${NS}.toastUpdateFailed`));
    }
  }

  async function handleTogglePackage(id, isActive) {
    try {
      await axios.patch(`/consulting/admin/packages/${id}`, { is_active: isActive });
      toast.success(t(isActive ? `${NS}.toastEnabled` : `${NS}.toastDisabled`));
      reload();
    } catch {
      toast.error(t(`${NS}.toastToggleFailed`));
      // Rethrow so the PackageCard rolls its optimistic toggle back.
      throw new Error('Failed to toggle package');
    }
  }


  const handleDownloadInvoice = async (invoice) => {
    const invoiceId = invoice.id;
    const invoiceName = invoice.invoice_number || invoice.id;

    try {
      const response = await axios.get(`/consulting/admin/invoices/${invoiceId}/download`, {
        responseType: 'blob',
      });

      const contentDisposition = response.headers?.['content-disposition'] || '';
      const filenameMatch = /filename="([^"]+)"/.exec(contentDisposition);
      const filename = filenameMatch?.[1] || `consulting-invoice-${invoiceName}.csv`;

      const blob = new Blob([response.data], { type: response.headers?.['content-type'] || 'text/csv' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success(t(`${NS}.toastDownloadStarted`));
    } catch (err) {
      toast.error(err?.response?.data?.error || err?.response?.data?.message || t(`${NS}.toastDownloadFailed`));
    }
  };

  if (loading) {
    return (
      <div className="credit-admin-experience ca-payment-workspace ca-loading" role="status">
        {t(`${NS}.loadingData`)}
      </div>
    );
  }

  if (error) {
    return (
      <div className="credit-admin-experience ca-payment-workspace">
        <AdminErrorState onRetry={reload} />
      </div>
    );
  }

  return (
    <ConsultingMutationContext.Provider value={{ busy, acquire, release }}>
    <div className="credit-admin-experience ca-payment-workspace ca-consulting-workspace">
      {/* Breadcrumb */}
      <nav className="ca-muted ca-breadcrumb">
        <Link to="/admin" className="ca-link">{t(`${NS}.crumbAdmin`)}</Link>
        {' / '}
        <Link to="/admin/consulting" className="ca-link">{t(`${NS}.crumbConsulting`)}</Link>
        {' / '}
        <span>{t(`${NS}.crumbPayments`)}</span>
      </nav>

      <div className="ca-page-header">
        <h1 className="ca-heading">{t(`${NS}.title`)}</h1>
        <button onClick={() => setShowInvoiceModal(true)} disabled={busy} className="ca-primary">
          {t(`${NS}.generateInvoice`)}
        </button>
      </div>

      {/* Revenue Summary */}
      <div className="ca-stat-grid">
        {[
          { labelKey: 'statTotalRevenue', value: formatMoney(revenueStats?.total_revenue_cents, revenueStats?.revenue_currency || 'USD'), color: '#10B981' },
          { labelKey: 'statCompletedPurchases', value: reportCount(revenueStats?.active_packages) ?? '—', color: 'var(--color-primary)' },
          { labelKey: 'statPendingPayments', value: formatMoney(revenueStats?.pending_revenue_cents, revenueStats?.revenue_currency || 'USD'), color: '#FFA500' },
          { labelKey: 'statRefundsIssued', value: formatMoney(revenueStats?.refunded_cents, revenueStats?.revenue_currency || 'USD'), color: '#EF4444' },
          // G10-1 manual settlement leg (D-1449): gross client payments are
          // not consultant earnings. Settled is what two admins marked paid;
          // awaiting settlement is computed but not yet settled.
          // D-1450: with payouts in several currencies the totals are null
          // and listed per currency below instead of summed.
          { labelKey: 'statSettledPayouts', value: revenueStats?.session_payout_currency ? formatMoney(revenueStats?.settled_session_payout_cents, revenueStats.session_payout_currency) : t(`${NS}.seeByCurrency`), color: '#10B981' },
          { labelKey: 'statAwaitingSettlement', value: revenueStats?.session_payout_currency ? formatMoney(revenueStats?.pending_session_payout_cents, revenueStats.session_payout_currency) : t(`${NS}.seeByCurrency`), color: '#FFA500' },
        ].map(s => (
          <div key={s.labelKey} className="ca-card">
            <p className="ca-muted">{t(`${NS}.${s.labelKey}`)}</p>
            <div className="ca-amount text-xl">{s.value}</div>
          </div>
        ))}
      </div>

      <OtherCurrencyTotals revenueStats={revenueStats} />

      {/* Tabs */}
      <div className="ca-tab-bar">
        <button className={`ca-secondary consulting-payments-tab${activeTab === 'packages' ? ' is-active' : ''}`} onClick={() => setActiveTab('packages')} aria-pressed={activeTab === 'packages'} disabled={busy}>{t(`${NS}.tabPackages`)}</button>
        <button className={`ca-secondary consulting-payments-tab${activeTab === 'purchases' ? ' is-active' : ''}`} onClick={() => setActiveTab('purchases')} aria-pressed={activeTab === 'purchases'} disabled={busy}>{t(`${NS}.tabPurchases`)}</button>
        <button className={`ca-secondary consulting-payments-tab${activeTab === 'payments' ? ' is-active' : ''}`} onClick={() => setActiveTab('payments')} aria-pressed={activeTab === 'payments'} disabled={busy}>{t(`${NS}.tabPayments`)}</button>
        <button className={`ca-secondary consulting-payments-tab${activeTab === 'sessionPayouts' ? ' is-active' : ''}`} onClick={() => setActiveTab('sessionPayouts')} aria-pressed={activeTab === 'sessionPayouts'} disabled={busy}>{t(`${NS}.tabSessionPayouts`)}</button>
        <button className={`ca-secondary consulting-payments-tab${activeTab === 'invoices' ? ' is-active' : ''}`} onClick={() => setActiveTab('invoices')} aria-pressed={activeTab === 'invoices'} disabled={busy}>{t(`${NS}.tabInvoices`)}</button>
      </div>

      {/* Packages Tab */}
      {activeTab === 'packages' && (
        <div>
          {packages.length === 0 ? (
            <div className="ca-card ca-empty ca-muted">{t(`${NS}.noPackages`)}</div>
          ) : (
            <div className="ca-consulting-packages">
              {packages.map(pkg => (
                <PackageCard key={pkg.id} pkg={pkg} onEdit={handleEditPackage} onToggle={handleTogglePackage} />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Purchases Tab */}
      {activeTab === 'purchases' && (
        <div>
          {purchases.length >= 100 && <p className="ca-muted">{t(`${NS}.latestRecords`, { count: purchases.length })}</p>}
          {purchases.length === 0 ? (
            <div className="ca-card ca-empty">
              <p className="ca-record-title">{t(`${NS}.noPurchases`)}</p>
              <p className="ca-muted">{t(`${NS}.noPurchasesSub`)}</p>
            </div>
          ) : (
            <div className="ca-table-wrap ca-table-mobile">
              <table className="ca-table min-w-[720px]">
                <thead>
                  <tr>
                    {['thClient', 'thEmail', 'thPackage', 'thAmount', 'thFulfillment', 'thSessionsLeft', 'thPurchased'].map(h => (
                      <th key={h} >{t(`${NS}.${h}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {purchases.map(p => (
                    <tr key={p.id}>
                      <td data-label={t(`${NS}.thClient`)} className="font-semibold">{p.first_name} {p.last_name}</td>
                      <td data-label={t(`${NS}.thEmail`)} >{p.email}</td>
                      <td data-label={t(`${NS}.thPackage`)} >{p.package_name || p.service_tier}</td>
                      <td data-label={t(`${NS}.thAmount`)} >{formatMoney(p.total_cost_cents ?? p.amount_cents, 'USD')}</td>
                      <td data-label={t(`${NS}.thFulfillment`)} >
                        <span className="ca-badge" data-tone={statusTone(p.status)}>
                          {statusLabel(PURCHASE_STATUS_I18N, p.status)}
                        </span>
                      </td>
                      <td data-label={t(`${NS}.thSessionsLeft`)} >{p.sessions_remaining ?? '-'}</td>
                      <td data-label={t(`${NS}.thPurchased`)} className="ca-muted">
                        {p.purchase_date || p.created_at ? new Date(p.purchase_date || p.created_at).toLocaleDateString() : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Payments Tab */}
      {activeTab === 'payments' && (
        <div>
          {payments.length >= 100 && <p className="ca-muted">{t(`${NS}.latestRecords`, { count: payments.length })}</p>}
          {payments.length === 0 ? (
            <div className="consulting-payments-empty">
              <p className="consulting-payments-empty-title">{t(`${NS}.noPayments`)}</p>
              <p className="consulting-payments-empty-sub">{t(`${NS}.noPaymentsSub`)}</p>
            </div>
          ) : (
            <div className="consulting-payments-table-wrap ca-table-wrap ca-table-mobile">
              <table className="consulting-payments-table ca-table min-w-[720px]">
                <thead>
                  <tr>
                    {['thPaymentId', 'thClient', 'thPackage', 'thAmount', 'thStatus', 'thPurchased', 'thActions'].map(h => (
                      <th key={h} className="consulting-payments-th">{t(`${NS}.${h}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {payments.map(p => (
                    <tr key={p.id}>
                      <td data-label={t(`${NS}.thPaymentId`)} className="consulting-payments-td consulting-payments-td-mono">{p.id}</td>
                      <td data-label={t(`${NS}.thClient`)} className="consulting-payments-td consulting-payments-td-strong">{`${p.payer_first_name || ''} ${p.payer_last_name || ''}`.trim() || p.payer_email || '-'}</td>
                      <td data-label={t(`${NS}.thPackage`)} className="consulting-payments-td">{p.service_tier || '-'}</td>
                      <td data-label={t(`${NS}.thAmount`)} className="consulting-payments-td consulting-payments-td-strong">
                        {formatMoney(p.amount_cents, p.currency)}
                        {p.charge_currency_fallback && (
                          <span className="consulting-payments-refund-note">{t(`${NS}.chargeFallback_${p.charge_currency_fallback}`)}</span>
                        )}
                      </td>
                      <td data-label={t(`${NS}.thStatus`)} className="consulting-payments-td">
                        <span className={`consulting-payments-status${p.status === 'completed' ? ' is-completed' : p.status === 'refunded' ? ' is-refunded' : ' is-other'}`}>
                          {statusLabel(PAYMENT_STATUS_I18N, p.status)}
                        </span>
                        {/* D-1452: succeeded at Stripe, held by the paying-access check. */}
                        {p.access_blocked_at && ['pending', 'processing'].includes(p.status) && (
                          <span className="consulting-payments-status is-refunded" title={p.access_blocked_reason || ''}>
                            {t(`${NS}.blockedForReview`)}
                          </span>
                        )}
                        {p.status === 'refunded' && p.refund_reason && (
                          <span className="consulting-payments-refund-note">{p.refund_reason}</span>
                        )}
                      </td>
                      <td data-label={t(`${NS}.thPurchased`)} className="consulting-payments-td consulting-payments-td-muted">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : '-'}
                      </td>
                      <td data-label={t(`${NS}.thActions`)} className="consulting-payments-td">
                        <RefundPaymentButton payment={p} onDone={reload} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Session Payouts Tab (G10-1 manual settlement leg, D-1449):
          the payable created at session completion. Settlement is manual
          only: two distinct admins approve, then mark paid with a
          reference. A pending share is computed, not settled. */}
      {activeTab === 'sessionPayouts' && (
        <div>
          <MissingPayoutsPanel rows={missingPayouts} onDone={reload} />
          <p className="consulting-payments-note">{t(`${NS}.sessionPayoutsNote`)}</p>
          {sessionPayouts.length === 0 ? (
            <div className="consulting-payments-empty">
              <p className="consulting-payments-empty-title">{t(`${NS}.noSessionPayouts`)}</p>
              <p className="consulting-payments-empty-sub">{t(`${NS}.noSessionPayoutsSub`)}</p>
            </div>
          ) : (
            <div className="consulting-payments-table-wrap ca-table-wrap ca-table-mobile">
              <table className="consulting-payments-table ca-table min-w-[720px]">
                <thead>
                  <tr>
                    {['thConsultant', 'thClient', 'thGross', 'thCut', 'thShare', 'thStatus', 'thSettlement', 'thCreated', 'thActions'].map(h => (
                      <th key={h} className="consulting-payments-th">{t(`${NS}.${h}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sessionPayouts.map(p => (
                    <tr key={p.id}>
                      <td data-label={t(`${NS}.thConsultant`)} className="consulting-payments-td consulting-payments-td-strong">{p.consultant_name || p.consultant_email || '-'}</td>
                      <td data-label={t(`${NS}.thClient`)} className="consulting-payments-td">{p.client_name || p.client_email || '-'}</td>
                      <td data-label={t(`${NS}.thGross`)} className="consulting-payments-td">{formatMoney(p.gross_cents, p.currency_code)}</td>
                      <td data-label={t(`${NS}.thCut`)} className="consulting-payments-td">{reportCount(p.oxsteed_cut_bps) === null ? '—' : `${(Number(p.oxsteed_cut_bps) / 100).toFixed(2)}%`}</td>
                      <td data-label={t(`${NS}.thShare`)} className="consulting-payments-td consulting-payments-td-strong">{formatMoney(p.consultant_share_cents, p.currency_code)}</td>
                      <td data-label={t(`${NS}.thStatus`)} className="consulting-payments-td">
                        <span className={`consulting-payments-status${p.status === 'paid' ? ' is-completed' : ' is-other'}`}>
                          {statusLabel(SESSION_PAYOUT_STATUS_I18N, p.status)}
                        </span>
                        {p.status === 'paid' && p.paid_reference && (
                          <span className="consulting-payments-refund-note">{t(`${NS}.markPaidReference`)}: {p.paid_reference}</span>
                        )}
                      </td>
                      <td data-label={t(`${NS}.thSettlement`)} className="consulting-payments-td consulting-payments-td-muted">
                        {p.status === 'paid' ? (p.paid_at ? new Date(p.paid_at).toLocaleDateString() : '-') : t(`${NS}.settlementManual`)}
                      </td>
                      <td data-label={t(`${NS}.thCreated`)} className="consulting-payments-td consulting-payments-td-muted">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : '-'}
                      </td>
                      <td data-label={t(`${NS}.thActions`)} className="consulting-payments-td">
                        <MarkSessionPayoutPaid payout={p} onDone={reload} />
                        <SessionPayoutReviewActions payout={p} onDone={reload} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Invoices Tab */}
      {activeTab === 'invoices' && (
        <div>
          {invoices.length >= 200 && <p className="ca-muted">{t(`${NS}.latestRecords`, { count: invoices.length })}</p>}
          {invoices.length === 0 ? (
            <div className="ca-card ca-empty">
              <p className="ca-record-title">{t(`${NS}.noInvoices`)}</p>
              <p className="ca-muted">{t(`${NS}.noInvoicesSub`)}</p>
              <button onClick={() => setShowInvoiceModal(true)} disabled={busy} className="ca-primary">
                {t(`${NS}.generateInvoicePlain`)}
              </button>
            </div>
          ) : (
            <div className="ca-table-wrap ca-table-mobile">
              <table className="ca-table min-w-[720px]">
                <thead>
                  <tr>
                    {['thInvoiceNumber', 'thClient', 'thPackage', 'thAmount', 'thStatus', 'thDueDate', 'thActions'].map(h => (
                      <th key={h} >{t(`${NS}.${h}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {invoices.map(inv => (
                    <tr key={inv.id}>
                      <td data-label={t(`${NS}.thInvoiceNumber`)} className="font-mono">{inv.invoice_number}</td>
                      <td data-label={t(`${NS}.thClient`)} className="font-semibold">{inv.client_name || `${inv.first_name || ''} ${inv.last_name || ''}`.trim() || inv.email}</td>
                      <td data-label={t(`${NS}.thPackage`)} >{inv.package_name || inv.service_tier || '-'}</td>
                      <td data-label={t(`${NS}.thAmount`)} className="font-semibold">{formatMoney(inv.amount_cents, inv.currency)}</td>
                      <td data-label={t(`${NS}.thStatus`)} >
                        <span className="ca-badge" data-tone={statusTone(inv.status)}>
                          {statusLabel(INVOICE_STATUS_I18N, inv.status)}
                        </span>
                      </td>
                      <td data-label={t(`${NS}.thDueDate`)} className="ca-muted">
                        {inv.due_date ? new Date(inv.due_date).toLocaleDateString(undefined, { timeZone: 'UTC' }) : '-'}
                      </td>
                      <td data-label={t(`${NS}.thActions`)} >
                        <button
                          onClick={() => handleDownloadInvoice(inv)}
                          className="ca-secondary"
                        >
                          {t(`${NS}.download`)}
                        </button>
                        <SendDraftInvoice invoice={inv} onDone={reload} />
                        <MarkInvoicePaid invoice={inv} onDone={reload} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {showInvoiceModal && (
        <ManualInvoiceModal onClose={() => setShowInvoiceModal(false)} onCreated={reload} packages={packages} />
      )}
    </div>
    </ConsultingMutationContext.Provider>
  );
}

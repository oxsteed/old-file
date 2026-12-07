import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import axios from '../../api/axios';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import './ConsultingPayments.css';

// P3-12-F10: fallback used only when the /consulting/packages rows are not
// available. Prices match the seed values in migration 109
// (consulting_packages.price_cents): initial 10000, foundation 50000,
// implementation 100000, transformation 250000. The tier dropdown in the
// manual-invoice modal prefers the live DB rows.
const FALLBACK_PACKAGE_TIERS = [
  { tier: 'initial', label: 'Initial', price: 10000, description: 'One 60-minute consultation session to assess your needs and map next steps.', sessions: 1 },
  { tier: 'foundation', label: 'Foundation', price: 50000, description: 'Three sessions plus a written business plan and market analysis.', sessions: 3 },
  { tier: 'implementation', label: 'Implementation', price: 100000, description: 'Six sessions with full setup of legal, financial, and operational systems.', sessions: 6 },
  { tier: 'transformation', label: 'Transformation', price: 250000, description: 'Twelve sessions with deep coaching, branding, and growth roadmap.', sessions: 12 },
];

const NS = 'adminConsultingPayments';

// Review P3-1070: reconcile an off-platform payment against an invoice.
const MARK_PAID_METHODS = ['bank_transfer', 'check', 'cash', 'card_terminal', 'other'];
// G10-7 (D-768): a mark-paid needs two distinct admins to approve it
// first. The approval count rides on the invoice row (listInvoices selects
// ci.*); the approve button records this admin's approval, and the mark-paid
// form only opens once both approvals are recorded. The payment reference
// is required: the server refuses a mark-paid without one.
function MarkInvoicePaid({ invoice, onDone }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  if (!['sent', 'overdue'].includes(invoice.status)) return null;
  const approvals = (invoice.mark_paid_first_approver ? 1 : 0) + (invoice.mark_paid_second_approver ? 1 : 0);
  const approve = async () => {
    setApproving(true);
    try {
      await axios.post(`/consulting/admin/invoices/${invoice.id}/approve-mark-paid`, {});
      toast.success(t(`${NS}.markPaidApproved`));
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidApprovalFailed`));
    } finally {
      setApproving(false);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.patch(`/consulting/admin/invoices/${invoice.id}/mark-paid`, { method, reference: reference.trim() });
      toast.success(t(`${NS}.markPaidDone`));
      setOpen(false);
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidFailed`));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <span className={`consulting-mark-paid-approvals${approvals === 2 ? ' is-complete' : ''}`}>
        {t(`${NS}.markPaidApprovals`, { count: approvals })}
      </span>
      {approvals < 2 ? (
        <button type="button" onClick={approve} disabled={approving} className="consulting-approve-mark-paid">
          {t(`${NS}.approveMarkPaid`)}
        </button>
      ) : !open ? (
        <button type="button" onClick={() => setOpen(true)} style={{ marginInlineStart: '0.4rem', padding: '0.3rem 0.6rem', borderRadius: '5px', border: '1px solid #10B981', background: 'none', color: '#10B981', fontSize: '0.78rem', cursor: 'pointer', fontWeight: 600 }}>
          {t(`${NS}.markPaid`)}
        </button>
      ) : (
        <form onSubmit={submit} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.4rem' }}>
          <label style={{ fontSize: '0.78rem' }}>
            {t(`${NS}.markPaidMethod`)}{' '}
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {MARK_PAID_METHODS.map((m) => <option key={m} value={m}>{t(`${NS}.method_${m}`)}</option>)}
            </select>
          </label>
          <input aria-label={t(`${NS}.markPaidReference`)} placeholder={t(`${NS}.markPaidReference`)} value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} required style={{ fontSize: '0.78rem' }} />
          <button type="submit" disabled={saving} style={{ fontSize: '0.78rem' }}>{t(`${NS}.markPaidConfirm`)}</button>
          <button type="button" onClick={() => setOpen(false)} style={{ fontSize: '0.78rem' }}>{t(`${NS}.cancel`)}</button>
        </form>
      )}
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
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [saving, setSaving] = useState(false);
  const [approving, setApproving] = useState(false);
  if (payout.status !== 'pending') return null;
  const approvals = payout.approvals ?? ((payout.mark_paid_first_approver ? 1 : 0) + (payout.mark_paid_second_approver ? 1 : 0));
  const approve = async () => {
    setApproving(true);
    try {
      await axios.post(`/consulting/admin/session-payouts/${payout.id}/approve-mark-paid`, {});
      toast.success(t(`${NS}.markPaidApproved`));
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidApprovalFailed`));
    } finally {
      setApproving(false);
    }
  };
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.patch(`/consulting/admin/session-payouts/${payout.id}/mark-paid`, { method, reference: reference.trim() });
      toast.success(t(`${NS}.markPaidDone`));
      setOpen(false);
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.markPaidFailed`));
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <span className={`consulting-mark-paid-approvals${approvals === 2 ? ' is-complete' : ''}`}>
        {t(`${NS}.markPaidApprovals`, { count: approvals })}
      </span>
      {approvals < 2 ? (
        <button type="button" onClick={approve} disabled={approving} className="consulting-approve-mark-paid">
          {t(`${NS}.approveMarkPaid`)}
        </button>
      ) : !open ? (
        <button type="button" onClick={() => setOpen(true)} style={{ marginInlineStart: '0.4rem', padding: '0.3rem 0.6rem', borderRadius: '5px', border: '1px solid #10B981', background: 'none', color: '#10B981', fontSize: '0.78rem', cursor: 'pointer', fontWeight: 600 }}>
          {t(`${NS}.markPaid`)}
        </button>
      ) : (
        <form onSubmit={submit} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.4rem' }}>
          <label style={{ fontSize: '0.78rem' }}>
            {t(`${NS}.markPaidMethod`)}{' '}
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {MARK_PAID_METHODS.map((m) => <option key={m} value={m}>{t(`${NS}.method_${m}`)}</option>)}
            </select>
          </label>
          <input aria-label={t(`${NS}.markPaidReference`)} placeholder={t(`${NS}.markPaidReference`)} value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} required style={{ fontSize: '0.78rem' }} />
          <button type="submit" disabled={saving} style={{ fontSize: '0.78rem' }}>{t(`${NS}.markPaidConfirm`)}</button>
          <button type="button" onClick={() => setOpen(false)} style={{ fontSize: '0.78rem' }}>{t(`${NS}.cancel`)}</button>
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
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [refunding, setRefunding] = useState(false);
  if (payment.status !== 'completed') return null;
  const submit = async (e) => {
    e.preventDefault();
    setRefunding(true);
    try {
      const res = await axios.post('/consulting/refund', { paymentId: payment.id, reason: reason.trim() });
      if (res.data?.status === 'refund_pending') toast.success(t(`${NS}.refundPending`));
      else toast.success(t(`${NS}.refundDone`));
      setOpen(false);
      setReason('');
      onDone?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.refundFailed`));
    } finally {
      setRefunding(false);
    }
  };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="consulting-refund-button">
        {t(`${NS}.refund`)}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="consulting-refund-form">
      <input aria-label={t(`${NS}.refundReasonPlaceholder`)} placeholder={t(`${NS}.refundReasonPlaceholder`)} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} required className="consulting-refund-input" />
      <button type="submit" disabled={refunding} className="consulting-refund-confirm">{t(`${NS}.refundConfirm`)}</button>
      <button type="button" onClick={() => setOpen(false)} className="consulting-refund-cancel">{t(`${NS}.cancel`)}</button>
    </form>
  );
}

const INVOICE_STATUS_COLORS = {
  sent: '#0EA5E9',
  paid: '#10B981',
  overdue: '#EF4444',
  pending: '#FFA500',
  cancelled: '#6B7280',
};

function formatMoney(cents) {
  return `$${((cents || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function PackageCard({ pkg, onEdit, onToggle }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: pkg.package_name || pkg.name || pkg.tier, description: pkg.description || '', base_price: pkg.base_price || 0, session_count: pkg.session_count || pkg.duration_hours || 1, is_active: pkg.is_active !== false });
  const [saving, setSaving] = useState(false);

  async function saveEdit() {
    // Guard against invalid package data before it ever reaches the server.
    const price = Number(form.base_price);
    const sessionCount = Number(form.session_count);
    if (!form.name.trim()) { toast.error(t(`${NS}.toastNameRequired`)); return; }
    if (!Number.isFinite(price) || price <= 0) { toast.error(t(`${NS}.toastPricePositive`)); return; }
    if (!Number.isInteger(sessionCount) || sessionCount <= 0) { toast.error(t(`${NS}.toastSessionsWhole`)); return; }
    try {
      setSaving(true);
      await onEdit(pkg.id, { ...form, name: form.name.trim(), base_price: price, session_count: sessionCount });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  // Optimistic toggle with rollback: if the PATCH fails, revert the card to
  // the real server state instead of showing a stale activation state.
  async function toggleActive() {
    const next = !form.is_active;
    setForm(f => ({ ...f, is_active: next }));
    try {
      await onToggle(pkg.id, next);
    } catch {
      setForm(f => ({ ...f, is_active: !next }));
    }
  }

  const inputStyle = { width: '100%', padding: '0.5rem 0.75rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.9rem', boxSizing: 'border-box', marginBottom: '0.5rem' };

  return (
    <div style={{ background: 'var(--color-surface)', border: `2px solid ${form.is_active ? 'var(--color-primary)' : 'var(--color-border)'}`, borderRadius: '10px', padding: '1.5rem', position: 'relative', opacity: form.is_active ? 1 : 0.7 }}>
      {!form.is_active && (
        <span style={{ position: 'absolute', top: '1rem', right: '1rem', background: '#6B7280', color: 'white', fontSize: '0.7rem', fontWeight: 700, padding: '0.2rem 0.5rem', borderRadius: '4px', textTransform: 'uppercase' }}>{t(`${NS}.inactive`)}</span>
      )}
      {editing ? (
        <div>
          <label style={{ display: 'block', fontWeight: 600, fontSize: '0.8rem', marginBottom: '0.25rem' }}>{t(`${NS}.editName`)}</label>
          <input style={inputStyle} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          <label style={{ display: 'block', fontWeight: 600, fontSize: '0.8rem', marginBottom: '0.25rem' }}>{t(`${NS}.editPrice`)}</label>
          <input type="number" style={inputStyle} value={form.base_price} onChange={e => setForm({ ...form, base_price: parseInt(e.target.value) || 0 })} />
          <label style={{ display: 'block', fontWeight: 600, fontSize: '0.8rem', marginBottom: '0.25rem' }}>{t(`${NS}.editSessions`)}</label>
          <input type="number" style={inputStyle} value={form.session_count} onChange={e => setForm({ ...form, session_count: parseInt(e.target.value) || 1 })} />
          <label style={{ display: 'block', fontWeight: 600, fontSize: '0.8rem', marginBottom: '0.25rem' }}>{t(`${NS}.editDescription`)}</label>
          <textarea style={{ ...inputStyle, minHeight: '70px', resize: 'vertical', fontFamily: 'inherit' }} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} />
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button onClick={saveEdit} disabled={saving} style={{ padding: '0.5rem 1rem', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer', flex: 1 }}>
              {saving ? t(`${NS}.savingEllipsis`) : t(`${NS}.save`)}
            </button>
            <button onClick={() => setEditing(false)} style={{ padding: '0.5rem 1rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'none', cursor: 'pointer', color: 'var(--color-text)' }}>
              {t(`${NS}.cancel`)}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>{pkg.package_name || pkg.name || pkg.tier}</h3>
            <span style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--color-primary)' }}>{formatMoney(pkg.base_price)}</span>
          </div>
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem', margin: '0.25rem 0 0.75rem' }}>
            {pkg.duration_hours || pkg.session_count || 1} {((pkg.duration_hours || pkg.session_count) === 1) ? t(`${NS}.sessionSingular`) : t(`${NS}.sessionPlural`)}
          </p>
          <p style={{ margin: '0 0 1rem', fontSize: '0.9rem', lineHeight: 1.5 }}>{pkg.description || t(`${NS}.noDescription`)}</p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {pkg.id && (
              <button onClick={() => setEditing(true)} style={{ padding: '0.4rem 0.8rem', borderRadius: '6px', border: '1px solid var(--color-primary)', background: 'none', color: 'var(--color-primary)', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}>
                {t(`${NS}.edit`)}
              </button>
            )}
            <button onClick={toggleActive} style={{ padding: '0.4rem 0.8rem', borderRadius: '6px', border: `1px solid ${form.is_active ? '#EF4444' : '#10B981'}`, background: 'none', color: form.is_active ? '#EF4444' : '#10B981', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer' }}>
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
  // P3-12-F10: price the tiers from the fetched /consulting/packages rows
  // (tier, price_cents/base_price); the hardcoded list is only the fallback.
  const tiers = packages.length > 0
    ? packages.map((p) => ({
        tier: p.tier,
        label: p.package_name || p.name || p.tier,
        price: Number(p.price_cents ?? p.base_price) || 0,
        sessions: p.sessions_count ?? p.duration_hours ?? null,
        description: p.description || '',
      }))
    : FALLBACK_PACKAGE_TIERS;
  const defaultTier = tiers.find((p) => p.tier === 'initial') || tiers[0] || FALLBACK_PACKAGE_TIERS[0];
  const [form, setForm] = useState({ client_email: '', client_name: '', package_tier: defaultTier.tier, amount_cents: defaultTier.price, notes: '' });
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!form.client_email || !form.client_name) { toast.error(t(`${NS}.toastClientRequired`)); return; }
    if (!Number.isFinite(Number(form.amount_cents)) || Number(form.amount_cents) <= 0) { toast.error(t(`${NS}.toastAmountPositive`)); return; }
    try {
      setSaving(true);
      await axios.post('/consulting/admin/invoices/generate-manual', form);
      toast.success(t(`${NS}.toastInvoiceSent`));
      onCreated();
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.error || t(`${NS}.toastInvoiceFailed`));
    } finally {
      setSaving(false);
    }
  }

  const inputStyle = { width: '100%', padding: '0.6rem 0.75rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.9rem', boxSizing: 'border-box' };
  const labelStyle = { display: 'block', fontWeight: 600, marginBottom: '0.35rem', fontSize: '0.85rem' };
  const fieldStyle = { marginBottom: '1rem' };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}>
      <div style={{ background: 'var(--color-surface)', borderRadius: '10px', padding: '2rem', maxWidth: '500px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }}>
        <h2 style={{ margin: '0 0 1.5rem', fontSize: '1.3rem', fontWeight: 700 }}>{t(`${NS}.modalTitle`)}</h2>
        <form onSubmit={handleSubmit}>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t(`${NS}.clientName`)}</label>
            <input style={inputStyle} value={form.client_name} onChange={e => setForm({ ...form, client_name: e.target.value })} required />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t(`${NS}.clientEmail`)}</label>
            <input type="email" style={inputStyle} value={form.client_email} onChange={e => setForm({ ...form, client_email: e.target.value })} required />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t(`${NS}.package`)}</label>
            <select style={inputStyle} value={form.package_tier} onChange={e => {
              const pkg = tiers.find(p => p.tier === e.target.value);
              setForm({ ...form, package_tier: e.target.value, amount_cents: pkg?.price || form.amount_cents });
            }}>
              {tiers.map(p => <option key={p.tier} value={p.tier}>{t(`${NS}.${TIER_I18N[p.tier].labelKey}`)} ({formatMoney(p.price)})</option>)}
            </select>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t(`${NS}.amountCents`)}</label>
            <input type="number" style={inputStyle} value={form.amount_cents} onChange={e => setForm({ ...form, amount_cents: parseInt(e.target.value) || 0 })} />
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>= {formatMoney(form.amount_cents)}</p>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle}>{t(`${NS}.notesOptional`)}</label>
            <textarea style={{ ...inputStyle, minHeight: '70px', resize: 'vertical', fontFamily: 'inherit' }} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={{ padding: '0.6rem 1.25rem', borderRadius: '6px', border: '1px solid var(--color-border)', background: 'none', cursor: 'pointer', color: 'var(--color-text)' }}>{t(`${NS}.cancel`)}</button>
            <button type="submit" disabled={saving} style={{ padding: '0.6rem 1.25rem', borderRadius: '6px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer' }}>
              {saving ? t(`${NS}.generating`) : t(`${NS}.generateAndSend`)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function ConsultingPayments() {
  const { t } = useTranslation();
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
    const [pkgRes, dashRes, purchRes, invRes, payRes, sessPayRes] = await Promise.all([
      axios.get('/consulting/packages', { signal }),
      axios.get('/consulting/admin/dashboard-stats', { signal }),
      axios.get('/consulting/admin/purchases', { signal }),
      axios.get('/consulting/admin/invoices', { signal }),
      axios.get('/consulting/admin/payments', { signal }),
      axios.get('/consulting/admin/session-payouts', { signal }),
    ]);
    return {
      packages: pkgRes.data || [],
      revenueStats: dashRes.data,
      purchases: purchRes.data || [],
      invoices: invRes.data || [],
      payments: payRes.data || [],
      sessionPayouts: sessPayRes.data || [],
    };
  }, []);

  const packages = data?.packages ?? [];
  const purchases = data?.purchases ?? [];
  const invoices = data?.invoices ?? [];
  const payments = data?.payments ?? [];
  const sessionPayouts = data?.sessionPayouts ?? [];
  const revenueStats = data?.revenueStats ?? null;

  async function handleEditPackage(id, form) {
    try {
      await axios.patch(`/consulting/admin/packages/${id}`, form);
      toast.success(t(`${NS}.toastPackageUpdated`));
      reload();
    } catch {
      toast.error(t(`${NS}.toastUpdateFailed`));
    }
  }

  async function handleTogglePackage(id, isActive) {
    try {
      await axios.patch(`/consulting/admin/packages/${id}`, { is_active: isActive });
      toast.success(t(isActive ? `${NS}.toastEnabled` : `${NS}.toastDisabled`));
    } catch {
      toast.error(t(`${NS}.toastToggleFailed`));
      // Rethrow so the PackageCard rolls its optimistic toggle back.
      throw new Error('Failed to toggle package');
    }
  }

  const thStyle = { background: 'var(--color-bg)', padding: '0.85rem 1rem', textAlign: 'left', borderBottom: '2px solid var(--color-border)', fontWeight: 600, fontSize: '0.85rem' };
  const tdStyle = { padding: '0.85rem 1rem', borderBottom: '1px solid var(--color-border)', fontSize: '0.9rem' };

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
      <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '2rem', color: 'var(--color-text-muted)' }}>
        {t(`${NS}.loadingData`)}
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '2rem' }}>
        <AdminErrorState onRetry={reload} />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '1200px', margin: '0 auto', padding: '2rem' }}>
      {/* Breadcrumb */}
      <nav style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '1.25rem' }}>
        <Link to="/admin" style={{ color: 'var(--color-primary)', textDecoration: 'none' }}>{t(`${NS}.crumbAdmin`)}</Link>
        {' / '}
        <Link to="/admin/consulting" style={{ color: 'var(--color-primary)', textDecoration: 'none' }}>{t(`${NS}.crumbConsulting`)}</Link>
        {' / '}
        <span>{t(`${NS}.crumbPayments`)}</span>
      </nav>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.75rem', fontWeight: 700 }}>{t(`${NS}.title`)}</h1>
        <button onClick={() => setShowInvoiceModal(true)} style={{ padding: '0.65rem 1.25rem', borderRadius: '8px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer' }}>
          {t(`${NS}.generateInvoice`)}
        </button>
      </div>

      {/* Revenue Summary */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
        {[
          { labelKey: 'statTotalRevenue', value: formatMoney(revenueStats?.total_revenue_cents), color: '#10B981' },
          { labelKey: 'statActivePackages', value: revenueStats?.active_packages || 0, color: 'var(--color-primary)' },
          { labelKey: 'statPendingPayments', value: formatMoney(revenueStats?.pending_revenue_cents), color: '#FFA500' },
          { labelKey: 'statRefundsIssued', value: formatMoney(revenueStats?.refunded_cents), color: '#EF4444' },
          // G10-1 manual settlement leg (D-1449): gross client payments are
          // not consultant earnings. Settled is what two admins marked paid;
          // awaiting settlement is computed but not yet settled.
          { labelKey: 'statSettledPayouts', value: formatMoney(revenueStats?.settled_session_payout_cents), color: '#10B981' },
          { labelKey: 'statAwaitingSettlement', value: formatMoney(revenueStats?.pending_session_payout_cents), color: '#FFA500' },
        ].map(s => (
          <div key={s.labelKey} style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '1.25rem 1.5rem' }}>
            <p style={{ margin: '0 0 0.25rem', fontSize: '0.78rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t(`${NS}.${s.labelKey}`)}</p>
            <div style={{ fontSize: '1.6rem', fontWeight: 700, color: s.color || 'var(--color-text)' }}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '0.25rem', borderBottom: '1px solid var(--color-border)', marginBottom: '1.75rem' }}>
        <button className={`consulting-payments-tab${activeTab === 'packages' ? ' is-active' : ''}`} onClick={() => setActiveTab('packages')}>{t(`${NS}.tabPackages`)}</button>
        <button className={`consulting-payments-tab${activeTab === 'purchases' ? ' is-active' : ''}`} onClick={() => setActiveTab('purchases')}>{t(`${NS}.tabPurchases`)}</button>
        <button className={`consulting-payments-tab${activeTab === 'payments' ? ' is-active' : ''}`} onClick={() => setActiveTab('payments')}>{t(`${NS}.tabPayments`)}</button>
        <button className={`consulting-payments-tab${activeTab === 'sessionPayouts' ? ' is-active' : ''}`} onClick={() => setActiveTab('sessionPayouts')}>{t(`${NS}.tabSessionPayouts`)}</button>
        <button className={`consulting-payments-tab${activeTab === 'invoices' ? ' is-active' : ''}`} onClick={() => setActiveTab('invoices')}>{t(`${NS}.tabInvoices`)}</button>
      </div>

      {/* Packages Tab */}
      {activeTab === 'packages' && (
        <div>
          {packages.length === 0 ? (
            <div>
              <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>{t(`${NS}.noPackages`)}</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
                {FALLBACK_PACKAGE_TIERS.map(pkg => (
                  <div key={pkg.tier} style={{ background: 'var(--color-surface)', border: '2px solid var(--color-primary)', borderRadius: '10px', padding: '1.5rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.5rem' }}>
                      <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>{t(`${NS}.${TIER_I18N[pkg.tier].labelKey}`)}</h3>
                      <span style={{ fontSize: '1.6rem', fontWeight: 700, color: 'var(--color-primary)' }}>{formatMoney(pkg.price)}</span>
                    </div>
                    <p style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem', margin: '0.25rem 0 0.75rem' }}>{pkg.sessions} {pkg.sessions !== 1 ? t(`${NS}.sessionPlural`) : t(`${NS}.sessionSingular`)}</p>
                    <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.5 }}>{t(`${NS}.${TIER_I18N[pkg.tier].descKey}`)}</p>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1.5rem' }}>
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
          {purchases.length === 0 ? (
            <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '3rem', textAlign: 'center' }}>
              <p style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t(`${NS}.noPurchases`)}</p>
              <p style={{ color: 'var(--color-text-muted)' }}>{t(`${NS}.noPurchasesSub`)}</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', background: 'var(--color-surface)', borderRadius: '10px', overflow: 'hidden' }}>
                <thead>
                  <tr>
                    {['thClient', 'thEmail', 'thPackage', 'thAmount', 'thFulfillment', 'thSessionsLeft', 'thPurchased'].map(h => (
                      <th key={h} style={thStyle}>{t(`${NS}.${h}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {purchases.map(p => (
                    <tr key={p.id}>
                      <td style={{ ...tdStyle, fontWeight: 600 }}>{p.first_name} {p.last_name}</td>
                      <td style={tdStyle}>{p.email}</td>
                      <td style={tdStyle}>{p.package_name || p.service_tier}</td>
                      <td style={tdStyle}>{formatMoney(p.total_cost_cents || p.amount_cents)}</td>
                      <td style={tdStyle}>
                        <span style={{ background: p.status === 'completed' ? '#10B981' : p.status === 'active' ? '#0EA5E9' : '#FFA500', color: 'white', padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.78rem', fontWeight: 600 }}>
                          {statusLabel(PURCHASE_STATUS_I18N, p.status, 'statusActive')}
                        </span>
                      </td>
                      <td style={tdStyle}>{p.sessions_remaining ?? '-'}</td>
                      <td style={{ ...tdStyle, color: 'var(--color-text-muted)', whiteSpace: 'nowrap' }}>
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
          {payments.length === 0 ? (
            <div className="consulting-payments-empty">
              <p className="consulting-payments-empty-title">{t(`${NS}.noPayments`)}</p>
              <p className="consulting-payments-empty-sub">{t(`${NS}.noPaymentsSub`)}</p>
            </div>
          ) : (
            <div className="consulting-payments-table-wrap">
              <table className="consulting-payments-table">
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
                      <td className="consulting-payments-td consulting-payments-td-mono">{p.id}</td>
                      <td className="consulting-payments-td consulting-payments-td-strong">{`${p.payer_first_name || ''} ${p.payer_last_name || ''}`.trim() || p.payer_email || '-'}</td>
                      <td className="consulting-payments-td">{p.service_tier || '-'}</td>
                      <td className="consulting-payments-td consulting-payments-td-strong">{formatMoney(p.amount_cents)}</td>
                      <td className="consulting-payments-td">
                        <span className={`consulting-payments-status${p.status === 'completed' ? ' is-completed' : p.status === 'refunded' ? ' is-refunded' : ' is-other'}`}>
                          {statusLabel(PAYMENT_STATUS_I18N, p.status)}
                        </span>
                        {p.status === 'refunded' && p.refund_reason && (
                          <span className="consulting-payments-refund-note">{p.refund_reason}</span>
                        )}
                      </td>
                      <td className="consulting-payments-td consulting-payments-td-muted">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : '-'}
                      </td>
                      <td className="consulting-payments-td">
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
          <p style={{ color: 'var(--color-text-muted)', fontSize: '0.9rem', margin: '0 0 1.25rem' }}>{t(`${NS}.sessionPayoutsNote`)}</p>
          {sessionPayouts.length === 0 ? (
            <div className="consulting-payments-empty">
              <p className="consulting-payments-empty-title">{t(`${NS}.noSessionPayouts`)}</p>
              <p className="consulting-payments-empty-sub">{t(`${NS}.noSessionPayoutsSub`)}</p>
            </div>
          ) : (
            <div className="consulting-payments-table-wrap">
              <table className="consulting-payments-table">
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
                      <td className="consulting-payments-td consulting-payments-td-strong">{p.consultant_name || p.consultant_email || '-'}</td>
                      <td className="consulting-payments-td">{p.client_name || p.client_email || '-'}</td>
                      <td className="consulting-payments-td">{formatMoney(p.gross_cents)}</td>
                      <td className="consulting-payments-td">{(Number(p.oxsteed_cut_bps) / 100).toFixed(1)}%</td>
                      <td className="consulting-payments-td consulting-payments-td-strong">{formatMoney(p.consultant_share_cents)}</td>
                      <td className="consulting-payments-td">
                        <span className={`consulting-payments-status${p.status === 'paid' ? ' is-completed' : ' is-other'}`}>
                          {statusLabel(SESSION_PAYOUT_STATUS_I18N, p.status)}
                        </span>
                        {p.status === 'paid' && p.paid_reference && (
                          <span className="consulting-payments-refund-note">{t(`${NS}.markPaidReference`)}: {p.paid_reference}</span>
                        )}
                      </td>
                      <td className="consulting-payments-td consulting-payments-td-muted">
                        {p.status === 'paid' ? (p.paid_at ? new Date(p.paid_at).toLocaleDateString() : '-') : t(`${NS}.settlementManual`)}
                      </td>
                      <td className="consulting-payments-td consulting-payments-td-muted">
                        {p.created_at ? new Date(p.created_at).toLocaleDateString() : '-'}
                      </td>
                      <td className="consulting-payments-td">
                        <MarkSessionPayoutPaid payout={p} onDone={reload} />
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
          {invoices.length === 0 ? (
            <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '10px', padding: '3rem', textAlign: 'center' }}>
              <p style={{ fontSize: '1rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t(`${NS}.noInvoices`)}</p>
              <p style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem' }}>{t(`${NS}.noInvoicesSub`)}</p>
              <button onClick={() => setShowInvoiceModal(true)} style={{ padding: '0.65rem 1.5rem', borderRadius: '8px', border: 'none', background: 'var(--color-primary)', color: 'white', fontWeight: 600, cursor: 'pointer' }}>
                {t(`${NS}.generateInvoicePlain`)}
              </button>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', background: 'var(--color-surface)', borderRadius: '10px', overflow: 'hidden' }}>
                <thead>
                  <tr>
                    {['thInvoiceNumber', 'thClient', 'thPackage', 'thAmount', 'thStatus', 'thDueDate', 'thActions'].map(h => (
                      <th key={h} style={thStyle}>{t(`${NS}.${h}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {invoices.map(inv => (
                    <tr key={inv.id}>
                      <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: '0.85rem' }}>{inv.invoice_number}</td>
                      <td style={{ ...tdStyle, fontWeight: 600 }}>{inv.client_name || `${inv.first_name || ''} ${inv.last_name || ''}`.trim() || inv.email}</td>
                      <td style={tdStyle}>{inv.package_name || inv.service_tier || '-'}</td>
                      <td style={{ ...tdStyle, fontWeight: 600 }}>{formatMoney(inv.amount_cents)}</td>
                      <td style={tdStyle}>
                        <span style={{ background: INVOICE_STATUS_COLORS[inv.status] || '#6B7280', color: 'white', padding: '0.2rem 0.6rem', borderRadius: '12px', fontSize: '0.78rem', fontWeight: 600 }}>
                          {statusLabel(INVOICE_STATUS_I18N, inv.status)}
                        </span>
                      </td>
                      <td style={{ ...tdStyle, whiteSpace: 'nowrap', color: 'var(--color-text-muted)' }}>
                        {inv.due_date ? new Date(inv.due_date).toLocaleDateString() : '-'}
                      </td>
                      <td style={tdStyle}>
                        <button
                          onClick={() => handleDownloadInvoice(inv)}
                          style={{ padding: '0.3rem 0.6rem', borderRadius: '5px', border: '1px solid var(--color-primary)', background: 'none', color: 'var(--color-primary)', fontSize: '0.78rem', cursor: 'pointer', fontWeight: 600 }}
                        >
                          {t(`${NS}.download`)}
                        </button>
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
  );
}

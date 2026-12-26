import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { getCsrfToken } from '../../api/csrfToken';
import { collectAdminActionStepup } from '../lib/adminActionStepup';
import { useHasGrant } from '../lib/GrantGuard';
import { formatCreditMinorUnits } from '../../lib/creditCurrency';
import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './FoodAdminOperations.css';

// Pentest fix: this page posts through raw axios, bypassing the shared
// instance's CSRF interceptor, so mutations attach the token themselves
// for cookie sessions.
function csrfHeaders() {
  const token = getCsrfToken();
  return token ? { 'X-CSRF-Token': token } : {};
}
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  FileText,
  Loader2,
  Package,
  RefreshCw,
  RotateCcw,
  UserRound,
  Utensils,
  WalletCards,
  XCircle,
} from 'lucide-react';

function formatMoney(cents, currency) {
  return currency && cents != null ? formatCreditMinorUnits(cents, currency) : '—';
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function humanize(value, notProvidedLabel) {
  if (!value) return notProvidedLabel || 'Not provided';
  return String(value).replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function statusTone(status) {
  switch (String(status || '').toLowerCase()) {
    case 'completed':
    case 'ready':
    case 'paid':
    case 'refunded':
      return 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald';
    case 'confirmed':
    case 'accepted':
    case 'preparing':
    case 'partially_refunded':
      return 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber';
    case 'cancelled':
    case 'failed':
      return 'border-line-rose-500/65 bg-rose-500/10 text-fg-rose';
    default:
      return 'border-line-sky-500/65 bg-sky-500/10 text-fg-sky';
  }
}

function StatusBadge({ children, status }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${statusTone(status)}`}>
      {children}
    </span>
  );
}

function DetailRow({ icon: Icon, label, value, valueClass = 'text-gray-700 dark:text-gray-200' }) {
  return (
    <div className="afood-detail-row">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-fg-gray" />
      <div className="min-w-0">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-fg-gray">{label}</p>
        <p className={`mt-1 break-words text-sm ${valueClass}`}>{value || '—'}</p>
      </div>
    </div>
  );
}

function MetricCard({ icon: Icon, label, value, detail, tone = 'text-fg-white' }) {
  return (
    <div className="admin-experience-panel afood-metric">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-gray-muted">{label}</p>
          <p className={`mt-2 truncate text-xl font-semibold sm:text-2xl ${tone}`}>{value}</p>
        </div>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80">
          <Icon className="h-4 w-4 text-fg-gray dark:text-gray-400" />
        </span>
      </div>
      <p className="mt-2 truncate text-xs text-fg-gray">{detail}</p>
    </div>
  );
}

function SectionCard({ eyebrow, title, detail, icon: Icon, children, className = '' }) {
  return (
    <section className={`admin-experience-panel ${className}`}>
      <div className="flex items-start gap-3">
        {Icon && (
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line-orange-500/55 bg-orange-500/10 text-fg-orange">
            <Icon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0">
          {eyebrow && <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-fg-orange">{eyebrow}</p>}
          <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
          {detail && <p className="mt-1 text-sm leading-6 text-fg-gray-muted">{detail}</p>}
        </div>
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function LoadingState() {
  return (
    <div className="food-experience food-experience--admin afood-page afood-detail mx-auto w-full max-w-[1450px] space-y-6 p-4 pb-10 sm:p-6 lg:p-8" role="status" aria-busy="true">
      <div className="h-5 w-32 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
      <div className="rounded-3xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-6 sm:p-8">
        <div className="h-3 w-24 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
        <div className="mt-4 h-9 w-64 animate-pulse rounded bg-gray-100 dark:bg-gray-800" />
        <div className="mt-3 h-4 w-80 max-w-full animate-pulse rounded bg-white dark:bg-gray-900" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[1, 2, 3, 4].map((item) => <div key={item} className="h-32 animate-pulse rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318]" />)}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
        <div className="h-80 animate-pulse rounded-3xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318]" />
        <div className="h-80 animate-pulse rounded-3xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318]" />
      </div>
    </div>
  );
}

export default function AdminFoodOrderDetail() {
  const { t } = useTranslation();
  const ta = (key, opts = {}) => t(`adminFoodOrderDetail.${key}`, opts);
  const { id } = useParams();
  const navigate = useNavigate();
  const { allowed: canIssueRefund, loading: grantLoading } = useHasGrant('issue_refunds');
  const activeId = useRef(id);
  activeId.current = id;
  const requestRef = useRef(0);
  const [readError, setReadError] = useState('');
  const [readScope, setReadScope] = useState(null);
  const [order, setOrder] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);

  const load = async () => {
    if (activeId.current !== id) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setReadScope(id);
    setReadError('');
    setError('');
    try {
      const { data } = await axios.get(`/api/admin/food-orders/${id}`, {
        params: { purpose: 'admin_detail_view' },
      });
      if (requestId !== requestRef.current || activeId.current !== id) return;
      if (!data.order || String(data.order.id) !== String(id)) {
        setOrder(null); setItems([]); setReadError(ta('notFound')); return;
      }
      setOrder(data.order);
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (err) {
      if (requestId !== requestRef.current || activeId.current !== id) return;
      setOrder(null);
      setItems([]);
      setReadError(err.response?.data?.error || 'We could not load this order. Please try again.');
    } finally {
      if (requestId === requestRef.current && activeId.current === id) setLoading(false);
    }
  };

  useEffect(() => {
    setOrder(null); setItems([]); setNotice(''); setRefundAmount(''); setRefundReason(''); setRefunding(false);
    load();
    return () => { requestRef.current += 1; };
  }, [id]);

  const handleRefund = async () => {
    if (!canIssueRefund || grantLoading || loading || activeId.current !== id || String(order?.id) !== String(id)) return;
    setError('');
    setNotice('');
    if (!refundReason.trim()) {
      setError('A refund reason is required.');
      return;
    }

    const amount = refundAmount.trim() ? Number(refundAmount) : Number(order?.total_cents);
    if (!Number.isInteger(amount) || amount <= 0 || amount > Number(order?.total_cents)) {
      setError(ta('refundAmountInvalid', { max: order?.total_cents || 0 }));
      return;
    }

    setRefunding(true);
    try {
      // Auth audit item 6: the server binds the challenge to the refund
      // amount; a partial refund sends its amount, a full refund sends
      // only the order id and the server binds the remaining total.
      const stepup = await collectAdminActionStepup(axios, '/api/admin/food-orders/stepup-challenges/refund', t, { orderId: id, amountCents: refundAmount.trim() ? amount : undefined });
      if (activeId.current !== id) return;
      const { data } = await axios.post(`/api/admin/food-orders/${id}/refund`, {
        ...stepup,
        amount_cents: refundAmount.trim() ? amount : undefined,
        reason: refundReason.trim(),
      }, { headers: csrfHeaders() });
      if (activeId.current !== id) return;
      setNotice(data?.code === 'money_movement_pending_approval' ? t('adminOpsAudit.refundQueued') : t('adminOpsAudit.refundDone'));
      setRefundAmount('');
      setRefundReason('');
      await load();
    } catch (err) {
      if (activeId.current === id) setError(err.response?.data?.error || err.message || 'The refund could not be recorded.');
    } finally {
      if (activeId.current === id) setRefunding(false);
    }
  };

  const matchingOrder = order && String(order.id) === String(id);
  if (loading || readScope !== id || (!matchingOrder && !readError)) return <LoadingState />;

  if (!matchingOrder || readError) {
    return (
      <div className="food-experience food-experience--admin afood-page afood-detail mx-auto w-full max-w-[900px] space-y-5 p-4 pb-10 sm:p-6 lg:p-8">
        <Link to="/admin/food-orders" className="inline-flex items-center gap-2 text-sm font-semibold text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white">
          <ArrowLeft className="h-4 w-4" /> Back to food orders
        </Link>
        <div role="alert" className="rounded-3xl border border-line-rose-500/65 bg-rose-500/11 p-8 text-center">
          <XCircle className="mx-auto h-9 w-9 text-fg-rose-muted" />
          <h1 className="mt-4 text-xl font-semibold text-gray-900 dark:text-white">{ta('notFound')}</h1>
          <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{readError || 'This order may have been removed or you may not have access to it.'}</p>
          <button type="button" onClick={load} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">
            <RefreshCw className="h-4 w-4" /> Try again
          </button>
        </div>
      </div>
    );
  }

  const canRefund = ['paid', 'partially_refunded'].includes(order.payment_status);
  const currency = order.currency_code || null;
  const metadata = typeof order.metadata === 'string'
    ? (() => { try { return JSON.parse(order.metadata); } catch { return {}; } })()
    : (order.metadata || {});
  const paymentMode = order.payment_mode || metadata.payment_mode || metadata.paymentMode || (order.stripe_payment_intent_id ? 'card' : '—');
  const guestContact = [order.guest_name, order.guest_phone, order.guest_email].filter(Boolean).join(' · ');

  return (
    <div className="food-experience food-experience--admin afood-page afood-detail min-h-full">
      <div className="mx-auto w-full max-w-[1450px] space-y-6 p-4 pb-10 sm:p-6 lg:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/admin/food-orders" className="inline-flex items-center gap-2 text-sm font-semibold text-fg-gray dark:text-gray-400 transition hover:text-gray-900 dark:hover:text-white">
            <ArrowLeft className="h-4 w-4" /> Back to food orders
          </Link>
          <button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-3 py-2 text-sm font-semibold text-gray-700 dark:text-gray-300 transition hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <header className="admin-experience-panel afood-record-header">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-fg-orange-muted">{ta('kicker')}</p>
              <h1 className="admin-experience-heading mt-2">Order #{order.id}</h1>
              <p className="mt-2 flex items-center gap-2 text-sm text-fg-gray dark:text-gray-400"><Utensils className="h-4 w-4 text-fg-orange" /> {order.restaurant_name || ta('restaurantFallback')}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <StatusBadge status={order.status}>{humanize(order.status, ta('notProvided'))}</StatusBadge>
              <StatusBadge status={order.payment_status}>{humanize(order.payment_status, ta('notProvided'))}</StatusBadge>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-veil/10 pt-4 text-xs text-fg-gray-muted">
            <span className="inline-flex items-center gap-2"><CalendarClock className="h-3.5 w-3.5" /> Created {formatDate(order.created_at)}</span>
            {order.updated_at && <span className="inline-flex items-center gap-2"><RefreshCw className="h-3.5 w-3.5" /> Updated {formatDate(order.updated_at)}</span>}
          </div>
        </header>

        {error && (
          <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-rose-500/65 bg-rose-500/12 px-4 py-3 text-sm text-fg-rose">
            <span className="inline-flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" /> {error}</span>
            <button type="button" onClick={load} disabled={loading} className="rounded-lg border border-line-rose-400/65 px-3 py-2 text-xs font-semibold text-fg-rose-strong hover:bg-rose-500/10 disabled:opacity-85">{ta('retry')}</button>
          </div>
        )}
        {notice && <div role="status" aria-live="polite" className="flex items-center gap-2 rounded-2xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" /> {notice}</div>}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard icon={CircleDollarSign} label={ta('orderTotal')} value={formatMoney(order.total_cents, currency)} detail={currency} />
          <MetricCard icon={ClipboardList} label={ta('queueNumber')} value={order.queue_number || '—'} detail={humanize(order.fulfillment_type, ta('notProvided'))} />
          <MetricCard icon={Package} label="Items" value={items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)} detail={`${items.length} line item${items.length === 1 ? '' : 's'}`} />
          <MetricCard icon={CreditCard} label={ta('paymentMode')} value={humanize(paymentMode, ta('notProvided'))} detail={order.stripe_payment_intent_id ? ta('stripeAttached') : ta('noStripeIntent')} />
        </div>

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(320px,0.65fr)]">
          <div className="space-y-6">
            <SectionCard eyebrow="Order contents" title="Items in this order" detail="Review quantities and recorded prices before taking an administrative action." icon={Package}>
              {items.length ? (
                <div className="overflow-hidden rounded-2xl border border-gray-200 dark:border-gray-800">
                  <div className="hidden grid-cols-[minmax(0,1fr)_80px_130px] gap-4 border-b border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60 px-4 py-3 text-[10px] font-bold uppercase tracking-[0.16em] text-fg-gray-muted sm:grid">
                    <span>{ta('itemHeader')}</span><span>{ta('qtyHeader')}</span><span className="text-right">{ta('priceHeader')}</span>
                  </div>
                  <div className="divide-y divide-gray-200 dark:divide-gray-800">
                    {items.map((item) => (
                      <div key={item.id} className="grid gap-2 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_80px_130px] sm:items-center sm:gap-4">
                        <div className="min-w-0"><p className="truncate text-sm font-semibold text-fg-gray-strong">{item.name || ta('unnamedItem')}</p>{item.description && <p className="mt-1 truncate text-xs text-fg-gray-muted">{item.description}</p>}</div>
                        <p className="text-xs text-fg-gray-muted"><span className="sm:hidden">Qty </span>{item.quantity || 0}</p>
                        <p className="text-sm font-semibold text-gray-700 dark:text-gray-200 sm:text-right">{formatMoney(item.price_cents, currency)}</p>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between border-t border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60 px-4 py-4"><span className="text-sm font-semibold text-fg-gray dark:text-gray-400">{ta('orderTotal')}</span><span className="text-lg font-semibold text-gray-900 dark:text-white">{formatMoney(order.total_cents, currency)}</span></div>
                </div>
              ) : <p className="rounded-2xl border border-dashed border-gray-200 dark:border-gray-800 px-4 py-8 text-center text-sm text-fg-gray-muted">{ta('noLineItems')}</p>}
            </SectionCard>

            <SectionCard eyebrow="Customer and fulfillment" title="Order context" detail="The operational details associated with this order." icon={UserRound}>
              <div className="grid gap-3 sm:grid-cols-2">
                <DetailRow icon={UserRound} label={ta('guest')} value={guestContact || ta('noGuestDetails')} />
                <DetailRow icon={Utensils} label="Restaurant" value={order.restaurant_name} />
                <DetailRow icon={ClipboardList} label="Fulfillment" value={humanize(order.fulfillment_type, ta('notProvided'))} />
                <DetailRow icon={Package} label={ta('queueNumber')} value={order.queue_number || ta('notAssigned')} />
              </div>
            </SectionCard>
          </div>

          <div className="space-y-6">
            <SectionCard eyebrow="Payment and audit" title="Payment details" detail="Payment metadata is shown for administrative review." icon={WalletCards}>
              <div className="space-y-3">
                <DetailRow icon={CreditCard} label="Payment status" value={humanize(order.payment_status, ta('notProvided'))} valueClass="font-semibold" />
                <DetailRow icon={WalletCards} label={ta('paymentMode')} value={humanize(paymentMode, ta('notProvided'))} />
                <DetailRow icon={FileText} label={ta('stripeIntent')} value={order.stripe_payment_intent_id || ta('notProvided')} valueClass="font-mono text-xs" />
                <DetailRow icon={CalendarClock} label="Created" value={formatDate(order.created_at)} />
              </div>
            </SectionCard>

            {canRefund && canIssueRefund && !grantLoading ? (
              <section className="admin-experience-panel afood-financial-action">
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line-amber-500/60 bg-amber-500/10 text-fg-amber"><RotateCcw className="h-4 w-4" /></span>
                  <div><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-fg-amber">{ta('financialAction')}</p><h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{ta('refundTitle')}</h2><p className="mt-1 text-sm leading-6 text-fg-gray dark:text-gray-400">{ta('refundWarning')}</p></div>
                </div>
                <div className="mt-5 space-y-4">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">{ta('refundAmount')} <span className="font-normal text-fg-gray-muted">{ta('refundMinorUnits')} · {currency || '—'}</span><input type="number" min="1" max={order.total_cents} step="1" inputMode="numeric" value={refundAmount} onChange={(event) => setRefundAmount(event.target.value)} placeholder={ta('refundFullPlaceholder')} className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray outline-none focus:border-line-amber-400" /></label>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">Reason <span className="text-fg-amber">*</span><textarea value={refundReason} onChange={(event) => setRefundReason(event.target.value)} rows={4} maxLength={500} placeholder="Explain why this refund is being issued" className="mt-2 w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray outline-none focus:border-line-amber-400" /></label>
                  <button type="button" onClick={handleRefund} disabled={refunding} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-gray-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-85">{refunding ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}{refunding ? ta('processingRefund') : ta('issueRefund')}</button>
                </div>
              </section>
            ) : !canRefund ? (
              <section className="admin-experience-panel">
                <div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 text-fg-gray-muted"><CheckCircle2 className="h-4 w-4" /></span><div><p className="text-[10px] font-bold uppercase tracking-[0.2em] text-fg-gray-muted">{ta('financialAction')}</p><h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{ta('refundUnavailable')}</h2><p className="mt-1 text-sm leading-6 text-fg-gray-muted">{ta('refundUnavailableHint')}</p></div></div>
              </section>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-gray-900 pt-2 text-xs text-fg-gray">
          <span>Administrative order detail · access is recorded in the audit log.</span>
          <button type="button" onClick={() => navigate('/admin/food-orders')} className="inline-flex items-center gap-1 text-fg-gray-muted hover:text-gray-900 dark:hover:text-white">Return to all orders <ArrowLeft className="h-3.5 w-3.5 rotate-180" /></button>
        </div>
      </div>
    </div>
  );
}

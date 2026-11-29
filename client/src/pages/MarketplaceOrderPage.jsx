import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

function fmtCents(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return '—';
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(cents) / 100);
}

// Read-only buyer view of one marketplace order. No pay, refund, or
// edit actions live here; the fetch is buyer-scoped on the server.
// Group 1, item 35: the customer can open a return request here. A return
// request records the request only; it never issues a refund.
export default function MarketplaceOrderPage() {
  const { t } = useTranslation();
  const { orderId } = useParams();
  const [order, setOrder] = useState(null);
  const [items, setItems] = useState([]);
  const [fulfillment, setFulfillment] = useState(null);
  const [delays, setDelays] = useState([]);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [payment, setPayment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [returnRequests, setReturnRequests] = useState([]);
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState('');
  const [returnSaving, setReturnSaving] = useState(false);

  const loadReturns = () => {
    api.get(`/orders/${orderId}/return`)
      .then((r) => setReturnRequests(Array.isArray(r.data?.data) ? r.data.data : []))
      .catch(() => setReturnRequests([]));
  };

  async function submitReturn() {
    if (!returnReason.trim()) {
      setReturnError(t('lifePages.order.returnReasonRequired'));
      return;
    }
    setReturnSaving(true);
    setReturnError('');
    try {
      await api.post(`/orders/${orderId}/return`, { reason: returnReason.trim() });
      setReturnReason('');
      setShowReturnForm(false);
      loadReturns();
    } catch (err) {
      setReturnError(err?.response?.data?.error || err?.response?.data?.message || t('lifePages.order.returnFailed'));
    } finally {
      setReturnSaving(false);
    }
  }

  async function cancelReturn(returnId) {
    try {
      await api.post(`/orders/${orderId}/return/${returnId}/cancel`);
      loadReturns();
    } catch {
      // The request list refreshes below; a stale cancel surfaces there.
      loadReturns();
    }
  }

  // Slice 6f (D-842): confirm delivery. State change + audit record
  // only; it moves no money. The order is reloaded after confirming
  // so the delivered stamp and the resolved delay show at once.
  const confirmDelivery = async () => {
    setConfirming(true);
    setConfirmError('');
    try {
      await api.post(`/orders/${orderId}/confirm-delivery`, {});
      setAttempt((a) => a + 1);
    } catch (err) {
      setConfirmError(err?.response?.status === 409
        ? t('lifePages.order.confirmDeliveryConflict')
        : t('lifePages.order.confirmDeliveryFailed'));
    } finally {
      setConfirming(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    setNotFound(false);
    api.get(`/carts/orders/${orderId}`)
      .then((r) => {
        if (cancelled) return;
        setOrder(r.data?.data?.order || null);
        setItems(Array.isArray(r.data?.data?.items) ? r.data.data.items : []);
        setFulfillment(r.data?.data?.fulfillment || null);
        setDelays(Array.isArray(r.data?.data?.delays) ? r.data.data.delays : []);
        setPayment(r.data?.data?.payment || null);
        loadReturns();
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.status === 404) setNotFound(true);
        else setFailed(true);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [orderId, attempt]);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
      <Navbar />
      <main className="flex-1 max-w-3xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
        {loading ? (
          <p className="text-sm" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.loading')}</p>
        ) : notFound ? (
          <div>
            <h1 className="text-2xl font-bold">{t('lifePages.order.notFound')}</h1>
            <p className="text-sm mt-2" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.order.notFoundBody')}</p>
            <Link to="/products" className="text-sm text-orange-400 underline mt-4 inline-block">{t('lifePages.order.backToProducts')}</Link>
          </div>
        ) : failed ? (
          <div role="alert" className="rounded-xl p-4 flex items-center justify-between gap-3" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)' }}>
            <span className="text-sm" style={{ color: '#fca5a5' }}>{t('lifePages.loadFailed')}</span>
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className="shrink-0 text-sm font-semibold text-red-300 underline">{t('common.retry')}</button>
          </div>
        ) : order ? (
          <>
            <div>
              <h1 className="text-3xl font-bold tracking-tight">{t('lifePages.order.title', { id: order.id })}</h1>
              <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
                {order.created_at ? new Date(order.created_at).toLocaleString() : ''} · {t('lifePages.order.statusLabel', { status: order.status })}
              </p>
            </div>

            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.items')}</h2>
              {items.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.order.noItems')}</p>
              ) : (
                <ul className="divide-y">
                  {items.map((it) => (
                    <li key={it.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm truncate">{it.product_name}</div>
                        <div className="text-[11px]" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
                          {t('lifePages.order.quantity', { count: it.quantity })} · {fmtCents(it.unit_price_cents)} {t('lifePages.order.each')}
                          {' · '}{t('lifePages.order.fulfilledLine', { fulfilled: it.fulfilled_quantity ?? 0, quantity: it.quantity })}
                        </div>
                      </div>
                      <div className="text-sm font-semibold whitespace-nowrap">{fmtCents(it.total_price_cents)}</div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 space-y-1 text-sm">
                <div className="flex justify-between"><span>{t('lifePages.order.subtotal')}</span><span>{fmtCents(order.subtotal_cents)}</span></div>
                <div className="flex justify-between"><span>{t('lifePages.order.tax')}</span><span>{fmtCents(order.tax_cents)}</span></div>
                <div className="flex justify-between"><span>{t('lifePages.order.shipping')}</span><span>{fmtCents(order.shipping_cents)}</span></div>
                {Number(order.discount_cents) > 0 && (
                  <div className="flex justify-between"><span>{t('lifePages.order.discount')}</span><span>-{fmtCents(order.discount_cents)}</span></div>
                )}
                <div className="flex justify-between text-base font-bold pt-2 border-t" style={{ borderColor: 'var(--color-border, #1f2937)' }}>
                  <span>{t('lifePages.order.total')}</span><span>{fmtCents(order.total_cents)}</span>
                </div>
              </div>
            </section>

            {/* Slice 6f (D-840): fulfillment state, derived from the
                stored per-line fulfilled quantities. The summary says
                none, partial, or full; the per-line counts above say
                how much of each line is fulfilled. */}
            {fulfillment && (
              <section className="rounded-xl border border-border p-5">
                <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.fulfillmentTitle')}</h2>
                <p className="text-sm">
                  {fulfillment.status === 'full'
                    ? t('lifePages.order.fulfillmentFull')
                    : fulfillment.status === 'partial'
                      ? t('lifePages.order.fulfillmentPartial', { fulfilled: fulfillment.fulfilled_quantity, total: fulfillment.total_quantity })
                      : t('lifePages.order.fulfillmentNone')}
                </p>
              </section>
            )}

            {/* Slice 6f (D-838/D-839): shipment state, stored on the
                order row. A null tracking number means none was
                provided, never an invented one. */}
            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.shipmentTitle')}</h2>
              {order.shipped_at ? (
                <div className="text-sm space-y-1">
                  <div className="flex justify-between"><span>{t('lifePages.order.shippedOn', { date: new Date(order.shipped_at).toLocaleString() })}</span></div>
                  <div className="flex justify-between"><span>{t('lifePages.order.trackingNumber')}</span><span>{order.tracking_number || t('lifePages.order.noTracking')}</span></div>
                </div>
              ) : (
                <p className="text-sm ox-text-muted">{t('lifePages.order.notShipped')}</p>
              )}
              {/* Slice 6f (D-841): an open supplier-flagged delay, with
                  the reason and the supplier's message. */}
              {delays.length > 0 && (
                <div role="alert" className="mt-4 rounded-lg p-3 text-sm ox-alert-warning">
                  <p className="font-semibold">{t('lifePages.order.delayTitle')}</p>
                  <p>{t(`lifePages.order.delayReasonLabels.${delays[0].reason}`)}</p>
                  <p className="ox-text-muted">{delays[0].message}</p>
                </div>
              )}
              {/* Slice 6f (D-842): confirm delivery once the order has
                  shipped. The delivered stamp shows once confirmed. */}
              {order.status === 'processing' && (
                <div className="mt-4 space-y-2">
                  {confirmError && (
                    <p className="text-sm text-red-400">{confirmError}</p>
                  )}
                  <button onClick={confirmDelivery} disabled={confirming} className="text-sm font-semibold text-orange-400 hover:text-orange-300 disabled:text-gray-600">
                    {t('lifePages.order.confirmDelivery')}
                  </button>
                </div>
              )}
              {order.status === 'completed' && order.delivered_at && (
                <p className="text-sm mt-4 ox-text-muted">{t('lifePages.order.deliveredOn', { date: new Date(order.delivered_at).toLocaleString() })}</p>
              )}
            </section>

            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.payment')}</h2>
              {payment ? (
                <div className="text-sm space-y-1">
                  <div className="flex justify-between"><span>{t('lifePages.order.paymentStatus')}</span><span>{payment.status}</span></div>
                  <div className="flex justify-between"><span>{t('lifePages.order.paymentReference')}</span><span className="break-all">{payment.payment_intent_id}</span></div>
                  <div className="flex justify-between"><span>{t('lifePages.order.paymentAmount')}</span><span>{fmtCents(payment.amount_cents)}</span></div>
                </div>
              ) : (
                <p className="text-sm" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.order.noPayment')}</p>
              )}
            </section>

            {/* Group 1, item 35: return requests. A request records the
                return; it never issues a refund. */}
            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.returnsTitle')}</h2>
              {returnRequests.length > 0 && (
                <ul className="space-y-2 mb-3">
                  {returnRequests.map((rr) => (
                    <li key={rr.id} className="text-sm flex items-start justify-between gap-3">
                      <span>
                        {t('lifePages.order.returnStatus', { status: rr.status })}
                        {rr.reason ? ` · ${rr.reason}` : ''}
                        {rr.admin_note ? ` · ${rr.admin_note}` : ''}
                      </span>
                      {rr.status === 'requested' && (
                        <button type="button" onClick={() => cancelReturn(rr.id)} className="shrink-0 text-sm text-orange-400 underline">
                          {t('common.cancel')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {['paid', 'processing', 'completed'].includes(order.status)
                && !returnRequests.some((rr) => ['requested', 'approved'].includes(rr.status)) && (
                <>
                  {!showReturnForm ? (
                    <button
                      type="button"
                      onClick={() => setShowReturnForm(true)}
                      className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold"
                    >
                      {t('lifePages.order.requestReturn')}
                    </button>
                  ) : (
                    <div className="flex flex-col gap-2">
                      <label htmlFor="return-reason" className="text-sm font-medium">{t('lifePages.order.returnReasonLabel')}</label>
                      <textarea
                        id="return-reason"
                        rows={3}
                        maxLength={1000}
                        value={returnReason}
                        onChange={(e) => setReturnReason(e.target.value)}
                        placeholder={t('lifePages.order.returnReasonPlaceholder')}
                        className="rounded-lg border border-border p-2 text-sm bg-transparent"
                      />
                      <p className="text-xs text-muted">
                        {t('lifePages.order.returnNoRefundNote')}
                      </p>
                      {returnError && <p role="alert" className="text-sm text-red-300">{returnError}</p>}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={submitReturn}
                          disabled={returnSaving}
                          className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-semibold disabled:opacity-50"
                        >
                          {t('lifePages.order.submitReturn')}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setShowReturnForm(false); setReturnError(''); }}
                          className="px-4 py-2 rounded-xl border border-border text-sm"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
              {!['paid', 'processing', 'completed'].includes(order.status) && returnRequests.length === 0 && (
                <p className="text-sm text-muted">
                  {t('lifePages.order.returnNotAvailable')}
                </p>
              )}
            </section>
          </>
        ) : null}
      </main>
      <Footer />
    </div>
  );
}

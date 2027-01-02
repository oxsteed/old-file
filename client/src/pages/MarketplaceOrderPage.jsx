import {fulfillmentCopy} from '../components/marketplace/fulfillmentCopy';
import CourierMerchandiseReceipt from '../components/marketplace/CourierMerchandiseReceipt';
import ManualRefundEvidence from '../components/marketplace/ManualRefundEvidence';
import RecurringBillingEvidence from '../components/marketplace/RecurringBillingEvidence';
import { useEffect, useState, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import { formatMoney } from '../shared/money.js';

function fmtCents(cents, currency = 'USD', locale = 'en') {
  if (cents == null || Number.isNaN(Number(cents))) return '—';
  return formatMoney(Number(cents), currency || 'USD', locale);
}

// MK-07: dates in the app language, without seconds.
function fmtDate(value, locale) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale === 'ht' ? 'fr-HT' : locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

const ORDER_STATUSES = ['pending', 'paid', 'processing', 'completed', 'cancelled', 'refunded'];
const PAYMENT_STATUSES = [
  'requires_payment_method', 'requires_confirmation', 'requires_action',
  'processing', 'succeeded', 'canceled', 'cancelled',
];
const RETURN_STATUSES = [
  'requested', 'approved', 'declined', 'cancelled', 'return_shipped',
  'received', 'replacement_shipped', 'refunded',
];

// Read-only buyer view of one marketplace order. No pay, refund, or
// edit actions live here; the fetch is buyer-scoped on the server.
// Group 1, item 35: the customer can open a return request here. A return
// request records the request only; it never issues a refund.
const hubOrderCopy={
 en:['Hub Station order record','The original HTG order amount is shown here. Use Hub Orders for current payment holds, Station collection, and returns.','Open Hub Orders','Hub order actions are currently unavailable.'],
 fr:['Reçu de commande en station Hub','Le montant initial en HTG est affiché ici. Consultez les commandes Hub pour les réservations de fonds, les retraits et les retours.','Ouvrir les commandes Hub','Les actions de commande Hub sont actuellement indisponibles.'],
 ht:['Dosye kòmann estasyon Hub','Montan kòmann orijinal la an HTG parèt isit la. Gade Kòmann Hub pou rezèvasyon lajan, retrè nan estasyon ak retou.','Louvri Kòmann Hub','Aksyon kòmann Hub pa disponib kounye a.'],
 es:['Registro de pedido de estación Hub','Aquí figura el importe original en HTG. Consulta Pedidos Hub para las retenciones, la recogida y las devoluciones.','Abrir Pedidos Hub','Las acciones de pedidos Hub no están disponibles ahora.'],
 ar:['سجل طلب محطة Hub','يُعرض هنا مبلغ الطلب الأصلي بعملة HTG. راجع طلبات Hub لحجز الأموال والاستلام من المحطة والإرجاع.','افتح طلبات Hub','إجراءات طلبات Hub غير متاحة حاليًا.'],
};
const hubDeskAvailable=import.meta.env.VITE_HUB_OPERATIONS==='true'&&import.meta.env.VITE_HUB_COMMERCE==='true'&&import.meta.env.VITE_HUB_TRIAL!=='true';
export default function MarketplaceOrderPage() {
  const { user }=useAuth(),{orderId}=useParams();
  return <MarketplaceOrderContent key={JSON.stringify([user?.id||null,orderId])}/>;
}
function MarketplaceOrderContent() {
  const { t, i18n } = useTranslation();
  const { orderId } = useParams();
  const [order, setOrder] = useState(null);
  const [items, setItems] = useState([]);
  const [suborders,setSuborders]=useState([]);
  const [fulfillment, setFulfillment] = useState(null);
  const [delays, setDelays] = useState([]);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [payment, setPayment] = useState(null);
  const [cashback, setCashback] = useState(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [cancelOpen,setCancelOpen]=useState(false),[cancelBusy,setCancelBusy]=useState(false),[cancelOutcome,setCancelOutcome]=useState('');
  const cancelLock=useRef(false);
  async function cancelMarketplaceOrder(){
    if(cancelLock.current||!cancelOpen)return;cancelLock.current=true;setCancelBusy(true);setCancelOutcome('');
    try{
      const response=await api.post(`/orders/${orderId}/cancel`,{});
      if(response.status===202&&response.data?.pending===true)setCancelOutcome('pending');
      else if(response.data?.success===true&&['cancelled','refunded'].includes(response.data?.data?.status))setCancelOutcome('complete');
      else throw Error();
      setCancelOpen(false);setAttempt(n=>n+1);
    }catch{setCancelOutcome('error');}finally{cancelLock.current=false;setCancelBusy(false);}
  }
  const [returnRequests, setReturnRequests] = useState([]);
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState('');
  const [returnSaving, setReturnSaving] = useState(false);
  // Slice 6h (786): which delivered units the buyer returns, per line.
  // A line with nothing delivered cannot be returned.
  const [selectedReturnLines, setSelectedReturnLines] = useState({});
  // Slice 6h (786/789): the receipt for one return — lines, events,
  // replacement — loaded on expand, never guessed from the list row.
  const [expandedReturnId, setExpandedReturnId] = useState(null);
  const [returnReceipts, setReturnReceipts] = useState({});
  const [receiptLoading, setReceiptLoading] = useState(false);
  // Slice 6h (789): the buyer ships an approved return back.
  const [shipBackTracking, setShipBackTracking] = useState('');
  const [shipBackError, setShipBackError] = useState('');
  const [shipBackSaving, setShipBackSaving] = useState(false);

  const toggleReturnLine = (itemId, fulfilled) => {
    setSelectedReturnLines((prev) => {
      const next = { ...prev };
      if (next[itemId]) delete next[itemId];
      else next[itemId] = Math.max(1, Number(fulfilled) || 1);
      return next;
    });
  };

  const setReturnLineQuantity = (itemId, fulfilled, value) => {
    const qty = Math.max(1, Math.min(Number(fulfilled) || 1, parseInt(value, 10) || 1));
    setSelectedReturnLines((prev) => ({ ...prev, [itemId]: qty }));
  };

  const loadReturnReceipt = async (returnId) => {
    if (expandedReturnId === String(returnId)) {
      setExpandedReturnId(null);
      return;
    }
    setExpandedReturnId(String(returnId));
    if (returnReceipts[returnId]) return;
    setReceiptLoading(true);
    try {
      const r = await api.get(`/orders/${orderId}/return/${returnId}`);
      if (r.data?.data) setReturnReceipts((prev) => ({ ...prev, [returnId]: r.data.data }));
    } catch {
      // The list row still shows the status; the receipt retries on
      // the next expand.
    } finally {
      setReceiptLoading(false);
    }
  };

  async function shipBackReturn(returnId) {
    setShipBackSaving(true);
    setShipBackError('');
    try {
      await api.post(`/orders/${orderId}/return/${returnId}/ship-back`, {
        trackingNumber: shipBackTracking.trim() || undefined,
      });
      setShipBackTracking('');
      const r = await api.get(`/orders/${orderId}/return/${returnId}`);
      if (r.data?.data) setReturnReceipts((prev) => ({ ...prev, [returnId]: r.data.data }));
      loadReturns();
    } catch (err) {
      setShipBackError(err?.response?.data?.error || err?.response?.data?.message || t('lifePages.order.returnShipBackFailed'));
    } finally {
      setShipBackSaving(false);
    }
  }

  const isHubOrder=Boolean(order?.hub_marketplace_order_id);
  const hubText=hubOrderCopy[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||hubOrderCopy.en;
  const currency = isHubOrder ? (order.currency_code==='HTG'?'HTG':null) : payment?.currency || 'USD';
  const money = (cents, cur) => isHubOrder&&!currency?'—':fmtCents(cents, cur || currency, i18n.language);
  const date = (value) => fmtDate(value, i18n.language);
  const statusLabel = (status) => (ORDER_STATUSES.includes(status)
    ? t(`lifePages.order.statuses.${status}`)
    : status);
  const paymentStatusLabel = (status) => (PAYMENT_STATUSES.includes(status)
    ? t(`lifePages.order.paymentStatuses.${status}`)
    : status);
  const returnStatusLabel = (status) => (RETURN_STATUSES.includes(status)
    ? t(`lifePages.order.returnStatuses.${status}`)
    : status);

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
      const lines = Object.entries(selectedReturnLines).map(([itemId, quantity]) => ({
        itemId: Number(itemId),
        quantity: Number(quantity),
      }));
      if(!lines.length){setReturnError(t('marketplaceReturn.selectReceived'));return;}
      await api.post(`/orders/${orderId}/return`, {
        reason: returnReason.trim(),
        lines,
      });
      setReturnReason('');
      setSelectedReturnLines({});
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
  const confirmDelivery = async (shipmentId) => {
    setConfirming(true);
    setConfirmError('');
    try {
      await api.post(shipmentId?`/orders/${orderId}/shipments/${shipmentId}/confirm`:`/orders/${orderId}/confirm-delivery`, {});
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
        setSuborders(Array.isArray(r.data?.data?.suborders)?r.data.data.suborders:[]);
        setItems(Array.isArray(r.data?.data?.items) ? r.data.data.items : []);
        setFulfillment(r.data?.data?.fulfillment || null);
        setDelays(Array.isArray(r.data?.data?.delays) ? r.data.data.delays : []);
        setPayment(r.data?.data?.payment || null);
        setCashback(r.data?.data?.cashback || null);
        if(!r.data?.data?.order?.hub_marketplace_order_id)loadReturns();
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
            <Link to="/products" className="text-sm text-fg-orange-muted underline mt-4 inline-block">{t('lifePages.order.backToProducts')}</Link>
          </div>
        ) : failed ? (
          <div role="alert" className="rounded-xl p-4 flex items-center justify-between gap-3" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)' }}>
            <span className="text-sm" style={{ color: '#fca5a5' }}>{t('lifePages.loadFailed')}</span>
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className="shrink-0 text-sm font-semibold text-fg-red underline">{t('common.retry')}</button>
          </div>
        ) : order ? (
          <>
            <div>
              <h1 className="text-3xl font-bold tracking-tight">{t('lifePages.order.title', { id: order.id })}</h1>
              <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
                {date(order.created_at)} · {isHubOrder?hubText[0]:t('lifePages.order.statusLabel', { status: statusLabel(order.status) })}
              </p>
            </div>

            {isHubOrder&&<section className="rounded-xl border border-border p-5" data-track-private aria-label={hubText[0]}>
              <h2 className="text-lg font-semibold mb-3">{hubText[0]}</h2><p>{hubText[1]}</p>
              {hubDeskAvailable?<Link to={`/products?hubOrders=1&hubOrder=${encodeURIComponent(order.hub_marketplace_order_id)}`} className="text-fg-orange-muted underline" data-track-private>{hubText[2]}</Link>:<p role="status">{hubText[3]}</p>}
            </section>}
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
                          {t('lifePages.order.quantity', { count: it.quantity })} · {money(it.unit_price_cents)} {t('lifePages.order.each')}
                          {!isHubOrder&&<> {' · '}{t('lifePages.order.fulfilledLine', { fulfilled: it.fulfilled_quantity ?? 0, quantity: it.quantity })}</>}
                        </div>
                      </div>
                      <div className="text-sm font-semibold whitespace-nowrap">{money(it.total_price_cents)}</div>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 space-y-1 text-sm">
                <div className="flex justify-between"><span>{t('lifePages.order.subtotal')}</span><span>{money(order.subtotal_cents)}</span></div>
                <div className="flex justify-between"><span>{t('lifePages.order.tax')}</span><span>{money(order.tax_cents)}</span></div>
                <div className="flex justify-between"><span>{t('lifePages.order.shipping')}</span><span>{money(order.shipping_cents)}</span></div>
                {Number(order.discount_cents) > 0 && (
                  <div className="flex justify-between"><span>{t('lifePages.order.discount')}</span><span>-{money(order.discount_cents)}</span></div>
                )}
                <div className="flex justify-between text-base font-bold pt-2 border-t" style={{ borderColor: 'var(--color-border, #1f2937)' }}>
                  <span>{t('lifePages.order.total')}</span><span>{money(order.total_cents)}</span>
                </div>
                {cashback?.pending_minor > 0 && (
                  <div className="text-sm text-green-700 dark:text-green-300">
                    {t('paymentRail.cashbackOrderPending', {
                      amount: money(cashback.pending_minor, cashback.currency_code),
                      date: cashback.vest_at ? date(cashback.vest_at) : '',
                    })}
                  </div>
                )}
                {cashback?.vested_minor > 0 && (
                  <div className="text-sm text-green-700 dark:text-green-300">
                    {t('paymentRail.cashbackOrderVested', { amount: money(cashback.vested_minor, cashback.currency_code) })}
                  </div>
                )}
              </div>
            </section>

            {!isHubOrder&&<>
            {!order.hub_marketplace_order_id&&['pending','paid'].includes(order.status)&&cancelOutcome!=='pending'&&<section className="space-y-2" data-track-private>
              {!cancelOpen?<button type="button" className="border border-line-red-500 rounded px-3 py-2 text-fg-red" onClick={()=>setCancelOpen(true)} data-track-private>{t('orders.cancelOrder')}</button>:<div className="border border-border rounded p-3 space-y-2"><p>{t('orders.confirmCancel')}</p><button type="button" className="rounded bg-solid-red text-on-solid px-3 py-2 disabled:opacity-85" disabled={cancelBusy} onClick={cancelMarketplaceOrder} data-track-private>{t('common.confirm')}</button>{' '}<button type="button" disabled={cancelBusy} onClick={()=>setCancelOpen(false)} data-track-private>{t('common.cancel')}</button></div>}
            </section>}
            {cancelOutcome==='pending'&&<p role="status">{t('common.processing')} <button type="button" onClick={()=>{setAttempt(n=>n+1);setCancelOutcome('');}} data-track-private>{t('common.retry')}</button></p>}
            {cancelOutcome==='complete'&&<p role="status">{t('orders.cancelSuccess')}</p>}
            {cancelOutcome==='error'&&<p role="alert">{t('orders.cancelError')}</p>}
            {import.meta.env.VITE_MARKETPLACE_RECURRING_RECONCILIATION==='true'&&<RecurringBillingEvidence orderId={orderId} enabled={true}/>}
            {order.payment_method==='manual_direct'&&<ManualRefundEvidence orderId={orderId} onChanged={()=>setAttempt(n=>n+1)}/>}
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
            {!suborders.length && order.fulfillment_method === 'pickup' && (
              <section className="rounded-xl border border-border p-5">
                <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.pickupTitle')}</h2>
                <div className="text-sm space-y-1">
                  {order.pickup_code && (
                    <div className="flex justify-between"><span>{t('lifePages.order.pickupCode')}</span><span className="font-bold">{order.pickup_code}</span></div>
                  )}
                  {order.pickup_window_start && order.pickup_window_end && (
                    <div className="flex justify-between gap-3"><span>{t('lifePages.order.pickupWindow')}</span><span>{date(order.pickup_window_start)} - {date(order.pickup_window_end)}</span></div>
                  )}
                  <p>{order.pickup_ready_at
                    ? t('lifePages.order.pickupReady', { date: date(order.pickup_ready_at) })
                    : t('lifePages.order.pickupNotReady')}</p>
                </div>
              </section>
            )}

            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.shipmentTitle')}</h2>
              {suborders.length ? suborders.map(child=>{const c=fulfillmentCopy(i18n.language);return <article key={child.id} className="space-y-2 border-b border-border pb-3 mb-3"><h3>{c.sellerOrder} #{child.id}{child.seller_name&&<> · {child.seller_name}</>} · {c[child.fulfillment_state]||child.fulfillment_state}</h3>{child.items.map(item=><p key={item.id}>{item.product_name}{item.variant_label_snapshot&&<> · {item.variant_label_snapshot}</>}{item.variant_sku_snapshot&&<> · <bdi>{item.variant_sku_snapshot}</bdi></>} · {c.received}: {item.received_quantity}/{item.quantity}</p>)}<CourierMerchandiseReceipt orderId={orderId} child={child} onChanged={()=>setAttempt(n=>n+1)}/>{child.shipments.map(parcel=><div className="space-y-1 border border-border rounded p-2" key={parcel.id}><p>{c.parcel} · {parcel.received_at?c.received:parcel.method==='pickup'?t('lifePages.order.pickupTitle'):c.shipping}</p>{parcel.tracking_number&&<p>{parcel.carrier} · <bdi>{parcel.tracking_number}</bdi></p>}{parcel.method==='pickup'&&order.pickup_window_start&&order.pickup_window_end&&<p>{t('lifePages.order.pickupWindow')}: {date(order.pickup_window_start)} – {date(order.pickup_window_end)}</p>}{parcel.pickup_location&&<address className="not-italic">{Object.values(parcel.pickup_location).filter(Boolean).join(', ')}</address>}{parcel.pickup_code&&<p>{t('lifePages.order.pickupCode')}: <strong><bdi>{parcel.pickup_code}</bdi></strong></p>}{parcel.received_at&&<p>{date(parcel.received_at)}</p>}{parcel.method==='shipping'&&!parcel.received_at&&(['paid','processing'].includes(child.status)||(['refunded','cancelled'].includes(child.status)&&child.fulfillment_state==='shipping'))&&<button type="button" disabled={confirming} onClick={()=>confirmDelivery(parcel.id)}>{c.confirmReceipt}</button>}</div>)}</article>;}) : order.shipped_at ? (
                <div className="text-sm space-y-1">
                  <div className="flex justify-between"><span>{t('lifePages.order.shippedOnClear', { date: date(order.shipped_at) })}</span></div>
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
              {suborders.length>0&&confirmError&&<p role="alert">{confirmError}</p>}
              {!suborders.length && order.fulfillment_method!=='pickup' && order.status === 'processing' && order.shipped_at && (
                <div className="mt-4 space-y-2">
                  {confirmError && (
                    <p className="text-sm text-fg-red-muted">{confirmError}</p>
                  )}
                  <button onClick={()=>confirmDelivery()} disabled={confirming} className="text-sm font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray">
                    {t('lifePages.order.confirmDelivery')}
                  </button>
                </div>
              )}
              {order.status === 'completed' && order.delivered_at && (
                <p className="text-sm mt-4 ox-text-muted">{t('lifePages.order.deliveredOnClear', { date: date(order.delivered_at) })}</p>
              )}
            </section>

            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.payment')}</h2>
              {payment ? (
                <div className="text-sm space-y-1">
                  <div className="flex justify-between"><span>{t('lifePages.order.paymentStatus')}</span><span>{paymentStatusLabel(payment.status)}</span></div>
                  <div className="flex justify-between"><span>{t('lifePages.order.paymentReference')}</span><span className="break-all">{payment.payment_intent_id}</span></div>
                  <div className="flex justify-between"><span>{t('lifePages.order.paymentAmount')}</span><span>{money(payment.amount_cents)}</span></div>
                </div>
              ) : (
                <p className="text-sm" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.order.noPayment')}</p>
              )}
            </section>

            {/* Group 1, item 35: return requests. A request records the
                return; it never issues a refund. Slice 6h (786/789):
                the receipt shows the stored lines, the transition
                timeline, and the replacement; an approved return can
                be shipped back from here. */}
            <section className="rounded-xl border border-border p-5">
              <h2 className="text-lg font-semibold mb-3">{t('lifePages.order.returnsTitle')}</h2>
              {returnRequests.length > 0 && (
                <ul className="space-y-3 mb-3">
                  {returnRequests.map((rr) => {
                    const receipt = returnReceipts[rr.id];
                    const expanded = expandedReturnId === String(rr.id);
                    return (
                      <li key={rr.id} className="text-sm border border-border rounded-lg p-3">
                        <div className="flex items-start justify-between gap-3">
                          <span>
                            {t('lifePages.order.returnStatus', { status: returnStatusLabel(rr.status) })}
                            {rr.reason ? ` · ${rr.reason}` : ''}
                            {rr.admin_note ? ` · ${rr.admin_note}` : ''}
                            {rr.supplier_note ? ` · ${rr.supplier_note}` : ''}
                          </span>
                          <span className="flex gap-2 shrink-0">
                            <button type="button" onClick={() => loadReturnReceipt(rr.id)} className="text-sm text-fg-orange-muted underline">
                              {expanded ? t('lifePages.order.returnReceiptHide') : t('lifePages.order.returnReceiptToggle')}
                            </button>
                            {rr.status === 'requested' && (
                              <button type="button" onClick={() => cancelReturn(rr.id)} className="text-sm text-fg-orange-muted underline">
                                {t('common.cancel')}
                              </button>
                            )}
                          </span>
                        </div>
                        {expanded && (
                          <div className="mt-3 space-y-3">
                            {receiptLoading && !receipt ? (
                              <p className="text-sm text-muted">{t('lifePages.loading')}</p>
                            ) : receipt ? (
                              <>
                                <p className="text-sm text-muted">
                                  {t('lifePages.order.returnTrackingState', { state: t(`lifePages.order.returnTrackingStates.${receipt.tracking_state}`) })}
                                </p>
                                {receipt.return_tracking_number && (
                                  <p className="text-sm text-muted">
                                    {t('lifePages.order.returnTrackingNumber', { tracking: receipt.return_tracking_number })}
                                  </p>
                                )}
                                {receipt.lines.length > 0 && (
                                  <div>
                                    <p className="font-semibold text-sm mb-1">{t('lifePages.order.returnReceiptLines')}</p>
                                    <ul className="space-y-1">
                                      {receipt.lines.map((line) => (
                                        <li key={line.id} className="text-sm">
                                          {line.product_name} · {t('lifePages.order.returnLineQuantity', { quantity: line.quantity, fulfilled: line.fulfilled_quantity })}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {receipt.events.length > 0 && (
                                  <div>
                                    <p className="font-semibold text-sm mb-1">{t('lifePages.order.returnReceiptEvents')}</p>
                                    <ul className="space-y-1">
                                      {receipt.events.map((ev) => (
                                        <li key={ev.id} className="text-sm text-muted">
                                          {t(`lifePages.order.returnEventLabels.${ev.event}`)}
                                          {' · '}
                                          {date(ev.created_at)}
                                          {ev.note ? ` · ${ev.note}` : ''}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {receipt.replacement && (
                                  <div>
                                    <p className="font-semibold text-sm mb-1">{t('lifePages.order.returnReplacementTitle')}</p>
                                    <p className="text-sm">
                                      {receipt.replacement.product_name || receipt.replacement.kit_name}
                                      {' · '}
                                      {t('lifePages.order.returnLineQuantity', { quantity: receipt.replacement.quantity, fulfilled: receipt.replacement.quantity })}
                                      {' · '}
                                      {t(`lifePages.order.returnReplacementStates.${receipt.replacement.status}`)}
                                      {receipt.replacement.tracking_number ? ` · ${receipt.replacement.tracking_number}` : ''}
                                    </p>
                                  </div>
                                )}
                                {receipt.status === 'approved' && (
                                  <div className="flex flex-col gap-2 border-t border-[var(--color-border,#1f2937)] pt-3">
                                    <label htmlFor={`shipback-${receipt.id}`} className="text-sm font-medium">{t('lifePages.order.returnShipBackTrackingLabel')}</label>
                                    <input
                                      id={`shipback-${receipt.id}`}
                                      type="text"
                                      maxLength={255}
                                      value={shipBackTracking}
                                      onChange={(e) => setShipBackTracking(e.target.value)}
                                      placeholder={t('lifePages.order.returnShipBackTrackingPlaceholder')}
                                      className="rounded-lg border border-border p-2 text-sm bg-transparent"
                                    />
                                    {shipBackError && <p role="alert" className="text-sm text-fg-red">{shipBackError}</p>}
                                    <div>
                                      <button
                                        type="button"
                                        onClick={() => shipBackReturn(receipt.id)}
                                        disabled={shipBackSaving}
                                        className="px-4 py-2 rounded-xl bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold disabled:opacity-85"
                                      >
                                        {t('lifePages.order.returnShipBackSubmit')}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </>
                            ) : null}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {['paid', 'processing', 'completed'].includes(order.status)
                && items.some(it=>Number(it.returnable_quantity||0)>0) && (
                <>
                  {!showReturnForm ? (
                    <button
                      type="button"
                      onClick={() => setShowReturnForm(true)}
                      className="px-4 py-2 rounded-xl bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold"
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
                      {items.some((it) => Number(it.returnable_quantity || 0) > 0) && (
                        <div>
                          <p className="text-sm font-medium mb-1">{t('lifePages.order.returnLinesTitle')}</p>
                          <ul className="space-y-2">
                            {items.filter((it) => Number(it.returnable_quantity || 0) > 0).map((it) => (
                              <li key={it.id} className="flex items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  id={`return-line-${it.id}`}
                                  checked={Boolean(selectedReturnLines[it.id])}
                                  disabled={Object.keys(selectedReturnLines).some(id=>{const other=items.find(x=>String(x.id)===id);return other&&(String(other.suborder_id||'')!==String(it.suborder_id||'')||(!it.seller_business_id&&String(other.affiliate_program_id||'')!==String(it.affiliate_program_id||'')));})}
                                  onChange={() => toggleReturnLine(it.id, it.returnable_quantity)}
                                />
                                <label htmlFor={`return-line-${it.id}`} className="flex-1 min-w-0 truncate">
                                  {it.product_name} · {t('lifePages.order.fulfilledLine', { fulfilled: it.fulfilled_quantity ?? 0, quantity: it.quantity })}
                                </label>
                                {selectedReturnLines[it.id] && (
                                  <input
                                    type="number"
                                    min={1}
                                    max={Number(it.returnable_quantity) || 1}
                                    value={selectedReturnLines[it.id]}
                                    onChange={(e) => setReturnLineQuantity(it.id, it.returnable_quantity, e.target.value)}
                                    aria-label={t('lifePages.order.returnLineQuantityLabel')}
                                    className="w-16 rounded-lg border border-border p-1 text-sm bg-transparent"
                                  />
                                )}
                              </li>
                            ))}
                          </ul>
                          <p className="text-xs text-muted mt-1">{t('marketplaceReturn.singleSellerHint')}</p>
                        </div>
                      )}
                      <p className="text-xs text-muted">
                        {t('lifePages.order.returnNoRefundNote')}
                      </p>
                      {returnError && <p role="alert" className="text-sm text-fg-red">{returnError}</p>}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={submitReturn}
                          disabled={returnSaving}
                          className="px-4 py-2 rounded-xl bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold disabled:opacity-85"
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
            </>}
          </>
        ) : null}
      </main>
      <Footer />
    </div>
  );
}

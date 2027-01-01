import { useModalFocus } from '../hooks/useModalFocus';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Link, useLocation, useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock3,
  CreditCard,
  HelpCircle,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
  Ticket,
  XCircle,
} from 'lucide-react';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import OrderErrorBoundary from '../components/OrderErrorBoundary';
import { createMessageRequestId } from '../lib/messageRequestId';
import { parseDisputeAmount } from '../utils/disputeAmount.mjs';
import { formatMoney as formatMinor } from '../shared/money.js';
import { formatCents, formatDateTime } from '../lib/format';
import {
  cancelFoodOrder,
  createFoodOrderDispute,
  deleteFoodOrderReview,
  getFoodCancelPreview,
  getFoodOrder,
  submitFoodOrderReview,
  updateFoodOrderReview,
} from '../api/food';
import './OrderDetailsPage.css';
import '../styles/FoodExperience.css';
import './FoodOrderJourney.css';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import { formatMinorUnits } from './food/foodShared';

const STATUS_GROUPS = {
  positive: new Set(['paid', 'ready', 'completed', 'delivered', 'picked_up']),
  active: new Set(['processing', 'received', 'accepted', 'preparing']),
  negative: new Set(['cancelled', 'refunded', 'failed']),
};

function statusTone(status) {
  const value = String(status || '').toLowerCase();
  if (STATUS_GROUPS.positive.has(value)) return 'positive';
  if (STATUS_GROUPS.active.has(value)) return 'active';
  if (STATUS_GROUPS.negative.has(value)) return 'negative';
  return 'pending';
}
function statusIcon(status) {
  const tone = statusTone(status);
  if (tone === 'positive') return CheckCircle2;
  if (tone === 'negative') return XCircle;
  if (tone === 'active') return RefreshCw;
  return Clock3;
}

function statusText(status, t) {
  const key = String(status || 'pending').toLowerCase();
  return t(`orders.statusLabels.${key}`, {
    defaultValue: key.replace(/_/g, ' ').replace(/^\w/, (character) => character.toUpperCase()),
  });
}

function itemName(item, t) {
  return item.name || item.itemName || t('food.order.yourOrder');
}

function displayOrderMoney(amount, options) {
  return options.food ? formatMinorUnits(amount, options.currency, options.locale) : formatCents(amount, { currency: options.currency });
}

function itemTotal(item, currencyOptions) {
  return displayOrderMoney(
    item.total_price_cents ?? item.lineTotalCents ?? (Number(item.unit_price_cents || 0) * Number(item.quantity || 0)),
    currencyOptions,
  );
}

function itemUnitPrice(item, currencyOptions) {
  const unitPrice = item.unit_price_cents ?? (
    Number(item.lineTotalCents || item.total_price_cents || 0) / Math.max(Number(item.quantity || 1), 1)
  );
  return displayOrderMoney(unitPrice, currencyOptions);
}

function addressText(address) {
  if (!address) return '';
  if (typeof address === 'string') return address;
  return [address.name, address.line1, address.line2, address.city, address.state, address.postal_code || address.zip, address.country]
    .filter(Boolean)
    .join(', ');
}

function DetailLine({ icon: Icon, label, children }) {
  return (
    <div className="order-details-line">
      <Icon size={16} aria-hidden="true" />
      <div>
        <span>{label}</span>
        <strong>{children || '—'}</strong>
      </div>
    </div>
  );
}

function SummaryCard({ icon: Icon, label, value, detail, tone = '' }) {
  return (
    <div className={`order-details-summary-card ${tone ? `tone-${tone}` : ''}`}>
      <div className="order-details-summary-icon"><Icon size={18} aria-hidden="true" /></div>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </div>
  );
}

export default function OrderDetailsPage() {
  const {user}=useAuth();const params=useParams(),location=useLocation();
  const food=location.pathname.startsWith('/food/orders/');
  return (
    <OrderErrorBoundary componentNameKey="orderErrorBoundary.componentNames.orderDetails">
      <OrderDetailsPageContent key={food?JSON.stringify([user?.id||null,params.orderId||params.id]):'marketplace'} />
    </OrderErrorBoundary>
  );
}

function OrderDetailsPageContent() {
  const { t, i18n } = useTranslation();
  const params = useParams();
  const orderId = params.orderId || params.id;
  const navigate = useNavigate();
  const location = useLocation();
  const isFoodOrder = location.pathname.startsWith('/food/orders/');
  const {user}=useAuth();
  const foodAlive=useRef(true),foodReadSeq=useRef(0),previewSeq=useRef(0),cancelLock=useRef(false),cancelKey=useRef(null),cancelDialog=useRef(null);
  useEffect(()=>{foodAlive.current=true;return()=>{foodAlive.current=false;++foodReadSeq.current;++previewSeq.current;};},[]);
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [liveStatus, setLiveStatus] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpDialog = useModalFocus(helpOpen,()=>setHelpOpen(false));
  const [helpMessage, setHelpMessage] = useState('');
  const [helpSending, setHelpSending] = useState(false);
  const [helpSent, setHelpSent] = useState(false);
  // Food-order cancel: preview first (the server's refund amount, never a
  // guess), then confirm. The marketplace cancel route 404s for food orders.
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelPreview, setCancelPreview] = useState(null);
  const [cancelPreviewLoading, setCancelPreviewLoading] = useState(false);
  const [cancelPreviewError, setCancelPreviewError] = useState(null);
  const [cancelResult, setCancelResult] = useState(null);
  const [cancelError, setCancelError] = useState(null);
  // Food-order review (completed orders only, one per order, server-enforced).
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewBody, setReviewBody] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewDone, setReviewDone] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  // Structured food-order dispute intake (job-scoped disputes do not cover
  // food orders): opens a restaurant support case linked to this order.
  const disputeAttempt = useRef(null);
  const disputeLock = useRef(false);
  const [disputeMode, setDisputeMode] = useState(false);
  const [disputeIssueType, setDisputeIssueType] = useState('missing_item');
  const [disputeResolution, setDisputeResolution] = useState('refund');
  const [disputeAmount, setDisputeAmount] = useState('');
  const [disputeDescription, setDisputeDescription] = useState('');
  const [disputeSending, setDisputeSending] = useState(false);
  const [disputeResult, setDisputeResult] = useState(null);
  const [disputeError, setDisputeError] = useState(null);

  const loadOrder = async () => {
    const seq=++foodReadSeq.current;
    const current=()=>!isFoodOrder||(foodAlive.current&&seq===foodReadSeq.current);
    try {
      setLoading(true);
      setError(null);
      if (isFoodOrder) {
        const next=await getFoodOrder(orderId);if(!current())return;if(!next||String(next.id)!==String(orderId))throw Error('Order unavailable');setOrder(next);
      } else {
        const response = await api.get(`/orders/${orderId}`);
        setOrder(response.data.data);
      }
    } catch (err) {
      if(current())setError(err.response?.data?.error || t('orders.loadError'));
    } finally {
      if(current())setLoading(false);
    }
  };

  useEffect(() => { loadOrder(); }, [isFoodOrder, orderId]);

  // Food orders cancel through their own endpoint (the marketplace handler
  // 404s for them). The server transition allows cancelling until the order
  // is completed; the preview is the final word on cancellability.
  const FOOD_CANCELLABLE_STATUSES = ['received', 'accepted', 'preparing', 'ready'];
  const canCancelFood = isFoodOrder && order && FOOD_CANCELLABLE_STATUSES.includes(String(order.status || '').toLowerCase());

  const closeFoodCancel=()=>{
    if(cancelLock.current)return;
    ++previewSeq.current;setCancelOpen(false);
  };
  const openFoodCancel = async () => {
    if(!canCancelFood||cancelLock.current||!foodAlive.current)return;
    const seq=++previewSeq.current;
    setCancelOpen(true);
    setCancelPreview(null);
    setCancelPreviewError(null);
    setCancelResult(null);
    setCancelError(null);
    setCancelPreviewLoading(true);
    try {
      const preview=await getFoodCancelPreview(orderId);
      if(!foodAlive.current||seq!==previewSeq.current)return;
      const minor=value=>(typeof value==='number'||(typeof value==='string'&&/^\d+$/.test(value)))&&Number.isSafeInteger(Number(value))&&Number(value)>=0;
      if(String(preview?.orderId)!==String(orderId)||preview?.currencyCode!==order.currency_code||
        typeof preview?.cancellable!=='boolean'||typeof preview?.requiresRestaurantConsent!=='boolean'||
        !['totalCents','refundCents','bonusRefundCents','prepCancelFeeCents'].every(key=>minor(preview[key])))throw Error(t('foodAcceptance.cancelPreviewUnavailable'));
      setCancelPreview(preview);
    } catch (err) {
      if(foodAlive.current&&seq===previewSeq.current)setCancelPreviewError(typeof err.response?.data?.error==='string'?err.response.data.error:err.response?.data?.error?.message||err.message||t('orders.cancelError'));
    } finally {
      if(foodAlive.current&&seq===previewSeq.current)setCancelPreviewLoading(false);
    }
  };

  const confirmFoodCancel = async () => {
    if(cancelLock.current||!foodAlive.current||!canCancelFood||!cancelPreview?.cancellable||
      cancelPreview.requiresRestaurantConsent||String(cancelPreview.orderId)!==String(orderId)||
      cancelPreview.currencyCode!==order.currency_code||cancelPreview.status!==order.status)return;
    cancelLock.current=true;setCancelLoading(true);setCancelError(null);
    const storageKey='oxs:food-cancel-intent:'+JSON.stringify([user?.id||null,String(orderId)]);
    try {
      // An ambiguous response must retry the identical unchanged cancel
      // action; the tab-scoped key never authorizes a different actor/order.
      if(!cancelKey.current){try{cancelKey.current=sessionStorage.getItem(storageKey);}catch{}}
      if(!cancelKey.current){cancelKey.current=globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(36).slice(2)}`;try{sessionStorage.setItem(storageKey,cancelKey.current);}catch{}}
      const result=await cancelFoodOrder(orderId,{},cancelKey.current);
      if(!foodAlive.current)return;
      if(!result?.order||String(result.order.id)!==String(orderId)||result.order.status!=='cancelled')throw Error(t('orders.cancelError'));
      setCancelResult(result);
      cancelKey.current=null;try{sessionStorage.removeItem(storageKey);}catch{}
      await loadOrder();
    } catch (err) {
      if(foodAlive.current)setCancelError(typeof err.response?.data?.error==='string'?err.response.data.error:err.response?.data?.error?.message||err.message||t('orders.cancelError'));
    } finally {
      cancelLock.current=false;if(foodAlive.current)setCancelLoading(false);
    }
  };
  useEffect(()=>{
    if(!cancelOpen||!isFoodOrder||loading)return;
    const panel=cancelDialog.current,opener=document.activeElement;if(!panel)return;
    panel.focus({preventScroll:true});
    const listener=e=>{
      if(e.key==='Escape'){e.preventDefault();if(!cancelLock.current)closeFoodCancel();return;}
      if(e.key!=='Tab')return;
      const nodes=[...panel.querySelectorAll('button:not([disabled]),a[href]')].filter(el=>el.getClientRects().length>0);
      const first=nodes[0],last=nodes.at(-1),active=document.activeElement;
      if(!nodes.length){e.preventDefault();return;}
      if(active===panel||!panel.contains(active)){e.preventDefault();(e.shiftKey?last:first).focus();}
      else if(e.shiftKey&&active===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&active===last){e.preventDefault();first.focus();}
    };
    document.addEventListener('keydown',listener);
    return()=>{document.removeEventListener('keydown',listener);if(opener?.isConnected)opener.focus({preventScroll:true});};
  },[cancelOpen,isFoodOrder,loading]);

  useEffect(() => {
    if (order?.review) {
      setReviewRating(Number(order.review.rating) || 5);
      setReviewBody(String(order.review.body || ''));
      setReviewDone(true);
    } else {
      setReviewDone(Boolean(order?.has_review));
    }
  }, [order?.id, order?.has_review, order?.review]);

  const submitFoodReview = async () => {
    if (reviewSubmitting) return;
    setReviewSubmitting(true);
    try {
      if (order?.review || reviewDone) {
        await updateFoodOrderReview(orderId, { rating: reviewRating, body: reviewBody.trim() || undefined });
      } else {
        await submitFoodOrderReview(orderId, { rating: reviewRating, body: reviewBody.trim() || undefined });
      }
      setReviewDone(true);
      await loadOrder();
    } catch (err) {
      setReviewError(err.response?.data?.error || err.message || null);
    } finally {
      setReviewSubmitting(false);
    }
  };

  const deleteFoodReview = async () => {
    if (reviewSubmitting) return;
    setReviewSubmitting(true);
    try {
      await deleteFoodOrderReview(orderId, {});
      setReviewDone(false);
      setReviewBody('');
      await loadOrder();
    } catch (err) {
      setReviewError(err.response?.data?.error || err.message || null);
    } finally {
      setReviewSubmitting(false);
    }
  };

  const submitFoodDispute = async () => {
    if (disputeSending || disputeLock.current || !disputeDescription.trim()) return;
    const locale = i18n.resolvedLanguage || i18n.language;
    const code = order?.currency_code || order?.currency;
    const amountCents = disputeResolution === 'partial_refund' ? parseDisputeAmount(disputeAmount, code, locale) : undefined;
    if (disputeResolution === 'partial_refund' && amountCents == null) return;
    disputeLock.current = true;
    setDisputeSending(true);
    setDisputeError(null);
    try {
      const payload = {
        orderId: Number(orderId),
        restaurantId: order?.restaurant_id,
        issueType: disputeIssueType,
        requestedResolution: disputeResolution,
        requestedRefundAmountCents: amountCents,
        description: disputeDescription.trim(),
      };
      // Reuse the exact original request after uncertain delivery.
      if (!disputeAttempt.current || disputeAttempt.current.payload.orderId !== payload.orderId) {
        disputeAttempt.current = { payload, key: createMessageRequestId() };
      }
      const result = await createFoodOrderDispute(disputeAttempt.current.payload, disputeAttempt.current.key);
      setDisputeResult(result?.case || result);
      disputeAttempt.current = null;
    } catch (err) {
      const status = err.response?.status;
      if (status >= 400 && 500 > status && status !== 409) disputeAttempt.current = null;
      setDisputeError(err.response?.data?.error || err.message || null);
    } finally {
      disputeLock.current = false;
      setDisputeSending(false);
    }
  };
  const currencyOptions = { currency: order?.currency_code || order?.currency || 'USD', food: isFoodOrder, locale: i18n.resolvedLanguage || i18n.language };
  const supportUrl = isFoodOrder && order
    ? `/support?orderId=${order.id}${order.tracking_token ? `&token=${order.tracking_token}` : ''}`
    : `/support?orderId=${orderId}`;

  const handleHelpSubmit = async () => {
    if (!helpMessage.trim() || helpSending) return;
    setHelpSending(true);
    try {
      const context = isFoodOrder && order
        ? `Order #${order.id} (${order.restaurant_name || 'restaurant'}) - Status: ${order.status}, Total: ${displayOrderMoney(order.total_cents, currencyOptions)}. Items: ${(order.items || []).map(i => `${i.quantity}x ${i.item_name || i.name}`).join(', ')}`
        : `Order #${orderId}`;
      await api.post('/support/public/conversations', {
        message: `[${context}] ${helpMessage.trim()}`,
        clientRequestId: `order-help-${orderId}-${Date.now()}`,
      });
      setHelpSent(true);
      setHelpMessage('');
    } catch (err) {
      // Fall back to the support page on error
      navigate(supportUrl);
    } finally {
      setHelpSending(false);
    }
  };

  const handleBackToOrders = () => {
    // If the user arrived here from the orders list (or anywhere in-app),
    // browser-back preserves their scroll position and filters.
    // On direct entry (email link, bookmark), fall back to the orders list.
    if (window.history.state && window.history.state.idx > 0) {
      navigate(-1);
    } else {
      navigate('/orders');
    }
  };

  const handleOrderAgain = () => {
    const restaurantId = order?.restaurant_id || order?.restaurantId;
    if (restaurantId && isFoodOrder) {
      navigate(`/food/restaurants/${restaurantId}`, { state: { reorderOrder: order } });
    } else {
      navigate('/restaurants');
    }
  };
  const paymentMethodLabel = (() => {
    const raw = String(order?.payment_method || order?.paymentMode || order?.payment_mode || '').toLowerCase();
    const keyMap = {
      card: 'orders.paymentMethods.card',
      card_payment: 'orders.paymentMethods.card',
      bank_transfer: 'orders.paymentMethods.bankTransfer',
      cash: 'orders.paymentMethods.cash',
      restaurant_credit: 'orders.paymentMethods.restaurantCredit',
      wallet_credit: 'orders.paymentMethods.restaurantCredit',
      direct_payment: 'orders.paymentMethods.directPayment',
      direct: 'orders.paymentMethods.directPayment',
      off_platform: 'orders.paymentMethods.directPayment',
      pay_at_restaurant: 'orders.paymentMethods.payAtRestaurant',
      pay_in_person: 'orders.paymentMethods.payAtRestaurant',
    };
    if (keyMap[raw]) return t(keyMap[raw]);
    if (order?.transaction) return t('orders.paymentMethods.processor', 'Processor payment');
    return t('orders.paymentMethods.unrecorded', 'Unrecorded');
  })();

  useEffect(() => {
    if (!isFoodOrder || !orderId || ['completed','delivered','cancelled','canceled','refunded','picked_up'].includes(order?.status)) return undefined;
    let active=true;
    const interval = setInterval(async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const updated = await getFoodOrder(orderId);
        if(!active||!foodAlive.current||String(updated?.id)!==String(orderId)||cancelLock.current)return;
        setLiveStatus(updated.status);
        if (updated.status !== order?.status) setOrder(updated);
      } catch {
        // The page keeps the last known state when a background refresh fails.
      }
    }, 30000);
    return () => {active=false;clearInterval(interval);};
  }, [isFoodOrder, orderId, order?.status]);

  if (loading) {
    return (
      <PageShell>
        <div className={`order-details-page${isFoodOrder ? ' food-experience' : ''}`}>
          <div className="order-details-wrap">
            <div className="order-details-skeleton order-details-skeleton-back" />
            <div className="order-details-skeleton order-details-skeleton-hero" />
            <div className="order-details-skeleton-grid"><div /><div /><div /><div /></div>
            <div className="order-details-skeleton-content"><div /><div /></div>
          </div>
        </div>
      </PageShell>
    );
  }

  if (error || !order) {
    return (
      <PageShell>
        <div className={`order-details-page${isFoodOrder ? ' food-experience' : ''}`}>
          <div className="order-details-wrap order-details-centered-state">
            <XCircle size={42} aria-hidden="true" />
            <p className="order-details-kicker">{t('common.error')}</p>
            <h1>{order ? t('common.error') : t('orders.notFound')}</h1>
            <p>{error || t('orders.notFound')}</p>
            <div className="order-details-error-actions">
              <button type="button" className="orders-btn orders-btn-primary" onClick={loadOrder} data-track="ui.74ee342991.1">
                <RefreshCw size={16} /> {t('common.retry', 'Retry')}
              </button>
              <button type="button" className="orders-btn" onClick={handleBackToOrders} data-track="ui.74ee342991.2">
                <ArrowLeft size={16} /> {t('orders.backToOrders')}
              </button>
            </div>
          </div>
        </div>
      </PageShell>
    );
  }

  const effectiveStatus = liveStatus || order.status;
  const StatusIcon = statusIcon(effectiveStatus);
  const items = Array.isArray(order.items) ? order.items : [];
  const totalItems = items.reduce((total, item) => total + Number(item.quantity || 0), 0);
  // Delivery orders store their address inside metadata.deliveryAddress, not
  // on top-level columns; read it before inferring fulfillment from absence.
  const deliveryAddress = order.metadata?.deliveryAddress || order.metadata?.delivery_address || null;
  const address = addressText(order.shipping_address || order.delivery_address || deliveryAddress);
  const deliveryInstructions = typeof deliveryAddress === 'object' ? deliveryAddress?.instructions || deliveryAddress?.notes || '' : '';
  const fulfillment = order.fulfillment_type || order.fulfillmentType || (address ? 'delivery' : 'pickup');

  return (
    <PageShell>
      <PageMeta title={`${t('orders.order')} #${orderId}`} />
      <div className={`order-details-page${isFoodOrder ? ' food-experience' : ''}`}>
        <div className="order-details-wrap">
          <div className="order-details-topbar">
            <button type="button" className="order-details-back" onClick={handleBackToOrders} data-track="ui.74ee342991.3"><ArrowLeft size={16} /> {t('orders.backToOrders')}</button>
            <button type="button" className="orders-btn" onClick={loadOrder} disabled={loading} data-track="ui.74ee342991.4"><RefreshCw size={16} className={loading ? 'orders-spin' : ''} /> {t('common.refresh')}</button>
          </div>

          <header className="order-details-hero">
            <div>
              <p className="orders-kicker">{isFoodOrder ? t('orders.foodKicker') : t('orders.order')}</p>
              {isFoodOrder && <TenantIdentity name={order.restaurant_name} logoUrl={order.restaurant_logo_url} fallbackName={t('orders.restaurantOrder')} headingLevel={null} size="md" />}
              <h1>{!isFoodOrder && order.restaurant_name ? `${order.restaurant_name} · ` : ''}{t('orders.order')} #{order.id}</h1>
              <p>{t('orders.placedOn')} {formatDateTime(order.created_at, { month: 'long' })}</p>
            </div>
            <div className={`order-details-status tone-${statusTone(effectiveStatus)}`}>
              <StatusIcon size={18} aria-hidden="true" />
              <span>{statusText(effectiveStatus, t)}</span>
            </div>
          </header>

          {error && <div role="alert" className="order-details-alert"><XCircle size={17} /> {error}<button type="button" onClick={loadOrder} data-track="ui.74ee342991.5">{t('common.tryAgain')}</button></div>}

          <section className="order-details-summary" aria-label={t('orders.summaryAriaLabel')}>
            <SummaryCard icon={ShoppingBag} label={t('orders.items')} value={totalItems || '—'} detail={isFoodOrder ? undefined : `${items.length} ${items.length === 1 ? 'line item' : 'line items'}`} />
            <SummaryCard icon={CreditCard} label={t('checkout.total')} value={displayOrderMoney(order.total_cents, currencyOptions)} detail={paymentMethodLabel} tone="accent" />
            <SummaryCard icon={MapPin} label={t('orders.fulfillment')} value={String(fulfillment).replace(/_/g, ' ')} detail={order.queue_number ? `${t('orders.orderNumber')} ${order.queue_number}` : t('orders.notSet')} />
            <SummaryCard icon={CalendarClock} label={t('orders.date')} value={formatDateTime(order.created_at, { month: 'short', day: 'numeric' })} detail={order.updated_at ? `${t('orders.updated')} ${formatDateTime(order.updated_at)}` : ''} />
          </section>

          <div className="order-details-grid">
            <main className="order-details-main">
              <section className="order-details-card">
                <div className="order-details-card-head"><div><p className="order-details-card-kicker">{t('orders.items')}</p><h2>{t('orders.orderItems')}</h2></div><span>{totalItems} {t('orders.items')}</span></div>
                <div className="order-details-items">
                  {items.length ? items.map((item) => (
                    <div key={item.id || `${itemName(item, t)}-${item.quantity}`} className="order-details-item">
                      <div className="order-details-item-qty">{item.quantity || 0}×</div>
                      <div className="order-details-item-copy">
                        <strong>{itemName(item, t)}</strong>
                        {item.description && <p>{item.description}</p>}
                        {item.specialInstructions && <small>{item.specialInstructions}</small>}
                        <span>{itemUnitPrice(item, currencyOptions)} {t('common.each')}</span>
                      </div>
                      <b>{itemTotal(item, currencyOptions)}</b>
                    </div>
                  )) : <div className="order-details-empty-inline"><Package size={24} /><p>{t('orders.noItems')}</p></div>}
                </div>
              </section>

              {Array.isArray(order.suborders) && order.suborders.length > 0 && (
                <section className="order-details-card">
                  <div className="order-details-card-head"><div><p className="order-details-card-kicker">{t('orders.subordersTitle')}</p><h2>{t('orders.subordersTitle')}</h2></div><span>{order.suborders.length}</span></div>
                  <div className="order-details-lines">
                    {order.suborders.map((sub) => (
                      <DetailLine key={sub.id} icon={Package} label={sub.seller_business_name || t('orders.suborderSeller')}>
                        {displayOrderMoney(sub.total_cents, currencyOptions)}
                        {Number(sub.credit_paid_minor) > 0
                          ? ` · ${t('orders.creditAllocation')}: ${displayOrderMoney(sub.credit_paid_minor, currencyOptions)}`
                          : ''}
                        {` · ${statusText(sub.status, t)}`}
                        {import.meta.env.VITE_DELIVERY_SOURCE_BINDINGS_ENABLED==='true' && order.fulfillment_method==='shipping' && !isFoodOrder && (
                          <div><Link className="order-details-link" to={'/delivery?sourceType=marketplace_suborder&sourceId='+encodeURIComponent(String(sub.id))+'&leg=dispatch'}>{t('delivery.source.linkedSource')}</Link></div>
                        )}
                      </DetailLine>
                    ))}
                    {order.manual_payment && (
                      <p role="note">{t('orders.manualNotGuaranteed')}</p>
                    )}
                  </div>
                </section>
              )}

              {isFoodOrder && String(order.status || '').toLowerCase() === 'completed' && (
                <section className="order-details-card">
                  <div className="order-details-card-head"><div><p className="order-details-card-kicker">{t('orders.review')}</p><h2>{reviewDone ? t('orders.reviewDone') : t('orders.reviewTitle')}</h2></div></div>
                  <div className="order-details-lines">
                    {reviewDone && order.review?.response && (
                      <p>{t('orders.reviewResponse', { response: order.review.response })}</p>
                    )}
                    <div role="radiogroup" aria-label={t('orders.reviewTitle')}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          role="radio"
                          aria-checked={reviewRating === star}
                          onClick={() => setReviewRating(star)}
                          className="orders-btn"
                          data-track="ui.74ee342991.15"
                        >
                          {star <= reviewRating ? '★' : '☆'}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={reviewBody}
                      onChange={(e) => setReviewBody(e.target.value)}
                      placeholder={t('orders.reviewPlaceholder')}
                      rows={4}
                      maxLength={2000}
                      className="order-help-textarea"
                    />
                    {reviewError && <p role="alert">{reviewError}</p>}
                    <div className="order-help-actions">
                      {reviewDone && (
                        <button type="button" className="orders-btn" onClick={deleteFoodReview} disabled={reviewSubmitting} data-track="ui.74ee342991.16">
                          {t('orders.reviewDelete')}
                        </button>
                      )}
                      <button type="button" className="orders-btn orders-btn-primary" onClick={submitFoodReview} disabled={reviewSubmitting} data-track="ui.74ee342991.17">
                        {reviewSubmitting ? t('common.sending') : t('orders.reviewSubmit')}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {(address || order.table_label || order.fulfillment_type) && (
                <section className="order-details-card">
                  <div className="order-details-card-head"><div><p className="order-details-card-kicker">{t('orders.fulfillment')}</p><h2>{t('orders.deliveryDetails')}</h2></div></div>
                  <div className="order-details-lines">
                    <DetailLine icon={MapPin} label={t('orders.fulfillment')}>{String(fulfillment).replace(/_/g, ' ')}</DetailLine>
                    {address && <DetailLine icon={MapPin} label={t('orders.shippingAddress')}>{address}</DetailLine>}
                    {deliveryInstructions && <DetailLine icon={MapPin} label={t('orders.deliveryInstructions')}>{deliveryInstructions}</DetailLine>}
                    {order.table_label && <DetailLine icon={Ticket} label={t('food.order.table')}>{order.table_label}</DetailLine>}
                    {order.queue_number && <DetailLine icon={Package} label={t('orders.orderNumber')}>#{order.queue_number}</DetailLine>}
                  </div>
                </section>
              )}
            </main>

            <aside className="order-details-sidebar">
              <section className="order-details-card order-details-price-card">
                <div className="order-details-card-head"><div><p className="order-details-card-kicker">{t('orders.orderSummary')}</p><h2>{t('checkout.total')}</h2></div></div>
                <dl className="order-details-price-list">
                  <div><dt>{t('checkout.subtotal')}</dt><dd>{displayOrderMoney(order.subtotal_cents, currencyOptions)}</dd></div>
                  {order.tax_cents > 0 && <div><dt>{t('checkout.tax')}</dt><dd>{displayOrderMoney(order.tax_cents, currencyOptions)}</dd></div>}
                  {(order.shipping_cents > 0 || order.delivery_fee_cents > 0) && <div><dt>{t('orders.shipping')}</dt><dd>{displayOrderMoney(order.shipping_cents || order.delivery_fee_cents, currencyOptions)}</dd></div>}
                  {order.service_fee_cents > 0 && <div><dt>{t('orders.serviceFee')}</dt><dd>{displayOrderMoney(order.service_fee_cents, currencyOptions)}</dd></div>}
                  {order.tip_cents > 0 && <div><dt>{t('orders.tip')}</dt><dd>{displayOrderMoney(order.tip_cents, currencyOptions)}</dd></div>}
                  {order.discount_cents > 0 && <div className="is-discount"><dt>{t('orders.discount')}</dt><dd>-{displayOrderMoney(order.discount_cents, currencyOptions)}</dd></div>}
                  <div className="is-total"><dt>{t('checkout.total')}</dt><dd>{displayOrderMoney(order.total_cents, currencyOptions)}</dd></div>
                </dl>
              </section>

              {(order.transaction || order.payment_method || order.payment_mode || order.payment_status) && (
                <section className="order-details-card">
                  <div className="order-details-card-head"><div><p className="order-details-card-kicker">{t('orders.payment')}</p><h2>{t('orders.paymentDetails')}</h2></div></div>
                  <div className="order-details-lines">
                    <DetailLine icon={CreditCard} label={t('orders.paymentMethod')}>{paymentMethodLabel}</DetailLine>
                    {order.payment_status && <DetailLine icon={CheckCircle2} label={t('orders.status')}>{String(order.payment_status).replace(/_/g, ' ')}</DetailLine>}
                    {order.transaction?.payment_intent_id && <DetailLine icon={Ticket} label={t('orders.transactionId')}><span className="order-details-mono">{order.transaction.payment_intent_id}</span></DetailLine>}
                  </div>
                </section>
              )}

              <section className="order-details-actions">
                {canCancelFood && <button type="button" className="orders-btn orders-btn-danger" onClick={openFoodCancel} data-track="ui.74ee342991.18"><XCircle size={16} /> {t('orders.cancelOrder')}</button>}
                {isFoodOrder && order?.tracking_token && <button type="button" className="orders-btn orders-btn-primary" onClick={() => navigate(`/food/track/${order.tracking_token}`)} data-track="ui.74ee342991.7"><RefreshCw size={16} /> {t('food.order.liveStatus')}</button>}
                <button type="button" className="orders-btn" onClick={() => setHelpOpen(true)} data-track="ui.74ee342991.8"><HelpCircle size={16} /> {t('orders.getHelp')}</button>
                {isFoodOrder && !['cancelled', 'refunded'].includes(String(order.status || '').toLowerCase()) && <button type="button" className="orders-btn" onClick={handleOrderAgain} data-track="ui.74ee342991.9"><RotateCcw size={16} /> {t('food.restaurant.orderAgain')}</button>}
                <button type="button" className="orders-btn" onClick={handleBackToOrders} data-track="ui.74ee342991.10"><ArrowLeft size={16} /> {t('orders.backToOrders')}</button>
              </section>
            </aside>
          </div>
          {isFoodOrder && <PoweredByOxSteed />}
        </div>
      </div>

      {helpOpen && (
        <div className={`order-help-overlay${isFoodOrder ? ' food-experience' : ''}`} onClick={() => setHelpOpen(false)}>
          <div className="order-help-panel" role="dialog" aria-modal="true" aria-label={t("orders.helpTitle")} ref={helpDialog} tabIndex={-1} onClick={e => e.stopPropagation()}>
            <div className="order-help-head">
              <h3>{t('orders.helpTitle')}</h3>
              <button type="button" className="order-help-close" onClick={() => setHelpOpen(false)} aria-label={t('common.close')} data-track="ui.74ee342991.11">×</button>
            </div>
            {isFoodOrder && order && (
              <div className="order-help-context">
                <p><strong>{t('orders.order')} #{order.id}</strong>{order.restaurant_name ? ` · ${order.restaurant_name}` : ''}</p>
                <p>{t(`food.status.${order.status}`, order.status)} · {displayOrderMoney(order.total_cents, currencyOptions)}</p>
                {(order.items || []).length > 0 && (
                  <p className="order-help-items">{(order.items || []).map(i => `${i.quantity}x ${i.item_name || i.name}`).join(', ')}</p>
                )}
              </div>
            )}
            {helpSent ? (
              <div className="order-help-sent">
                <p>{t('orders.helpSent')}</p>
                <button type="button" className="orders-btn orders-btn-primary" onClick={() => { setHelpOpen(false); setHelpSent(false); }} data-track="ui.74ee342991.12">
                  {t('common.done')}
                </button>
              </div>
            ) : disputeMode ? (
              <>
                {disputeResult ? (
                  <div className="order-help-sent">
                    <p>{t('orders.disputeOpened', { caseNumber: disputeResult.public_case_number || disputeResult.id })}</p>
                    {disputeResult.owner_type && <p>{t('orders.disputeReviewingParty', { party: disputeResult.owner_type })}</p>}
                    <button type="button" className="orders-btn orders-btn-primary" onClick={() => { setHelpOpen(false); setDisputeMode(false); setDisputeResult(null); }} data-track="ui.74ee342991.19">
                      {t('common.done')}
                    </button>
                  </div>
                ) : (
                  <>
                    <p>{t('orders.disputeDescription')}</p>
                    <label htmlFor="dispute-issue">{t('orders.disputeIssueType')}</label>
                    <select id="dispute-issue" disabled={disputeSending || Boolean(disputeAttempt.current)} value={disputeIssueType} onChange={(e) => setDisputeIssueType(e.target.value)} className="order-help-textarea order-help-select">
                      {['missing_item', 'wrong_item', 'food_quality', 'late_order', 'payment_problem', 'delivery_issue', 'other'].map((issue) => (
                        <option key={issue} value={issue}>{t(`orders.disputeIssues.${issue}`)}</option>
                      ))}
                    </select>
                    <label htmlFor="dispute-resolution">{t('orders.disputeResolution')}</label>
                    <select id="dispute-resolution" disabled={disputeSending || Boolean(disputeAttempt.current)} value={disputeResolution} onChange={(e) => setDisputeResolution(e.target.value)} className="order-help-textarea order-help-select">
                      {['refund', 'partial_refund', 'store_credit', 'replacement_item', 'remake_order', 'discount_code', 'apology_only'].map((resolution) => (
                        <option key={resolution} value={resolution}>{t(`orders.disputeResolutions.${resolution}`)}</option>
                      ))}
                    </select>
                    {disputeResolution === 'partial_refund' && (
                      <><label htmlFor="dispute-amount">{t('orders.disputeAmountPlaceholder')}</label><input
                        id="dispute-amount"
                        disabled={disputeSending || Boolean(disputeAttempt.current)}
                        value={disputeAmount}
                        onChange={(e) => setDisputeAmount(e.target.value)}
                        placeholder={t('orders.disputeAmountPlaceholder')}
                        inputMode="decimal"
                        className="order-help-textarea order-help-select"
                      /><output htmlFor="dispute-amount">{formatMinor(parseDisputeAmount(disputeAmount, order?.currency_code || order?.currency, i18n.resolvedLanguage || i18n.language), order?.currency_code || order?.currency, i18n.resolvedLanguage || i18n.language)}</output></>
                    )}
                    <label htmlFor="dispute-description">{t('orders.disputeDetailPlaceholder')}</label>
                    <textarea id="dispute-description"
                      disabled={disputeSending || Boolean(disputeAttempt.current)}
                      value={disputeDescription}
                      onChange={(e) => setDisputeDescription(e.target.value)}
                      placeholder={t('orders.disputeDetailPlaceholder')}
                      rows={5}
                      maxLength={5000}
                      className="order-help-textarea"
                    />
                    {disputeError && <p role="alert">{disputeError}</p>}
                    <div className="order-help-actions">
                      <button type="button" className="orders-btn" onClick={() => setDisputeMode(false)} data-track="ui.74ee342991.20">
                        {t('common.back')}
                      </button>
                      <button
                        type="button"
                        className="orders-btn orders-btn-primary"
                        onClick={submitFoodDispute}
                        disabled={disputeSending || !disputeDescription.trim() || (disputeResolution === 'partial_refund' && parseDisputeAmount(disputeAmount, order?.currency_code || order?.currency, i18n.resolvedLanguage || i18n.language) == null)} data-track="ui.74ee342991.21"
                      >
                        {disputeSending ? t('common.sending') : t('orders.disputeSubmit')}
                      </button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <>
                <textarea
                  value={helpMessage}
                  onChange={e => setHelpMessage(e.target.value)}
                  placeholder={t('orders.helpPlaceholder')}
                  rows={5}
                  className="order-help-textarea"
                />
                <div className="order-help-actions">
                  {isFoodOrder && order && (
                    <button type="button" className="orders-btn" onClick={() => navigate(`/restaurants/support/cases?orderId=${order.id}`)} data-track="ui.74ee342991.15">
                      {t('restaurantSupport.openCase')}
                    </button>
                  )}
                  <button type="button" className="orders-btn" onClick={() => setHelpOpen(false)} data-track="ui.74ee342991.13">
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="orders-btn orders-btn-primary"
                    onClick={handleHelpSubmit}
                    disabled={helpSending || !helpMessage.trim()} data-track="ui.74ee342991.14"
                  >
                    {helpSending ? t('common.sending') : t('common.send')}
                  </button>
                </div>
                {isFoodOrder && (
                  <button type="button" className="orders-btn" onClick={() => { setDisputeMode(true); setDisputeError(null); }} data-track="ui.74ee342991.22">
                    {t('orders.reportProblem')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {cancelOpen && (
        <div className={`order-help-overlay${isFoodOrder ? ' food-experience' : ''}`} onClick={closeFoodCancel}>
          <div className="order-help-panel" role="dialog" aria-modal="true" aria-label={t('orders.cancelOrder')} tabIndex={-1} ref={cancelDialog} onClick={e => e.stopPropagation()}>
            <div className="order-help-head">
              <h3>{t('orders.cancelOrder')}</h3>
              <button type="button" className="order-help-close" onClick={closeFoodCancel} aria-label={t('common.close')} data-track="ui.74ee342991.23">×</button>
            </div>
            {cancelResult ? (
              <div className="order-help-sent">
                <p>{t('orders.cancelSuccess')}</p>
                {cancelResult.refundCents > 0 && (
                  <p>{t('orders.cancelRefund', { amount: displayOrderMoney(cancelResult.refundCents, currencyOptions) })}</p>
                )}
                {cancelResult.replayed && <p>{t('orders.cancelReplayed')}</p>}
                <button type="button" className="orders-btn orders-btn-primary" onClick={() => setCancelOpen(false)} data-track="ui.74ee342991.24">
                  {t('common.done')}
                </button>
              </div>
            ) : cancelPreviewLoading ? (
              <p>{t('common.loading')}</p>
            ) : cancelPreviewError ? (
              <>
                <p role="alert">{cancelPreviewError}</p>
                <div className="order-help-actions">
                  <button type="button" className="orders-btn" onClick={() => setCancelOpen(false)} data-track="ui.74ee342991.25">
                    {t('common.close')}
                  </button>
                </div>
              </>
            ) : cancelPreview && !cancelPreview.cancellable ? (
              <>
                <p>{t('orders.cancelNotAvailable')}</p>
                <div className="order-help-actions">
                  <button type="button" className="orders-btn" onClick={() => setCancelOpen(false)} data-track="ui.74ee342991.25">
                    {t('common.close')}
                  </button>
                </div>
              </>
            ) : cancelPreview?.requiresRestaurantConsent ? (
              <>
                <p role="status">{t('foodAcceptance.cancelConsentRequired')}</p>
                <Link to={supportUrl} className="orders-btn orders-btn-primary">{t('orders.getHelp')}</Link>
              </>
            ) : cancelPreview ? (
              <>
                <p>{t('orders.cancelConfirm', { total: displayOrderMoney(cancelPreview.totalCents, currencyOptions) })}</p>
                {cancelPreview.refundCents > 0 ? (
                  <p>{t('orders.cancelRefundPreview', { amount: displayOrderMoney(cancelPreview.refundCents, currencyOptions) })}</p>
                ) : (
                  Number(cancelPreview.bonusRefundCents)===0&&<p>{t('orders.cancelNoRefund')}</p>
                )}
                {cancelPreview.bonusRefundCents>0&&<p>{t('foodAcceptance.cancelBonusPreview',{amount:displayOrderMoney(cancelPreview.bonusRefundCents,currencyOptions)})}</p>}
                {cancelPreview.prepCancelFeeCents>0&&<p>{t('foodAcceptance.cancelFeePreview',{amount:displayOrderMoney(cancelPreview.prepCancelFeeCents,currencyOptions)})}</p>}
                {cancelPreview.status!==order?.status&&<p role="status">{t('foodAcceptance.cancelChanged')}</p>}
                {cancelError && <p role="alert">{cancelError}</p>}
                <div className="order-help-actions">
                  <button type="button" className="orders-btn" onClick={() => setCancelOpen(false)} disabled={cancelLoading} data-track="ui.74ee342991.26">
                    {t('common.cancel')}
                  </button>
                  <button type="button" className="orders-btn orders-btn-danger" onClick={confirmFoodCancel} disabled={cancelLoading||cancelPreview.status!==order?.status} data-track="ui.74ee342991.27">
                    {cancelLoading ? t('common.processing') : t('orders.cancelOrder')}
                  </button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </PageShell>
  );
}

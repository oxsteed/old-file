// OxSteed Food - merchant dashboard: onboarding, menu manager, live orders,
// and links to the in-store screens (kitchen display, queue board, kiosk).
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Home, Receipt, UtensilsCrossed, Wallet, Settings, ClipboardList, ShoppingBag, Clock, ChefHat, Palette, UserCheck, MapPin, Tag, ClipboardCheck, Package, BookOpen, GraduationCap, ShieldCheck, BarChart3, HelpingHand, Tv, CalendarDays, CreditCard, Building2, Network, WifiOff, Monitor, Thermometer } from 'lucide-react';
import { subscribeRestaurantDisplay } from '../../api/restaurantDisplaySocket';
import api from '../../api/axios';
import RestaurantOfflineCardQueue from './RestaurantOfflineCardQueue';
import {
  listMyFoodRestaurants,
  createFoodRestaurant,
  updateFoodRestaurant,
  uploadFoodAsset,
  getFoodRestaurant,
  getManagedFoodMenu,
  createFoodCategory,
  deleteFoodCategory,
  createFoodMenuItem,
  updateFoodMenuItem,
  deleteFoodMenuItem,
  createFoodModifierGroup,
  listFoodRestaurantOrders,
  listFoodRestaurantOrdersPage,
  updateFoodOrderStatus,
  recordFoodOrderManualPayment,
  formatFoodMoney,
} from '../../api/food';
import { FoodBrand, FoodConnBadge, FOOD_STATUS_KEYS, apiErrorMessage } from './foodShared';
import { createStableIdempotencyKeyStore } from '../../lib/idempotency';
import { parseRefundAmountMinor } from '../../lib/refundAmountParse';
import RestaurantSetupGuide, { shouldShowRestaurantSetup } from './RestaurantSetupGuide';
import RestaurantMenuManager from './RestaurantMenuManager';
import RestaurantFinanceWorkspace from './RestaurantFinanceWorkspace';
import ScreenControlCenter from '../../restaurantScreens/ControlCenter';
import LocationsPanel from './FoodLocationsPanel';
import TimezoneSelect, { DETECTED_TIMEZONE } from './TimezoneSelect.jsx';
import PromotionsPanel from './FoodPromotionsPanel';
import { ChecklistsPanel, SopsPanel, InventoryPanel, TemperatureLogsPanel } from './RestaurantOpsPanels';
import { TrainingPanel } from './RestaurantTrainingPanels';
import RestaurantMyShiftPanel from './RestaurantMyShiftPanel';
import { AuditsPanel } from './RestaurantAuditPanels';
import { ReportsPanel } from './RestaurantReportsPanel';
import PrinterSettingsPanel from './PrinterSettingsPanel';
import RestaurantDiscountsPanel from './RestaurantDiscountsPanel';
import { StaffScheduler } from '../../components/businessHub/StaffScheduler';
import GiftCardProductsPanel from './GiftCardProductsPanel';
import DisplayFleetPanel from './DisplayFleetPanel';
import RestaurantHostingPanel from './RestaurantHostingPanel';
import RestaurantHQPanel from './RestaurantHQPanel';
import BrandHQPanel from './BrandHQPanel';
import StoreHubPanel from './StoreHubPanel';
import RestaurantAccountingPanel from './RestaurantAccountingPanel';
import RestaurantOpsPanel from '../../components/businessHub/g56/RestaurantOpsPanel';
import { syncPendingMutations, countPendingMutations, isDeviceOnline } from '../../api/restaurantsOffline';
import { resolveOperationsDesk } from './merchantOperationsDesk';
import PageShell from '../../components/PageShell';
import AddressAutocomplete from '../../components/AddressAutocomplete';
import '../../styles/FoodPages.css';

const NEXT_STATUS = {
  received: 'preparing',
  accepted: 'preparing',
  preparing: 'ready',
  ready: 'completed',
};

// ── Onboarding form ──────────────────────────────────────────────────────────
function CreateRestaurantForm({ t, onCreated }) {
  const [form, setForm] = useState({
    displayName: '', description: '', phone: '', cuisine: '',
    addressStreet: '', addressCity: '', addressState: '', addressZip: '', addressCountry: 'US',
    latitude: '', longitude: '', currencyCode: 'USD', timezone: DETECTED_TIMEZONE,
  });
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (!form.displayName.trim()) return;
    setSaving(true);
    try {
      const restaurant = await createFoodRestaurant({
        displayName: form.displayName.trim(),
        description: form.description.trim() || undefined,
        phone: form.phone.trim() || undefined,
        cuisineTags: form.cuisine.split(',').map((s) => s.trim()).filter(Boolean),
        addressStreet: form.addressStreet.trim() || undefined,
        addressCity: form.addressCity.trim() || undefined,
        addressState: form.addressState.trim() || undefined,
        addressZip: form.addressZip.trim() || undefined,
        addressCountry: form.addressCountry.trim() || 'US',
        latitude: form.latitude !== '' ? Number(form.latitude) : undefined,
        longitude: form.longitude !== '' ? Number(form.longitude) : undefined,
        currencyCode: form.currencyCode.trim() || 'USD',
        timezone: form.timezone || undefined,
      });
      toast.success(t('food.merchant.created'));
      onCreated(restaurant);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.createError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="fd-section" data-track="ui.17b0c32a57.1">
      <h2>{t('food.merchant.addRestaurant')}</h2>
      <div className="fd-field">
        <label htmlFor="fd-r-name">{t('food.merchant.name')} *</label>
        <input id="fd-r-name" value={form.displayName} onChange={set('displayName')} required maxLength={160} />
      </div>
      <div className="fd-field">
        <label htmlFor="fd-r-desc">{t('food.merchant.description')}</label>
        <textarea id="fd-r-desc" value={form.description} onChange={set('description')} rows={3} maxLength={2000} />
      </div>
      <div className="fd-row">
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-cuisine">{t('food.merchant.cuisineTags')}</label>
          <input id="fd-r-cuisine" value={form.cuisine} onChange={set('cuisine')} placeholder={t('food.merchant.cuisinePlaceholder')} />
        </div>
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-phone">{t('food.merchant.phone')}</label>
          <input id="fd-r-phone" value={form.phone} onChange={set('phone')} maxLength={40} />
        </div>
      </div>
      <div className="fd-row">
        <div className="fd-field" style={{ flex: 2 }}>
          <label htmlFor="fd-r-street">{t('food.merchant.street')}</label>
          <AddressAutocomplete
            id="fd-r-street"
            value={form.addressStreet}
            onChange={(value) => setForm((current) => ({ ...current, addressStreet: value, latitude: '', longitude: '' }))}
            onSelect={(place) => setForm((current) => ({
              ...current,
              addressStreet: place.addressLine1 || place.display,
              addressCity: place.city || current.addressCity,
              addressState: place.state || current.addressState,
              addressZip: place.zip || current.addressZip,
              addressCountry: place.country || current.addressCountry,
              latitude: place.lat ?? current.latitude,
              longitude: place.lng ?? current.longitude,
            }))}
            inputClassName="fd-input"
            autoComplete="street-address"
            ariaLabel={t('food.merchant.street')}
          />
        </div>
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-city">{t('food.merchant.city')}</label>
          <input id="fd-r-city" value={form.addressCity} onChange={set('addressCity')} />
        </div>
      </div>
      <div className="fd-row">
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-state">{t('food.merchant.state')}</label>
          <input id="fd-r-state" value={form.addressState} onChange={set('addressState')} />
        </div>
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-zip">{t('food.merchant.zip')}</label>
          <input id="fd-r-zip" value={form.addressZip} onChange={set('addressZip')} />
        </div>
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-country">{t('food.merchant.country')}</label>
          <input id="fd-r-country" value={form.addressCountry} onChange={set('addressCountry')} maxLength={2} />
        </div>
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-currency">{t('food.merchant.currency')}</label>
          <input id="fd-r-currency" value={form.currencyCode} onChange={set('currencyCode')} maxLength={3} />
        </div>
      </div>
      <div className="fd-row">
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-lat">{t('food.merchant.latitude')}</label>
          <input id="fd-r-lat" value={form.latitude} onChange={set('latitude')} inputMode="decimal" />
        </div>
        <div className="fd-field" style={{ flex: 1 }}>
          <label htmlFor="fd-r-lng">{t('food.merchant.longitude')}</label>
          <input id="fd-r-lng" value={form.longitude} onChange={set('longitude')} inputMode="decimal" />
        </div>
      </div>
      <div className="fd-field">
        <label htmlFor="fd-r-tz">{t('food.merchant.timezone')}</label>
        <TimezoneSelect id="fd-r-tz" value={form.timezone} onChange={(value) => setForm((f) => ({ ...f, timezone: value }))} />
        <p className="fd-card-meta">{t('food.merchant.timezoneHint')}</p>
      </div>
      <button type="submit" className="fd-btn" disabled={saving} data-track="ui.17b0c32a57.2">
        {saving ? t('food.common.saving') : t('food.merchant.createBtn')}
      </button>
    </form>
  );
}

const ORDER_PAGE_SIZE = 20;
const ORDER_HISTORY_STATUSES = ['completed', 'cancelled', 'refunded'];

function orderMetadata(order) {
  return order?.metadata && typeof order.metadata === 'object' ? order.metadata : {};
}

function orderPaymentMode(order) {
  const metadata = orderMetadata(order);
  return order.payment_mode
    || metadata.paymentMode
    || metadata.payment_mode
    || metadata.paymentContract?.mode
    || metadata.payment_contract?.mode
    || 'pay_at_restaurant';
}

// Fix10 C: settled counter cash still refundable on this order.
// The ledger stamps cash-basis refundAvailableCents on every POS
// reconcile; legacy summaries without it fall back to net paid so a
// partially paid or cancelled ticket still offers its refund exit.
function orderPosRefundAvailableCents(order) {
  const summary = orderMetadata(order).posPaymentSummary;
  if (!summary || typeof summary !== 'object') return 0;
  const available = Number(summary.refundAvailableCents);
  if (Number.isFinite(available)) return Math.max(0, available);
  const netPaid = Number(summary.netPaidCents);
  return Number.isFinite(netPaid) ? Math.max(0, netPaid) : 0;
}

function orderExternalPayment(order) {
  const metadata = orderMetadata(order);
  return metadata.externalPayment || metadata.external_payment || null;
}

function orderDeliveryAddress(order) {
  const metadata = orderMetadata(order);
  return metadata.deliveryAddress || metadata.delivery_address || null;
}

function formatAddress(address) {
  if (!address) return '';
  if (typeof address === 'string') return address;
  return [
    address.line1 || address.line_1 || address.street,
    address.line2 || address.line_2,
    address.city,
    address.state,
    address.postalCode || address.postal_code || address.zip,
    address.country,
  ].filter(Boolean).join(', ');
}

function formatOrderDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function historyStartDate(range) {
  if (range === 'all') return null;
  const days = Number(range);
  if (!Number.isFinite(days)) return null;
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - Math.max(0, days - 1));
  return date.toISOString();
}

function paymentModeLabel(t, order) {
  const mode = orderPaymentMode(order);
  const labels = {
    wallet_credit: t('food.merchant.orderCenter.restaurantCredit', 'Restaurant credit'),
    restaurant_credit: t('food.merchant.orderCenter.restaurantCredit', 'Restaurant credit'),
    direct_payment: t('food.merchant.orderCenter.directPayment', 'Direct payment'),
    pay_now: t('food.merchant.orderCenter.onlinePayment', 'Online payment'),
    pay_at_counter: t('food.merchant.orderCenter.payAtRestaurant', 'Pay at restaurant'),
    pay_at_restaurant: t('food.merchant.orderCenter.payAtRestaurant', 'Pay at restaurant'),
  };
  return labels[mode] || mode.replaceAll('_', ' ');
}

function paymentStatusLabel(t, status) {
  if (status === 'paid') return t('food.payment.paid');
  if (status === 'refunded') return t('food.merchant.orderCenter.paymentRefunded', 'Payment refunded');
  if (status === 'failed') return t('food.merchant.orderCenter.paymentFailed', 'Payment failed');
  if (status === 'requires_payment') return t('food.merchant.orderCenter.paymentPending', 'Payment pending');
  return t('food.payment.unpaid');
}

function OrderDetailPanel({ t, order, onAdvance, onCancel, onMarkPaid, onSplit, onMerge, onRefund, onClose, detailRef }) {
  const [showSplitModal, setShowSplitModal] = useState(false);
  const [selectedItems, setSelectedItems] = useState(new Set());
  const [splitting, setSplitting] = useState(false);
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeSourceId, setMergeSourceId] = useState('');
  const [merging, setMerging] = useState(false);
  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundAmount, setRefundAmount] = useState('');
  const [refundAmountError, setRefundAmountError] = useState(false);
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);

  if (!order) {
    return (
      <aside ref={detailRef} className="fd-order-detail fd-order-detail-empty">
        <span aria-hidden>↖</span>
        <h3>{t('food.merchant.orderCenter.selectOrder', 'Select an order')}</h3>
        <p>{t('food.merchant.orderCenter.selectOrderHint', 'Choose an order to see customer, timing, payment, and item details.')}</p>
      </aside>
    );
  }

  const items = Array.isArray(order.items) ? order.items : [];

  const toggleItem = (itemId) => {
    setSelectedItems(prev => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const handleSplitConfirm = async () => {
    if (selectedItems.size === 0) return;
    if (selectedItems.size === items.length) {
      alert(t('food.merchant.splitAllError'));
      return;
    }
    setSplitting(true);
    try {
      await onSplit(order, Array.from(selectedItems));
      setShowSplitModal(false);
      setSelectedItems(new Set());
    } finally {
      setSplitting(false);
    }
  };

  // Seat-level split: move every line assigned to one seat to a new ticket.
  const seatsOnTicket = [...new Set(
    items.map((item) => Number(item.seatNumber)).filter((seat) => Number.isInteger(seat) && seat > 0)
  )].sort((a, b) => a - b);

  const handleSeatSplit = async (seatNumber) => {
    setSplitting(true);
    try {
      await onSplit(order, [], { seatNumbers: [seatNumber] });
      setShowSplitModal(false);
      setSelectedItems(new Set());
    } finally {
      setSplitting(false);
    }
  };

  const handleMergeConfirm = async () => {
    const sourceId = parseInt(mergeSourceId, 10);
    if (!sourceId) return;
    setMerging(true);
    try {
      await onMerge(order, sourceId);
      setShowMergeModal(false);
      setMergeSourceId('');
    } finally {
      setMerging(false);
    }
  };

  const handleRefundConfirm = async () => {
    if (!refundReason.trim()) return;
    // NEW-C1 (D-2200): the input is a major-unit amount; convert with the
    // order currency's exponent. Invalid input sends nothing.
    const parsed = parseRefundAmountMinor(refundAmount, order.currency_code);
    if (!parsed) { setRefundAmountError(true); return; }
    setRefundAmountError(false);
    setRefunding(true);
    try {
      // Review follow-up (D-2200): keep the modal open when the refund
      // was refused, so the entered amount and reason are not lost.
      const ok = await onRefund(order, parsed.empty ? undefined : parsed.minor, refundReason.trim());
      if (ok === false) return;
      setShowRefundModal(false);
      setRefundAmount('');
      setRefundReason('');
    } finally {
      setRefunding(false);
    }
  };

  const address = orderDeliveryAddress(order);
  const addressText = formatAddress(address);
  const externalPayment = orderExternalPayment(order);
  const submission = externalPayment?.submission || externalPayment?.proof || externalPayment?.paymentProof || null;
  const attachmentUrl = submission?.attachmentUrl || submission?.url || externalPayment?.attachmentUrl || null;
  const paymentReference = submission?.reference || externalPayment?.reference || null;
  const timeline = [
    ['placed', order.created_at],
    ['accepted', order.accepted_at || order.kitchen_acknowledged_at],
    ['preparing', order.preparation_started_at],
    ['ready', order.ready_at || order.quality_check_at],
    ['completed', order.completed_at || order.handed_off_at],
    ['cancelled', order.cancelled_at],
  ].filter(([, value]) => value);

  return (
    <aside ref={detailRef} className="fd-order-detail" aria-label={t('food.merchant.orderCenter.orderDetails', 'Order details')}>
      <div className="fd-order-detail-head">
        <div>
          <span>{t('food.merchant.orderCenter.orderNumber', 'Order')} #{order.queue_number || order.id}</span>
          <h3>{order.customer_name || order.guest_name || t('food.merchant.guest')}</h3>
          <small>{t('food.merchant.orderCenter.placed', 'Placed')} {formatOrderDateTime(order.created_at)}</small>
        </div>
        <div className="fd-order-detail-badges">
          <span className={`fd-status-pill fd-order-status-${order.status}`}>{t(FOOD_STATUS_KEYS[order.status] || 'food.status.received')}</span>
          <span className={`fd-status-pill${order.payment_status === 'paid' ? ' fd-paid-pill' : ''}`}>
            {paymentStatusLabel(t, order.payment_status)}
          </span>
        </div>
        <button type="button" className="fd-order-detail-close" onClick={onClose} aria-label={t('food.common.close', 'Close')} data-track="ui.17b0c32a57.3">×</button>
      </div>

      <section className="fd-order-detail-section">
        <h4>{t('food.merchant.orderCenter.customer', 'Customer')}</h4>
        <dl className="fd-order-detail-list">
          <div><dt>{t('food.merchant.orderCenter.name', 'Name')}</dt><dd>{order.customer_name || order.guest_name || t('food.merchant.guest')}</dd></div>
          {order.customer_phone && <div><dt>{t('food.merchant.orderCenter.phone', 'Phone')}</dt><dd><a href={`tel:${order.customer_phone}`} data-track="ui.17b0c32a57.4">{order.customer_phone}</a></dd></div>}
          {order.customer_email && <div><dt>{t('food.merchant.orderCenter.email', 'Email')}</dt><dd><a href={`mailto:${order.customer_email}`} data-track="ui.17b0c32a57.5">{order.customer_email}</a></dd></div>}
        </dl>
      </section>

      <section className="fd-order-detail-section">
        <h4>{t('food.merchant.orderCenter.fulfillment', 'Fulfillment')}</h4>
        <dl className="fd-order-detail-list">
          <div><dt>{t('food.merchant.orderCenter.type', 'Type')}</dt><dd>{t(`food.fulfillment.${order.fulfillment_type}`)}</dd></div>
          <div><dt>{t('food.merchant.orderCenter.source', 'Source')}</dt><dd>{t(`food.source.${order.order_source}`)}</dd></div>
          {order.table_label && <div><dt>{t('food.order.tableLabel')}</dt><dd>{order.table_label}</dd></div>}
          <div>
            <dt>{t('food.merchant.orderCenter.location', 'Location')}</dt>
            <dd>{addressText || (order.fulfillment_type === 'delivery'
              ? t('food.merchant.orderCenter.addressUnavailable', 'Delivery address unavailable')
              : t('food.merchant.orderCenter.atRestaurant', 'At the restaurant'))}</dd>
          </div>
          {address?.instructions && <div><dt>{t('food.merchant.orderCenter.deliveryNotes', 'Delivery notes')}</dt><dd>{address.instructions}</dd></div>}
          <div><dt>{t('food.merchant.orderCenter.promised', 'Promised')}</dt><dd>{formatOrderDateTime(order.promised_at)}</dd></div>
        </dl>
      </section>

      <section className="fd-order-detail-section">
        <h4>{t('food.merchant.orderCenter.items', 'Items')}</h4>
        <div className="fd-order-detail-items">
          {(order.items || []).map((item) => (
            <div key={item.id || `${item.itemName}-${item.quantity}`}>
              <span className="fd-order-item-qty">{item.quantity}×</span>
              <div>
                <strong>{item.itemName}</strong>
                {(item.modifiers || []).length > 0 && <small>{item.modifiers.map((modifier) => modifier.name).join(', ')}</small>}
                {item.specialInstructions && <small className="fd-order-item-note">“{item.specialInstructions}”</small>}
              </div>
              <b>{formatFoodMoney(item.lineTotalCents, order.currency_code)}</b>
            </div>
          ))}
        </div>
      </section>

      {(order.notes || externalPayment) && (
        <section className="fd-order-detail-section">
          <h4>{t('food.merchant.orderCenter.notesAndPayment', 'Notes & payment')}</h4>
          {order.notes && <p className="fd-order-notes">{order.notes}</p>}
          <dl className="fd-order-detail-list">
            <div><dt>{t('food.merchant.orderCenter.paymentMethod', 'Payment method')}</dt><dd>{paymentModeLabel(t, order)}</dd></div>
            {externalPayment?.handle && <div><dt>{t('food.merchant.orderCenter.paymentTo', 'Payment sent to')}</dt><dd>{externalPayment.handle}</dd></div>}
            {paymentReference && <div><dt>{t('food.merchant.orderCenter.reference', 'Reference')}</dt><dd>{paymentReference}</dd></div>}
          </dl>
          {attachmentUrl && <a className="fd-btn fd-btn-secondary fd-btn-sm" href={attachmentUrl} target="_blank" rel="noreferrer" data-track="ui.17b0c32a57.6">{t('food.merchant.orderCenter.viewProof', 'View payment proof')}</a>}
        </section>
      )}

      <section className="fd-order-detail-section">
        <h4>{t('food.merchant.orderCenter.total', 'Total')}</h4>
        <dl className="fd-order-price-list">
          <div><dt>{t('food.merchant.orderCenter.subtotal', 'Subtotal')}</dt><dd>{formatFoodMoney(order.subtotal_cents, order.currency_code)}</dd></div>
          {Number(order.discount_cents) > 0 && <div><dt>{t('food.merchant.orderCenter.discount', 'Discount')}</dt><dd>−{formatFoodMoney(order.discount_cents, order.currency_code)}</dd></div>}
          {Number(order.tax_cents) > 0 && <div><dt>{t('food.merchant.orderCenter.tax', 'Tax')}</dt><dd>{formatFoodMoney(order.tax_cents, order.currency_code)}</dd></div>}
          {Number(order.service_fee_cents) > 0 && <div><dt>{t('food.merchant.orderCenter.serviceFee', 'Service fee')}</dt><dd>{formatFoodMoney(order.service_fee_cents, order.currency_code)}</dd></div>}
          {Number(order.delivery_fee_cents) > 0 && <div><dt>{t('food.merchant.orderCenter.deliveryFee', 'Delivery fee')}</dt><dd>{formatFoodMoney(order.delivery_fee_cents, order.currency_code)}</dd></div>}
          {Number(order.tip_cents) > 0 && <div><dt>{t('food.merchant.orderCenter.tip', 'Tip')}</dt><dd>{formatFoodMoney(order.tip_cents, order.currency_code)}</dd></div>}
          <div className="fd-order-price-total"><dt>{t('food.merchant.orderCenter.total', 'Total')}</dt><dd>{formatFoodMoney(order.total_cents, order.currency_code)}</dd></div>
        </dl>
      </section>

      {timeline.length > 1 && (
        <section className="fd-order-detail-section">
          <h4>{t('food.merchant.orderCenter.timeline', 'Order timeline')}</h4>
          <ol className="fd-order-timeline">
            {timeline.map(([key, value]) => <li key={key}><span>{t(`food.merchant.orderCenter.${key}`, key)}</span><time>{formatOrderDateTime(value)}</time></li>)}
          </ol>
        </section>
      )}

      <div className="fd-order-detail-actions">
        {order.payment_status !== 'paid' && !['cancelled', 'refunded'].includes(order.status) && order.payment_status !== 'refunded' && <button type="button" className="fd-btn fd-btn-secondary" onClick={() => onMarkPaid(order)} data-track="ui.17b0c32a57.7">{orderExternalPayment(order) ? t('food.merchant.confirmPayment') : t('food.merchant.markPaid')}</button>}
        {NEXT_STATUS[order.status] && <button type="button" className="fd-btn" onClick={() => onAdvance(order)} data-track="ui.17b0c32a57.8">{t(`food.advance.${NEXT_STATUS[order.status]}`)}</button>}
        {['received', 'accepted', 'preparing'].includes(order.status) && <button type="button" className="fd-btn fd-btn-danger" onClick={() => onCancel(order)} data-track="ui.17b0c32a57.9">{t('food.common.cancel')}</button>}
        {/* POS ops: split/merge/refund/reprint for active orders */}
        {['received', 'accepted', 'preparing', 'ready'].includes(order.status) && (
          <>
            <button type="button" className="fd-btn fd-btn-secondary" onClick={() => setShowSplitModal(true)} data-track="ui.17b0c32a57.10">{t('food.merchant.split')}</button>
            <button type="button" className="fd-btn fd-btn-secondary" onClick={() => setShowMergeModal(true)} data-track="ui.17b0c32a57.11">{t('food.merchant.merge')}</button>
          </>
        )}
        {(['paid', 'partially_refunded'].includes(order.payment_status)
          || orderPosRefundAvailableCents(order) > 0) && (
          <button type="button" className="fd-btn fd-btn-secondary" onClick={() => setShowRefundModal(true)} data-track="ui.17b0c32a57.12">{t('food.merchant.refund')}</button>
        )}
        <button type="button" className="fd-btn fd-btn-secondary" onClick={() => window.print()} data-track="ui.17b0c32a57.13">{t('food.merchant.reprint')}</button>
      </div>

      {showSplitModal && (
        <div className="fd-modal-overlay" onClick={() => setShowSplitModal(false)}>
          <div className="fd-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('food.merchant.splitTitle')}</h3>
            <p>{t('food.merchant.splitHint')}</p>
            <div className="fd-split-items">
              {items.map(item => (
                <label key={item.id} className="fd-split-item">
                  <input
                    type="checkbox"
                    checked={selectedItems.has(item.id)}
                    onChange={() => toggleItem(item.id)} data-track="ui.17b0c32a57.14"
                  />
                  <span>{item.quantity}x {item.item_name}{item.seatNumber ? ` · ${t('food.pos.seatOption', { n: item.seatNumber })}` : ''}</span>
                  <span>${(item.line_total_cents / 100).toFixed(2)}</span>
                </label>
              ))}
            </div>
            {items.length === 0 && <p>{t('food.merchant.noItems')}</p>}
            {seatsOnTicket.length > 0 && (
              <div className="fd-split-seats">
                <h4>{t('food.merchant.splitBySeat')}</h4>
                <div className="fd-split-seat-buttons">
                  {seatsOnTicket.map((seat) => (
                    <button
                      key={seat}
                      type="button"
                      className="fd-btn fd-btn-secondary"
                      disabled={splitting}
                      onClick={() => handleSeatSplit(seat)}
                      data-track="ui.17b0c32a57.17"
                    >
                      {t('food.merchant.splitSeat', { n: seat })}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="fd-modal-actions">
              <button
                type="button"
                className="fd-btn fd-btn-secondary"
                onClick={() => { setShowSplitModal(false); setSelectedItems(new Set()); }}
                disabled={splitting} data-track="ui.17b0c32a57.15"
              >
                {t('common.cancel', 'Cancel')}
              </button>
              <button
                type="button"
                className="fd-btn"
                onClick={handleSplitConfirm}
                disabled={splitting || selectedItems.size === 0} data-track="ui.17b0c32a57.16"
              >
                {splitting ? t('common.processing', 'Processing...') : t('food.merchant.splitConfirm', { count: selectedItems.size })}
              </button>
            </div>
          </div>
        </div>
      )}

      {showMergeModal && (
        <div className="fd-modal-overlay" onClick={() => setShowMergeModal(false)}>
          <div className="fd-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('food.merchant.mergeTitle')}</h3>
            <p>{t('food.merchant.mergeHint')}</p>
            <input
              type="number"
              value={mergeSourceId}
              onChange={e => setMergeSourceId(e.target.value)}
              placeholder={t('food.merchant.mergePlaceholder')}
              className="fd-modal-input"
            />
            <div className="fd-modal-actions">
              <button type="button" className="fd-btn fd-btn-secondary" onClick={() => setShowMergeModal(false)} disabled={merging} data-track="ui.17b0c32a57.17">
                {t('common.cancel', 'Cancel')}
              </button>
              <button type="button" className="fd-btn" onClick={handleMergeConfirm} disabled={merging || !mergeSourceId} data-track="ui.17b0c32a57.18">
                {merging ? t('common.processing', 'Processing...') : t('food.merchant.mergeConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRefundModal && (
        <div className="fd-modal-overlay" onClick={() => setShowRefundModal(false)}>
          <div className="fd-modal" onClick={e => e.stopPropagation()}>
            <h3>{t('food.merchant.refundTitle')}</h3>
            <p>{t('food.merchant.refundHintCurrency', { total: formatFoodMoney(order.total_cents, order.currency_code) })}</p>
            <input
              type="text"
              value={refundAmount}
              onChange={e => { setRefundAmount(e.target.value); setRefundAmountError(false); }}
              inputMode="decimal"
              aria-invalid={refundAmountError || undefined}
              aria-describedby={refundAmountError ? 'fd-refund-amount-error' : undefined}
              placeholder={t('food.merchant.refundAmountPlaceholder')}
              className="fd-modal-input"
            />
            {refundAmountError && (
              <p id="fd-refund-amount-error" role="alert" className="fd-modal-error">{t('food.merchant.refundAmountInvalid')}</p>
            )}
            <input
              value={refundReason}
              onChange={e => setRefundReason(e.target.value)}
              placeholder={t('food.merchant.refundReasonPlaceholder')}
              className="fd-modal-input"
            />
            <div className="fd-modal-actions">
              <button type="button" className="fd-btn fd-btn-secondary" onClick={() => setShowRefundModal(false)} disabled={refunding} data-track="ui.17b0c32a57.19">
                {t('common.cancel', 'Cancel')}
              </button>
              <button type="button" className="fd-btn fd-btn-danger" onClick={handleRefundConfirm} disabled={refunding || !refundReason.trim()} data-track="ui.17b0c32a57.20">
                {refunding ? t('common.processing', 'Processing...') : t('food.merchant.refundConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

// ── Restaurant order center ─────────────────────────────────────────────────
function OrdersTab({ t, restaurant }) {
  const [orders, setOrders] = useState([]);
  const [summary, setSummary] = useState(null);
  const [meta, setMeta] = useState({ total: 0, hasMore: false });
  const [feedError, setFeedError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState('active');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const [statusFilter, setStatusFilter] = useState('all');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('all');
  const [historyRange, setHistoryRange] = useState('30');
  const [page, setPage] = useState(0);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const timerRef = useRef(null);
  const requestSequenceRef = useRef(0);
  const detailRef = useRef(null);
  // P2-4-F01: stable idempotency keys for POS refunds (recordPosPayment
  // requires an Idempotency-Key for refunds).
  const refundIdempotencyKeysRef = useRef(createStableIdempotencyKeyStore());

  const load = useCallback(async ({ quiet = false } = {}) => {
    const requestSequence = ++requestSequenceRef.current;
    if (!quiet) setLoading(true);
    try {
      const result = await listFoodRestaurantOrdersPage(restaurant.id, {
        scope: view,
        q: deferredSearch || undefined,
        status: statusFilter === 'all' ? undefined : statusFilter,
        fulfillment: fulfillmentFilter === 'all' ? undefined : fulfillmentFilter,
        from: view === 'history' ? historyStartDate(historyRange) || undefined : undefined,
        limit: ORDER_PAGE_SIZE,
        offset: page * ORDER_PAGE_SIZE,
        includeMeta: 1,
      });
      if (requestSequence !== requestSequenceRef.current) return;
      setOrders(result.orders);
      setMeta(result.meta);
      if (result.summary) setSummary(result.summary);
      setSelectedOrderId((current) => {
        if (current && result.orders.some((order) => String(order.id) === String(current))) return current;
        return null;
      });
      setFeedError(false);
    } catch {
      if (requestSequence === requestSequenceRef.current) setFeedError(true);
    } finally {
      if (!quiet && requestSequence === requestSequenceRef.current) setLoading(false);
    }
  }, [deferredSearch, fulfillmentFilter, historyRange, page, restaurant.id, statusFilter, view]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (view !== 'active') return undefined;
    timerRef.current = setInterval(() => {
      if (document.visibilityState === 'visible') load({ quiet: true });
    }, 10000);
    const unsubscribe = subscribeRestaurantDisplay(restaurant.id, () => load({ quiet: true }));
    return () => {
      clearInterval(timerRef.current);
      unsubscribe();
    };
  }, [load, restaurant.id, view]);

  useEffect(() => {
    setPage(0);
  }, [deferredSearch, fulfillmentFilter, historyRange, statusFilter, view]);

  const selectView = (nextView) => {
    setView(nextView);
    setStatusFilter('all');
    setSelectedOrderId(null);
    setPage(0);
  };

  const selectedOrder = orders.find((order) => String(order.id) === String(selectedOrderId)) || null;

  const openOrder = (orderId) => {
    setSelectedOrderId(orderId);
    if (window.matchMedia('(max-width: 900px)').matches) {
      window.requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };

  const reloadAfterAction = useCallback(() => {
    load({ quiet: true });
  }, [load]);

  const refreshOrderInView = useCallback((orderId) => {
    if (String(selectedOrderId) === String(orderId)) setSelectedOrderId(null);
    reloadAfterAction();
  }, [reloadAfterAction, selectedOrderId]);

  const updateFailure = (err) => {
    toast.error(apiErrorMessage(err, t('food.merchant.statusError')));
  };

  const notifyRestoreSignals = (result) => {
    if (result?.inventoryRestore?.signals?.length > 0) {
      toast.error(t('food.inv.restoreSignal'));
    }
  };

  const advance = async (order) => {
    const next = NEXT_STATUS[order.status];
    if (!next) return;
    const options = {};
    // cons G8-12: Advance to ready goes through the same item/QC gate as
    // the KDS mark-ready button.
    if (next === 'ready') options.action = 'mark_ready';
    if (next === 'completed' && order.fulfillment_type === 'pickup' && !order.pickup_code_verified_at) {
      const code = window.prompt(t('food.merchant.pickupCodePrompt'));
      if (code?.trim()) {
        options.pickup_code = code.trim();
      } else {
        const reason = window.prompt(t('food.merchant.pickupOverridePrompt'));
        if (!reason?.trim()) return;
        options.pickup_code_override_reason = reason.trim();
      }
    }
    try {
      await updateFoodOrderStatus(restaurant.id, order.id, next, options);
      refreshOrderInView(order.id);
    } catch (err) {
      updateFailure(err);
    }
  };

  // Finding 9: Cancel and Mark paid are single-click money actions no
  // longer: each confirms with the order, the amount, and the
  // consequence, matching the refund modal on this page. A paid card
  // order cancelled here triggers a refund; marking paid asserts the
  // full amount due was received.
  const cancel = async (order) => {
    const amount = formatFoodMoney(order.total_cents, order.currency_code);
    const label = order.queue_number ? `#${order.queue_number}` : `#${order.id}`;
    if (!window.confirm(t('food.merchant.orderCenter.cancelConfirm', { order: label, amount }))) return;
    try {
      const result = await updateFoodOrderStatus(restaurant.id, order.id, 'cancelled');
      notifyRestoreSignals(result);
      refreshOrderInView(order.id);
    } catch (err) {
      updateFailure(err);
    }
  };

  const markPaid = async (order) => {
    const amountCentsPreview = Number(order.amount_due_cents ?? order.balance_due_cents ?? order.total_cents ?? 0);
    const amount = formatFoodMoney(amountCentsPreview, order.currency_code);
    const label = order.queue_number ? `#${order.queue_number}` : `#${order.id}`;
    if (!window.confirm(t('food.merchant.orderCenter.markPaidConfirm', { order: label, amount }))) return;
    try {
      const externalPayment = orderExternalPayment(order);
      const submission = externalPayment?.submission || externalPayment?.proof || externalPayment?.paymentProof || {};
      const reference = submission.reference || externalPayment?.reference || null;
      const amountCents = Number(order.amount_due_cents ?? order.balance_due_cents ?? order.total_cents ?? 0);
      const isDirectPayment = Boolean(externalPayment) || orderPaymentMode(order) === 'direct_payment';
      await recordFoodOrderManualPayment(restaurant.id, order.id, {
        paymentType: isDirectPayment ? 'external' : 'cash',
        paymentMode: isDirectPayment ? 'direct_payment' : 'pay_at_restaurant',
        amountCents,
        status: 'recorded',
        reference: reference || undefined,
        note: isDirectPayment
          ? 'Restaurant confirmed the customer payment submission.'
          : 'Restaurant confirmed payment received.',
        metadata: { source: 'restaurant_owner_web_confirmation', receiptConfirmed: true },
        idempotencyKey: `restaurant-owner-payment:${restaurant.id}:${order.id}:${amountCents}`,
      });
      toast.success(isDirectPayment ? t('food.merchant.orderCenter.paymentConfirmed', 'Payment confirmed.') : t('food.merchant.orderCenter.orderMarkedPaid', 'Order marked paid.'));
      reloadAfterAction();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.orderCenter.paymentError', 'Unable to confirm this payment.')));
    }
  };

  const split = async (order, itemIds, options = {}) => {
    try {
      // P2-4-F02: the server reads orderItemIds (or order_item_ids); the
      // old { itemIds } payload always 400d. Seat splits pass seatNumbers.
      const payload = options.seatNumbers
        ? { seatNumbers: options.seatNumbers }
        : { orderItemIds: itemIds };
      const { data } = await api.post(`/restaurants/${restaurant.id}/pos/orders/${order.id}/split`, payload);
      toast.success(t('food.merchant.splitSuccess', { newOrderId: data.splitOrder?.id || data.newOrderId }));
      reloadAfterAction();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.splitError')));
    }
  };

  const merge = async (order, sourceOrderId) => {
    try {
      await api.post(`/restaurants/${restaurant.id}/pos/orders/${order.id}/merge`, {
        sourceOrderId,
      });
      toast.success(t('food.merchant.mergeSuccess'));
      reloadAfterAction();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.mergeError')));
    }
  };

  const refund = async (order, amountCents, reason) => {
    try {
      const mode = orderPaymentMode(order);
      // P2-4-F01: online card orders (pay_now/card) carry the Stripe intent at
      // the order level; the POS ledger has no rows for them, so the POS
      // refund endpoint 409s. Route them through the order-status transition
      // instead, which performs the Stripe refund server-side. Active card
      // orders refund via Cancel; only completed/cancelled orders may move to
      // 'refunded'. The transition refunds the full charge, so a partial
      // amount (or an already partially-refunded order) is rejected rather
      // than silently refunding the whole order.
      if (['pay_now', 'card'].includes(mode)) {
        if (!['completed', 'cancelled'].includes(order.status)) {
          toast.error(t('food.merchant.cardRefundUseCancel'));
          return false;
        }
        if (order.payment_status !== 'paid'
          || (amountCents && Number(amountCents) < Number(order.total_cents || 0))) {
          toast.error(t('food.merchant.cardPartialRefundUnsupported'));
          return false;
        }
        // Review follow-up (D-2200): an amount above the order total was
        // silently refunded in full with a success toast. Refuse it.
        if (amountCents && Number(amountCents) > Number(order.total_cents || 0)) {
          toast.error(t('food.merchant.refundExceedsTotal'));
          return false;
        }
        const cardIdempotencyKey = refundIdempotencyKeysRef.current.get('merchant-card-refund', {
          restaurantId: restaurant.id,
          orderId: order.id,
          reason: reason || '',
        });
        const refundResult = await updateFoodOrderStatus(restaurant.id, order.id, 'refunded', {
          reason,
          idempotencyKey: cardIdempotencyKey,
        });
        toast.success(t('food.merchant.refundSuccess'));
        notifyRestoreSignals(refundResult);
        reloadAfterAction();
        return true;
      }
      // P2-4-F01: recordPosPayment requires an Idempotency-Key for refunds.
      // The key is stable per (order, amount, reason) so a retry after a
      // timeout replays the original refund instead of double-refunding.
      const idempotencyKey = refundIdempotencyKeysRef.current.get('pos-refund', {
        restaurantId: restaurant.id,
        orderId: order.id,
        amountCents,
        reason: reason || '',
      });
      await api.post(`/restaurants/${restaurant.id}/pos/orders/${order.id}/refund`, {
        amount_cents: amountCents,
        reason,
      }, {
        headers: { 'Idempotency-Key': idempotencyKey },
      });
      toast.success(t('food.merchant.refundSuccess'));
      reloadAfterAction();
      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.refundError')));
      return false;
    }
  };

  const statusOptions = view === 'active'
    ? ['received', 'accepted', 'preparing', 'ready']
    : ORDER_HISTORY_STATUSES;

  const totalPages = Math.max(1, Math.ceil(Number(meta.total || 0) / ORDER_PAGE_SIZE));

  return (
    <div className="fd-section fd-order-center">
      <header className="fd-order-center-header">
        <div>
          <span className="fd-order-center-eyebrow">{t('food.merchant.orderCenter.eyebrow', 'Restaurant operations')}</span>
          <div className="fd-order-center-title">
            <h2>{t('food.merchant.orderCenter.title', 'Orders')}</h2>
            <FoodConnBadge ok={!feedError} />
          </div>
          <p>{t('food.merchant.orderCenter.subtitle', 'Manage live service and find every completed, cancelled, or refunded order.')}</p>
        </div>
        <nav className="fd-order-screen-links" aria-label={t('food.merchant.orderCenter.inStoreScreens', 'In-store screens')}>
          <Link to={`/restaurants/kitchen/${restaurant.id}`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('food.merchant.openKitchen')}</Link>
          <Link to={`/restaurants/queue/${restaurant.id}`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('food.merchant.openQueue')}</Link>
          <Link to={`/restaurants/kiosk/${restaurant.id}`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('food.merchant.openKiosk')}</Link>
          <Link to={`/restaurants/inventory/${restaurant.id}`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('food.merchant.openInventory')}</Link>
          <Link to={`/restaurants/runner/${restaurant.id}`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('food.merchant.openRunner')}</Link>
          <Link to={`/restaurants/${restaurant.id}/portal`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('food.merchant.openEmployeePortal')}</Link>
          <Link to={`/restaurants/merchant/support?restaurantId=${restaurant.id}`} className="fd-btn fd-btn-secondary fd-btn-sm">{t('restaurantSupport.merchantSupportLink')}</Link>
        </nav>
      </header>

      <div className="fd-order-summary" aria-label={t('food.merchant.orderCenter.todaySummary', "Today's summary")}>
        <div><span aria-hidden>●</span><strong>{Number(summary?.new_orders || 0)}</strong><small>{t('food.merchant.orderCenter.newOrders', 'New')}</small></div>
        <div><span aria-hidden>◷</span><strong>{Number(summary?.preparing_orders || 0)}</strong><small>{t('food.merchant.orderCenter.preparing', 'Preparing')}</small></div>
        <div><span aria-hidden>✓</span><strong>{Number(summary?.ready_orders || 0)}</strong><small>{t('food.merchant.orderCenter.ready', 'Ready')}</small></div>
        <div><span aria-hidden>▣</span><strong>{Number(summary?.completed_orders || 0)}</strong><small>{t('food.merchant.orderCenter.completedToday', 'Completed today')}</small></div>
        <div className="fd-order-summary-sales"><span aria-hidden>¤</span><strong>{formatFoodMoney(summary?.paid_sales_cents || 0, restaurant.currency_code)}</strong><small>{t('food.merchant.orderCenter.paidSalesToday', 'Paid sales today')}</small></div>
      </div>

      <div className="fd-order-view-tabs" role="tablist" aria-label={t('food.merchant.orderCenter.orderViews', 'Order views')}>
        <button type="button" role="tab" aria-selected={view === 'active'} className={view === 'active' ? 'fd-active' : ''} onClick={() => selectView('active')} data-track="ui.17b0c32a57.21">
          {t('food.merchant.orderCenter.live', 'Live')} <span>{view === 'active' ? meta.total : Number(summary?.new_orders || 0) + Number(summary?.preparing_orders || 0) + Number(summary?.ready_orders || 0)}</span>
        </button>
        <button type="button" role="tab" aria-selected={view === 'history'} className={view === 'history' ? 'fd-active' : ''} onClick={() => selectView('history')} data-track="ui.17b0c32a57.22">
          {t('food.merchant.orderCenter.history', 'Order history')}
        </button>
      </div>

      <div className="fd-order-filters">
        <label className="fd-order-search">
          <span aria-hidden>⌕</span>
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t('food.merchant.orderCenter.search', 'Search order, customer, phone, or item…')} />
        </label>
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label={t('food.merchant.orderCenter.filterStatus', 'Filter by status')}>
          <option value="all">{t('food.merchant.orderCenter.allStatuses', 'All statuses')}</option>
          {statusOptions.map((status) => <option key={status} value={status}>{t(FOOD_STATUS_KEYS[status] || `food.status.${status}`)}</option>)}
        </select>
        <select value={fulfillmentFilter} onChange={(event) => setFulfillmentFilter(event.target.value)} aria-label={t('food.merchant.orderCenter.filterFulfillment', 'Filter by fulfillment')}>
          <option value="all">{t('food.merchant.orderCenter.allFulfillment', 'All fulfillment')}</option>
          {['pickup', 'dine_in', 'delivery', 'kiosk'].map((type) => <option key={type} value={type}>{t(`food.fulfillment.${type}`)}</option>)}
        </select>
        {view === 'history' && (
          <select value={historyRange} onChange={(event) => setHistoryRange(event.target.value)} aria-label={t('food.merchant.orderCenter.dateRange', 'Date range')}>
            <option value="7">{t('food.merchant.orderCenter.last7Days', 'Last 7 days')}</option>
            <option value="30">{t('food.merchant.orderCenter.last30Days', 'Last 30 days')}</option>
            <option value="90">{t('food.merchant.orderCenter.last90Days', 'Last 90 days')}</option>
            <option value="all">{t('food.merchant.orderCenter.allTime', 'All time')}</option>
          </select>
        )}
        <button type="button" className="fd-order-refresh" onClick={() => load()} aria-label={t('food.merchant.orderCenter.refresh', 'Refresh orders')} data-track="ui.17b0c32a57.23">↻</button>
      </div>

      {feedError && <div className="fd-order-feed-error" role="alert">{t('food.merchant.orderCenter.loadError', 'Some order information could not be loaded.')} <button type="button" onClick={() => load()} data-track="ui.17b0c32a57.24">{t('food.common.retry', 'Retry')}</button></div>}

      <div className="fd-order-workspace">
        <div className="fd-order-list" aria-busy={loading}>
          {loading && orders.length === 0 && <div className="fd-order-loading">{t('food.merchant.orderCenter.loading', 'Loading orders…')}</div>}
          {!loading && orders.length === 0 && (
            <div className="fd-order-empty">
              <span aria-hidden>{view === 'active' ? '✓' : '⌕'}</span>
              <h3>{view === 'active' ? t('food.merchant.noOrders') : t('food.merchant.orderCenter.noHistory', 'No orders match these filters')}</h3>
              <p>{view === 'active' ? t('food.merchant.orderCenter.noLiveHint', 'New orders will appear here automatically.') : t('food.merchant.orderCenter.noHistoryHint', 'Try a longer date range or clear a filter.')}</p>
            </div>
          )}
          {orders.map((order) => {
            const addressText = formatAddress(orderDeliveryAddress(order));
            const selected = String(order.id) === String(selectedOrderId);
            return (
              <article key={order.id} className={`fd-order-list-card fd-status-${order.status}${selected ? ' fd-selected' : ''}`}>
                <button type="button" className="fd-order-list-select" onClick={() => openOrder(order.id)} aria-label={`${t('food.merchant.orderCenter.viewOrder', 'View order')} #${order.queue_number || order.id}`} data-track="ui.17b0c32a57.25">
                  <div className="fd-order-list-top">
                    <div><strong>#{order.queue_number || order.id}</strong><span>{order.customer_name || order.guest_name || t('food.merchant.guest')}</span></div>
                    <time>{formatOrderDateTime(order.created_at)}</time>
                  </div>
                  <div className="fd-order-list-pills">
                    <span className={`fd-status-pill fd-order-status-${order.status}`}>{t(FOOD_STATUS_KEYS[order.status] || 'food.status.received')}</span>
                    <span>{t(`food.fulfillment.${order.fulfillment_type}`)}</span>
                    <span>{t(`food.source.${order.order_source}`)}</span>
                  </div>
                  <p className="fd-order-list-items">{(order.items || []).map((item) => `${item.quantity}× ${item.itemName}`).join(', ') || t('food.merchant.orderCenter.noItems', 'No item details')}</p>
                  <div className="fd-order-list-bottom">
                    <span>{addressText || order.table_label || (order.fulfillment_type === 'delivery' ? t('food.merchant.orderCenter.delivery', 'Delivery') : t('food.merchant.orderCenter.atRestaurant', 'At the restaurant'))}</span>
                    <strong>{formatFoodMoney(order.total_cents, order.currency_code)}</strong>
                  </div>
                </button>
                <div className="fd-order-list-actions">
                  <span className={order.payment_status === 'paid' ? 'fd-order-paid' : 'fd-order-unpaid'}>{order.payment_status === 'unpaid' ? paymentModeLabel(t, order) : paymentStatusLabel(t, order.payment_status)}</span>
                  <button type="button" onClick={() => openOrder(order.id)} data-track="ui.17b0c32a57.26">{t('food.merchant.orderCenter.details', 'Details')} →</button>
                </div>
              </article>
            );
          })}

          {meta.total > ORDER_PAGE_SIZE && (
            <nav className="fd-order-pagination" aria-label={t('food.merchant.orderCenter.pagination', 'Order history pages')}>
              <button type="button" disabled={page === 0} onClick={() => setPage((current) => Math.max(0, current - 1))} data-track="ui.17b0c32a57.27">{t('food.merchant.orderCenter.previous', 'Previous')}</button>
              <span>{t('food.merchant.orderCenter.pageOf', 'Page {{page}} of {{pages}}', { page: page + 1, pages: totalPages })}</span>
              <button type="button" disabled={!meta.hasMore} onClick={() => setPage((current) => current + 1)} data-track="ui.17b0c32a57.28">{t('food.merchant.orderCenter.next', 'Next')}</button>
            </nav>
          )}
        </div>

        <OrderDetailPanel
          t={t}
          order={selectedOrder}
          onAdvance={advance}
          onCancel={cancel}
          onMarkPaid={markPaid}
          onSplit={split}
          onMerge={merge}
          onRefund={refund}
          onClose={() => setSelectedOrderId(null)}
          detailRef={detailRef}
        />
      </div>
    </div>
  );
}


// ── Menu manager tab ─────────────────────────────────────────────────────────
function MenuTab({ t, restaurant }) {
  const [menuData, setMenuData] = useState(null);
  const [newCategory, setNewCategory] = useState('');
  const [itemForm, setItemForm] = useState({ name: '', price: '', categoryId: '', description: '' });
  const [modifierTarget, setModifierTarget] = useState(null);
  const [modifierForm, setModifierForm] = useState({ name: '', maxSelect: 1, required: false, options: '' });

  const load = useCallback(() => {
    getFoodRestaurant(restaurant.id).then(setMenuData).catch(() => {});
  }, [restaurant.id]);
  useEffect(() => { load(); }, [load]);

  const addCategory = async (e) => {
    e.preventDefault();
    if (!newCategory.trim()) return;
    try {
      await createFoodCategory(restaurant.id, { name: newCategory.trim() });
      setNewCategory('');
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    }
  };

  const addItem = async (e) => {
    e.preventDefault();
    const priceCents = Math.round(Number(itemForm.price) * 100);
    if (!itemForm.name.trim() || !Number.isFinite(priceCents) || priceCents < 0) return;
    try {
      await createFoodMenuItem(restaurant.id, {
        name: itemForm.name.trim(),
        priceCents,
        categoryId: itemForm.categoryId || undefined,
        description: itemForm.description.trim() || undefined,
      });
      setItemForm({ name: '', price: '', categoryId: itemForm.categoryId, description: '' });
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    }
  };

  const toggleAvailability = async (item) => {
    try {
      await updateFoodMenuItem(restaurant.id, item.id, { isAvailable: !item.is_available });
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    }
  };

  const removeItem = async (item) => {
    try {
      await deleteFoodMenuItem(restaurant.id, item.id);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    }
  };

  const removeCategory = async (category) => {
    try {
      await deleteFoodCategory(restaurant.id, category.id);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    }
  };

  const addModifierGroup = async (e) => {
    e.preventDefault();
    if (!modifierTarget || !modifierForm.name.trim()) return;
    try {
      await createFoodModifierGroup(restaurant.id, modifierTarget.id, {
        name: modifierForm.name.trim(),
        maxSelect: Number(modifierForm.maxSelect) || 1,
        minSelect: modifierForm.required ? 1 : 0,
        isRequired: modifierForm.required,
        // "Small:0, Medium:50, Large:100" -> [{name, priceDeltaCents}]
        options: modifierForm.options
          .split(',')
          .map((chunk) => {
            const [name, delta] = chunk.split(':').map((s) => s.trim());
            return name ? { name, priceDeltaCents: Math.round(Number(delta || 0)) } : null;
          })
          .filter(Boolean),
      });
      setModifierTarget(null);
      setModifierForm({ name: '', maxSelect: 1, required: false, options: '' });
      load();
      toast.success(t('food.merchant.modifierAdded'));
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    }
  };

  const categories = menuData?.menu || [];
  const allSections = [
    ...categories,
    ...((menuData?.uncategorizedItems || []).length
      ? [{ id: null, name: t('food.restaurant.otherItems'), items: menuData.uncategorizedItems }]
      : []),
  ];

  return (
    <div className="fd-section">
      <h2>{t('food.merchant.menu')}</h2>

      <form onSubmit={addCategory} className="fd-row" style={{ marginBottom: '1rem' }} data-track="ui.17b0c32a57.29">
        <input
          value={newCategory}
          onChange={(e) => setNewCategory(e.target.value)}
          placeholder={t('food.merchant.newCategoryPlaceholder')}
          maxLength={120}
          style={{ flex: 1, padding: '0.55rem 0.7rem', borderRadius: 8, border: '1px solid var(--border-color, #e5e7eb)', background: 'var(--card-bg, #fff)', color: 'inherit' }}
        />
        <button type="submit" className="fd-btn fd-btn-sm" data-track="ui.17b0c32a57.30">{t('food.merchant.addCategory')}</button>
      </form>

      <form onSubmit={addItem} className="fd-section" style={{ border: '1px dashed var(--border-color, #e5e7eb)', borderRadius: 12, padding: '0.9rem' }} data-track="ui.17b0c32a57.31">
        <strong>{t('food.merchant.addItem')}</strong>
        <div className="fd-row" style={{ marginTop: '0.6rem' }}>
          <div className="fd-field" style={{ flex: 2 }}>
            <label htmlFor="fd-i-name">{t('food.merchant.itemName')} *</label>
            <input id="fd-i-name" value={itemForm.name} onChange={(e) => setItemForm((f) => ({ ...f, name: e.target.value }))} maxLength={160} />
          </div>
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-i-price">{t('food.merchant.itemPrice')} *</label>
            <input id="fd-i-price" value={itemForm.price} onChange={(e) => setItemForm((f) => ({ ...f, price: e.target.value }))} inputMode="decimal" />
          </div>
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-i-cat">{t('food.merchant.itemCategory')}</label>
            <select id="fd-i-cat" value={itemForm.categoryId} onChange={(e) => setItemForm((f) => ({ ...f, categoryId: e.target.value }))}>
              <option value="">{t('food.merchant.noCategory')}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
        <div className="fd-field">
          <label htmlFor="fd-i-desc">{t('food.merchant.itemDescription')}</label>
          <input id="fd-i-desc" value={itemForm.description} onChange={(e) => setItemForm((f) => ({ ...f, description: e.target.value }))} maxLength={2000} />
        </div>
        <button type="submit" className="fd-btn fd-btn-sm" data-track="ui.17b0c32a57.32">{t('food.merchant.addItemBtn')}</button>
      </form>

      {allSections.map((section) => (
        <div key={section.id ?? 'other'} style={{ marginTop: '1rem' }}>
          <div className="fd-row" style={{ justifyContent: 'space-between' }}>
            <h3 className="fd-cat-title" style={{ flex: 1 }}>{section.name}</h3>
            {section.id && (
              <button type="button" className="fd-btn fd-btn-danger fd-btn-sm" onClick={() => removeCategory(section)} data-track="ui.17b0c32a57.33">
                {t('food.common.delete')}
              </button>
            )}
          </div>
          {(section.items || []).map((item) => (
            <div key={item.id} className="fd-menu-item" style={{ cursor: 'default' }}>
              <div>
                <h4>{item.name}</h4>
                <p>{formatFoodMoney(item.price_cents, restaurant.currency_code)}{!item.is_available && ` · ${t('food.restaurant.soldOut')}`}</p>
              </div>
              <span className="fd-row">
                <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setModifierTarget(item)} data-track="ui.17b0c32a57.34">
                  {t('food.merchant.addModifiers')}
                </button>
                <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => toggleAvailability(item)} data-track="ui.17b0c32a57.35">
                  {item.is_available ? t('food.merchant.markSoldOut') : t('food.merchant.markAvailable')}
                </button>
                <button type="button" className="fd-btn fd-btn-danger fd-btn-sm" onClick={() => removeItem(item)} data-track="ui.17b0c32a57.36">
                  {t('food.common.delete')}
                </button>
              </span>
            </div>
          ))}
        </div>
      ))}

      {modifierTarget && (
        <div className="fd-modal-overlay" onClick={() => setModifierTarget(null)} role="presentation">
          <form className="fd-modal" onClick={(e) => e.stopPropagation()} onSubmit={addModifierGroup} data-track="ui.17b0c32a57.37">
            <h3>{t('food.merchant.modifiersFor', { item: modifierTarget.name })}</h3>
            <div className="fd-field">
              <label htmlFor="fd-m-name">{t('food.merchant.modifierGroupName')} *</label>
              <input id="fd-m-name" value={modifierForm.name} onChange={(e) => setModifierForm((f) => ({ ...f, name: e.target.value }))} maxLength={120} />
            </div>
            <div className="fd-row">
              <div className="fd-field" style={{ flex: 1 }}>
                <label htmlFor="fd-m-max">{t('food.merchant.maxSelect')}</label>
                <input id="fd-m-max" type="number" min={1} max={10} value={modifierForm.maxSelect} onChange={(e) => setModifierForm((f) => ({ ...f, maxSelect: e.target.value }))} />
              </div>
              <div className="fd-field" style={{ flex: 1 }}>
                <label htmlFor="fd-m-req">{t('food.merchant.required')}</label>
                <select id="fd-m-req" value={modifierForm.required ? '1' : '0'} onChange={(e) => setModifierForm((f) => ({ ...f, required: e.target.value === '1' }))}>
                  <option value="0">{t('food.common.no')}</option>
                  <option value="1">{t('food.common.yes')}</option>
                </select>
              </div>
            </div>
            <div className="fd-field">
              <label htmlFor="fd-m-opts">{t('food.merchant.modifierOptions')}</label>
              <input id="fd-m-opts" value={modifierForm.options} onChange={(e) => setModifierForm((f) => ({ ...f, options: e.target.value }))} placeholder={t('food.merchant.modifierOptionsPlaceholder')} />
            </div>
            <div className="fd-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="fd-btn fd-btn-secondary" onClick={() => setModifierTarget(null)} data-track="ui.17b0c32a57.38">{t('food.common.cancel')}</button>
              <button type="submit" className="fd-btn" data-track="ui.17b0c32a57.39">{t('food.common.save')}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ── Settings tab ─────────────────────────────────────────────────────────────
const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DEFAULT_OPEN_TIME = '11:00';
const DEFAULT_CLOSE_TIME = '22:00';

const blankDayHours = (open = DEFAULT_OPEN_TIME, close = DEFAULT_CLOSE_TIME, closed = false) => ({ open, close, closed });

function dayHoursFromRestaurant(rest) {
  const weekly = rest && rest.operating_hours && typeof rest.operating_hours === 'object'
    ? rest.operating_hours.weekly
    : null;
  return WEEKDAY_KEYS.map((key) => {
    const entry = weekly && typeof weekly === 'object' ? weekly[key] : null;
    if (entry && entry.closed) return blankDayHours(entry.open || DEFAULT_OPEN_TIME, entry.close || DEFAULT_CLOSE_TIME, true);
    if (entry && (entry.open || entry.close)) {
      return blankDayHours(entry.open || DEFAULT_OPEN_TIME, entry.close || DEFAULT_CLOSE_TIME, false);
    }
    return blankDayHours();
  });
}

function weekDayLabel(i18n, index) {
  // 2026-06-01 is a Monday; weekday names come from the browser locale data.
  const date = new Date(Date.UTC(2026, 5, 1 + index));
  try {
    return new Intl.DateTimeFormat(i18n?.language || 'en', { weekday: 'short' }).format(date);
  } catch {
    return WEEKDAY_KEYS[index];
  }
}
// ── Settings tab primitives ──────────────────────────────────────────────────
// FdSwitch: accessible toggle switch. Replaces the old label-flipping boolean
// buttons throughout the settings tab.
function FdSwitch({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!!checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`fd-switch${checked ? ' fd-switch--on' : ''}`} data-track="ui.17b0c32a57.40"
    >
      <span className="fd-switch-knob" aria-hidden="true" />
    </button>
  );
}

function FdSwitchRow({ label, checked, disabled, onChange }) {
  return (
    <div className="fd-settings-switch-row">
      <span className="fd-settings-switch-label">{label}</span>
      <FdSwitch checked={checked} disabled={disabled} onChange={onChange} label={label} />
    </div>
  );
}

function SettingsCard({ icon: Icon, title, desc, cardKey, registerRef, wide, bareHead, id, hidden = false, children }) {
  return (
    <section
      ref={(el) => registerRef(cardKey, el)}
      id={id}
      hidden={hidden || undefined}
      className={`fd-settings-card${wide ? ' fd-settings-card--wide' : ''}`}
    >
      {!bareHead && (
        <header className="fd-settings-card-head">
          <span className="fd-settings-card-icon" aria-hidden="true"><Icon size={18} /></span>
          <div>
            <h3 className="fd-settings-card-title">{title}</h3>
            {desc && <p className="fd-card-meta fd-settings-card-desc">{desc}</p>}
          </div>
        </header>
      )}
      <div className="fd-settings-card-body">{children}</div>
    </section>
  );
}

function SettingsTab({ t, i18n, restaurant, onUpdated, onSetupChanged }) {
  const [saving, setSaving] = useState(false);
  const [prep, setPrep] = useState(restaurant.prep_time_min || 15);
  const [timezone, setTimezone] = useState(restaurant.timezone || DETECTED_TIMEZONE);
  const [dayHours, setDayHours] = useState(() => dayHoursFromRestaurant(restaurant));
  const [brandHex, setBrandHex] = useState(restaurant.brand_accent_hex || '');
  const [taxRatePct, setTaxRatePct] = useState(() => {
    const bps = Number(restaurant.tax_rate_bps);
    return Number.isFinite(bps) && bps > 0 ? String(bps / 100) : '';
  });
  const restaurantSettings = restaurant.settings && typeof restaurant.settings === 'object' ? restaurant.settings : {};
  const kitchenPrepSettings = restaurantSettings.kitchenPrep && typeof restaurantSettings.kitchenPrep === 'object'
    ? restaurantSettings.kitchenPrep
    : {};
  const [requireQualityCheck, setRequireQualityCheck] = useState(
    kitchenPrepSettings.requireQualityCheck ?? kitchenPrepSettings.require_quality_check ?? true
  );
  const [handoffDisplaySeconds, setHandoffDisplaySeconds] = useState(
    kitchenPrepSettings.handoffDisplaySeconds ?? kitchenPrepSettings.handoff_display_seconds ?? 15
  );
  const [requirePickupGuestName, setRequirePickupGuestName] = useState(
    restaurantSettings.requireGuestNameForPickup ?? restaurantSettings.require_guest_name_for_pickup ?? true
  );
  const [requireContactForUpdates, setRequireContactForUpdates] = useState(
    restaurantSettings.requireContactForUpdates ?? restaurantSettings.require_contact_for_updates ?? false
  );
  const [externalPaymentEnabled, setExternalPaymentEnabled] = useState(
    restaurantSettings.externalPaymentEnabled ?? restaurantSettings.external_payment_enabled ?? false
  );
  const [requireExternalPaymentProof, setRequireExternalPaymentProof] = useState(
    restaurantSettings.requireExternalPaymentProof ?? restaurantSettings.require_external_payment_proof ?? false
  );
  const [externalPaymentLabel, setExternalPaymentLabel] = useState(
    restaurantSettings.externalPaymentLabel ?? restaurantSettings.external_payment_label ?? 'Cash App / payment app'
  );
  const [externalPaymentHandle, setExternalPaymentHandle] = useState(
    restaurantSettings.externalPaymentHandle ?? restaurantSettings.external_payment_handle ?? ''
  );
  const [externalPaymentInstructions, setExternalPaymentInstructions] = useState(
    restaurantSettings.externalPaymentInstructions ?? restaurantSettings.external_payment_instructions ?? ''
  );
  const [externalPaymentReferenceHint, setExternalPaymentReferenceHint] = useState(
    restaurantSettings.externalPaymentReferenceHint ?? restaurantSettings.external_payment_reference_hint ?? 'Include your order number or name in the payment note.'
  );
  const [externalPaymentQrUrl, setExternalPaymentQrUrl] = useState(
    restaurantSettings.externalPaymentQrUrl ?? restaurantSettings.external_payment_qr_url ?? ''
  );
  const [qrUploading, setQrUploading] = useState(false);
  const businessId = restaurant.business_id || restaurant.businessId || null;

  useEffect(() => {
    const nextSettings = restaurant.settings && typeof restaurant.settings === 'object' ? restaurant.settings : {};
    const nextTaxBps = Number(restaurant.tax_rate_bps);
    setTaxRatePct(Number.isFinite(nextTaxBps) && nextTaxBps > 0 ? String(nextTaxBps / 100) : '');
    setTimezone(restaurant.timezone || DETECTED_TIMEZONE);
    setDayHours(dayHoursFromRestaurant(restaurant));
    setRequirePickupGuestName(nextSettings.requireGuestNameForPickup ?? nextSettings.require_guest_name_for_pickup ?? true);
    setRequireContactForUpdates(nextSettings.requireContactForUpdates ?? nextSettings.require_contact_for_updates ?? false);
    setExternalPaymentEnabled(nextSettings.externalPaymentEnabled ?? nextSettings.external_payment_enabled ?? false);
    setRequireExternalPaymentProof(nextSettings.requireExternalPaymentProof ?? nextSettings.require_external_payment_proof ?? false);
    setExternalPaymentLabel(nextSettings.externalPaymentLabel ?? nextSettings.external_payment_label ?? 'Cash App / payment app');
    setExternalPaymentHandle(nextSettings.externalPaymentHandle ?? nextSettings.external_payment_handle ?? '');
    setExternalPaymentInstructions(nextSettings.externalPaymentInstructions ?? nextSettings.external_payment_instructions ?? '');
    setExternalPaymentReferenceHint(nextSettings.externalPaymentReferenceHint ?? nextSettings.external_payment_reference_hint ?? 'Include your order number or name in the payment note.');
    setExternalPaymentQrUrl(nextSettings.externalPaymentQrUrl ?? nextSettings.external_payment_qr_url ?? '');
    const nextKitchenPrep = nextSettings.kitchenPrep && typeof nextSettings.kitchenPrep === 'object'
      ? nextSettings.kitchenPrep
      : {};
    setRequireQualityCheck(nextKitchenPrep.requireQualityCheck ?? nextKitchenPrep.require_quality_check ?? true);
    setHandoffDisplaySeconds(nextKitchenPrep.handoffDisplaySeconds ?? nextKitchenPrep.handoff_display_seconds ?? 15);
  }, [restaurant.id, restaurant.settings]);

  const savePaymentSettings = async (overrides = {}) => {
    await patch({
      settings: {
        ...restaurantSettings,
        externalPaymentEnabled,
        requireExternalPaymentProof,
        externalPaymentLabel: externalPaymentLabel.trim() || null,
        externalPaymentHandle: externalPaymentHandle.trim() || null,
        externalPaymentInstructions: externalPaymentInstructions.trim() || null,
        externalPaymentReferenceHint: externalPaymentReferenceHint.trim() || null,
        externalPaymentQrUrl: externalPaymentQrUrl.trim() || null,
        ...overrides,
      },
    });
  };

  const handleQrUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setQrUploading(true);
    try {
      const uploaded = await uploadFoodAsset(file, 'food-external-payment-qr');
      const nextUrl = uploaded?.url || '';
      setExternalPaymentQrUrl(nextUrl);
      await patch({
        settings: {
          ...restaurantSettings,
          externalPaymentEnabled,
          requireExternalPaymentProof,
          externalPaymentLabel: externalPaymentLabel.trim() || null,
          externalPaymentHandle: externalPaymentHandle.trim() || null,
          externalPaymentInstructions: externalPaymentInstructions.trim() || null,
          externalPaymentReferenceHint: externalPaymentReferenceHint.trim() || null,
          externalPaymentQrUrl: nextUrl || null,
        },
      });
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    } finally {
      setQrUploading(false);
      event.target.value = '';
    }
  };

  const patch = async (payload) => {
    setSaving(true);
    try {
      let updated;
      try {
        updated = await updateFoodRestaurant(restaurant.id, payload);
      } catch (err) {
        // G8 S1: pausing with open orders needs an explicit confirm;
        // emergency closure with dispositions lives in the ops console.
        if (err?.response?.data?.code !== 'pause_open_orders_acknowledgement_required') throw err;
        const count = Number(err.response.data.fields?.openOrders || 0);
        if (!window.confirm(t('food.ownerHome.pauseOpenOrdersConfirm', { count }))) return;
        updated = await updateFoodRestaurant(restaurant.id, { ...payload, acknowledgeOpenOrders: true });
      }
      onUpdated(updated);
      onSetupChanged?.();
      toast.success(t('food.common.saved'));
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.menuError')));
    } finally {
      setSaving(false);
    }
  };

  const saveTaxRate = () => {
    const pct = Number(taxRatePct);
    if (taxRatePct.trim() === '' || !Number.isFinite(pct) || pct < 0 || pct > 100) {
      toast.error(t('food.merchant.taxRateInvalid'));
      return;
    }
    patch({ taxRateBps: Math.round(pct * 100) });
  };

  const cardRefs = useRef({});
  const registerCard = (key, el) => { cardRefs.current[key] = el; };
  const scrollToCard = (key) => cardRefs.current[key]?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const openDays = dayHours.filter((day) => !day.closed).length;
  const taxBpsNum = Number(restaurant.tax_rate_bps);
  const taxPct = Number.isFinite(taxBpsNum) && taxBpsNum > 0 ? String(taxBpsNum / 100) : null;
  const colorValue = /^#[0-9a-fA-F]{6}$/.test(brandHex) ? brandHex : '#f97316';

  const copyMondayToAll = () => {
    setDayHours((current) => {
      const monday = current[0];
      return current.map((day, index) => (index === 0 ? day : { ...monday }));
    });
  };

  const statusChips = [
    {
      key: 'status',
      target: 'ordering',
      tone: restaurant.status === 'active' ? 'ok' : restaurant.status === 'paused' ? 'warn' : 'off',
      label: t(`food.restaurantStatus.${restaurant.status}`, restaurant.status),
    },
    {
      key: 'verified',
      target: 'ordering',
      tone: restaurant.is_verified ? 'ok' : 'off',
      label: restaurant.is_verified
        ? t('food.merchant.stChipVerified')
        : t('food.merchant.stChipUnverified'),
    },
    {
      key: 'online',
      target: 'ordering',
      tone: restaurant.accepts_online_orders ? 'ok' : 'off',
      label: restaurant.accepts_online_orders
        ? t('food.merchant.stChipOnlineOn')
        : t('food.merchant.stChipOnlineOff'),
    },
    {
      key: 'instore',
      target: 'ordering',
      tone: restaurant.accepts_in_store_orders ? 'ok' : 'off',
      label: restaurant.accepts_in_store_orders
        ? t('food.merchant.stChipInStoreOn')
        : t('food.merchant.stChipInStoreOff'),
    },
    {
      key: 'hours',
      target: 'hours',
      tone: openDays > 0 ? 'ok' : 'warn',
      label: openDays > 0
        ? t('food.merchant.stChipHours', 'Hours {{open}} of 7 days', { open: openDays })
        : t('food.merchant.stChipHoursNone'),
    },
    {
      key: 'tax',
      target: 'money',
      tone: taxPct ? 'ok' : 'warn',
      label: taxPct
        ? t('food.merchant.stChipTaxSet', 'Tax {{rate}}%', { rate: taxPct })
        : t('food.merchant.stChipTaxUnset'),
    },
    {
      key: 'direct',
      target: 'money',
      tone: externalPaymentEnabled ? 'ok' : 'off',
      label: externalPaymentEnabled
        ? t('food.merchant.stChipDirectOn')
        : t('food.merchant.stChipDirectOff'),
    },
  ];

  const saveHours = () => patch({
    operatingHours: {
      weekly: Object.fromEntries(WEEKDAY_KEYS.map((key, index) => {
        const day = dayHours[index];
        return day.closed
          ? [key, { closed: true, open: day.open, close: day.close }]
          : [key, { open: day.open, close: day.close }];
      })),
    },
  });

  const toggleQualityCheck = () => {
    const next = !requireQualityCheck;
    setRequireQualityCheck(next);
    patch({
      settings: {
        ...restaurantSettings,
        kitchenPrep: { ...kitchenPrepSettings, requireQualityCheck: next, handoffDisplaySeconds: Number(handoffDisplaySeconds) || 0 },
      },
    });
  };

  const saveHandoffDelay = () => patch({
    settings: {
      ...restaurantSettings,
      kitchenPrep: {
        ...kitchenPrepSettings,
        requireQualityCheck,
        handoffDisplaySeconds: Math.max(0, Math.min(120, Number(handoffDisplaySeconds) || 0)),
      },
    },
  });

  const toggleDirectPayment = () => {
    setExternalPaymentEnabled((current) => !current);
    patch({
      settings: {
        ...restaurantSettings,
        externalPaymentEnabled: !externalPaymentEnabled,
        requireExternalPaymentProof,
        externalPaymentLabel: externalPaymentLabel.trim() || null,
        externalPaymentHandle: externalPaymentHandle.trim() || null,
        externalPaymentInstructions: externalPaymentInstructions.trim() || null,
        externalPaymentReferenceHint: externalPaymentReferenceHint.trim() || null,
        externalPaymentQrUrl: externalPaymentQrUrl.trim() || null,
      },
    });
  };

  const toggleDirectPaymentProof = () => {
    setRequireExternalPaymentProof((current) => !current);
    patch({
      settings: {
        ...restaurantSettings,
        externalPaymentEnabled,
        requireExternalPaymentProof: !requireExternalPaymentProof,
        externalPaymentLabel: externalPaymentLabel.trim() || null,
        externalPaymentHandle: externalPaymentHandle.trim() || null,
        externalPaymentInstructions: externalPaymentInstructions.trim() || null,
        externalPaymentReferenceHint: externalPaymentReferenceHint.trim() || null,
        externalPaymentQrUrl: externalPaymentQrUrl.trim() || null,
      },
    });
  };

  return (
    <div className="fd-section fd-settings">
      <h2>{t('food.merchant.settings')}</h2>
      <div className="fd-settings-strip" role="navigation" aria-label={t('food.merchant.stAtAGlance')}>
        {statusChips.map((chip) => (
          <button key={chip.key} type="button" className="fd-settings-chip" onClick={() => scrollToCard(chip.target)} data-track="ui.17b0c32a57.41">
            <span className={`fd-settings-chip-dot fd-settings-chip-dot--${chip.tone}`} aria-hidden="true" />
            {chip.label}
          </button>
        ))}
      </div>

      <div className="fd-settings-grid">
        <SettingsCard
          icon={ShoppingBag}
          title={t('food.merchant.stOrderingTitle')}
          desc={t('food.merchant.stOrderingDesc')}
          cardKey="ordering"
          registerRef={registerCard}
        >
          {restaurant.status === 'suspended' && (
            <p role="alert">{t('food.merchant.suspendedNotice')}</p>
          )}
          <div className="fd-settings-actions">
            {restaurant.status !== 'active' ? (
              <button type="button" className="fd-btn" disabled={saving} onClick={() => patch({ status: 'active' })} data-track="ui.17b0c32a57.42">
                {t('food.merchant.goLive')}
              </button>
            ) : (
              <button type="button" className="fd-btn fd-btn-secondary" disabled={saving} onClick={() => patch({ status: 'paused' })} data-track="ui.17b0c32a57.43">
                {t('food.merchant.pause')}
              </button>
            )}
          </div>
          <FdSwitchRow
            label={t('food.merchant.stSwitchOnline')}
            checked={!!restaurant.accepts_online_orders}
            disabled={saving}
            onChange={() => patch({ acceptsOnlineOrders: !restaurant.accepts_online_orders })}
          />
          <FdSwitchRow
            label={t('food.merchant.stSwitchInStore')}
            checked={!!restaurant.accepts_in_store_orders}
            disabled={saving}
            onChange={() => patch({ acceptsInStoreOrders: !restaurant.accepts_in_store_orders })}
          />
          <div className="fd-settings-field-row">
            <div className="fd-field">
              <label htmlFor="fd-prep">{t('food.merchant.prepTimeMin')}</label>
              <input id="fd-prep" type="number" min={0} max={240} value={prep} onChange={(e) => setPrep(e.target.value)} />
            </div>
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={() => patch({ prepTimeMin: Number(prep) || 15 })} data-track="ui.17b0c32a57.44">
              {t('food.common.save')}
            </button>
          </div>
          <div className="fd-settings-field-row">
            <div className="fd-field">
              <label htmlFor="fd-tz">{t('food.merchant.timezone')}</label>
              <TimezoneSelect id="fd-tz" value={timezone} onChange={setTimezone} disabled={saving} />
            </div>
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={() => patch({ timezone })} data-track="ui.17b0c32a57.65">
              {t('food.common.save')}
            </button>
          </div>
          <p className="fd-card-meta">{t('food.merchant.timezoneHint')}</p>
        </SettingsCard>

        <SettingsCard
          icon={ChefHat}
          title={t('food.merchant.kitchenWorkflowTitle')}
          desc={t('food.merchant.kitchenWorkflowHint')}
          cardKey="kitchen"
          registerRef={registerCard}
        >
          <FdSwitchRow
            label={t('food.merchant.stSwitchQuality')}
            checked={requireQualityCheck}
            disabled={saving}
            onChange={toggleQualityCheck}
          />
          <div className="fd-settings-field-row">
            <div className="fd-field">
              <label htmlFor="fd-handoff-delay">{t('food.merchant.handoffDisplaySeconds')}</label>
              <input
                id="fd-handoff-delay"
                type="number"
                min={0}
                max={120}
                value={handoffDisplaySeconds}
                onChange={(event) => setHandoffDisplaySeconds(event.target.value)}
              />
            </div>
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={saveHandoffDelay} data-track="ui.17b0c32a57.45">
              {t('food.common.save')}
            </button>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Palette}
          title={t('food.merchant.stBrandTitle')}
          desc={t('food.merchant.stBrandDesc')}
          cardKey="brand"
          registerRef={registerCard}
        >
          <div className="fd-settings-color-row">
            <input
              type="color"
              className="fd-settings-color"
              value={colorValue}
              onChange={(e) => setBrandHex(e.target.value)}
              aria-label={t('food.merchant.stColorPick')}
            />
            <div className="fd-field">
              <label htmlFor="fd-brand">{t('food.merchant.brandAccent')}</label>
              <input id="fd-brand" value={brandHex} onChange={(e) => setBrandHex(e.target.value)} placeholder="#FF8800" maxLength={7} />
            </div>
            <span className="fd-settings-swatch" style={{ background: colorValue }} title={t('food.merchant.stColorPreview')} aria-hidden="true" />
          </div>
          <div className="fd-settings-actions">
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={() => patch({ brandAccentHex: brandHex.trim() || null })} data-track="ui.17b0c32a57.46">
              {t('food.common.save')}
            </button>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={UserCheck}
          title={t('food.merchant.guestCheckoutTitle')}
          desc={t('food.merchant.guestCheckoutHint')}
          cardKey="guest"
          registerRef={registerCard}
        >
          <FdSwitchRow
            label={t('food.merchant.stSwitchGuestName')}
            checked={requirePickupGuestName}
            disabled={saving}
            onChange={() => patch({ settings: { ...restaurantSettings, requireGuestNameForPickup: !requirePickupGuestName } })}
          />
          <FdSwitchRow
            label={t('food.merchant.stSwitchContact')}
            checked={requireContactForUpdates}
            disabled={saving}
            onChange={() => patch({ settings: { ...restaurantSettings, requireContactForUpdates: !requireContactForUpdates } })}
          />
          <p className="fd-card-meta fd-settings-note-text">
            {requireContactForUpdates
              ? t('food.merchant.guestCheckoutContactNoteRequired')
              : t('food.merchant.guestCheckoutContactNoteOptional')}
          </p>
        </SettingsCard>

        <SettingsCard
          icon={Clock}
          title={t('food.merchant.hoursTitle')}
          desc={t('food.merchant.hoursPerDayHint')}
          cardKey="hours"
          registerRef={registerCard}
          wide
        >
          <div className="fd-settings-hours">
            {dayHours.map((day, index) => (
              <div key={WEEKDAY_KEYS[index]} className="fd-settings-hours-row">
                <span className="fd-settings-hours-day">{weekDayLabel(i18n, index)}</span>
                <input
                  id={`fd-hours-open-${WEEKDAY_KEYS[index]}`}
                  type="time"
                  className="fd-settings-time"
                  aria-label={t('food.merchant.openTime')}
                  value={day.open}
                  disabled={day.closed}
                  onChange={(e) => setDayHours((current) => current.map((entry, i) => (i === index ? { ...entry, open: e.target.value } : entry)))}
                />
                <input
                  id={`fd-hours-close-${WEEKDAY_KEYS[index]}`}
                  type="time"
                  className="fd-settings-time"
                  aria-label={t('food.merchant.closeTime')}
                  value={day.close}
                  disabled={day.closed}
                  onChange={(e) => setDayHours((current) => current.map((entry, i) => (i === index ? { ...entry, close: e.target.value } : entry)))}
                />
                <label className="fd-settings-closed">
                  <input
                    type="checkbox"
                    checked={day.closed}
                    onChange={(e) => setDayHours((current) => current.map((entry, i) => (i === index ? { ...entry, closed: e.target.checked } : entry)))} data-track="ui.17b0c32a57.47"
                  />
                  {t('food.merchant.hoursClosed')}
                </label>
              </div>
            ))}
          </div>
          <div className="fd-settings-actions">
            <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={copyMondayToAll} data-track="ui.17b0c32a57.48">
              {t('food.merchant.stCopyMonday')}
            </button>
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={saveHours} data-track="ui.17b0c32a57.49">
              {t('food.merchant.saveHours')}
            </button>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={Wallet}
          title={t('food.merchant.stMoneyTitle')}
          desc={t('food.merchant.stMoneyDesc')}
          cardKey="money"
          registerRef={registerCard}
          wide
        >
          <div className="fd-settings-field-row">
            <div className="fd-field">
              <label htmlFor="fd-tax">{t('food.merchant.taxRate')}</label>
              <input
                id="fd-tax"
                type="number"
                min="0"
                max="100"
                step="0.01"
                inputMode="decimal"
                value={taxRatePct}
                onChange={(e) => setTaxRatePct(e.target.value)}
                placeholder="8.5"
              />
            </div>
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={saveTaxRate} data-track="ui.17b0c32a57.50">
              {t('food.common.save')}
            </button>
          </div>
          <p className="fd-card-meta">
            {t('food.merchant.taxRateHint')}
          </p>

          <h4 className="fd-settings-subhead">{t('food.merchant.externalPaymentTitle')}</h4>
          <p className="fd-card-meta">
            {t('food.merchant.externalPaymentHint')}
          </p>
          <FdSwitchRow
            label={t('food.merchant.stSwitchDirectPay')}
            checked={externalPaymentEnabled}
            disabled={saving}
            onChange={toggleDirectPayment}
          />
          {externalPaymentEnabled && (
            <FdSwitchRow
              label={t('food.merchant.stSwitchProof')}
              checked={requireExternalPaymentProof}
              disabled={saving}
              onChange={toggleDirectPaymentProof}
            />
          )}
          {externalPaymentEnabled && (
            <div className="fd-settings-direct">
              {String(restaurant?.oxsteed_pay_url ?? '').trim() && (
                <div className="fd-settings-notice">
                  {t('food.merchant.oxsteedPayReplacesQr')}{' '}
                  <a href="/qr-payments" data-track="ui.17b0c32a57.51">{t('food.merchant.manageQrPayCodes')}</a>
                </div>
              )}
              <div className="fd-settings-field-grid">
                <div className="fd-field">
                  <label htmlFor="fd-ext-label">{t('food.merchant.externalPaymentLabel')}</label>
                  <input
                    id="fd-ext-label"
                    value={externalPaymentLabel}
                    onChange={(e) => setExternalPaymentLabel(e.target.value)}
                    placeholder="Cash App / payment app"
                    maxLength={120}
                  />
                </div>
                <div className="fd-field">
                  <label htmlFor="fd-ext-handle">{t('food.merchant.externalPaymentHandle')}</label>
                  <input
                    id="fd-ext-handle"
                    value={externalPaymentHandle}
                    onChange={(e) => setExternalPaymentHandle(e.target.value)}
                    placeholder="$BonPate or @bonpate"
                    maxLength={120}
                  />
                </div>
              </div>
              <div className="fd-field">
                <label htmlFor="fd-ext-qr">{t('food.merchant.externalPaymentQr')}</label>
                <input
                  id="fd-ext-qr"
                  type="file"
                  accept="image/*"
                  onChange={handleQrUpload}
                  disabled={qrUploading}
                />
                <p className="fd-card-meta fd-settings-hint">
                  {qrUploading ? t('food.common.saving', 'Saving…') : t('food.merchant.externalPaymentQrHint')}
                </p>
              </div>
              {externalPaymentQrUrl && (
                <div className="fd-settings-qr-row">
                  <img
                    src={externalPaymentQrUrl}
                    alt="Restaurant payment QR"
                    className="fd-settings-qr-preview"
                  />
                  <p className="fd-card-meta">
                    {t('food.merchant.externalPaymentQrPreview')}
                  </p>
                </div>
              )}
              <div className="fd-settings-actions">
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={saving}
                  onClick={() => savePaymentSettings()} data-track="ui.17b0c32a57.52"
                >
                  {saving ? t('food.common.saving') : t('food.common.save')}
                </button>
              </div>
              <details className="fd-settings-advanced">
                <summary>{t('food.merchant.externalPaymentAdvanced')}</summary>
                <div className="fd-field">
                  <label htmlFor="fd-ext-ref">{t('food.merchant.externalPaymentRef')}</label>
                  <input
                    id="fd-ext-ref"
                    value={externalPaymentReferenceHint}
                    onChange={(e) => setExternalPaymentReferenceHint(e.target.value)}
                    placeholder="Confirmation number or sender name"
                    maxLength={255}
                  />
                </div>
                <div className="fd-field">
                  <label htmlFor="fd-ext-instructions">{t('food.merchant.externalPaymentInstructions')}</label>
                  <textarea
                    id="fd-ext-instructions"
                    rows={3}
                    value={externalPaymentInstructions}
                    onChange={(e) => setExternalPaymentInstructions(e.target.value)}
                    placeholder="Only add details customers need before sending payment."
                    maxLength={2000}
                  />
                </div>
                <div className="fd-settings-actions">
                  <button type="button" className="fd-btn fd-btn-sm" disabled={saving} onClick={() => savePaymentSettings()} data-track="ui.17b0c32a57.53">
                    {saving ? t('food.common.saving') : t('food.common.save')}
                  </button>
                </div>
              </details>
            </div>
          )}
          <div className="fd-settings-note">
            <h4 className="fd-settings-subhead fd-settings-subhead--flush">{t('food.merchant.settlementTitle')}</h4>
            <p className="fd-card-meta">
              {t(
                'food.merchant.settlementHint',
                'Use restaurant credit for launch and keep direct-payment proof in the order record when guests pay outside the platform.'
              )}
            </p>
            <p className="fd-card-meta">
              {t(
                'food.merchant.settlementNote',
                'Orders can stay linked to the restaurant record so settlement, receipts, and support history remain visible in the app.'
              )}
            </p>
          </div>
        </SettingsCard>

        <SettingsCard
          icon={MapPin}
          title={t('food.merchant.locationsTitle')}
          desc={t('food.merchant.locationsHint')}
          cardKey="locations"
          registerRef={registerCard}
          wide
        >
          <LocationsPanel t={t} restaurant={restaurant} onChanged={onSetupChanged} bare />
        </SettingsCard>

        <SettingsCard
          icon={Tag}
          title={t('food.merchant.promotionsTitle')}
          desc={t('food.merchant.promotionsHint')}
          cardKey="promotions"
          registerRef={registerCard}
          wide
        >
          <PromotionsPanel t={t} restaurant={restaurant} bare />
        </SettingsCard>

        <SettingsCard
          icon={Tag}
          title={t('restaurantDiscounts.title')}
          desc={t('restaurantDiscounts.desc')}
          cardKey="pos-discounts"
          registerRef={registerCard}
          wide
        >
          <RestaurantDiscountsPanel t={t} restaurant={restaurant} />
        </SettingsCard>

        <PrinterSettingsPanel t={t} restaurant={restaurant} />

        <SettingsCard
          icon={CreditCard}
          title={t('giftCards.title')}
          desc={t('giftCards.desc')}
          cardKey="gift-cards"
          registerRef={registerCard}
          wide
        >
          <GiftCardProductsPanel t={t} restaurant={restaurant} />
        </SettingsCard>
      </div>
    </div>
  );
}

// ── Operations tab ───────────────────────────────────────────────────────────
// Franchise-grade operating modules. The desk shows one tool at a time;
// the others stay mounted (hidden) so their counts keep loading.
// Permission gates are unchanged from before. The open tool is chosen from
// the filtered module list, never from the unfiltered catalog: a display
// role with ops=inventory would otherwise hide the board and mount nothing.

// Start expensive tools on demand, then retain their local drafts while the
// operator switches tools. OperationsView is keyed by restaurant.
function VisitedOperation({ active, children }) {
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active) setVisited(true); }, [active]);
  return active || visited ? children : null;
}

function OperationsView({ t, restaurant, canManageRestaurant }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [stats, setStats] = useState({});
  const report = useCallback((s) => setStats((prev) => ({ ...prev, ...s })), []);
  const registerCard = () => {};
  const workspaceRef = useRef(null);
  const focusWorkspace = useRef(false);
  const boardRef = useRef(null);
  const [toolQuery, setToolQuery] = useState('');

  // Offline outbox: floor devices keep working without Wi-Fi; queued
  // mutations replay in order when connectivity returns.
  const [online, setOnline] = useState(isDeviceOnline());
  const [pendingSync, setPendingSync] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const refreshPending = useCallback(async () => {
    try {
      setPendingSync(await countPendingMutations(restaurant.id));
    } catch {
      setPendingSync(0);
    }
  }, [restaurant.id]);

  const flush = useCallback(async () => {
    if (!isDeviceOnline() || syncing) return;
    setSyncing(true);
    try {
      const { sent, dropped, remaining } = await syncPendingMutations(restaurant.id);
      setPendingSync(remaining);
      if (sent > 0) toast.success(t('restaurants.ops.offline.synced', '{{count}} change(s) synced', { count: sent }));
      if (dropped > 0) toast.error(t('restaurants.ops.offline.syncDropped', '{{count}} change(s) could not sync', { count: dropped }));
    } catch {
      // IndexedDB unavailable or similar: leave the queue alone.
    } finally {
      setSyncing(false);
    }
  }, [restaurant.id, syncing, t]);

  useEffect(() => {
    refreshPending();
    const onOnline = () => { setOnline(true); flush(); };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshPending, flush]);

  const checklistCount = stats.checklists;
  const runCount = stats.runs;
  const itemCount = stats.items;
  const lowCount = stats.lowStock;
  const sopCount = stats.sops;
  const trainingAssigned = stats.trainingAssigned;
  const openActions = stats.openActions;

  const chips = [];
  if (!online) {
    chips.push({
      key: 'offline', target: null, tone: 'warn',
      label: pendingSync > 0
        ? t('restaurants.ops.offline.offlinePending', 'Offline · {{count}} to sync', { count: pendingSync })
        : t('restaurants.ops.offline.offline', 'Offline'),
    });
  } else if (pendingSync > 0) {
    chips.push({
      key: 'pending', target: null, tone: 'warn', action: flush,
      label: syncing
        ? t('restaurants.ops.offline.syncing', 'Syncing…')
        : t('restaurants.ops.offline.pendingSync', '{{count}} to sync', { count: pendingSync }),
    });
  }
  if (canManageRestaurant) {
    chips.push(
      {
        key: 'checklists', target: 'checklists',
        tone: checklistCount == null ? null : checklistCount > 0 ? 'ok' : 'warn',
        label: t('restaurants.ops.opChipChecklists', '{{count}} checklists', { count: checklistCount ?? '…' }),
      },
      {
        key: 'runs', target: 'checklists',
        tone: runCount > 0 ? 'ok' : null,
        label: t('restaurants.ops.opChipRuns', '{{count}} recent runs', { count: runCount ?? '…' }),
      },
      {
        key: 'inventory', target: 'inventory',
        tone: lowCount == null ? null : lowCount > 0 ? 'warn' : 'ok',
        label: lowCount > 0
          ? t('restaurants.ops.opChipLowStock', '{{count}} low stock', { count: lowCount })
          : t('restaurants.ops.opChipInventory', '{{count}} items', { count: itemCount ?? '…' }),
      },
      {
        key: 'sops', target: 'sops',
        tone: sopCount == null ? null : sopCount > 0 ? 'ok' : 'warn',
        label: t('restaurants.ops.opChipSops', '{{count}} SOPs', { count: sopCount ?? '…' }),
      },
      {
        key: 'training', target: 'training',
        tone: trainingAssigned == null ? null : trainingAssigned > 0 ? 'ok' : null,
        label: t('restaurants.ops.opChipTraining', '{{count}} training', { count: trainingAssigned ?? '…' }),
      },
      {
        key: 'audits', target: 'audits',
        tone: openActions == null ? null : openActions > 0 ? 'warn' : 'ok',
        label: openActions > 0
          ? t('restaurants.ops.opChipOpenActions', '{{count}} open actions', { count: openActions })
          : t('restaurants.ops.opChipAudits', 'Audits'),
      },
      {
        key: 'hq', target: 'hq', tone: null,
        label: t('restaurants.ops.hq.chip', 'HQ'),
      },
    );
  }
  const moduleCatalog = [
    { key: 'screens', group: 'floor', icon: Monitor, title: t('restaurants.ops.desk.screensTitle', 'In-store screens'), desc: t('restaurants.ops.desk.screensDesc', 'Kitchen, kiosk, queue, and the devices on the floor.'), manager: false },
    { key: 'hosting', group: 'floor', icon: CalendarDays, title: t('restaurants.ops.hosting.title', 'Host stand'), desc: t('restaurants.ops.hosting.subtitle', 'Manage tables, reservations, and walk-ins for this restaurant.'), manager: true },
    { key: 'checklists', group: 'floor', icon: ClipboardCheck, title: t('restaurants.ops.checklists.title', 'Checklists'), desc: t('restaurants.ops.opChecklistsDesc', 'Daily opening, closing, and safety routines your team runs.'), manager: true },
    { key: 'temperature-logs', group: 'floor', icon: Thermometer, title: t('restaurants.ops.temperature.title', 'Temperature logs'), desc: t('restaurants.ops.temperature.desc', 'Daily fridge and freezer readings, checked against each area range.'), manager: true },
    { key: 'inventory', group: 'floor', icon: Package, title: t('restaurants.ops.inventory.title', 'Inventory'), desc: t('restaurants.ops.opInventoryDesc', 'Ingredients and supplies on hand, with low-stock alerts.'), manager: true },
    { key: 'sops', group: 'standards', icon: BookOpen, title: t('restaurants.ops.sops.title', 'SOP library'), desc: t('restaurants.ops.opSopsDesc', 'How things are done, written down for the whole team.'), manager: true },
    { key: 'training', group: 'standards', icon: GraduationCap, title: t('restaurants.ops.training.title', 'Staff training'), desc: t('restaurants.ops.opTrainingDesc', 'Lessons and quizzes assigned to your team, with completion tracking.'), manager: true },
    { key: 'audits', group: 'standards', icon: ShieldCheck, title: t('restaurants.ops.audits.title', 'Quality audits'), desc: t('restaurants.ops.opAuditsDesc', 'Score inspections, log findings, and track corrective actions to closure.'), manager: true },
    { key: 'hq', group: 'company', icon: Building2, title: t('restaurants.ops.hq.title', 'HQ console'), desc: t('restaurants.ops.hq.subtitle', 'Compare stores and publish approved menu policies.'), manager: true },
    { key: 'brand-hq', group: 'company', icon: Network, title: t('restaurants.ops.brandHq.title'), desc: t('restaurants.ops.desk.brandDesc', 'Manage standards and menus across your restaurants.'), manager: true },
    { key: 'accounting', group: 'company', icon: Receipt, title: t('restaurants.accountingRuntime.title'), desc: t('restaurants.ops.desk.accountingDesc', 'Connect accounting and review journal exports.'), manager: true },
    { key: 'store-hub', group: 'company', icon: WifiOff, title: t('restaurants.ops.storeHub.title'), desc: t('restaurants.ops.desk.hubDesc', 'Check local devices and changes waiting to sync.'), manager: true },
    { key: 'reports', group: 'company', icon: BarChart3, title: t('restaurants.ops.reports.title', 'Reports'), desc: t('restaurants.ops.opReportsDesc', 'Sales, inventory, and operations performance at a glance.'), manager: true },
    { key: 'persona-ops', group: 'floor', icon: ClipboardList, title: t('bizG56.ops.title'), desc: t('bizG56.ops.subtitle'), manager: true },
    { key: 'help', group: 'support', icon: HelpingHand, title: t('restaurants.ops.help.title', 'Need help at your restaurant?'), desc: t('restaurants.ops.help.desc', 'Hire local helpers through OxSteed Marketplace: repairs, cleaning, equipment, signage, and more.'), manager: true },
  ];
  const modules = moduleCatalog.filter((mod) => !mod.manager || canManageRestaurant);
  const allowedKeys = modules.map((mod) => mod.key);
  const requestedOps = searchParams.get('ops');
  const { active, rewrite, nextOps } = resolveOperationsDesk(requestedOps, allowedKeys);

  useEffect(() => {
    if (!rewrite) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextOps) next.set('ops', nextOps);
      else next.delete('ops');
      return next;
    }, { replace: true });
  }, [nextOps, rewrite, setSearchParams]);

  useEffect(() => {
    if (!focusWorkspace.current) return;
    focusWorkspace.current = false;
    (active ? workspaceRef : boardRef).current?.focus();
  }, [active]);

  const openModule = (key) => {
    const keys = new Set(allowedKeys);
    if (key && !keys.has(key)) return;
    focusWorkspace.current = true;
    const nextActive = key || (keys.size === 1 ? allowedKeys[0] : null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextActive) next.set('ops', nextActive);
      else next.delete('ops');
      return next;
    }, { replace: true });
  };

  const tileMeta = (key) => {
    const chip = chips.find((item) => item.key === key);
    if (key === 'checklists' && checklistCount != null) {
      const lists = t('restaurants.ops.opChipChecklists', '{{count}} checklists', { count: checklistCount });
      const detail = runCount == null
        ? lists
        : `${lists} · ${t('restaurants.ops.opChipRuns', '{{count}} recent runs', { count: runCount })}`;
      return { detail, tone: chip?.tone || null };
    }
    if (key === 'inventory' && (itemCount != null || lowCount != null)) return { detail: chip?.label || null, tone: chip?.tone || null };
    if (key === 'sops' && sopCount != null) return { detail: chip?.label || null, tone: chip?.tone || null };
    if (key === 'training' && trainingAssigned != null) return { detail: chip?.label || null, tone: chip?.tone || null };
    if (key === 'audits' && openActions != null) {
      return { detail: openActions > 0 ? chip?.label || null : null, tone: chip?.tone || null };
    }
    return { detail: null, tone: null };
  };

  const groupLabel = {
    floor: t('restaurants.ops.desk.groupFloor', 'Floor'),
    standards: t('restaurants.ops.desk.groupStandards', 'Standards'),
    company: t('restaurants.ops.desk.groupCompany', 'Company'),
    support: t('restaurants.ops.desk.groupSupport', 'Support'),
  };
  const alertChips = chips.filter((chip) => !chip.target);
  const attention = chips.filter((chip) => ['inventory', 'audits'].includes(chip.key) && chip.tone === 'warn');
  const visibleModules = modules.filter((mod) => `${mod.title} ${mod.desc} ${groupLabel[mod.group]}`.toLocaleLowerCase().includes(toolQuery.trim().toLocaleLowerCase()));

  // Pre-fill a Marketplace job from the restaurant's context. PostJobPage reads
  // an optional prefill from navigation state; the query param is a harmless
  // fallback so the link works even if the prefill contract changes.
  const helpPrefill = {
    title: restaurant?.display_name ? `Help needed at ${restaurant.display_name}` : '',
    location_city: restaurant?.address_city || '',
    location_state: restaurant?.address_state || '',
    source: 'restaurant',
  };

  return (
    <div className="fd-section fd-ops-desk">
      <header className="fd-ops-desk-head">
        <div>
          <h2>{t('restaurants.ops.title', 'Operations')}</h2>
          <p className="fd-card-meta">{t('restaurants.ops.desk.intro', 'Keep service moving. Start with the floor, then manage your team and business.')}</p>
        </div>
        {active && modules.length > 1 && (
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => openModule(null)} data-track="ui.17b0c32a57.66">
            {t('restaurants.ops.desk.allTools', 'All tools')}
          </button>
        )}
      </header>

      {alertChips.length > 0 && (
        <div className="fd-settings-strip" role="status" aria-label={t('restaurants.ops.opAtAGlance', 'At a glance')}>
          {alertChips.map((chip) => (
            chip.action ? (
              <button
                key={chip.key}
                type="button"
                className="fd-settings-chip"
                onClick={() => chip.action()} data-track="ui.17b0c32a57.54"
              >
                <span className={`fd-settings-chip-dot${chip.tone ? ` fd-settings-chip-dot--${chip.tone}` : ''}`} aria-hidden="true" />
                {chip.label}
              </button>
            ) : (
              <span key={chip.key} className="fd-settings-chip fd-settings-chip--status">
                <span className={`fd-settings-chip-dot${chip.tone ? ` fd-settings-chip-dot--${chip.tone}` : ''}`} aria-hidden="true" />
                {chip.label}
              </span>
            )
          ))}
        </div>
      )}

      <div className="fd-ops-layout" data-tool-open={!!active}>
      {active && modules.length > 1 && (
        <nav className="fd-ops-sidebar" aria-label={t('restaurants.ops.desk.toolsLabel', 'Operating tools')}>
          <label className="fd-ops-mobile-switch">
            {t('restaurants.ops.desk.switchTool', 'Switch tool')}
            <select value={active} onChange={(event) => openModule(event.target.value)}>
              {['floor', 'standards', 'company', 'support'].map((group) => (
                <optgroup key={group} label={groupLabel[group]}>
                  {modules.filter((mod) => mod.group === group).map((mod) => <option key={mod.key} value={mod.key}>{mod.title}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="fd-ops-sidebar-links">
            {['floor', 'standards', 'company', 'support'].map((group) => (
              <div key={group} className="fd-ops-nav-group">
                <p>{groupLabel[group]}</p>
                {modules.filter((mod) => mod.group === group).map((mod) => {
                  const Icon = mod.icon;
                  return <button key={mod.key} type="button" aria-current={active === mod.key ? 'page' : undefined} onClick={() => openModule(mod.key)} data-track="ui.17b0c32a57.68">
                    <Icon size={17} aria-hidden="true" /><span>{mod.title}</span>
                  </button>;
                })}
              </div>
            ))}
          </div>
        </nav>
      )}
      <div className="fd-ops-groups" hidden={!!active} ref={boardRef} tabIndex={-1} role="region" aria-label={t('restaurants.ops.desk.toolsLabel', 'Operating tools')}>
        {attention.length > 0 && (
          <section className="fd-ops-attention" aria-labelledby="fd-ops-attention-title">
            <div><h3 id="fd-ops-attention-title">{t('restaurants.ops.desk.needsAttention', 'Needs attention')}</h3>
              <p>{t('restaurants.ops.desk.attentionDesc', 'Review these items before your next service.')}</p></div>
            <div className="fd-ops-attention-actions">
              {attention.map((chip) => <button type="button" key={chip.key} className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => openModule(chip.target)} data-track="ui.17b0c32a57.69">{chip.label}<span aria-hidden="true">↗</span></button>)}
            </div>
          </section>
        )}
        <label className="fd-ops-search">
          <span>{t('restaurants.ops.desk.findTool', 'Find a tool')}</span>
          <input type="search" value={toolQuery} onChange={(event) => setToolQuery(event.target.value)} placeholder={t('restaurants.ops.desk.searchPlaceholder', 'Search tools or tasks…')} />
        </label>
        {visibleModules.length === 0 && <p role="status" className="fd-ops-empty">{t('restaurants.ops.desk.noTools', 'No tools match your search. Try another word.')} <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setToolQuery('')} data-track="ui.17b0c32a57.70">{t('restaurants.ops.desk.clearSearch', 'Clear search')}</button></p>}
        {['floor', 'standards', 'company', 'support'].map((group) => {
          const items = visibleModules.filter((mod) => mod.group === group);
          if (!items.length) return null;
          return (
            <section key={group} className={`fd-ops-group fd-ops-group--${group}`} aria-labelledby={`fd-ops-group-${group}`}>
              <h3 id={`fd-ops-group-${group}`}>{groupLabel[group]}</h3>
              {group === 'floor' && <p className="fd-ops-group-intro">{t('restaurants.ops.desk.floorIntro', 'Your everyday tools for a smooth service.')}</p>}
              <div className="fd-ops-board">
                {items.map((mod) => {
                  const Icon = mod.icon;
                  const meta = tileMeta(mod.key);
                  return (
                    <button
                      key={mod.key}
                      type="button"
                      className={`fd-ops-tile${meta.tone === 'warn' ? ' fd-ops-tile--warn' : ''}`}
                      onClick={() => openModule(mod.key)} data-track="ui.17b0c32a57.67"
                    >
                      <span className="fd-settings-card-icon" aria-hidden="true"><Icon size={18} /></span>
                      <strong className="fd-ops-tile-title">
                        {mod.title}
                        {meta.tone && <span className={`fd-ops-tile-tone fd-ops-tile-tone--${meta.tone}`} aria-hidden="true" />}
                      </strong>
                      <span className="fd-ops-tile-copy">{mod.desc}</span>
                      {meta.detail && <span className="fd-ops-tile-detail">{meta.detail}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <div className="fd-ops-workspace" hidden={!active} tabIndex={-1} ref={workspaceRef} role="region" aria-label={modules.find((mod) => mod.key === active)?.title}>
        <section className="fd-ops-screen-slot" hidden={active !== 'screens'}>
          <VisitedOperation active={active === 'screens'}><ScreenControlCenter key={restaurant.id} restaurantId={restaurant.id} compact /></VisitedOperation>
        </section>
        {canManageRestaurant && (
          <SettingsCard icon={Building2} title={t('restaurants.ops.hq.title', 'HQ console')} desc={t('restaurants.ops.hq.subtitle', 'Compare stores and publish approved menu policies.')} cardKey="hq" registerRef={registerCard} wide hidden={active !== 'hq'}>
            <VisitedOperation active={active === 'hq'}><RestaurantHQPanel t={t} restaurant={restaurant} bare /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={Network} title={t('restaurants.ops.brandHq.title')} desc={t('restaurants.ops.brandHq.subtitle')} cardKey="brand-hq" registerRef={registerCard} wide hidden={active !== 'brand-hq'}>
            <VisitedOperation active={active === 'brand-hq'}><BrandHQPanel t={t} restaurant={restaurant} /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={Receipt} title={t('restaurants.accountingRuntime.title')} desc={t('restaurants.accountingRuntime.description')} cardKey="accounting" registerRef={registerCard} wide hidden={active !== 'accounting'}>
            <VisitedOperation active={active === 'accounting'}><RestaurantAccountingPanel restaurant={restaurant} t={t} /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={WifiOff} title={t('restaurants.ops.storeHub.title')} desc={t('restaurants.ops.storeHub.subtitle')} cardKey="store-hub" registerRef={registerCard} wide hidden={active !== 'store-hub'}>
            <VisitedOperation active={active === 'store-hub'}><StoreHubPanel t={t} restaurant={restaurant} /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={CalendarDays} title={t('restaurants.ops.hosting.title', 'Host stand')} desc={t('restaurants.ops.hosting.subtitle', 'Manage tables, reservations, and walk-ins for this restaurant.')} cardKey="hosting" registerRef={registerCard} wide hidden={active !== 'hosting'}>
            <VisitedOperation active={active === 'hosting'}><RestaurantHostingPanel t={t} restaurant={restaurant} /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={ClipboardCheck} title={t('restaurants.ops.checklists.title', 'Checklists')} desc={t('restaurants.ops.opChecklistsDesc', 'Daily opening, closing, and safety routines your team runs.')} cardKey="checklists" registerRef={registerCard} wide hidden={active !== 'checklists'}>
            <ChecklistsPanel t={t} restaurant={restaurant} bare onStats={report} />
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={Thermometer} title={t('restaurants.ops.temperature.title', 'Temperature logs')} desc={t('restaurants.ops.temperature.desc', 'Daily fridge and freezer readings, checked against each area range.')} cardKey="temperature-logs" registerRef={registerCard} wide hidden={active !== 'temperature-logs'}>
            <TemperatureLogsPanel t={t} restaurant={restaurant} bare onStats={report} />
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={Package} title={t('restaurants.ops.inventory.title', 'Inventory')} desc={t('restaurants.ops.opInventoryDesc', 'Ingredients and supplies on hand, with low-stock alerts.')} cardKey="inventory" registerRef={registerCard} wide hidden={active !== 'inventory'}>
            <InventoryPanel t={t} restaurant={restaurant} bare onStats={report} />
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={BookOpen} title={t('restaurants.ops.sops.title', 'SOP library')} desc={t('restaurants.ops.opSopsDesc', 'How things are done, written down for the whole team.')} cardKey="sops" registerRef={registerCard} wide hidden={active !== 'sops'}>
            <SopsPanel t={t} restaurant={restaurant} bare onStats={report} />
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={GraduationCap} title={t('restaurants.ops.training.title', 'Staff training')} desc={t('restaurants.ops.opTrainingDesc', 'Lessons and quizzes assigned to your team, with completion tracking.')} cardKey="training" registerRef={registerCard} wide hidden={active !== 'training'}>
            <TrainingPanel t={t} restaurant={restaurant} bare onStats={report} isManager={canManageRestaurant} />
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={ShieldCheck} title={t('restaurants.ops.audits.title', 'Quality audits')} desc={t('restaurants.ops.opAuditsDesc', 'Score inspections, log findings, and track corrective actions to closure.')} cardKey="audits" registerRef={registerCard} wide hidden={active !== 'audits'}>
            <AuditsPanel t={t} restaurant={restaurant} bare onStats={report} isManager={canManageRestaurant} />
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={BarChart3} title={t('restaurants.ops.reports.title', 'Reports')} desc={t('restaurants.ops.opReportsDesc', 'Sales, inventory, and operations performance at a glance.')} cardKey="reports" registerRef={registerCard} wide hidden={active !== 'reports'}>
            <VisitedOperation active={active === 'reports'}><ReportsPanel t={t} restaurant={restaurant} bare onStats={report} /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={ClipboardList} title={t('bizG56.ops.title')} desc={t('bizG56.ops.subtitle')} cardKey="persona-ops" registerRef={registerCard} wide hidden={active !== 'persona-ops'}>
            <VisitedOperation active={active === 'persona-ops'}><RestaurantOpsPanel restaurantId={restaurant.id} /></VisitedOperation>
          </SettingsCard>
        )}
        {canManageRestaurant && (
          <SettingsCard icon={HelpingHand} title={t('restaurants.ops.help.title', 'Need help at your restaurant?')} cardKey="help" registerRef={registerCard} wide hidden={active !== 'help'}>
            <div className="fd-ops-help">
              <p className="fd-card-meta">{t('restaurants.ops.help.desc', 'Hire local helpers through OxSteed Marketplace: repairs, cleaning, equipment, signage, and more.')}</p>
              <div className="fd-settings-actions">
                <Link to="/post-job?source=restaurant" state={{ restaurantPrefill: helpPrefill }} className="fd-btn fd-btn-primary">
                  {t('restaurants.ops.help.cta', 'Find help through OxSteed Marketplace')}
                </Link>
              </div>
            </div>
          </SettingsCard>
        )}
      </div>
      </div>
    </div>
  );
}

// ── Merchant landing (no restaurant yet) ─────────────────────────────────────
const LANDING_FEATURES = [
  { icon: '⚡', tk: 'f1' },
  { icon: '🍽️', tk: 'f2' },
  { icon: '🎯', tk: 'f3' },
  { icon: '🌍', tk: 'f4' },
];
function MerchantLanding({ t, onStart }) {
  return (
    <div className="fd-merchant-landing">
      <div className="fd-merchant-landing-pitch">
        <span className="fd-merchant-landing-eyebrow">{t('food.merchant.landing.eyebrow', 'Local Food Directory')}</span>
        <h2 className="fd-merchant-landing-headline">{t('food.merchant.landing.headline', 'Franchise-grade tools for independent restaurants')}</h2>
        <p className="fd-merchant-landing-sub">{t('food.merchant.landing.sub', 'Go live the same day. Accept orders at the counter, kiosk, kitchen display, and online, all from one shared backend.')}</p>
        <button type="button" className="fd-btn fd-merchant-landing-cta" onClick={onStart} data-track="ui.17b0c32a57.55">
          {t('food.merchant.landing.cta', 'Add your restaurant')}
        </button>
      </div>

      <div className="fd-merchant-landing-features">
        {LANDING_FEATURES.map(({ icon, tk }) => (
          <div key={tk} className="fd-merchant-landing-feature">
            <span className="fd-merchant-landing-icon">{icon}</span>
            <h3>{t(`food.merchant.landing.${tk}Title`, '')}</h3>
            <p>{t(`food.merchant.landing.${tk}Desc`, '')}</p>
          </div>
        ))}
      </div>

      <div className="fd-merchant-landing-steps">
        {[1, 2, 3].map((n, i) => (
          <React.Fragment key={n}>
            {i > 0 && <div className="fd-merchant-step-arrow" aria-hidden="true">→</div>}
            <div className="fd-merchant-step">
              <span className="fd-merchant-step-num">{n}</span>
              <span>{t(`food.merchant.landing.step${n}`, `Step ${n}`)}</span>
            </div>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

function OwnerHomeTab({ t, restaurant, onGoTab, onUpdated }) {
  const [summary, setSummary] = useState({ activeOrders: 0, menuItems: 0, drafts: 0, soldOut: 0 });
  const [orders, setOrders] = useState([]);
  // Review P2-3-F06: today's revenue is the server-computed orders-summary
  // figure (paid sales today), the exact definition the Orders tab shows, so
  // the two dashboard figures cannot disagree.
  const [todayRevenue, setTodayRevenue] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const openCardRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      getManagedFoodMenu(restaurant.id).catch(() => ({ menu: [], uncategorizedItems: [] })),
      listFoodRestaurantOrders(restaurant.id, { limit: 100 }).catch(() => []),
      listFoodRestaurantOrdersPage(restaurant.id, { limit: 1, includeMeta: 1 }).catch(() => null),
    ]).then(([menuData, fetchedOrders, ordersPage]) => {
      if (cancelled) return;
      const items = [...(menuData.menu || []).flatMap((category) => category.items || []), ...(menuData.uncategorizedItems || [])];
      const orderList = Array.isArray(fetchedOrders) ? fetchedOrders : [];
      setOrders(orderList);
      const pageSummary = ordersPage?.summary || null;
      setTodayRevenue(pageSummary ? {
        cents: Number(pageSummary.paid_sales_cents || 0),
        currency: restaurant.currency_code || 'USD',
      } : null);
      setSummary({
        activeOrders: orderList.filter((order) => !['completed', 'cancelled', 'refunded'].includes(order.status)).length,
        menuItems: items.filter((item) => !item.archived_at).length,
        drafts: items.filter((item) => !item.archived_at && item.publication_status === 'draft').length,
        soldOut: items.filter((item) => !item.archived_at && !item.is_available).length,
      });
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [restaurant.id]);

  const todayStats = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const todays = orders.filter((order) => {
      if (['cancelled', 'refunded'].includes(order.status)) return false;
      const ts = new Date(order.created_at).getTime();
      return Number.isFinite(ts) && ts >= startOfToday;
    });
    const totals = todays.map((order) => Number(order.total_cents)).filter((n) => Number.isFinite(n));
    return {
      count: todays.length,
      // P2-3-F06: prefer the server-computed figure (same as the Orders tab).
      // Fall back to the client-side sum only if the summary fetch failed.
      revenue: todayRevenue ? todayRevenue.cents : (totals.length > 0 ? totals.reduce((a, b) => a + b, 0) : null),
      currency: todayRevenue ? todayRevenue.currency : (todays.find((order) => order.currency_code)?.currency_code || 'USD'),
    };
  }, [orders, todayRevenue]);

  const attention = useMemo(() => {
    const items = [];
    if (restaurant.status === 'suspended') {
      // A suspension is not "not live yet": ordering is disabled by the
      // platform, and the operator must see that distinction.
      items.push({
        key: 'suspended',
        label: t('food.ownerHome.suspendedAlert'),
        onClick: () => onGoTab('settings'),
      });
    } else if (restaurant.status !== 'active') {
      items.push({
        key: 'not-live',
        label: t('food.ownerHome.alertNotLive', 'Your restaurant is not live yet'),
        onClick: () => onGoTab('settings'),
      });
    } else if (restaurant.is_accepting_orders_now === false) {
      items.push({
        key: 'paused',
        label: t('food.ownerHome.alertPaused', 'Ordering is paused'),
        onClick: () => openCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      });
    }
    if (summary.drafts > 0) {
      items.push({
        key: 'drafts',
        label: t('food.ownerHome.alertDrafts', '{{count}} draft items are not published', { count: summary.drafts }),
        onClick: () => onGoTab('menu'),
      });
    }
    if (summary.soldOut > 0) {
      items.push({
        key: 'soldOut',
        label: t('food.ownerHome.alertSoldOut', '{{count}} items are marked sold out', { count: summary.soldOut }),
        onClick: () => onGoTab('menu'),
      });
    }
    return items;
  }, [onGoTab, restaurant.is_accepting_orders_now, restaurant.status, summary.drafts, summary.soldOut, t]);

  const toggleOrders = async () => {
    const pausing = restaurant.is_accepting_orders_now !== false;
    if (pausing && summary.activeOrders > 0
      && !window.confirm(t('food.ownerHome.pauseOpenOrdersConfirm', { count: summary.activeOrders }))) return;
    setSaving(true);
    try {
      let updated;
      try {
        updated = await updateFoodRestaurant(restaurant.id, {
          isAcceptingOrdersNow: !pausing,
          ...(pausing && summary.activeOrders > 0 ? { acknowledgeOpenOrders: true } : {}),
        });
      } catch (error) {
        if (error?.response?.data?.code !== 'pause_open_orders_acknowledgement_required') throw error;
        const count = Number(error.response.data.fields?.openOrders || 0);
        if (!window.confirm(t('food.ownerHome.pauseOpenOrdersConfirm', { count }))) return;
        updated = await updateFoodRestaurant(restaurant.id, { isAcceptingOrdersNow: false, acknowledgeOpenOrders: true });
      }
      onUpdated(updated);
      toast.success(updated.is_accepting_orders_now
        ? t('food.ownerHome.ordersOn', 'Restaurant is accepting orders')
        : t('food.ownerHome.ordersOff', 'Online ordering paused'));
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.common.error', 'Could not update the restaurant')));
    } finally {
      setSaving(false);
    }
  };

  const accepting = restaurant.is_accepting_orders_now !== false && restaurant.status === 'active';
  return (
    <div className="fd-owner-home">
      <section ref={openCardRef} className={`fd-owner-open-card${accepting ? ' fd-owner-open-card--live' : ''}`}>
        <div>
          <span className="fd-owner-open-dot" aria-hidden />
          <div>
            <p>{restaurant.status === 'active' ? t('food.ownerHome.liveKicker', 'Customer ordering') : restaurant.status === 'suspended' ? t('food.ownerHome.suspendedKicker') : t('food.ownerHome.draftKicker', 'Restaurant setup')}</p>
            <h2>{accepting ? t('food.ownerHome.accepting', 'You are accepting orders') : restaurant.status === 'suspended' ? t('food.ownerHome.suspended') : restaurant.status === 'active' ? t('food.ownerHome.paused', 'Ordering is paused') : t('food.ownerHome.notLive', 'Your restaurant is not live yet')}</h2>
            {restaurant.status === 'suspended' && <p>{t('food.ownerHome.suspendedDesc')}</p>}
          </div>
        </div>
        {restaurant.status === 'active' && <button type="button" className={accepting ? 'fd-btn fd-btn-secondary' : 'fd-btn'} disabled={saving} onClick={toggleOrders} data-track="ui.17b0c32a57.56">{accepting ? t('food.ownerHome.pauseOrders', 'Pause orders') : t('food.ownerHome.resumeOrders', 'Resume orders')}</button>}
      </section>

      <section className="fd-owner-today" aria-label={t('food.ownerHome.today', 'Today')}>
        <h3>{t('food.ownerHome.today', 'Today')}</h3>
        <div className="fd-owner-today-stats">
          <div><strong>{todayStats.revenue == null ? '—' : formatFoodMoney(todayStats.revenue, todayStats.currency)}</strong><span>{t('food.ownerHome.todayRevenue', 'Revenue')}</span></div>
          <div><strong>{loading ? '—' : todayStats.count}</strong><span>{t('food.ownerHome.todayOrders', 'Orders')}</span></div>
        </div>
      </section>

      <div className="fd-owner-home-stats" aria-busy={loading}>
        <button type="button" onClick={() => onGoTab('orders')} data-track="ui.17b0c32a57.57"><strong>{loading ? '—' : summary.activeOrders}</strong><span>{t('food.ownerHome.activeOrders', 'Active orders')}</span></button>
        <button type="button" onClick={() => onGoTab('menu')} data-track="ui.17b0c32a57.58"><strong>{loading ? '—' : summary.menuItems}</strong><span>{t('food.ownerHome.menuItems', 'Menu items')}</span></button>
        <button type="button" onClick={() => onGoTab('menu')} data-track="ui.17b0c32a57.59"><strong>{loading ? '—' : summary.drafts}</strong><span>{t('food.ownerHome.draftItems', 'Draft items')}</span></button>
        <button type="button" onClick={() => onGoTab('menu')} data-track="ui.17b0c32a57.60"><strong>{loading ? '—' : summary.soldOut}</strong><span>{t('food.ownerHome.soldOutItems', 'Sold out')}</span></button>
      </div>

      <section className="fd-owner-attention">
        <h3>{t('food.ownerHome.needsAttention', 'Needs attention')}</h3>
        {attention.length === 0 ? (
          <p className="fd-owner-all-clear">{t('food.ownerHome.allClear', 'All clear. Nothing needs your attention right now.')}</p>
        ) : (
          <ul className="fd-owner-attention-list">
            {attention.map((item) => (
              <li key={item.key}>
                <button type="button" onClick={item.onClick} data-track="ui.17b0c32a57.61">
                  <span className="fd-owner-attention-dot" aria-hidden />
                  <span>{item.label}</span>
                  <span className="fd-owner-attention-go" aria-hidden>›</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div id="in-store-screens"><ScreenControlCenter key={restaurant.id} restaurantId={restaurant.id} compact /></div>

      <Link className="fd-owner-view-customer" to={`/restaurants/r/${restaurant.id}`} target="_blank" rel="noreferrer">
        <span aria-hidden>↗</span><strong>{t('food.ownerHome.viewStore', 'View customer page')}</strong>
      </Link>
    </div>
  );
}

// ── Tab icon map ──────────────────────────────────────────────────────────────
const TAB_ICONS = { home: Home, myshift: UserCheck, schedule: CalendarDays, orders: Receipt, menu: UtensilsCrossed, payouts: Wallet, settings: Settings, operations: ClipboardList, displays: Tv };

function hasRestaurantPermission(restaurant, requested) {
  if (restaurant?.effective_role === 'owner' || restaurant?.permissions?.includes('*')) return true;
  return requested.some((permission) => restaurant?.permissions?.includes(permission));
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function FoodMerchantPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedBusinessId = searchParams.get('business');
  const requestedSetup = searchParams.get('setup') === '1';
  const requestedTab = searchParams.get('tab');
  const [restaurants, setRestaurants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [tab, setTab] = useState('home');
  const [setupKey, setSetupKey] = useState(0);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [setupForNew, setSetupForNew] = useState(false);

  useEffect(() => {
    if (requestedTab === 'store') {
      setTab('settings'); // legacy deep link
      return;
    }
    if (['home', 'myshift', 'orders', 'menu', 'payouts', 'settings', 'operations'].includes(requestedTab)) {
      setTab(requestedTab);
    }
  }, [requestedTab]);

  const load = useCallback(() => {
    listMyFoodRestaurants()
      .then((rows) => {
        setRestaurants(rows);
        setLoadError(false);
        const requested = requestedBusinessId
          ? rows.find((restaurant) => String(restaurant.business_id || restaurant.businessId) === String(requestedBusinessId))
          : null;
        setSelectedId((prev) => requested?.id || prev || rows[0]?.id || null);
      })
      .catch(() => { setLoadError(true); })
      .finally(() => setLoading(false));
  }, [requestedBusinessId]);
  useEffect(() => { load(); }, [load]);

  const selected = restaurants.find((r) => r.id === selectedId) || null;
  const canManageRestaurant = hasRestaurantPermission(selected, ['restaurant.manage', 'settings.manage']);
  const canManageCredit = hasRestaurantPermission(selected, ['credit.manage']);
  const canViewSettings = hasRestaurantPermission(selected, ['settings.view', 'settings.manage', 'restaurant.manage']);
  const canManageDisplays = hasRestaurantPermission(selected, ['display.manage', 'restaurant.manage']);
  const canManagePayouts = selected?.effective_role === 'owner';
  // G-18: restaurant managers read payout status/balance and draft requests.
  const canReadPayouts = selected?.effective_role === 'owner' || selected?.effective_role === 'manager';
  const availableTabs = useMemo(() => {
    if (!selected) return [];
    const tabs = [];
    if (canManageRestaurant) tabs.push('home');
    // S-02: every team member gets the "My shift" staff home, regardless of
    // management permissions.
    tabs.push('myshift');
    // S-04: managers build and publish the staff schedule, approve time off
    // and review punches here (same records as Business Hub > Staff).
    if (canManageRestaurant) tabs.push('schedule');
    if (hasRestaurantPermission(selected, ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update'])) tabs.push('orders');
    if (hasRestaurantPermission(selected, ['menu.view', 'menu.manage'])) tabs.push('menu');
    if (canReadPayouts || canManageCredit) tabs.push('payouts');
    if (canViewSettings) tabs.push('settings');
    if (canManageDisplays || canManageRestaurant) tabs.push('operations');
    if (canManageDisplays || canManageRestaurant) tabs.push('displays');
    return tabs;
  }, [canManageCredit, canManageDisplays, canManagePayouts, canManageRestaurant, canReadPayouts, canViewSettings, selected]);

  const goToTab = useCallback((nextTab) => {
    if (!availableTabs.includes(nextTab)) return;
    setTab(nextTab);
    const next = new URLSearchParams(searchParams);
    next.set('tab', nextTab);
    if (selected?.business_id) next.set('business', String(selected.business_id));
    setSearchParams(next, { replace: true });
  }, [availableTabs, searchParams, selected?.business_id, setSearchParams]);

  useEffect(() => {
    if (!selected || availableTabs.length === 0 || availableTabs.includes(tab)) return;
    goToTab(availableTabs[0]);
  }, [availableTabs, goToTab, selected, tab]);

  useEffect(() => {
    if (tab !== 'home' || window.location.hash !== '#in-store-screens' || !selected?.id) return undefined;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById('in-store-screens')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [tab, selected?.id]);

  useEffect(() => {
    if (loading) return;
    if (!requestedSetup && sessionStorage.getItem('ox.food.onboarding.dismissed') === '1') return;
    if (requestedSetup && selected && canManageRestaurant) {
      setSetupForNew(false);
      setShowOnboarding(true);
      return;
    }
    if (selected && canManageRestaurant && shouldShowRestaurantSetup(restaurants, selected)) {
      setSetupForNew(false);
      setShowOnboarding(true);
    }
  }, [canManageRestaurant, loading, requestedSetup, restaurants, selected]);

  const refreshRestaurant = useCallback((updated) => {
    if (!updated?.id) {
      load();
      return;
    }
    setRestaurants((prev) => {
      const exists = prev.some((r) => r.id === updated.id);
      if (exists) return prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r));
      return [updated, ...prev];
    });
    setSetupKey((k) => k + 1);
  }, [load]);

  if (loading) {
    return (
      <PageShell>
        <div className="fd-empty fd-merchant-loading">
          <span className="fd-merchant-loading-dot" />
          <span className="fd-merchant-loading-dot" />
          <span className="fd-merchant-loading-dot" />
        </div>
      </PageShell>
    );
  }

  const hasDashboard = restaurants.length > 0;

  return (
    <PageShell>
      {showOnboarding && (
        <RestaurantSetupGuide
          t={t}
          restaurants={restaurants}
          selected={setupForNew ? null : selected}
          onClose={() => {
            sessionStorage.setItem('ox.food.onboarding.dismissed', '1');
            setShowOnboarding(false);
            setSetupForNew(false);
          }}
          onRefresh={refreshRestaurant}
          onSelectRestaurant={setSelectedId}
        />
      )}

      {/* ── Merchant hero ── */}
      <div className={`fd-merchant-hero${hasDashboard ? ' fd-merchant-hero--dashboard' : ''}`}>
        <div className="fd-merchant-hero-inner">
          <div className="fd-merchant-hero-brand">
            <FoodBrand size={38} />
            <div>
              <h1 className="fd-merchant-hero-title">
                {hasDashboard && selected ? selected.display_name : t('food.merchant.title')}
              </h1>
              <p className="fd-merchant-hero-sub">
                {hasDashboard && selected
                  ? (selected.address_city
                      ? `${selected.address_city}${selected.address_state ? `, ${selected.address_state}` : ''}`
                      : t('food.merchant.subtitle'))
                  : t('food.merchant.subtitle')}
              </p>
            </div>
          </div>
          {hasDashboard && selected && canManageRestaurant && (
            <div className="fd-merchant-hero-actions">
              <span className={`fd-merchant-status-badge fd-mstatus-${selected.status}`}>
                {t(`food.restaurantStatus.${selected.status}`, selected.status)}
              </span>
              <button
                type="button"
                className="fd-btn fd-btn-secondary fd-btn-sm"
                onClick={() => { setSetupForNew(false); setShowOnboarding(true); }} data-track="ui.17b0c32a57.62"
              >
                {t('food.merchant.openSetupGuide')}
              </button>
              {/* F-02: a second restaurant is its own business workspace
                  (own payouts, tax and staff); stores inside one restaurant
                  are added under Settings > Locations. */}
              <button
                type="button"
                className="fd-btn fd-btn-secondary fd-btn-sm"
                onClick={() => navigate('/business-hub?create=restaurant')}
                data-track="food_merchant_add_another_restaurant"
              >
                {t('food.merchant.addAnotherRestaurant')}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Page body ── */}
      <div className="fd-merchant-body">
        {!hasDashboard ? (
          loadError ? (
            <div className="fd-section" role="alert">
              <div className="fd-order-feed-error" style={{ marginBottom: '1rem' }}>
                {t('food.merchant.restaurantListError')}
              </div>
              <button type="button" className="fd-btn" onClick={() => load()} data-track="ui.17b0c32a57.63">
                {t('food.common.retry', 'Retry')}
              </button>
            </div>
          ) : (
            <MerchantLanding t={t} onStart={() => navigate('/business-hub?create=restaurant')} />
          )
        ) : (
          /* ── Dashboard ── */
          <>
            {/* Restaurant picker bar (hidden when there is nothing to pick or announce) */}
            {(restaurants.length > 1 || (selected && selected.status !== 'active')) && (
              <div className="fd-merchant-picker-bar">
                <div className="fd-merchant-picker-left">
                  {restaurants.length > 1 && (
                    <select
                      value={selectedId || ''}
                      onChange={(e) => setSelectedId(Number(e.target.value))}
                      className="fd-merchant-picker-select"
                      aria-label={t('food.merchant.selectRestaurant')}
                    >
                      {restaurants.map((r) => (
                        <option key={r.id} value={r.id}>{r.display_name}</option>
                      ))}
                    </select>
                  )}
                  {selected && selected.status !== 'active' && (
                    <span className="fd-pay-note fd-merchant-not-live">{t('food.merchant.notLiveHint')}</span>
                  )}
                </div>
              </div>
            )}

            {/* Tab navigation */}
            <div className="fd-tabs fd-merchant-tabs" role="tablist">
              {availableTabs.map((key) => {
                const TabIcon = TAB_ICONS[key];
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    className={`fd-tab${tab === key ? ' fd-active' : ''}`}
                    onClick={() => goToTab(key)} data-track="ui.17b0c32a57.64"
                  >
                    <span className="fd-tab-icon" aria-hidden="true">{TabIcon ? <TabIcon size={16} /> : null}</span>
                    {t(`food.merchant.tab.${key}`, key === 'home' ? 'Home' : key)}
                  </button>
                );
              })}
            </div>

            {/* Tab content */}
            {selected && tab === 'home' && (
              <OwnerHomeTab
                t={t}
                restaurant={selected}
                onGoTab={goToTab}
                onUpdated={(updated) => setRestaurants((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)))}
              />
            )}
            {selected && tab === 'myshift' && (
              <RestaurantMyShiftPanel
                restaurant={selected}
                canManageRestaurant={canManageRestaurant}
              />
            )}
            {selected && tab === 'orders' && <OrdersTab t={t} restaurant={selected} />}
            {selected && tab === 'menu' && <RestaurantMenuManager t={t} restaurant={selected} />}
            {selected && tab === 'payouts' && (
              <>
                <RestaurantFinanceWorkspace key={selected.id} restaurant={selected} canManagePayouts={canManagePayouts} canReadPayouts={canReadPayouts} canManageCredit={canManageCredit} />
                {canManageRestaurant && <RestaurantOfflineCardQueue key={`offline-${selected.id}`} restaurant={selected} />}
              </>
            )}
            {selected && tab === 'settings' && canViewSettings && (
              <SettingsTab
                t={t}
                i18n={i18n}
                restaurant={selected}
                onUpdated={(updated) =>
                  setRestaurants((prev) => prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r)))
                }
                onSetupChanged={() => setSetupKey((k) => k + 1)}
              />
            )}
            {selected && tab === 'schedule' && canManageRestaurant && selected.business_id && (
              <div className="fd-section">
                <StaffScheduler businessId={selected.business_id} isManager={canManageRestaurant} />
              </div>
            )}
            {selected && tab === 'operations' && (
              <OperationsView
                key={selected.id}
                t={t}
                restaurant={selected}
                canManageRestaurant={canManageRestaurant}
              />
            )}
            {selected && tab === 'displays' && (
              <DisplayFleetPanel t={t} restaurant={selected} />
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}

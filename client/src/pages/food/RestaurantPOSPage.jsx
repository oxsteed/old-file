// RestaurantPOSPage — web POS for restaurant counter staff.
// Mirrors the OxSteed POS iOS app: category rail, menu grid, active ticket,
// modifier picker, discounts, and payment recording.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { UtensilsCrossed, ShoppingBag, Truck, LayoutGrid, Clock3, Receipt, Trash2 } from 'lucide-react';
import EmptyState from '../../components/EmptyState';
import api from '../../api/axios';
import { getFoodRestaurant, formatFoodMoney, listRestaurantTables, updateFoodMenuItem } from '../../api/food';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import { isNetworkFailure, usePosSync } from './usePosSync';
import LateCashCorrectionPanel from './LateCashCorrectionPanel';
import { clearPersistedCheckout, readPersistedCheckout, writePersistedCheckout } from './posCheckoutPersistence';
import PosStaffSessionBar from './PosStaffSession';
import {subscribeRestaurantDisplay} from '../../api/restaurantDisplaySocket';
import PageShell from '../../components/PageShell';
import SectionLoadError from '../../components/SectionLoadError';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import './RestaurantPOSExperience.css';
import { useCatalogDialog } from './RestaurantCatalogDialog';

const FULFILLMENT_TYPES = [
  { value: 'dine_in', label: 'dine_in', icon: UtensilsCrossed },
  { value: 'pickup', label: 'takeout', icon: ShoppingBag },
  { value: 'delivery', label: 'delivery', icon: Truck },
];

function ModifierModal({ item, currency, onConfirm, onClose }) {
  const { t } = useTranslation();
  const dialogRef = useCatalogDialog(onClose);
  const [selections, setSelections] = useState({});
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');

  const toggle = (groupId, modId, maxSelect) => {
    setSelections((prev) => {
      const cur = prev[groupId] || [];
      if (cur.includes(modId)) return { ...prev, [groupId]: cur.filter((x) => x !== modId) };
      if (maxSelect === 1) return { ...prev, [groupId]: [modId] };
      if (cur.length >= maxSelect) return prev;
      return { ...prev, [groupId]: [...cur, modId] };
    });
  };

  const extraCents = (item.modifierGroups || []).reduce((sum, g) => {
    const sel = selections[g.group_id] || [];
    return sum + (g.modifiers || []).filter((m) => sel.includes(m.modifier_id)).reduce((s, m) => s + Number(m.price_delta_cents || 0), 0);
  }, 0);
  const unitCents = Number(item.price_cents || 0) + extraCents;

  const handleConfirm = () => {
    const mods = [];
    (item.modifierGroups || []).forEach((g) => {
      (selections[g.group_id] || []).forEach((modId) => {
        const mod = (g.modifiers || []).find((m) => m.modifier_id === modId);
        if (mod) mods.push({ modifier_id: modId, name: mod.modifier_name, price_delta_cents: mod.price_delta_cents });
      });
    });
    onConfirm({ item, qty, note, mods, unitCents });
  };

  const hasGroups = (item.modifierGroups || []).length > 0;

  return (
    <div className="fd-modal-overlay" role="presentation" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="fd-modal fd-pos-modal" ref={dialogRef} data-catalog-dialog role="dialog" aria-modal="true" aria-label={item.name} onClick={(e) => e.stopPropagation()}>
        <h3>{item.name}</h3>
        {item.description && <p className="fd-pos-mod-desc">{item.description}</p>}

        {hasGroups && (item.modifierGroups || []).map((g) => (
          <div key={g.group_id} className="fd-modgroup">
            <div className="fd-modgroup-name">
              {g.group_name}{g.is_required ? ' *' : ''}
              {g.max_select > 1 ? <span className="fd-pos-mod-hint"> ({t('food.pos.maxSelect', { n: g.max_select })})</span> : null}
            </div>
            {(g.modifiers || []).map((m) => {
              const sel = (selections[g.group_id] || []).includes(m.modifier_id);
              return (
                <label key={m.modifier_id} className={`fd-modoption${sel ? ' fd-selected' : ''}`}>
                  <input type="checkbox" checked={sel} onChange={() => toggle(g.group_id, m.modifier_id, g.max_select)} data-track="ui.c952aceb7c.1" />
                  {m.modifier_name}
                  {m.price_delta_cents > 0 && <span className="fd-pos-mod-delta"> +{formatFoodMoney(m.price_delta_cents, currency)}</span>}
                </label>
              );
            })}
          </div>
        ))}

        <div className="fd-field">
          <label>{t('food.pos.note')}</label>
          <input aria-label={t('food.pos.note')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('food.pos.notePlaceholder')} />
        </div>

        <div className="fd-qty-row">
          <button className="fd-qty-btn" aria-label={t('food.posDevice.lessQty',{name:item.name})} onClick={() => setQty((q) => Math.max(1, q - 1))} data-track="ui.c952aceb7c.2">−</button>
          <strong>{qty}</strong>
          <button className="fd-qty-btn" aria-label={t('food.posDevice.moreQty',{name:item.name})} onClick={() => setQty((q) => q + 1)} data-track="ui.c952aceb7c.3">+</button>
          <span className="fd-price">{formatFoodMoney(unitCents * qty, currency)}</span>
        </div>
        <div className="fd-pos-modal-actions">
          <button className="fd-btn-secondary" onClick={onClose} data-track="ui.c952aceb7c.4">{t('food.common.cancel')}</button>
          <button className="fd-btn" onClick={handleConfirm} data-track="ui.c952aceb7c.5">{t('food.pos.addToTicket')}</button>
        </div>
      </div>
    </div>
  );
}

function PaymentModal({ total, currency, discounts, serverOrder, onCreateOrder, onConfirmPayment, onClose }) {
  const { t } = useTranslation();
  const dialogRef = useCatalogDialog(onClose);
  const [method, setMethod] = useState('cash');
  const [discountId, setDiscountId] = useState('');
  const [amountGiven, setAmountGiven] = useState('');
  const [tip, setTip] = useState('');
  const [creditHoldId, setCreditHoldId] = useState('');
  const [loading, setLoading] = useState(false);
  // S-07: set when the server answers discount_approval_required; the
  // modal then shows the manager-PIN prompt and the next review retries
  // once with the PIN.
  const [approvalNeeded, setApprovalNeeded] = useState(false);
  const [approvalPin, setApprovalPin] = useState('');

  const selectedDiscount = discounts.find((d) => String(d.id) === discountId);
  const rawDiscountCents = selectedDiscount
    ? selectedDiscount.discount_type === 'percent'
      ? Math.round(total * (selectedDiscount.value / 100))
      : Number(selectedDiscount.value_cents || 0)
    : 0;
  const discountCents = selectedDiscount?.max_discount_cents !== null && selectedDiscount?.max_discount_cents !== undefined
    ? Math.min(rawDiscountCents, Number(selectedDiscount.max_discount_cents))
    : rawDiscountCents;
  const tipCents = Math.round((parseFloat(tip) || 0) * 100);
  // F-14: once the order exists, every figure the cashier sees (subtotal,
  // tax, service fee, total, change) comes from the server-returned
  // order. The client-side estimate is only used before creation, to pick
  // a discount and tip; it never drives the payment.
  const serverTotal = serverOrder ? Number(serverOrder.total_cents || 0) : null;
  const changeCents = method === 'cash' && serverOrder
    ? Math.max(0, Math.round((parseFloat(amountGiven) || 0) * 100) - serverTotal)
    : 0;

  const handleReview = async () => {
    setLoading(true);
    const result = await onCreateOrder({
      method,
      discountId: discountId || null,
      discountCents,
      tipCents,
      approvalPin: approvalNeeded ? approvalPin : undefined,
    });
    setLoading(false);
    if (result && result.errorCode === 'discount_approval_required') {
      setApprovalNeeded(true);
    } else if (result?.offlineQueued) {
      onClose();
    } else if (result) {
      setApprovalNeeded(false);
      setApprovalPin('');
    }
  };

  const handleConfirm = async () => {
    if (method === 'oxsteed_credit' && !creditHoldId.trim()) {
      toast.error(t('food.pos.creditHoldRequired'));
      return;
    }
    setLoading(true);
    await onConfirmPayment({
      method,
      creditHoldId: creditHoldId.trim() || undefined,
    });
    setLoading(false);
  };

  return (
    <div className="fd-modal-overlay" role="presentation" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="fd-modal fd-pos-pay-modal" ref={dialogRef} data-catalog-dialog role="dialog" aria-modal="true" aria-label={t('food.pos.payment')} onClick={(e) => e.stopPropagation()}>
        <h3>{t('food.pos.payment')}</h3>
        <div className="fd-pos-pay-total">{formatFoodMoney(serverOrder ? serverTotal : total, currency)}</div>

        {!serverOrder && discounts.length > 0 && (
          <div className="fd-field">
            <label>{t('food.pos.discount')}</label>
            <select aria-label={t('food.pos.discount')} value={discountId} onChange={(e) => { setDiscountId(e.target.value); setApprovalNeeded(false); setApprovalPin(''); }}>
              <option value="">{t('food.pos.noDiscount')}</option>
              {discounts.map((d) => (
                <option key={d.id} value={d.id}>{d.name} {d.discount_type === 'percent' ? `(${d.value}%)` : formatFoodMoney(d.value_cents, currency)}</option>
              ))}
            </select>
          </div>
        )}

        {!serverOrder && approvalNeeded && (
          <div className="fd-field">
            <label htmlFor="pos-discount-approval-pin">{t('food.pos.managerPin')}</label>
            <p className="fd-pos-pay-hint">{t('food.pos.discountApprovalRequired')}</p>
            <input
              id="pos-discount-approval-pin"
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={approvalPin}
              onChange={(e) => setApprovalPin(e.target.value)}
              placeholder={t('food.pos.managerPinPlaceholder')}
            />
          </div>
        )}

        {!serverOrder && (
          <div className="fd-field">
            <label>{t('food.pos.tip')}</label>
            <input aria-label={t('food.pos.tip')} type="number" min="0" step="0.01" value={tip} onChange={(e) => setTip(e.target.value)} placeholder="0.00" />
          </div>
        )}

        {!serverOrder && (
          <div className="fd-pos-pay-methods">
            {['cash', 'mobile', 'oxsteed_credit'].map((m) => (
              <button key={m} className={`fd-pos-pay-method${method === m ? ' fd-active' : ''}`} aria-pressed={method === m} onClick={() => setMethod(m)} data-track="ui.c952aceb7c.6" data-track-private>
                {t(`food.pos.method_${m}`, { defaultValue: m === 'oxsteed_credit' ? 'OxSteed Credit' : undefined })}
              </button>
            ))}
          </div>
        )}
        <p className="fd-pos-pay-hint">
          {method === 'oxsteed_credit'
            ? t('food.pos.creditPaymentHint')
            : t('food.pos.cardTerminalRequired')}
        </p>

        {serverOrder && (
          <div className="fd-pos-pay-breakdown">
            <div className="fd-total-row">
              <span>{t('food.pos.subtotal')}</span>
              <span>{formatFoodMoney(serverOrder.subtotal_cents, currency)}</span>
            </div>
            {Number(serverOrder.discount_cents || 0) > 0 && (
              <div className="fd-total-row">
                <span>{t('food.pos.discount')}</span>
                <span>− {formatFoodMoney(serverOrder.discount_cents, currency)}</span>
              </div>
            )}
            <div className="fd-total-row">
              <span>{t('food.pos.tax')}</span>
              <span>{formatFoodMoney(serverOrder.tax_cents, currency)}</span>
            </div>
            <div className="fd-total-row">
              <span>{t('food.pos.serviceFee')}</span>
              <span>{formatFoodMoney(serverOrder.service_fee_cents, currency)}</span>
            </div>
            {Number(serverOrder.tip_cents || 0) > 0 && (
              <div className="fd-total-row">
                <span>{t('food.pos.tip')}</span>
                <span>{formatFoodMoney(serverOrder.tip_cents, currency)}</span>
              </div>
            )}
            <div className="fd-total-row">
              <span>{t('food.pos.total')}</span>
              <span>{formatFoodMoney(serverTotal, currency)}</span>
            </div>
          </div>
        )}

        {serverOrder && method === 'oxsteed_credit' && (
          <div className="fd-pos-credit-fields">
            <div className="fd-field">
              <label htmlFor="pos-credit-hold">{t('food.pos.creditHoldId')}</label>
              <input
                id="pos-credit-hold"
                type="text"
                value={creditHoldId}
                onChange={(e) => setCreditHoldId(e.target.value)}
                placeholder={t('food.pos.creditHoldPlaceholder')}
                autoComplete="off"
              />
            </div>
            <small>{t('food.pos.creditHoldHelp')}</small>
          </div>
        )}

        {serverOrder && method === 'cash' && (
          <div className="fd-field">
            <label>{t('food.pos.amountGiven')}</label>
            <input aria-label={t('food.pos.amountGiven')} type="number" min="0" step="0.01" value={amountGiven} onChange={(e) => setAmountGiven(e.target.value)} placeholder="0.00" />
            {changeCents > 0 && <div className="fd-pos-change">{t('food.pos.change')}: {formatFoodMoney(changeCents, currency)}</div>}
          </div>
        )}

        <div className="fd-pos-modal-actions">
          <button className="fd-btn-secondary" onClick={onClose} data-track="ui.c952aceb7c.7">{t('food.common.cancel')}</button>
          {serverOrder ? (
            <button className="fd-btn" onClick={handleConfirm} disabled={loading} data-track="ui.c952aceb7c.8">
              {loading ? t('food.common.saving') : t('food.pos.confirmPay')}
            </button>
          ) : (
            <button className="fd-btn" onClick={handleReview} disabled={loading} data-track="ui.c952aceb7c.8">
              {loading ? t('food.common.saving') : t('food.pos.reviewPayment')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function RestaurantPOSPage() {
  const { restaurantId } = useParams();
  const { t } = useTranslation();

  const [restaurant, setRestaurant] = useState(null);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [discounts, setDiscounts] = useState([]);
  const [discountDefinitions, setDiscountDefinitions] = useState([]);
  const [activeShift, setActiveShift] = useState(null);
  const [openShifts, setOpenShifts] = useState([]);
  const [showCloseShift, setShowCloseShift] = useState(false);
  const [closingCash, setClosingCash] = useState('');
  const [closeResult, setCloseResult] = useState(null);
  const [canManage, setCanManage] = useState(false);
  const [canUsePos, setCanUsePos] = useState(false);
  const [loading, setLoading] = useState(true);
  const [menuLoadFailed, setMenuLoadFailed] = useState(false);
  const [lastMenuUpdate, setLastMenuUpdate] = useState(null);
  const [browserOnline, setBrowserOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  // Shared async honest state (D-2980): shifts, bootstrap permissions,
  // tables, and discounts fail named. A failed read never renders as
  // no open shift, no permission, no tables, or no discounts.
  const [sectionErrors, setSectionErrors] = useState({});
  // F-04: one stable checkout id per checkout attempt, plus the order it
  // created. A payment retry reuses both; the id is cleared only when
  // the checkout completes or the ticket changes.
  const [checkoutId, setCheckoutId] = useState(null);
  const [checkoutOrder, setCheckoutOrder] = useState(null);

  const resetCheckout = useCallback(() => {
    setCheckoutId(null);
    setCheckoutOrder(null);
  }, []);

  const [activeCat, setActiveCat] = useState(null);
  const [ticket, setTicket] = useState([]); // [{item, qty, note, mods, unitCents}]
  const [fulfillment, setFulfillment] = useState('dine_in');
  const [tableName, setTableName] = useState('');
  // Phase 6 (gap 13): the ticket's real table (id + covers). The free-text
  // label stays as a fallback for tables not on the floor plan.
  const [tables, setTables] = useState([]);
  const [tableId, setTableId] = useState('');
  const [covers, setCovers] = useState('');
  const [guestName, setGuestName] = useState('');

  const [modItem, setModItem] = useState(null);
  const [showPay, setShowPay] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);
  const [checkoutHydrated, setCheckoutHydrated] = useState(false);

  // F13/F-08: wire the offline-sync pipeline into the web POS. Generic
  // failures are reported; cash-only network failures can be replayed with
  // the stable order/payment ids already used by the online flow.
  const {
    degraded: syncDegraded,
    failedOperations: syncFailed,
    pendingOperations: syncPending,
    outboxCount: syncOutbox,
    reportFailedOperation,
    queueOfflineCashCheckout,
    cashEntries,
    retryCash,holdCashForReview,retryHeldCash,
    verifyCashReceipt,
    cashReceipt,reviewCashCorrection,confirmCashCorrection,cashCorrectionReview,cashCorrectionResult,cashCorrectionBusy,cashCorrectionError,cancelCashCorrection,
  } = usePosSync(restaurantId, canManage || canUsePos);

  const ticketRef = useRef(null);
  const [ticketInView, setTicketInView] = useState(false);
  useEffect(() => {
    const node = ticketRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => setTicketInView(entry.isIntersecting), { threshold: 0.05 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [loading]);

  // F-04: keep an in-progress ticket and its stable retry identity across a
  // browser reload. The two-hour bound prevents an abandoned checkout from
  // reappearing indefinitely, while an existing server order remains
  // recoverable for the same idempotent payment retry.
  useEffect(() => {
    const saved = readPersistedCheckout(restaurantId);
    if (saved) {
      setTicket(Array.isArray(saved.ticket) ? saved.ticket : []);
      setFulfillment(saved.fulfillment || 'dine_in');
      setTableName(saved.tableName || '');
      setTableId(saved.tableId ? String(saved.tableId) : '');
      setCovers(saved.covers ? String(saved.covers) : '');
      setGuestName(saved.guestName || '');
      setCheckoutId(saved.checkoutId || null);
      setCheckoutOrder(saved.checkoutOrder || null);
    }
    setCheckoutHydrated(String(restaurantId));
  }, [restaurantId]);

  useEffect(() => {
    if (checkoutHydrated !== String(restaurantId)) return;
    if (!ticket.length && !checkoutId && !checkoutOrder) {
      clearPersistedCheckout(restaurantId);
      return;
    }
    writePersistedCheckout(restaurantId, {
      ticket,
      fulfillment,
      tableName,
      tableId,
      covers,
      guestName,
      checkoutId,
      checkoutOrder,
    });
  }, [checkoutHydrated, restaurantId, ticket, fulfillment, tableName, tableId, covers, guestName, checkoutId, checkoutOrder]);

  const load = useCallback(async () => {
    try {
      const markError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
      const clearError = (section) => setSectionErrors((prev) => {
        if (!prev[section]) return prev;
        const next = { ...prev };
        delete next[section];
        return next;
      });
      let [r, shiftsResponse, bootstrapResponse] = await Promise.all([
        getFoodRestaurant(restaurantId),
        api.get(`/restaurants/${restaurantId}/pos/shifts?limit=50`)
          .then((res) => { clearError('shifts'); return res; })
          .catch(() => { markError('shifts'); return { data: { shifts: [] } }; }),
        api.get(`/restaurants/${restaurantId}/app/bootstrap`)
          .then((res) => { clearError('bootstrap'); return res; })
          .catch(() => { markError('bootstrap'); return null; }),
      ]);
      const fetchedOpenShifts = (shiftsResponse.data?.shifts || [])
        .filter((shift) => shift.status === 'open')
        .sort((a, b) => Number(Boolean(b.is_mine)) - Number(Boolean(a.is_mine)));
      setOpenShifts(fetchedOpenShifts);
      // The server returns no ordering guarantee for same-priority shifts,
      // so when more than one is open the page says so instead of silently
      // attaching orders to whichever row came first.
      const selectedShift = fetchedOpenShifts[0] || null;
      if (selectedShift?.location_id) r = await getFoodRestaurant(restaurantId, { locationId: selectedShift.location_id });
      const rest = r?.restaurant || r;
      setRestaurant({ ...rest, location_id: r?.location?.id ?? selectedShift?.location_id ?? null, location_name: r?.location?.name || rest?.location_name || null });
      // F-03: tendering a payment is a pos.use capability exercised
      // inside the cashier's own open drawer shift (the API enforces the
      // permission and the shift ownership). Managers keep their wider
      // access; refunds stay manager-only on the API.
      const membership = bootstrapResponse?.data?.membership;
      setCanManage(Boolean(membership?.canManage));
      // F-15: the restaurant's own discount definitions ride the
      // bootstrap payload; the discounts endpoint below also returns
      // them as a fallback.
      if (Array.isArray(bootstrapResponse?.data?.discountDefinitions)) {
        setDiscountDefinitions(bootstrapResponse.data.discountDefinitions);
      }
      const membershipPermissions = membership?.permissions || [];
      setCanUsePos(membershipPermissions.includes('*') || membershipPermissions.includes('pos.use'));
      setActiveShift(selectedShift);
      // Phase 6 (gap 13): the floor-plan tables for this store, so a
      // dine-in ticket names a real table instead of free text.
      const tableLocationId = r?.location?.id ?? selectedShift?.location_id ?? null;
      if (tableLocationId) {
        listRestaurantTables(restaurantId, { locationId: tableLocationId })
          .then((data) => {
            setTables((data?.tables || []).filter((row) => row.status === 'active'));
            clearError('tables');
          })
          .catch(() => markError('tables'));
      }
      const cats = r?.categories || (r?.menu || []).map(({ items: _items, ...category }) => category);
      const its = r?.items || [...(r?.menu || []).flatMap((category) => category.items || []), ...(r?.uncategorizedItems || [])];
      // attach modifier groups to items
      const modGroups = r?.modifierGroups || [];
      const itemMap = {};
      its.forEach((item) => { itemMap[item.id] = { ...item, modifierGroups: (item.modifierGroups || []).map((group) => ({
        group_id: group.id, group_name: group.name, min_select: group.minSelect, max_select: group.maxSelect,
        is_required: group.isRequired, modifiers: (group.options || []).filter((option) => option.isAvailable !== false).map((option) => ({
          modifier_id: option.id, modifier_name: option.name, price_delta_cents: option.priceDeltaCents,
        })),
      })) }; });
      modGroups.forEach((g) => {
        if (itemMap[g.menu_item_id]) {
          const existing = itemMap[g.menu_item_id].modifierGroups.find((eg) => eg.group_id === g.group_id);
          if (!existing) {
            itemMap[g.menu_item_id].modifierGroups.push({ ...g, modifiers: [] });
          }
          const grp = itemMap[g.menu_item_id].modifierGroups.find((eg) => eg.group_id === g.group_id);
          if (g.modifier_id) {
            grp.modifiers.push({ modifier_id: g.modifier_id, modifier_name: g.modifier_name, price_delta_cents: g.price_delta_cents });
          }
        }
      });
      setCategories(cats);
      setItems(Object.values(itemMap));
      setActiveCat(current => current == null || cats.some(cat => cat.id === current) ? current : null);
      setMenuLoadFailed(false);
      setLastMenuUpdate(Date.now());
    } catch {
      setMenuLoadFailed(true);
      toast.error(t('food.common.loadError'));
    } finally {
      setLoading(false);
    }
  }, [restaurantId, t]);

  useEffect(() => {
    const update = () => setBrowserOnline(navigator.onLine);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  useEffect(()=>{return subscribeRestaurantDisplay(restaurantId,load);},[restaurantId,canManage,load]);
  useEffect(() => {
    const stamps = items.map((item) => Date.parse(item.store_override?.available_again_at)).filter((stamp) => stamp > Date.now());
    if (!stamps.length) return undefined;
    const timer = setTimeout(load, Math.min(2147483647, Math.max(100, Math.min(...stamps) - Date.now() + 100)));
    return () => clearTimeout(timer);
  }, [items, load]);

  const loadDiscounts = useCallback(() => {
    api.get(`/restaurants/${restaurantId}/pos/discounts`)
      .then((r) => {
        setDiscounts(r.data?.discounts || []);
        if (Array.isArray(r.data?.discountDefinitions)) {
          setDiscountDefinitions(r.data.discountDefinitions);
        }
        setSectionErrors((prev) => {
          if (!prev.discounts) return prev;
          const next = { ...prev };
          delete next.discounts;
          return next;
        });
      })
      .catch(() => setSectionErrors((prev) => ({ ...prev, discounts: true })));
  }, [restaurantId]);

  useEffect(() => {
    load();
    loadDiscounts();
  }, [load, loadDiscounts]);

  // G8-27: quick-86 from POS, where counter staff learn an item is out.
  const quick86 = async (item) => {
    if (!window.confirm(t('food.kds.quick86Confirm', { item: item.name }))) return;
    try {
      await updateFoodMenuItem(restaurantId, item.id, { isAvailable: false });
      toast.success(t('food.kds.quick86Done'));
      load();
    } catch {
      toast.error(t('food.common.loadError'));
    }
  };

  const handleItemClick = (item) => {
    if (!item.is_available) return;
    if ((item.modifierGroups || []).length > 0) {
      setModItem(item);
    } else {
      addLine({ item, qty: 1, note: '', mods: [], unitCents: Number(item.price_cents || 0) });
    }
  };

  const addLine = ({ item, qty, note, mods, unitCents }) => {
    // The ticket no longer matches any order a checkout already created.
    resetCheckout();
    setTicket((prev) => {
      // merge identical lines (same item, same mods, no note)
      if (!note && mods.length === 0) {
        const idx = prev.findIndex((l) => l.item.id === item.id && l.mods.length === 0 && !l.note && (l.courseNumber || 1) === 1);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], qty: next[idx].qty + qty };
          return next;
        }
      }
      return [...prev, { item, qty, note, mods, unitCents, courseNumber: 1, seatNumber: null }];
    });
    setModItem(null);
  };

  const adjustQty = (idx, delta) => {
    resetCheckout();
    setTicket((prev) => {
      const next = [...prev];
      const newQty = next[idx].qty + delta;
      if (newQty <= 0) return next.filter((_, i) => i !== idx);
      next[idx] = { ...next[idx], qty: newQty };
      return next;
    });
  };

  const totalCents = ticket.reduce((s, l) => s + l.unitCents * l.qty, 0);
  const currency = restaurant?.currency_code || 'USD';
  const visibleItems = activeCat === null ? items : items.filter((i) => i.category_id === activeCat);
  const serializeTicket = () => ticket.map((l) => ({
    menuItemId: l.item.id,
    quantity: l.qty,
      courseNumber: l.courseNumber || 1,
      seatNumber: l.seatNumber || undefined,
    modifierIds: l.mods.map((modifier) => modifier.modifier_id),
    specialInstructions: l.note || undefined,
  }));
  const requireOpenShift = () => {
    if (activeShift) return true;
    toast.error(t('food.pos.openShiftRequired'));
    return false;
  };

  const changeCourse = (idx, courseNumber) => {
    resetCheckout();
    setTicket((prev) => prev.map((line, lineIndex) => (
      lineIndex === idx ? { ...line, courseNumber: Number(courseNumber) || 1 } : line
    )));
  };

  const changeSeat = (idx, seatNumber) => {
    resetCheckout();
    setTicket((prev) => prev.map((line, lineIndex) => (
      lineIndex === idx ? { ...line, seatNumber: seatNumber ? Number(seatNumber) : null } : line
    )));
  };

  const handleOpenShift = async () => {
    setSubmitting(true);
    try {
      const res = await api.post(`/restaurants/${restaurantId}/pos/shifts`, {});
      const shift = res.data?.shift;
      if (shift && shift.status === 'open') {
        setActiveShift(shift);
      } else {
        await load();
      }
      toast.success(t('food.merchant.posShiftOpened', 'POS shift opened. You can take orders now.'));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.merchant.posShiftOpenError', 'Could not open the POS shift.'));
    } finally {
      setSubmitting(false);
    }
  };

  // Close the active shift with a counted cash drawer. The server returns
  // the expected cash, the counted cash, and the variance, which the page
  // shows verbatim so the cashier can see an over/short before moving on.
  // A 409 (pending payments) surfaces the server message, not a generic one.
  const handleCloseShift = async () => {
    if (!activeShift || submitting) return;
    const cents = Math.round(Number(closingCash) * 100);
    if (!Number.isFinite(cents) || cents < 0) return;
    setSubmitting(true);
    try {
      const res = await api.post(`/restaurants/${restaurantId}/pos/shifts/${activeShift.id}/close`, {
        closingCashCents: cents,
      });
      const summary = res.data?.summary || res.data?.shift?.metadata || null;
      setCloseResult(summary);
      setActiveShift(null);
      setOpenShifts((prev) => prev.filter((s) => s.id !== activeShift.id));
      toast.success(t('food.pos.shiftClosed'));
    } catch (err) {
      toast.error(err?.response?.data?.message || t('food.merchant.posShiftCloseError'));
    } finally {
      setSubmitting(false);
    }
  };

  const canPay = canManage || canUsePos;

  // F-15: the discount picker lists the legacy global codes and the
  // restaurant's own definitions together. Definitions carry a prefixed
  // id so the two sets never collide; choosing one sends its
  // discount_definition_id and the server computes the amount.
  const pickerDiscounts = [
    ...discounts,
    ...discountDefinitions.map((definition) => ({
      ...definition,
      id: `definition-${definition.id}`,
      definitionId: Number(definition.id),
    })),
  ];

  // F-04 phase 1: create the order for this checkout. The stable
  // client_order_id makes a retry return the same order from the server
  // instead of duplicating the ticket; if this checkout already created
  // its order, it is reused as-is.
  const handleCreateCheckoutOrder = async ({ method, discountId, tipCents, approvalPin }) => {
    if (!requireOpenShift()) return null;
    const activeCheckoutId = checkoutId || crypto.randomUUID();
    if (!checkoutId) setCheckoutId(activeCheckoutId);
    if (checkoutOrder) return checkoutOrder;
    setSubmitting(true);
    const selectedDiscount = pickerDiscounts.find((discount) => String(discount.id) === String(discountId));
    const payload = {
      items: serializeTicket(),
      order_source: 'counter',
      location_id: restaurant?.location_id ?? activeShift.location_id,
      shift_id: activeShift.id,
      fulfillment_type: fulfillment,
      table_name: tableName || undefined,
      table_id: tableId ? Number(tableId) : undefined,
      walk_in: tableId ? true : undefined,
      covers: covers ? Number(covers) : undefined,
      guest_name: guestName || undefined,
      client_order_id: activeCheckoutId,
      payment_mode: method === 'oxsteed_credit' ? 'oxsteed_credit' : 'pay_at_restaurant',
      payment_method: method,
      discount_definition_id: selectedDiscount?.definitionId || undefined,
      discount_lines: discountId && !selectedDiscount?.definitionId
        ? [{
            code: selectedDiscount?.code,
            label: selectedDiscount?.name,
            percent_bps: Math.round((selectedDiscount?.percentOff || 0) * 10000),
          }]
        : undefined,
      approval_pin: approvalPin || undefined,
      tip_cents: tipCents || undefined,
    };
    try {
      const res = await api.post(`/restaurants/${restaurantId}/pos/orders`, payload);
      const order = res.data?.order || null;
      if (order) setCheckoutOrder(order);
      return order;
    } catch (err) {
      // S-07: the server refused the definition discount until a manager
      // approves it. Not a failure: hand the code back so the payment
      // modal can prompt for the manager PIN and retry once with it.
      if (err?.response?.data?.code === 'discount_approval_required') {
        return { errorCode: 'discount_approval_required' };
      }
      // Reviewing an unpriced ticket is not a cash tender. Retain the
      // ticket and stable checkout ID; never queue a sale before confirm.
      if (method === 'cash' && isNetworkFailure(err)) {
        toast.error(t('food.pos.cashCorrection.needsOrder'));
        return null;
      }
      const message = err?.response?.data?.message || t('food.pos.orderError');
      reportFailedOperation('pos_order', message);
      toast.error(message);
      return null;
    } finally {
      setSubmitting(false);
    }
  };

  // F-04 phase 2: record the payment against the order this checkout
  // created. The payment idempotency key derives from the checkout id,
  // so retrying after a failure is the same payment, never a second one.
  // F-14: the amount is the server-returned order total.
  const handleConfirmPayment = async ({ method, creditHoldId }) => {
    if (!requireOpenShift() || !checkoutOrder) return false;
    setSubmitting(true);
    try {
      await api.post(`/restaurants/${restaurantId}/pos/orders/${checkoutOrder.id}/payments`, {
        paymentType: method === 'mobile' ? 'external' : method,
        paymentMode: method === 'mobile'
          ? 'direct_payment'
          : method === 'oxsteed_credit'
            ? 'oxsteed_credit'
            : 'pay_at_restaurant',
        amountCents: Number(checkoutOrder.total_cents),
        shiftId: activeShift.id,
        idempotencyKey: `pos-payment:${checkoutOrder.client_order_id || checkoutId}`,
        creditHoldId,
      });
      setCompletedOrder(checkoutOrder);
      setTicket([]);
      setTableName('');
      setTableId('');
      setCovers('');
      setGuestName('');
      resetCheckout();
      clearPersistedCheckout(restaurantId);
      setShowPay(false);
      toast.success(t('food.pos.orderSent'));
      return true;
    } catch (err) {
      const message = err?.response?.data?.message || t('food.pos.orderError');
      if (method === 'cash' && isNetworkFailure(err)) {
        const originalActorId=checkoutOrder.metadata?.posCreatedByUserId || checkoutOrder.acting_staff_user_id;
        const queued = String(originalActorId||'')===String(activeShift.staff_user_id||'') && queueOfflineCashCheckout({
          method,
          orderId: checkoutOrder.id,
          orderTotalCents: checkoutOrder.total_cents,
          clientOrderId:checkoutOrder.client_order_id || checkoutId,
          originalActorId,
          currencyCode:checkoutOrder.currency_code,
          confirmedTender: true,
          paymentPayload: {
            paymentType: 'cash',
            paymentMode: 'pay_at_restaurant',
            amountCents: Number(checkoutOrder.total_cents),
            shiftId: activeShift.id,
            idempotencyKey: `pos-payment:${checkoutOrder.client_order_id || checkoutId}`,
          },
        });
        if (!queued) {
          const replayMessage = t('food.pos.offlineCashReplayWaiting');
          reportFailedOperation('pos_payment', replayMessage);
          toast.error(replayMessage);
          return false;
        }
        setTicket([]);
        setTableName('');
        setTableId('');
        setCovers('');
        setGuestName('');
        resetCheckout();
        clearPersistedCheckout(restaurantId);
        setShowPay(false);
        toast.success(t('food.pos.offlineCashSaved'));
        return true;
      }
      // Other failed POS mutations are reported to the offline-sync pipeline;
      // they stay visible for reconciliation and are never auto-retried.
      reportFailedOperation('pos_payment', message);
      toast.error(message);
      return false;
    } finally {
      setSubmitting(false);
    }
  };

  const handleSendToKitchen = async () => {
    if (!requireOpenShift()) return;
    setSubmitting(true);
    try {
      const payload = {
        items: serializeTicket(),
        location_id: restaurant?.location_id ?? activeShift.location_id,
        order_source: 'counter',
        shift_id: activeShift.id,
        fulfillment_type: fulfillment,
        table_name: tableName || undefined,
        guest_name: guestName || undefined,
        payment_mode: 'pay_at_restaurant',
      };
      const res = await api.post(`/restaurants/${restaurantId}/pos/orders`, payload);
      const order = res.data?.order;
      if (order) {
        setCompletedOrder(order);
        setTicket([]);
        setTableName('');
        setTableId('');
        setCovers('');
        setGuestName('');
        resetCheckout();
        clearPersistedCheckout(restaurantId);
        toast.success(t('food.pos.sentToKitchen'));
      }
    } catch (err) {
      const message = err?.response?.data?.message || t('food.pos.orderError');
      reportFailedOperation('pos_order', message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <PageShell hideNav hideFooter>
        <div className="food-experience food-experience--device fd-pos-workspace fd-page fd-empty" role="status">{t('food.common.loading')}</div>
      </PageShell>
    );
  }

  const rest = restaurant;
  const localTime = value => value && Number.isFinite(new Date(value).getTime()) ? new Intl.DateTimeFormat(undefined, {hour:'numeric',minute:'2-digit'}).format(new Date(value)) : null;

  return (
    <PageShell hideNav hideFooter>
      <div className="food-experience food-experience--device fd-pos-workspace">
      <div className="fd-pos-shell">
        {(sectionErrors.shifts || sectionErrors.bootstrap || sectionErrors.tables || sectionErrors.discounts) && (
          <SectionLoadError compact onRetry={() => { load(); loadDiscounts(); }} />
        )}
        {syncDegraded && (
          <div className="fd-pos-sync-banner" role="alert">
            {t('food.pos.syncDegraded', 'Sync degraded: {{failed}} failed, {{pending}} pending, {{outbox}} unsent', {
              failed: syncFailed,
              pending: syncPending,
              outbox: syncOutbox,
            })}
            {cashEntries.length > 0 && (
              <section aria-label={t('food.pos.offlineCashReviewTitle')}>
                <ul>{cashEntries.map(entry => <li key={entry.operationId}>
                  {entry.paymentPayload?.idempotencyKey || entry.operationId} · {localTime(entry.createdAt)} · {entry.lastError || t('food.pos.offlineCashReplayWaiting', {ns:'common'})}
                  {entry.orderId && <span> · {t('food.pos.offlineCashOrder', {orderId:entry.orderId})}</span>}
                  {entry.hold?.held && <><span> · {t('food.pos.offlineCashHeld')}</span><button type="button" disabled={!browserOnline||!navigator.locks?.request} data-track-private onClick={()=>retryHeldCash(entry)}>{t('common.retry')}</button></>}
                  {canManage && !entry.hold?.held && entry.permanentRefusal==='open_pos_shift_required' &&
                    <button type="button" disabled={!browserOnline||!navigator.locks?.request}
                      data-track-private onClick={async()=>{if(await holdCashForReview(entry))retryCash();}}>{t('food.pos.offlineCashHold')}</button>}
                  <button type="button" data-track-private onClick={()=>verifyCashReceipt(entry)} disabled={!browserOnline||!navigator.locks?.request}>{t('food.pos.offlineCashVerifyReceipt')}</button>
                  {canManage && entry.orderId && <button type="button" data-track-private onClick={()=>reviewCashCorrection(entry)} disabled={!browserOnline||!navigator.locks?.request}>{t('food.pos.cashCorrection.review')}</button>}
                </li>)}</ul>
                <p>{!navigator.locks?.request ? t('food.pos.offlineCashBrowserUnsupported') : t('food.pos.offlineCashReviewHelp')}</p>
                <button type="button" onClick={retryCash} disabled={!browserOnline || !navigator.locks?.request} data-track-private>{t('common.retry')}</button>
                <button type="button" onClick={() => verifyCashReceipt(cashEntries[0])} disabled={!browserOnline || !navigator.locks?.request} data-track-private>{t('food.pos.offlineCashVerifyReceipt')}</button>
                {cashReceipt && <p role="status">{cashReceipt.verified ? t('food.pos.offlineCashVerified', cashReceipt) : t('food.pos.offlineCashUnverified')}</p>}
              </section>
            )}
          </div>
        )}
        {canManage && <LateCashCorrectionPanel restaurantId={restaurantId} entry={cashEntries?.[0]}
          online={browserOnline} onReview={reviewCashCorrection} onConfirm={confirmCashCorrection}
          review={cashCorrectionReview} result={cashCorrectionResult} busy={cashCorrectionBusy}
          failed={cashCorrectionError} onCancel={cancelCashCorrection}/>}
        {/* Header */}
        <header className="fd-pos-header">
          <div className="fd-pos-identity-row">
          <TenantIdentity
            name={rest?.display_name || rest?.name}
            logoUrl={rest?.logo_url}
            workspaceLabel={rest?.location_name || t('food.pos.title')}
            accentHex={rest?.brand_accent_hex}
            size="sm"
          />
          <div className="fd-pos-freshness">
            <span className={`fd-pos-network${!browserOnline || syncDegraded || menuLoadFailed || Object.values(sectionErrors).some(Boolean) ? ' fd-pos-network--warn' : ''}`} role="status">
              <span aria-hidden="true" />
              {t(!browserOnline ? 'food.posDevice.offline' : syncDegraded || menuLoadFailed || Object.values(sectionErrors).some(Boolean) ? 'food.posDevice.degraded' : 'food.posDevice.connected')}
            </span>
            {lastMenuUpdate && <span>{t('food.posDevice.updated', { time: localTime(lastMenuUpdate) })}</span>}
          </div>
          <div className="fd-pos-header-meta fd-pos-session-row">
            <PosStaffSessionBar restaurantId={restaurantId} />
            {openShifts.length > 1 && (
              <span className="fd-tag" role="alert">
                {t('food.pos.multipleOpenShifts', { count: openShifts.length })}
              </span>
            )}
            {activeShift ? (
              <>
                <span className="fd-pos-shift-state">
                  <Clock3 size={22} aria-hidden="true" />
                  <span><strong>{t('food.pos.shiftOpen')}</strong>{localTime(activeShift.opened_at) && <small>{t('food.posDevice.shiftSince',{time:localTime(activeShift.opened_at)})}</small>}</span>
                </span>
                <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={() => { setClosingCash(''); setCloseResult(null); setShowCloseShift(true); }} disabled={submitting} data-track="ui.c952aceb7c.12">
                  {t('food.pos.closeShift')}
                </button>
              </>
            ) : (
              <>
                <span className="fd-pos-shift-state fd-pos-shift-state--unknown">
                  {sectionErrors.shifts ? t('food.common.loadError') : t('food.pos.shiftRequired')}
                </span>
                <button type="button" className="fd-btn fd-btn-sm" onClick={handleOpenShift} disabled={submitting || sectionErrors.shifts || sectionErrors.bootstrap} data-track="ui.c952aceb7c.10">
                  {submitting ? t('food.common.saving') : t('food.merchant.posOpenShift', 'Open shift')}
                </button>
              </>
            )}
          <Link className="fd-btn-secondary fd-btn-sm" to="/restaurants/merchant">{t('food.common.back')}</Link>
          </div>
          </div>
          <div className="fd-pos-order-controls">
          <h2>{t('food.pos.title')}</h2>
          <div className="fd-pos-fulfillment">
            {FULFILLMENT_TYPES.map((f) => (
              <button key={f.value} className={`fd-pos-ftype${fulfillment === f.value ? ' fd-active' : ''}`} aria-pressed={fulfillment === f.value} onClick={() => { setFulfillment(f.value); resetCheckout(); }} data-track="ui.c952aceb7c.9">
                <f.icon size={22} aria-hidden="true" />{t(`food.pos.fulfillment_${f.label}`)}
              </button>
            ))}
          </div>

          <div className="fd-pos-order-fields">
            {fulfillment === 'dine_in' && tables.length > 0 && (
              <label><span>{t('food.pos.table')}</span><select
                aria-label={t('food.pos.table')}
                className="fd-pos-meta-input"
                value={tableId}
                onChange={(e) => {
                  const next = e.target.value;
                  setTableId(next);
                  const chosen = tables.find((row) => String(row.id) === next);
                  if (chosen) setTableName(chosen.name);
                  if (!next) setCovers('');
                }}
              >
                <option value="">{t('food.pos.table')}</option>
                {tables.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name} · {row.capacity}
                  </option>
                ))}
              </select></label>
            )}
            <label><span>{t('food.posDevice.customTable')}</span><input aria-label={t('food.posDevice.customTable')} className="fd-pos-meta-input" value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder={t('food.posDevice.customTable')} /></label>
            {fulfillment === 'dine_in' && tableId && (
              <label><span>{t('food.pos.covers')}</span><input
                aria-label={t('food.pos.covers')}
                className="fd-pos-meta-input"
                type="number"
                min="1"
                max="1000"
                value={covers}
                onChange={(e) => setCovers(e.target.value)}
                placeholder={t('food.pos.covers')}
              /></label>
            )}
            <label><span>{t('food.pos.guestName')}</span><input aria-label={t('food.pos.guestName')} className="fd-pos-meta-input" value={guestName} onChange={(e) => setGuestName(e.target.value)} placeholder={t('food.pos.guestName')} /></label>
          </div>
          </div>
        </header>

        <div className="fd-pos-body">
          {/* Left — menu */}
          <aside className="fd-pos-menu">
            {/* Category rail */}
            <div className="fd-pos-cat-rail" aria-label={t('food.pos.categories')}>
              <button type="button" className={`fd-pos-cat${activeCat === null ? ' fd-active' : ''}`} aria-pressed={activeCat === null} onClick={() => setActiveCat(null)} data-track="ui.c952aceb7c.31"><LayoutGrid size={23} aria-hidden="true"/>{t('food.pos.allItems')}</button>
              {categories.map((c) => (
                <button key={c.id} className={`fd-pos-cat${activeCat === c.id ? ' fd-active' : ''}`} aria-pressed={activeCat === c.id} onClick={() => setActiveCat(c.id)} data-track="ui.c952aceb7c.11">
                  {c.name}
                </button>
              ))}
            </div>
            {/* Item grid */}
            <div className="fd-pos-menu-content">
            <h2>{t('food.merchant.menu')}</h2>
            {menuLoadFailed && <SectionLoadError compact onRetry={load} />}
            <div className="fd-pos-items">
              {!menuLoadFailed && visibleItems.length === 0 && (
                <EmptyState icon={UtensilsCrossed} title={t('food.pos.noItems')} />
              )}
              {visibleItems.map((item) => (
                <span key={item.id} className="fd-pos-item-wrap">
                  <button
                    className={`fd-pos-item${!item.is_available ? ' fd-unavailable' : ''}`}
                    onClick={() => handleItemClick(item)}
                    disabled={!item.is_available} data-track="ui.c952aceb7c.12"
                  >
                    {item.image_url ? <img src={item.image_url} alt="" className="fd-pos-item-img" /> : <span className="fd-pos-item-placeholder" aria-hidden="true"><UtensilsCrossed size={36}/></span>}
                    <span className="fd-pos-item-name">{item.name}</span>
                    <span className="fd-price">{formatFoodMoney(item.price_cents, currency)}</span>
                    {!item.is_available && <span className="fd-pos-item-unavail">{t('food.pos.soldOut')}</span>}
                  </button>
                  {item.is_available && (
                    <button type="button" className="fd-pos-86" onClick={() => quick86(item)} data-track="ui.c952aceb7c.30">
                      {t('food.kds.quick86')}
                    </button>
                  )}
                </span>
              ))}
            </div></div>
          </aside>

          {/* Right — active ticket */}
          <div className="fd-pos-ticket" id="fd-pos-ticket" ref={ticketRef}>
            <div className="fd-pos-ticket-head">
              <div><h2>{t('food.posDevice.activeTicket')}</h2>
                <div className="fd-pos-ticket-scope">{t(`food.pos.fulfillment_${FULFILLMENT_TYPES.find(f=>f.value===fulfillment)?.label || 'dine_in'}`)}{tableName && ` · ${tableName}`}{covers && ` · ${t('food.pos.covers')}: ${covers}`}{guestName && ` · ${guestName}`}</div>
              </div>
              {ticket.length > 0 && (
                <button className="fd-pos-clear" onClick={() => { setTicket([]); resetCheckout(); }} data-track="ui.c952aceb7c.13">
                  <Trash2 size={17} aria-hidden="true" />{t('food.pos.clear')}
                </button>
              )}
            </div>

            {ticket.length === 0 && (
              <div className="fd-pos-ticket-empty">{t('food.pos.emptyTicket')}</div>
            )}

            <div className="fd-pos-lines">
              {ticket.map((line, idx) => (
                <div key={idx} className="fd-pos-line">
                  <div className="fd-pos-line-name">
                    {line.item.name}
                    {line.mods.length > 0 && <div className="fd-pos-line-mods">{line.mods.map((m) => m.name).join(', ')}</div>}
                    {line.note && <div className="fd-pos-line-note">🗒 {line.note}</div>}
                  </div>
                  <div className="fd-pos-line-qty">
                    <button className="fd-qty-btn" aria-label={t('food.posDevice.lessQty', {name:line.item.name})} onClick={() => adjustQty(idx, -1)} data-track="ui.c952aceb7c.14">−</button>
                    <span>{line.qty}</span>
                    <button className="fd-qty-btn" aria-label={t('food.posDevice.moreQty', {name:line.item.name})} onClick={() => adjustQty(idx, 1)} data-track="ui.c952aceb7c.15">+</button>
                  </div>
                  <label className="fd-pos-line-course">
                    <span className="sr-only">{t('food.pos.course')}</span>
                    <select value={line.courseNumber || 1} onChange={(e) => changeCourse(idx, e.target.value)} aria-label={t('food.pos.course')}>
                      {Array.from({ length: 4 }, (_, courseIndex) => courseIndex + 1).map((course) => (
                        <option key={course} value={course}>{t('food.pos.courseOption', { n: course })}</option>
                      ))}
                    </select>
                  </label>
                  <label className="fd-pos-line-seat">
                    <span className="sr-only">{t('food.pos.seat')}</span>
                    <select value={line.seatNumber || ''} onChange={(e) => changeSeat(idx, e.target.value)} aria-label={t('food.pos.seat')}>
                      <option value="">{t('food.pos.noSeat')}</option>
                      {Array.from({ length: 12 }, (_, seatIndex) => seatIndex + 1).map((seat) => (
                        <option key={seat} value={seat}>{t('food.pos.seatOption', { n: seat })}</option>
                      ))}
                    </select>
                  </label>
                  <div className="fd-price">{formatFoodMoney(line.unitCents * line.qty, currency)}</div>
                </div>
              ))}
            </div>

            {ticket.length > 0 && (
              <div className="fd-pos-ticket-foot">
                <div className="fd-total-row">
                  <span>{t('food.pos.subtotal')}</span>
                  <span>{formatFoodMoney(totalCents, currency)}</span>
                </div>
                <div className="fd-pos-actions">
                  <button className="fd-btn-secondary" onClick={handleSendToKitchen} disabled={submitting} data-track="ui.c952aceb7c.16">
                    {t('food.pos.sendKitchen')}
                  </button>
                  <button
                    className="fd-btn"
                    onClick={() => { if (!checkoutId) setCheckoutId(crypto.randomUUID()); setShowPay(true); }}
                    disabled={submitting || !canPay}
                    title={canPay ? undefined : t('food.pos.payPermissionRequired')} data-track="ui.c952aceb7c.17"
                  >
                    {t('food.pos.payNow')}
                  </button>
                </div>
                {!canPay && (
                  <div className="fd-pos-pay-hint">{t('food.pos.payPermissionRequired')}</div>
                )}
              </div>
            )}

            {completedOrder && (
              <div className="fd-pos-order-done">
                <div className="fd-pos-done-num">#{completedOrder.queue_number || completedOrder.id}</div>
                <div>{t('food.pos.orderDone')}</div>
                <button className="fd-btn-sm fd-btn-secondary" onClick={() => setCompletedOrder(null)} data-track="ui.c952aceb7c.18">
                  {t('food.pos.newOrder')}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {ticket.length > 0 && !ticketInView && <button type="button" className="fd-pos-mobile-ticket" onClick={() => ticketRef.current?.scrollIntoView({block:'start',behavior:'auto'})} data-track="ui.c952aceb7c.32"><Receipt size={22} aria-hidden="true"/>{t('food.pos.ticket')} · {ticket.reduce((sum,line)=>sum+line.qty,0)}<strong>{formatFoodMoney(totalCents,currency)}</strong></button>}

      {modItem && (
        <ModifierModal
          item={modItem}
          currency={currency}
          onConfirm={addLine}
          onClose={() => setModItem(null)}
        />
      )}

      {showPay && (
        <PaymentModal
          total={totalCents}
          currency={currency}
          discounts={pickerDiscounts}
          serverOrder={checkoutOrder}
          onCreateOrder={handleCreateCheckoutOrder}
          onConfirmPayment={handleConfirmPayment}
          onClose={() => setShowPay(false)}
        />
      )}

      {closeResult && (
        <div
          className="fd-modal-overlay"
          role="button"
          tabIndex={0}
          aria-label={t('food.common.close')}
          onClick={() => setCloseResult(null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setCloseResult(null);
            }
          }} data-track="ui.c952aceb7c.22"
        >
          <div className="fd-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3>{t('food.pos.shiftClosed')}</h3>
            <p className="fd-card-meta">
              {t('food.pos.closeSummary', {
                expected: formatFoodMoney(closeResult.expectedCashCents || 0, currency),
                counted: formatFoodMoney(closeResult.closingCashCents || 0, currency),
                variance: formatFoodMoney(closeResult.cashOverShortCents || 0, currency),
              })}
            </p>
            <p className="fd-card-meta">
              {t('food.pos.closePaidOrders', { count: closeResult.paidOrderCount || 0 })}
            </p>
            <div className="fd-pos-modal-actions">
              <button className="fd-btn" onClick={() => setCloseResult(null)} data-track="ui.c952aceb7c.19">{t('food.common.close')}</button>
            </div>
          </div>
        </div>
      )}

      {showCloseShift && activeShift && (
        <div
          className="fd-modal-overlay"
          role="button"
          tabIndex={0}
          aria-label={t('food.common.close')}
          onClick={() => setShowCloseShift(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowCloseShift(false);
            }
          }} data-track="ui.c952aceb7c.23"
        >
          <div className="fd-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3>{t('food.pos.closeShiftTitle', { id: activeShift.id })}</h3>
            <p className="fd-card-meta">{t('food.pos.closeShiftHint')}</p>
            <p className="fd-card-meta">
              {t('food.pos.openingCash', { amount: formatFoodMoney(activeShift.opening_cash_cents || 0, currency) })}
              {' · '}
              {t('food.pos.shiftPayments', { amount: formatFoodMoney(activeShift.payments_cents || 0, currency) })}
            </p>
            <div className="fd-field">
              <label>{t('food.pos.closingCash')}</label>
              <input aria-label={t('food.pos.closingCash')} type="number" step="0.01" min="0" value={closingCash} onChange={(e) => setClosingCash(e.target.value)} placeholder="0.00" autoFocus />
            </div>
            <div className="fd-pos-modal-actions">
              <button className="fd-btn-secondary" onClick={() => setShowCloseShift(false)} data-track="ui.c952aceb7c.20">{t('food.common.cancel')}</button>
              <button
                className="fd-btn"
                disabled={submitting || closingCash === '' || Number(closingCash) < 0}
                onClick={async () => { await handleCloseShift(); setShowCloseShift(false); }} data-track="ui.c952aceb7c.21"
              >
                {submitting ? t('food.common.saving') : t('food.pos.closeShift')}
              </button>
            </div>
          </div>
        </div>
      )}
      <PoweredByOxSteed />
      </div>
    </PageShell>
  );
}

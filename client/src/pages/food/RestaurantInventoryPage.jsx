import './RestaurantCatalog.css';
import '../../styles/FoodExperience.css';
import { useCatalogDialog } from './RestaurantCatalogDialog';
// RestaurantInventoryPage — operator inventory home for one restaurant.
// Usable stock (untracked plus active, unexpired lots, minus reservations)
// is the number every KPI, low-stock flag, and reorder draft uses; expired
// and quarantined stock stays visible but never counts as usable. Writes
// carry a client operation id so a retry replays instead of double-posting,
// and the server refuses over-removal instead of clamping it. Poll failures
// keep last-good data and surface a banner instead of blanking the page.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {useAuth} from '../../context/AuthContext';
import {currentAuthEpoch} from '../../api/authSessionEpoch';
import toast from 'react-hot-toast';
import { Package, FileText, AlertTriangle } from 'lucide-react';
import EmptyState from '../../components/EmptyState';
import { getFoodRestaurant } from '../../api/food';
import {
  adjustInventoryItem,
  createInventoryItem,
  createInventoryModifierMapping,
  createInventoryPurchaseRequest,
  createInventoryReceipt,
  createInventoryArea,
  createInventorySupplier,
  createInventorySupplierIssue,
  deleteInventoryItem,
  deleteInventoryModifierMapping,
  draftAutoReorders,
  getInventoryDashboard,
  listInventoryAdjustments,
  listInventoryAreas,
  listInventoryItemLots,
  listInventoryItems,
  listInventoryModifierMappings,
  listInventoryModifierOptions,
  listInventoryPurchaseRequestPage,
  listInventorySupplierIssuePage,
  listInventorySuppliers,
  quarantineInventoryLot,
  releaseQuarantineInventoryLot,
  updateInventoryItem,
  updateInventoryPurchaseRequest,
  writeOffInventoryLot,
} from '../../api/restaurants';
import { useDisplayPoller } from '../../hooks/useDisplayPoller';
import {
  apiErrorMessage, minorUnitStep, parseMoneyInput,
  isValidCurrencyCode, isValidMoneyInput,
} from './foodShared';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import PageShell from '../../components/PageShell';
import SectionLoadError from '../../components/SectionLoadError';
import RestaurantInventoryDepth from './RestaurantInventoryDepth';
import '../../styles/FoodPages.css';

const TABS = ['items', 'requests', 'issues', 'waste', 'ledger', 'depth', 'modifiers'];
const ADJ_TYPES = ['receive', 'waste', 'usage', 'count', 'correction'];
const CATEGORIES = ['general', 'produce', 'meat', 'dairy', 'dry_goods', 'frozen', 'beverage', 'packaging', 'cleaning'];
const PAGE_SIZE = 25;

function operationId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

// One operation id per payload: a retry of the same payload replays on the
// server, but editing the payload after an attempt mints a fresh id so the
// edited write is never refused as a conflicting replay of the old one.
function useOperationId() {
  const [id, setId] = useState(operationId);
  const attemptedRef = useRef(false);
  return {
    id,
    markAttempted: () => { attemptedRef.current = true; },
    payloadEdited: () => {
      if (attemptedRef.current) {
        attemptedRef.current = false;
        setId(operationId());
      }
    },
  };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

// Available is usable minus reserved: the quantity waste/usage may
// actually take. Filtering waste by usable offers fully reserved stock
// the server then refuses.
function availableQty(item) {
  if (item.available_quantity != null) return num(item.available_quantity);
  return Math.max(0, num(item.usable_quantity) - num(item.reserved_quantity));
}

// DB NUMERIC arrives as scaled strings ("12.5000"); normalize so an
// untouched edit form is valid instead of failing money precision.
const isActiveSupplier = (sup) => sup.is_active !== false && sup.status === 'active';
const isActiveArea = (area) => area.is_active !== false;
const isActiveItem = (item) => item.is_active !== false && !item.deleted_at;
const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

function normalizeNumericInput(value) {
  if (value == null || value === '') return '';
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : String(value);
}

function isLow(item) {
  if (item.is_low === true) return true;
  if (num(item.reorder_point) > 0) return num(item.available_quantity ?? item.usable_quantity) <= num(item.reorder_point);
  return false;
}

function Modal({ title, onClose, children }) {
  const panelRef = useCatalogDialog(onClose);
  return (
    <div className="fd-modal-overlay" role="presentation" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="fd-modal" ref={panelRef} data-catalog-dialog role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div className="fd-field">
      <label>{label}</label>
      {children}
    </div>
  );
}

function AdjustModal({ item, initialType, onSave, onClose }) {
  const { t } = useTranslation();
  const [type, setType] = useState(initialType || 'receive');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [lotNumber, setLotNumber] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [saving, setSaving] = useState(false);
  const operation = useOperationId();
  const qtyNumber = qty === '' ? null : Number(qty);
  const qtyValid = qtyNumber != null && Number.isFinite(qtyNumber)
    && (type === 'count' ? qtyNumber >= 0
      : type === 'correction' ? qtyNumber !== 0
        : qtyNumber > 0 && (type === 'receive' || qtyNumber <= availableQty(item)));
  const edit = (setter) => (value) => { operation.payloadEdited(); setter(value); };

  const handle = async () => {
    if (!qtyValid) return;
    operation.markAttempted();
    setSaving(true);
    const payload = type === 'count'
      ? { type, quantity: qtyNumber, note, clientOperationId: operation.id }
      : { type, delta: qtyNumber, note, clientOperationId: operation.id };
    if (lotNumber) payload.lotNumber = lotNumber;
    if (expiresAt) payload.expiresAt = expiresAt;
    await onSave({ itemId: item.id, ...payload });
    setSaving(false);
  };

  return (
    <Modal title={item.name} onClose={onClose}>
      <p className="fd-card-meta">
        {t('food.inv.stockSummary', {
          usable: num(item.usable_quantity ?? item.available_quantity),
          reserved: num(item.reserved_quantity),
          held: num(item.expired_quantity) + num(item.quarantined_quantity),
        })}
      </p>
      <Field label={t('food.inv.adjustType')}>
        <select aria-label={t('food.inv.adjustType')} value={type} onChange={(e) => edit(setType)(e.target.value)}>
          {ADJ_TYPES.map((at) => (
            <option key={at} value={at}>{t(`food.inv.adjType_${at}`)}</option>
          ))}
        </select>
      </Field>
      <Field label={`${t('food.inv.quantity')} (${item.unit || 'units'})`}>
        <input aria-label={t('food.inv.quantity')} type="number" step="0.001" min={type === 'correction' ? undefined : '0'} value={qty} onChange={(e) => edit(setQty)(e.target.value)} placeholder="0" />
        {type === 'correction' && <span className="fd-card-meta">{t('food.inv.correctionHint')}</span>}
      </Field>
      {(type === 'receive' || type === 'correction' || type === 'count') && (
        <>
          <Field label={`${t('food.inv.lotNumber')} (${t('food.inv.optional')})`}>
            <input aria-label={t('food.inv.lotNumber')} value={lotNumber} onChange={(e) => edit(setLotNumber)(e.target.value)} />
          </Field>
          <Field label={`${t('food.inv.expiryDate')} (${t('food.inv.optional')})`}>
            <input aria-label={t('food.inv.expiryDate')} type="date" value={expiresAt} onChange={(e) => edit(setExpiresAt)(e.target.value)} />
            <span className="fd-card-meta">{t('food.inv.expiryEndOfDay')}</span>
          </Field>
        </>
      )}
      <Field label={t('food.inv.note')}>
        <input aria-label={t('food.inv.note')} value={note} onChange={(e) => edit(setNote)(e.target.value)} placeholder={t('food.inv.notePlaceholder')} />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.1">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !qtyValid} data-track="ui.a4070f708e.2">
          {saving ? t('food.common.saving') : t('food.inv.adjust')}
        </button>
      </div>
    </Modal>
  );
}

function AddItemModal({ restaurantId, suppliers, areas, allSuppliers, allItems, locations, canCreateSupplier, suppliersError, areasError, suppliersLoaded, areasLoaded, currencyCode, onSaved, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    name: '', unit: 'ea', category: 'general', quantity: '', reorderPoint: '',
    criticalLevel: '', parLevel: '', unitCost: '', currency: currencyCode || '',
    supplierId: '', newSupplierName: '', storageAreaId: '', lotNumber: '', expiresAt: '',
    locationId: locations?.[0] ? String(locations[0].id) : '',
  });
  const [saving, setSaving] = useState(false);
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [supplierTouched, setSupplierTouched] = useState(false);
  const [areaTouched, setAreaTouched] = useState(false);
  const itemOperation = useOperationId();
  const supplierOperation = useOperationId();
  const openingOperation = useOperationId();
  const set = (k, v) => {
    itemOperation.payloadEdited();
    supplierOperation.payloadEdited();
    openingOperation.payloadEdited();
    setForm((p) => ({ ...p, [k]: v }));
  };

  const moneyEmpty = form.unitCost === '' || Number(form.unitCost) === 0;
  const currencyValid = form.currency.trim() === '' || isValidCurrencyCode(form.currency);
  const costValid = moneyEmpty
    || (currencyValid && form.currency.trim() !== '' && isValidMoneyInput(form.unitCost, form.currency));
  // An invalid legacy currency never traps an empty-money save; it is
  // dropped on save instead of stored or assumed.
  const moneyValid = costValid && (currencyValid || moneyEmpty);
  // Supplier/area intent is only trustworthy once those lists have
  // loaded cleanly; a stale selection or a new-supplier name typed
  // before a load failure must not write against unknown state.
  const supplierFieldsReady = (!form.supplierId || (suppliersLoaded && !suppliersError))
    && (!form.newSupplierName.trim() || canCreateSupplier)
    && (!form.storageAreaId || (areasLoaded && !areasError));
  const handle = async () => {
    if (!form.name.trim() || !moneyValid || !supplierFieldsReady) return;
    itemOperation.markAttempted();
    supplierOperation.markAttempted();
    openingOperation.markAttempted();
    setSaving(true);
    try {
      const matchesIdentity = (item) => sameName(item.name, form.name)
        && sameName(item.unit, form.unit || 'ea')
        && String(item.location_id ?? '') === String(form.locationId || item.location_id || '');
      // A live item with this identity makes any deleted/inactive twin
      // irrelevant: no prompt, and the twin is never reactivated into a
      // duplicate beside the live item.
      const activeTwin = (allItems || []).some((item) => isActiveItem(item) && matchesIdentity(item));
      // Mirror the server twin pick (ORDER BY active DESC,
      // deleted_at NULLS FIRST, id): among inactive matches the
      // non-deleted twin wins over a deleted one, lowest id first, so
      // the quantity guard and confirm below take the same branch the
      // server will. Picking list order could prompt "create new"
      // while the server reactivates (and 409s on opening quantity).
      const inactiveItem = activeTwin ? null : (allItems || [])
        .filter((item) => !isActiveItem(item) && matchesIdentity(item))
        .sort((a, b) => (Boolean(a.deleted_at) - Boolean(b.deleted_at))
          || (Number(a.id) - Number(b.id)))[0] || null;
      if (inactiveItem && !inactiveItem.deleted_at && form.quantity !== '' && Number(form.quantity) > 0) {
        throw new Error(t('food.inv.reactivateItemQuantity'));
      }
      // Every confirmation happens before any write: cancelling the
      // item (or supplier) prompt must not leave a supplier created or
      // reactivated as a side effect of an abandoned Add.
      if (inactiveItem && !window.confirm(t(
        inactiveItem.deleted_at ? 'food.inv.deletedItemConfirm' : 'food.inv.reactivateItemConfirm',
        { name: inactiveItem.name }
      ))) return;
      const inactiveSupplier = (!form.supplierId && form.newSupplierName.trim())
        ? (allSuppliers || []).find(
          (sup) => sameName(sup.name, form.newSupplierName) && !isActiveSupplier(sup)
        )
        : null;
      if (inactiveSupplier && !window.confirm(t('food.inv.reactivateSupplierConfirm', { name: inactiveSupplier.name }))) return;
      let supplierId = form.supplierId ? Number(form.supplierId) : undefined;
      let supplierName;
      if (!supplierId && form.newSupplierName.trim()) {
        const supplier = await createInventorySupplier(restaurantId, {
          name: form.newSupplierName.trim(),
          status: 'active', isActive: true,
          reactivate: Boolean(inactiveSupplier),
          clientOperationId: supplierOperation.id,
        });
        if (!supplier?.id || supplier.is_active === false || supplier.status !== 'active') {
          throw new Error(t('food.inv.supplierInactive'));
        }
        if (supplier.reactivated) toast.success(t('food.inv.supplierReactivated', { name: supplier.name }));
        supplierId = Number(supplier.id);
        supplierName = form.newSupplierName.trim();
      }
      const reactivating = Boolean(inactiveItem && !inactiveItem.deleted_at);
      const createdItem = await createInventoryItem(restaurantId, {
        name: form.name.trim(),
        unit: form.unit || 'ea',
        // Empty/untouched fields are omitted, not sent as defaults, so
        // reactivating an item preserves its recorded category,
        // thresholds, supplier, area, and unit cost.
        category: reactivating && !categoryTouched ? undefined : form.category,
        quantity: form.quantity === '' ? 0 : Number(form.quantity),
        reorderPoint: form.reorderPoint === '' ? undefined : Number(form.reorderPoint),
        criticalLevel: form.criticalLevel === '' ? undefined : Number(form.criticalLevel),
        parLevel: form.parLevel === '' ? undefined : Number(form.parLevel),
        unitCost: form.unitCost === '' ? undefined : form.unitCost,
        unitCostCurrencyCode: currencyValid ? (form.currency.trim().toUpperCase() || undefined) : undefined,
        reactivate: Boolean(inactiveItem),
        // Untouched supplier/area stay omitted so reactivation
        // preserves the recorded ones; a touched-then-emptied field is
        // an explicit clear (null), never silently preserved.
        supplierId: supplierId ?? (supplierTouched ? null : undefined),
        supplierName: supplierName ?? (supplierTouched && !supplierId ? null : undefined),
        storageAreaId: form.storageAreaId ? Number(form.storageAreaId) : (areaTouched ? null : undefined),
        locationId: form.locationId ? Number(form.locationId) : undefined,
        lotNumber: form.lotNumber || undefined,
        expiresAt: form.expiresAt || undefined,
        clientOperationId: itemOperation.id,
        supplierClientOperationId: supplierOperation.id,
        openingStockClientOperationId: openingOperation.id,
      });
      toast.success(createdItem?.reactivated ? t('food.inv.itemReactivated', { name: createdItem.name }) : createdItem?.createdAfterDeleted ? t('food.inv.itemCreatedAfterDeleted', { name: createdItem.name }) : t('food.inv.itemSaved'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t('food.inv.addItem')} onClose={onClose}>
      <Field label={t('food.inv.itemName')}>
        <input aria-label={t('food.inv.itemName')} value={form.name} onChange={(e) => set('name', e.target.value)} />
      </Field>
      <Field label={t('food.inv.unit')}>
        <input aria-label={t('food.inv.unit')} value={form.unit} onChange={(e) => set('unit', e.target.value)} />
      </Field>
      <Field label={t('food.inv.category')}>
        <select aria-label={t('food.inv.category')} value={form.category} onChange={(e) => { setCategoryTouched(true); set('category', e.target.value); }}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{t(`food.inv.category_${c}`)}</option>)}
        </select>
      </Field>
      <Field label={t('food.inv.openingQuantity')}>
        <input aria-label={t('food.inv.openingQuantity')} type="number" step="0.001" min="0" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
      </Field>
      <Field label={t('food.inv.parLevel')}>
        <input aria-label={t('food.inv.parLevel')} type="number" step="0.001" min="0" value={form.parLevel} onChange={(e) => set('parLevel', e.target.value)} />
      </Field>
      <Field label={t('food.inv.reorderPoint')}>
        <input aria-label={t('food.inv.reorderPoint')} type="number" step="0.001" min="0" value={form.reorderPoint} onChange={(e) => set('reorderPoint', e.target.value)} />
      </Field>
      <Field label={t('food.inv.criticalLevel')}>
        <input aria-label={t('food.inv.criticalLevel')} type="number" step="0.001" min="0" value={form.criticalLevel} onChange={(e) => set('criticalLevel', e.target.value)} />
      </Field>
      <Field label={t('food.inv.unitCost')}>
        <input aria-label={t('food.inv.unitCost')} type="number" step={minorUnitStep(form.currency || currencyCode)} min="0" value={form.unitCost} onChange={(e) => set('unitCost', e.target.value)} />
        {!costValid && <span className="fd-card-meta">{t('food.inv.invalidAmount')}</span>}
      </Field>
      <Field label={t('food.inv.currency')}>
        <input aria-label={t('food.inv.currency')} value={form.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
        {!currencyValid && !moneyEmpty && <span className="fd-card-meta">{t('food.inv.invalidCurrency')}</span>}
      </Field>
      <Field label={t('food.inv.supplier')}>
        <select aria-label={t('food.inv.supplier')} value={form.supplierId} disabled={Boolean(suppliersError) || !suppliersLoaded} onChange={(e) => { setSupplierTouched(true); set('supplierId', e.target.value); }}>
          <option value="">{t('food.inv.noSupplier')}</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      {!form.supplierId && canCreateSupplier && (
        <Field label={t('food.inv.newSupplierName')}>
          <input aria-label={t('food.inv.newSupplierName')} value={form.newSupplierName} onChange={(e) => { setSupplierTouched(true); set('newSupplierName', e.target.value); }} />
        </Field>
      )}
      {locations?.length > 0 && (
        <Field label={t('food.inv.store')}>
          <select aria-label={t('food.inv.store')} value={form.locationId} onChange={(e) => set('locationId', e.target.value)}>
            {locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
          </select>
        </Field>
      )}
      {areas.length > 0 && (
        <Field label={t('food.inv.storageArea')}>
          <select aria-label={t('food.inv.storageArea')} value={form.storageAreaId} disabled={Boolean(areasError) || !areasLoaded} onChange={(e) => { setAreaTouched(true); set('storageAreaId', e.target.value); }}>
            <option value="">{t('food.inv.noArea')}</option>
            {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      )}
      <Field label={`${t('food.inv.lotNumber')} (${t('food.inv.optional')})`}>
        <input aria-label={t('food.inv.lotNumber')} value={form.lotNumber} onChange={(e) => set('lotNumber', e.target.value)} />
      </Field>
      <Field label={`${t('food.inv.expiryDate')} (${t('food.inv.optional')})`}>
        <input aria-label={t('food.inv.expiryDate')} type="date" value={form.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.26">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !form.name.trim() || !moneyValid || !supplierFieldsReady} data-track="ui.a4070f708e.27">
          {saving ? t('food.common.saving') : t('food.inv.addItem')}
        </button>
      </div>
    </Modal>
  );
}

function ReceiveModal({ restaurantId, request, items, suppliers, suppliersError, onRetrySuppliers, locations, canManage, currencyCode, onSaved, onClose }) {
  const { t } = useTranslation();
  const remaining = Math.max(0, num(request.requested_quantity) - num(request.received_quantity));
  // Legal items only: the linked item, or same name/unit/store items for a
  // name-only request. Anything else would 409 on the server.
  const legalItems = items.filter((i) => {
    if (request.inventory_item_id) return Number(i.id) === Number(request.inventory_item_id);
    const nameMatches = i.name?.trim().toLowerCase() === request.item_name?.trim().toLowerCase();
    const unitMatches = String(i.unit || '').trim().toLowerCase()
      === String(request.unit || '').trim().toLowerCase();
    // Strict store: a storeless item never matches a store request, and
    // a storeless legacy request resolves to the primary store exactly
    // like the server, so the picker never offers a dead-end item.
    const effectiveStore = request.location_id
      ?? locations?.find((loc) => loc.is_primary)?.id
      ?? locations?.[0]?.id
      ?? null;
    const storeMatches = effectiveStore != null
      && i.location_id != null
      && Number(i.location_id) === Number(effectiveStore);
    return nameMatches && unitMatches && storeMatches;
  });
  const matched = legalItems[0] || null;
  const [form, setForm] = useState({
    itemId: matched ? String(matched.id) : '',
    supplierId: request.supplier_id ? String(request.supplier_id) : '',
    receivedQuantity: String(remaining || ''),
    acceptedQuantity: String(remaining || ''),
    lotNumber: '', expiresAt: '', invoiceNumber: '', invoiceTotal: '',
    invoiceCurrency: currencyCode || '',
    substituteApproved: false, substituteReason: '',
  });
  const [saving, setSaving] = useState(false);
  const operation = useOperationId();
  const set = (k, v) => { operation.payloadEdited(); setForm((p) => ({ ...p, [k]: v })); };

  const selectedSupplier = suppliers.find((sup) => String(sup.id) === form.supplierId) || null;
  const supplierMismatch = !suppliersError && Boolean(
    (request.supplier_id && (!form.supplierId
      || Number(form.supplierId) !== Number(request.supplier_id)))
    || (!request.supplier_id && request.supplier_name && selectedSupplier
      && selectedSupplier.name.trim().toLowerCase() !== request.supplier_name.trim().toLowerCase())
  );
  const received = form.receivedQuantity === '' ? null : Number(form.receivedQuantity);
  const accepted = form.acceptedQuantity === '' ? null : Number(form.acceptedQuantity);
  const quantitiesValid = remaining > 0
    && received != null && Number.isFinite(received) && received > 0
    && accepted != null && Number.isFinite(accepted) && accepted >= 0
    && accepted <= received;
  const substituteValid = !supplierMismatch
    || (canManage && form.substituteApproved && form.substituteReason.trim().length > 0);
  const effectiveInvoiceCurrency = form.invoiceCurrency.trim() || currencyCode || '';
  const invoiceCurrencyValid = form.invoiceCurrency.trim() === ''
    || isValidCurrencyCode(form.invoiceCurrency);
  const invoiceTotalValid = form.invoiceTotal === ''
    || (invoiceCurrencyValid && parseMoneyInput(form.invoiceTotal, effectiveInvoiceCurrency) != null);
  const moneyValid = invoiceTotalValid && (invoiceCurrencyValid || form.invoiceTotal === '');
  const supplierKnown = !suppliersError || Boolean(request.supplier_id || request.supplier_name);
  const canSave = Boolean(form.itemId) && quantitiesValid && substituteValid && moneyValid && supplierKnown;

  const handle = async () => {
    if (!canSave) return;
    operation.markAttempted();
    setSaving(true);
    try {
      const result = await createInventoryReceipt(restaurantId, {
        supplierName: selectedSupplier?.name || request.supplier_name || t('food.inv.unknownSupplier'),
        supplierId: form.supplierId ? Number(form.supplierId) : undefined,
        purchaseRequestId: Number(request.id),
        invoiceNumber: form.invoiceNumber || undefined,
        invoiceTotalCents: form.invoiceTotal === ''
          ? undefined
          : parseMoneyInput(form.invoiceTotal, effectiveInvoiceCurrency),
        invoiceCurrencyCode: invoiceCurrencyValid ? (form.invoiceCurrency.trim().toUpperCase() || undefined) : undefined,
        substituteSupplierApproved: supplierMismatch ? form.substituteApproved : undefined,
        supplierMismatchReason: supplierMismatch ? form.substituteReason.trim() : undefined,
        clientOperationId: operation.id,
        lines: [{
          itemId: Number(form.itemId),
          expectedQuantity: remaining,
          receivedQuantity: received,
          acceptedQuantity: accepted,
          lotNumber: form.lotNumber || undefined,
          expiresAt: form.expiresAt || undefined,
        }],
      });
      if (result?.receipt?.status === 'partial') toast.success(t('food.inv.partialReceipt'));
      else if (result?.receipt?.invoice_match_status === 'exception') toast.success(t('food.inv.receiptException'));
      else toast.success(t('food.inv.receiptSaved'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`${t('food.inv.receiveTitle')}: ${request.item_name}`} onClose={onClose}>
      <p className="fd-card-meta">
        {t('food.inv.receivedOf', { received: num(request.received_quantity), requested: num(request.requested_quantity) })}
        {' · '}{t('food.inv.remaining')}: {remaining} {request.unit}
        {request.supplier_name && <> {' · '}{t('food.inv.expectedSupplier')}: {request.supplier_name}</>}
      </p>
      <Field label={t('food.inv.inventoryItem')}>
        <select aria-label={t('food.inv.inventoryItem')} value={form.itemId} disabled={Boolean(request.inventory_item_id)} onChange={(e) => set('itemId', e.target.value)}>
          <option value="">{t('food.inv.pickItem')}</option>
          {legalItems.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
        </select>
        {legalItems.length === 0 && <span className="fd-card-meta">{t('food.inv.noLegalItem')}</span>}
      </Field>
      <Field label={t('food.inv.supplier')}>
        <select aria-label={t('food.inv.supplier')} value={form.supplierId} disabled={Boolean(suppliersError)} onChange={(e) => set('supplierId', e.target.value)}>
          <option value="">{t('food.inv.noSupplier')}</option>
          {suppliersError && request.supplier_id
            && !suppliers.some((sup) => String(sup.id) === String(request.supplier_id)) && (
            <option value={request.supplier_id}>{request.supplier_name || t('food.inv.expectedSupplier')}</option>
          )}
          {suppliers.map((sup) => <option key={sup.id} value={sup.id}>{sup.name}</option>)}
        </select>
        {suppliersError && (
          <span className="fd-card-meta">
            {t('food.inv.suppliersError')}{' '}
            <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={onRetrySuppliers} data-track="ui.a4070f708e.60">{t('food.common.retry')}</button>
          </span>
        )}
      </Field>
      {supplierMismatch && (
        <div className="fd-inv-alert" role="note">
          <p>{t('food.inv.substituteSupplierHint', { supplier: request.supplier_name || '' })}</p>
          {canManage ? (
            <>
              <label>
                <input
                  type="checkbox"
                  checked={form.substituteApproved}
                  onChange={(e) => set('substituteApproved', e.target.checked)} data-track="ui.a4070f708e.44"
                />
                {' '}{t('food.inv.substituteApprove')}
              </label>
              <Field label={t('food.inv.substituteReason')}>
                <input aria-label={t('food.inv.substituteReason')} value={form.substituteReason} onChange={(e) => set('substituteReason', e.target.value)} />
              </Field>
            </>
          ) : (
            <p>{t('food.inv.manageOnly')}</p>
          )}
        </div>
      )}
      <Field label={t('food.inv.receivedQuantity')}>
        <input aria-label={t('food.inv.receivedQuantity')} type="number" step="0.001" min="0" value={form.receivedQuantity} onChange={(e) => set('receivedQuantity', e.target.value)} />
      </Field>
      <Field label={t('food.inv.acceptedQuantity')}>
        <input aria-label={t('food.inv.acceptedQuantity')} type="number" step="0.001" min="0" value={form.acceptedQuantity} onChange={(e) => set('acceptedQuantity', e.target.value)} />
      </Field>
      <Field label={`${t('food.inv.lotNumber')} (${t('food.inv.optional')})`}>
        <input aria-label={t('food.inv.lotNumber')} value={form.lotNumber} onChange={(e) => set('lotNumber', e.target.value)} />
      </Field>
      <Field label={`${t('food.inv.expiryDate')} (${t('food.inv.optional')})`}>
        <input aria-label={t('food.inv.expiryDate')} type="date" value={form.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
      </Field>
      <Field label={`${t('food.inv.invoiceNumber')} (${t('food.inv.optional')})`}>
        <input aria-label={t('food.inv.invoiceNumber')} value={form.invoiceNumber} onChange={(e) => set('invoiceNumber', e.target.value)} />
      </Field>
      <Field label={`${t('food.inv.invoiceTotal')} (${t('food.inv.optional')})`}>
        <input aria-label={t('food.inv.invoiceTotal')} type="number" step={minorUnitStep(form.invoiceCurrency || currencyCode)} min="0" value={form.invoiceTotal} onChange={(e) => set('invoiceTotal', e.target.value)} />
        {!invoiceTotalValid
          ? <span className="fd-card-meta">{t('food.inv.invalidAmount')}</span>
          : <span className="fd-card-meta">{t('food.inv.invoiceMatchHint')}</span>}
      </Field>
      <Field label={t('food.inv.currency')}>
        <input aria-label={t('food.inv.currency')} value={form.invoiceCurrency} maxLength={3} onChange={(e) => set('invoiceCurrency', e.target.value.toUpperCase())} />
        {!invoiceCurrencyValid && <span className="fd-card-meta">{t('food.inv.invalidCurrency')}</span>}
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.28">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !canSave} data-track="ui.a4070f708e.29">
          {saving ? t('food.common.saving') : t('food.inv.receive')}
        </button>
      </div>
    </Modal>
  );
}

function RequestModal({ restaurantId, items, suppliers, suppliersError, locations, onSaved, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    itemId: '', itemName: '', supplierId: '', supplierName: '', requestedQuantity: '',
    unit: '', note: '', locationId: locations?.[0] ? String(locations[0].id) : '',
  });
  const [saving, setSaving] = useState(false);
  const operation = useOperationId();
  const set = (k, v) => { operation.payloadEdited(); setForm((p) => ({ ...p, [k]: v })); };
  const quantityValid = form.requestedQuantity !== ''
    && Number.isFinite(Number(form.requestedQuantity))
    && Number(form.requestedQuantity) > 0;

  const pickItem = (id) => {
    operation.payloadEdited();
    const item = items.find((i) => String(i.id) === id);
    setForm((p) => ({
      ...p,
      itemId: id,
      itemName: item ? item.name : p.itemName,
      unit: item ? item.unit : p.unit,
      supplierId: item?.supplier_id ? String(item.supplier_id) : p.supplierId,
      supplierName: item?.supplier_display_name || item?.supplier_name || p.supplierName,
      locationId: item?.location_id ? String(item.location_id) : p.locationId,
    }));
  };

  const handle = async () => {
    if (!form.itemName || !quantityValid) return;
    operation.markAttempted();
    setSaving(true);
    try {
      await createInventoryPurchaseRequest(restaurantId, {
        itemName: form.itemName,
        inventoryItemId: form.itemId ? Number(form.itemId) : undefined,
        supplierId: form.supplierId ? Number(form.supplierId) : undefined,
        supplierName: form.supplierName || undefined,
        requestedQuantity: Number(form.requestedQuantity),
        unit: form.unit || undefined,
        locationId: form.locationId ? Number(form.locationId) : undefined,
        note: form.note || undefined,
        clientOperationId: operation.id,
      });
      toast.success(t('food.inv.requestSent'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t('food.inv.newRequest')} onClose={onClose}>
      <Field label={`${t('food.inv.inventoryItem')} (${t('food.inv.optional')})`}>
        <select aria-label={t('food.inv.inventoryItem')} value={form.itemId} onChange={(e) => pickItem(e.target.value)}>
          <option value="">{t('food.inv.pickItem')}</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
        </select>
      </Field>
      <Field label={t('food.inv.req_item_name')}>
        <input aria-label={t('food.inv.req_item_name')} value={form.itemName} onChange={(e) => set('itemName', e.target.value)} />
      </Field>
      <Field label={t('food.inv.supplier')}>
        <select aria-label={t('food.inv.supplier')} value={form.supplierId} disabled={Boolean(suppliersError)} onChange={(e) => set('supplierId', e.target.value)}>
          <option value="">{t('food.inv.noSupplier')}</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      {!form.supplierId && (
        <Field label={t('food.inv.req_supplier')}>
          <input aria-label={t('food.inv.req_supplier')} value={form.supplierName} disabled={Boolean(form.itemId && form.supplierName)} onChange={(e) => set('supplierName', e.target.value)} />
        </Field>
      )}
      <Field label={t('food.inv.req_unit')}>
        <input aria-label={t('food.inv.req_unit')} value={form.unit} disabled={Boolean(form.itemId)} onChange={(e) => set('unit', e.target.value)} />
      </Field>
      {locations?.length > 0 && (
        <Field label={t('food.inv.store')}>
          <select aria-label={t('food.inv.store')} value={form.locationId} disabled={Boolean(form.itemId)} onChange={(e) => set('locationId', e.target.value)}>
            {locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
          </select>
        </Field>
      )}
      <Field label={t('food.inv.quantity')}>
        <input aria-label={t('food.inv.quantity')} type="number" step="0.001" min="0" value={form.requestedQuantity} onChange={(e) => set('requestedQuantity', e.target.value)} />
      </Field>
      <Field label={t('food.inv.note')}>
        <textarea aria-label={t('food.inv.note')} value={form.note} onChange={(e) => set('note', e.target.value)} rows={2} />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.3">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !form.itemName || !quantityValid} data-track="ui.a4070f708e.4">
          {saving ? t('food.common.saving') : t('food.inv.submit')}
        </button>
      </div>
    </Modal>
  );
}

function IssueModal({ restaurantId, onSaved, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ supplierName: '', issue: '' });
  const [saving, setSaving] = useState(false);
  const operation = useOperationId();
  const set = (k, v) => { operation.payloadEdited(); setForm((p) => ({ ...p, [k]: v })); };

  const handle = async () => {
    if (!form.issue || !form.supplierName.trim()) return;
    operation.markAttempted();
    setSaving(true);
    try {
      await createInventorySupplierIssue(restaurantId, {
        supplierName: form.supplierName,
        issue: form.issue,
        clientOperationId: operation.id,
      });
      toast.success(t('food.inv.issueSent'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t('food.inv.newIssue')} onClose={onClose}>
      <Field label={t('food.inv.req_supplier')}>
        <input aria-label={t('food.inv.req_supplier')} value={form.supplierName} onChange={(e) => set('supplierName', e.target.value)} />
      </Field>
      <Field label={t('food.inv.description')}>
        <textarea aria-label={t('food.inv.description')} value={form.issue} onChange={(e) => set('issue', e.target.value)} rows={3} required />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.5">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !form.issue || !form.supplierName.trim()} data-track="ui.a4070f708e.6">
          {saving ? t('food.common.saving') : t('food.inv.submit')}
        </button>
      </div>
    </Modal>
  );
}


function EditItemModal({ restaurantId, item, onSaved, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    parLevel: normalizeNumericInput(item.par_level),
    reorderPoint: normalizeNumericInput(item.reorder_point),
    criticalLevel: normalizeNumericInput(item.critical_level),
    unitCost: normalizeNumericInput(item.unit_cost),
    currency: (item.unit_cost_currency_code || '').toUpperCase(),
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const moneyEmpty = form.unitCost === '' || Number(form.unitCost) === 0;
  const currencyValid = form.currency.trim() === '' || isValidCurrencyCode(form.currency);
  const costValid = moneyEmpty
    || (currencyValid && form.currency.trim() !== '' && isValidMoneyInput(String(form.unitCost), form.currency));
  const valid = (currencyValid || moneyEmpty) && costValid
    && [form.parLevel, form.reorderPoint, form.criticalLevel]
      .every((v) => v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0));
  const handle = async () => {
    if (!valid) return;
    setSaving(true);
    try {
      await updateInventoryItem(restaurantId, item.id, {
        parLevel: form.parLevel === '' ? 0 : Number(form.parLevel),
        reorderPoint: form.reorderPoint === '' ? 0 : Number(form.reorderPoint),
        criticalLevel: form.criticalLevel === '' ? 0 : Number(form.criticalLevel),
        unitCost: form.unitCost === '' ? 0 : String(form.unitCost),
        unitCostCurrencyCode: currencyValid ? (form.currency.trim().toUpperCase() || null) : null,
      });
      toast.success(t('food.inv.itemSaved'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={`${t('food.inv.editItem')}: ${item.name}`} onClose={onClose}>
      <Field label={t('food.inv.parLevel')}>
        <input aria-label={t('food.inv.parLevel')} type="number" step="0.001" min="0" value={form.parLevel} onChange={(e) => set('parLevel', e.target.value)} />
      </Field>
      <Field label={t('food.inv.reorderPoint')}>
        <input aria-label={t('food.inv.reorderPoint')} type="number" step="0.001" min="0" value={form.reorderPoint} onChange={(e) => set('reorderPoint', e.target.value)} />
      </Field>
      <Field label={t('food.inv.criticalLevel')}>
        <input aria-label={t('food.inv.criticalLevel')} type="number" step="0.001" min="0" value={form.criticalLevel} onChange={(e) => set('criticalLevel', e.target.value)} />
      </Field>
      <Field label={t('food.inv.unitCost')}>
        <input aria-label={t('food.inv.unitCost')} type="number" step={minorUnitStep(form.currency)} min="0" value={form.unitCost} onChange={(e) => set('unitCost', e.target.value)} />
        {!costValid && <span className="fd-card-meta">{t('food.inv.invalidAmount')}</span>}
      </Field>
      <Field label={t('food.inv.currency')}>
        <input aria-label={t('food.inv.currency')} value={form.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} />
        {!currencyValid && <span className="fd-card-meta">{t('food.inv.invalidCurrency')}</span>}
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.45">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !valid} data-track="ui.a4070f708e.46">
          {saving ? t('food.common.saving') : t('food.inv.save')}
        </button>
      </div>
    </Modal>
  );
}

function AreaModal({ restaurantId, areas, onSaved, onClose }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [areaType, setAreaType] = useState('other');
  const [saving, setSaving] = useState(false);
  const operation = useOperationId();
  const handle = async () => {
    if (!name.trim()) return;
    const inactiveArea = (areas || []).find((a) => sameName(a.name, name) && !isActiveArea(a));
    if (inactiveArea && !window.confirm(t('food.inv.reactivateAreaConfirm', { name: inactiveArea.name }))) return;
    operation.markAttempted();
    setSaving(true);
    try {
      const area = await createInventoryArea(restaurantId, {
        name: name.trim(), areaType, isActive: true,
        reactivate: Boolean(inactiveArea), clientOperationId: operation.id,
      });
      if (!area?.id || area.is_active === false) throw new Error(t('food.inv.areaInactive'));
      toast.success(area.reactivated ? t('food.inv.areaReactivated', { name: area.name }) : t('food.inv.areaSaved'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={t('food.inv.addArea')} onClose={onClose}>
      <Field label={t('food.inv.areaName')}>
        <input aria-label={t('food.inv.areaName')} value={name} onChange={(e) => { operation.payloadEdited(); setName(e.target.value); }} />
      </Field>
      <Field label={t('food.inv.areaType')}>
        <select aria-label={t('food.inv.areaType')} value={areaType} onChange={(e) => { operation.payloadEdited(); setAreaType(e.target.value); }}>
          {['dry_storage', 'walk_in_cooler', 'freezer', 'bar', 'packaging', 'receiving', 'prep', 'other'].map((type) => (
            <option key={type} value={type}>{t(`food.inv.areaType_${type}`)}</option>
          ))}
        </select>
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.47">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !name.trim()} data-track="ui.a4070f708e.48">
          {saving ? t('food.common.saving') : t('food.inv.addArea')}
        </button>
      </div>
    </Modal>
  );
}

function SupplierModal({ restaurantId, suppliers, onSaved, onClose }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const operation = useOperationId();
  const handle = async () => {
    if (!name.trim()) return;
    const inactiveSupplier = (suppliers || []).find((sup) => sameName(sup.name, name) && !isActiveSupplier(sup));
    if (inactiveSupplier && !window.confirm(t('food.inv.reactivateSupplierConfirm', { name: inactiveSupplier.name }))) return;
    operation.markAttempted();
    setSaving(true);
    try {
      const supplier = await createInventorySupplier(restaurantId, {
        name: name.trim(), status: 'active', isActive: true,
        reactivate: Boolean(inactiveSupplier), clientOperationId: operation.id,
      });
      if (!supplier?.id || supplier.is_active === false || supplier.status !== 'active') {
        throw new Error(t('food.inv.supplierInactive'));
      }
      toast.success(supplier.reactivated ? t('food.inv.supplierReactivated', { name: supplier.name }) : t('food.inv.supplierSaved'));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={t('food.inv.addSupplier')} onClose={onClose}>
      <Field label={t('food.inv.req_supplier')}>
        <input aria-label={t('food.inv.req_supplier')} value={name} onChange={(e) => { operation.payloadEdited(); setName(e.target.value); }} />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.49">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !name.trim()} data-track="ui.a4070f708e.50">
          {saving ? t('food.common.saving') : t('food.inv.addSupplier')}
        </button>
      </div>
    </Modal>
  );
}

function Pager({ offset, total, loaded, error, loading, onChange }) {
  const { t } = useTranslation();
  // Until the first page load succeeds the total is unknown, not zero:
  // never print a false "Showing 0-0 of 0".
  if (!loaded) return null;
  const safeOffset = total === 0 ? 0 : Math.min(offset, Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE);
  const from = total === 0 ? 0 : safeOffset + 1;
  const to = Math.min(total, safeOffset + PAGE_SIZE);
  return (
    <div className="fd-inv-bar">
      <span className="fd-card-meta">{t('food.inv.showing', { from, to, total })}</span>
      <button type="button" className="fd-btn-secondary fd-btn-sm" disabled={loading || error || safeOffset === 0} onClick={() => onChange(Math.max(0, safeOffset - PAGE_SIZE))} data-track="ui.a4070f708e.14">{t('food.inv.previous')}</button>
      <button type="button" className="fd-btn-secondary fd-btn-sm" disabled={loading || error || safeOffset + PAGE_SIZE >= total} onClick={() => onChange(safeOffset + PAGE_SIZE)} data-track="ui.a4070f708e.15">{t('food.inv.next')}</button>
    </div>
  );
}

function RestaurantInventoryPageInner() {
  const { restaurantId } = useParams();
  const { t } = useTranslation();

  const [restaurant, setRestaurant] = useState(null);
  const [identityError, setIdentityError] = useState(false);
  const [dashboard, setDashboard] = useState(null);
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [areas, setAreas] = useState([]);
  const [requests, setRequests] = useState([]);
  const [requestsTotal, setRequestsTotal] = useState(0);
  const [requestsOffset, setRequestsOffset] = useState(0);
  const [requestsError, setRequestsError] = useState(false);
  const [requestsLoading, setRequestsLoading] = useState(true);
  const [issues, setIssues] = useState([]);
  const [issuesTotal, setIssuesTotal] = useState(0);
  const [issuesOffset, setIssuesOffset] = useState(0);
  const [issuesError, setIssuesError] = useState(false);
  const [issuesLoading, setIssuesLoading] = useState(true);
  const [ledger, setLedger] = useState([]);
  const [ledgerError, setLedgerError] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState(false);
  const [itemsError, setItemsError] = useState(false);
  const [requestsLoaded, setRequestsLoaded] = useState(false);
  const [issuesLoaded, setIssuesLoaded] = useState(false);
  const [tab, setTab] = useState('items');
  const [stockFilter, setStockFilter] = useState(null);

  const [adjustItem, setAdjustItem] = useState(null);
  const [showAddItem, setShowAddItem] = useState(false);
  const [showAddArea, setShowAddArea] = useState(false);
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [editItem, setEditItem] = useState(null);
  const [suppliersError, setSuppliersError] = useState(false);
  const [suppliersLoaded, setSuppliersLoaded] = useState(false);
  const [areasLoaded, setAreasLoaded] = useState(false);
  const [areasError, setAreasError] = useState(false);
  const [requestFilter, setRequestFilter] = useState(null);
  const [issueFilter, setIssueFilter] = useState(null);
  const [showRequest, setShowRequest] = useState(false);
  const [showIssue, setShowIssue] = useState(false);
  const [receiveRequest, setReceiveRequest] = useState(null);
  const [search, setSearch] = useState('');
  const [lotsFor, setLotsFor] = useState(null);
  const [lotsLoading, setLotsLoading] = useState(false);
  const [modifierMappings, setModifierMappings] = useState([]);
  const [modifierOptions, setModifierOptions] = useState([]);
  const [modifierForm, setModifierForm] = useState({ modifierId: '', inventoryItemId: '', requiredQuantity: '', usageLabel: '' });
  const [modifierSaving, setModifierSaving] = useState(false);
  const [modifierError, setModifierError] = useState(false);
  const [modifierLoading, setModifierLoading] = useState(false);
  const [autoReordering, setAutoReordering] = useState(false);
  const [busyKey, setBusyKey] = useState(null);
  const settledRef = useRef(false);
  const lotOperationIdsRef = useRef(new Map());
  const restaurantIdRef = useRef(restaurantId);
  const dashSeqRef = useRef(0);
  const suppliersSeqRef = useRef(0);
  const areasSeqRef = useRef(0);
  const requestsSeqRef = useRef(0);
  const issuesSeqRef = useRef(0);
  // Last attempted page per list: filter/offset state commits only on
  // success, so retry must replay the attempt that failed (a pending
  // filter, a pager step, a filter clear), not the last good page.
  const requestsAttemptRef = useRef({ offset: 0, filter: null });
  const issuesAttemptRef = useRef({ offset: 0, filter: null });
  const ledgerSeqRef = useRef(0);
  const modifiersSeqRef = useRef(0);
  const lotsSeqRef = useRef(0);
  const activeItems = items.filter(isActiveItem);
  const activeSuppliers = suppliers.filter(isActiveSupplier);
  const activeAreas = areas.filter(isActiveArea);

  // Permissions are opt-in facts from the server: until the dashboard
  // proves them, every write control stays hidden.
  const permissions = dashboard?.permissions || { can_view: false, can_update: false, can_manage: false };
  const canUpdate = permissions.can_update === true && !dashboardError;
  const canManage = permissions.can_manage === true && !dashboardError;
  // Stale slices never write: item actions need fresh items, supplier and
  // area creation need their lists fresh so reactivation intent is known.
  const canUpdateItems = canUpdate && !itemsError;
  const canManageItems = canManage && !itemsError;
  const currentUserId = dashboard?.user?.id || null;
  const locations = dashboard?.locations || [];
  const canCreateSupplier = canManage && dashboard?.location_scope !== 'assigned' && suppliersLoaded && areasLoaded && !suppliersError && !areasError;
  const restaurantName = dashboard?.restaurant?.name
    || restaurant?.display_name || restaurant?.name || '';

  useEffect(() => {
    document.title = restaurantName
      ? `${restaurantName}: ${t('food.inv.title')}`
      : t('food.inv.title');
  }, [restaurantName, t]);

  // Restaurant switch: every slice, modal, and sequence resets so no
  // state or in-flight response from the previous restaurant can render
  // or write against the new one. Declared before the load effects so
  // its sequence bumps land before they start their first loads.
  useEffect(() => {
    restaurantIdRef.current = restaurantId;
    dashSeqRef.current += 1;
    suppliersSeqRef.current += 1;
    areasSeqRef.current += 1;
    requestsSeqRef.current += 1;
    issuesSeqRef.current += 1;
    ledgerSeqRef.current += 1;
    modifiersSeqRef.current += 1;
    lotsSeqRef.current += 1;
    settledRef.current = false;
    requestsAttemptRef.current = { offset: 0, filter: null };
    issuesAttemptRef.current = { offset: 0, filter: null };
    lotOperationIdsRef.current = new Map();
    setRestaurant(null); setDashboard(null); setItems([]);
    setSuppliers([]); setAreas([]); setRequests([]); setIssues([]);
    setLedger([]); setModifierMappings([]); setModifierOptions([]);
    setRequestsTotal(0); setIssuesTotal(0);
    setRequestsOffset(0); setIssuesOffset(0);
    setRequestsError(false); setIssuesError(false); setLedgerError(false);
    setDashboardError(false); setItemsError(false);
    setSuppliersError(false); setAreasError(false); setModifierError(false);
    setSuppliersLoaded(false); setAreasLoaded(false);
    setRequestsLoaded(false); setIssuesLoaded(false);
    setRequestsLoading(true); setIssuesLoading(true);
    setLedgerLoading(false); setModifierLoading(false); setLotsLoading(false);
    setLoading(true); setTab('items'); setStockFilter(null); setSearch('');
    setRequestFilter(null); setIssueFilter(null);
    setAdjustItem(null); setEditItem(null); setReceiveRequest(null);
    setShowAddItem(false); setShowAddArea(false); setShowAddSupplier(false);
    setShowRequest(false); setShowIssue(false); setLotsFor(null);
    setModifierForm({ modifierId: '', inventoryItemId: '', requiredQuantity: '', usageLabel: '' });
    setAutoReordering(false); setBusyKey(null);
  }, [restaurantId]);

  const loadDash = useCallback(async () => {
    const seq = ++dashSeqRef.current;
    const forRestaurant = restaurantId;
    const isCurrent = () => seq === dashSeqRef.current
      && restaurantIdRef.current === forRestaurant;
    try {
      const [dashResult, listResult] = await Promise.allSettled([
        getInventoryDashboard(restaurantId),
        listInventoryItems(restaurantId, { includeInactive: 1 }),
      ]);
      // Out-of-order poll/retry responses drop whole: a slower older
      // load never overwrites fresher dashboard/items or their errors.
      if (!isCurrent()) return;
      if (dashResult.status === 'fulfilled') setDashboard(dashResult.value);
      if (listResult.status === 'fulfilled') setItems(listResult.value);
      // Dashboard and items fail independently: one slice going stale
      // never blanks or falsely certifies the other.
      setDashboardError(dashResult.status === 'rejected');
      setItemsError(listResult.status === 'rejected');
      if (dashResult.status === 'rejected' || listResult.status === 'rejected') {
        throw (dashResult.status === 'rejected' ? dashResult.reason : listResult.reason);
      }
    } finally {
      if (isCurrent() && !settledRef.current) {
        settledRef.current = true;
        setLoading(false);
      }
    }
  }, [restaurantId]);

  const { offline: pollOffline, retryNow } = useDisplayPoller(loadDash, { intervalMs: 10000 });

  const loadRequests = useCallback(async (offset = requestsOffset, filter = requestFilter) => {
    const seq = ++requestsSeqRef.current;
    const forRestaurant = restaurantId;
    requestsAttemptRef.current = { offset, filter };
    setRequestsLoading(true);
    try {
      const page = await listInventoryPurchaseRequestPage(restaurantId, {
        limit: PAGE_SIZE, offset, ...(filter ? { status: filter } : {}),
      });
      if (seq !== requestsSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      const total = page?.total ?? (page?.requests || []).length;
      if (offset > 0 && offset >= total) {
        const last = total === 0 ? 0 : Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE;
        if (last !== offset) return loadRequests(last, filter);
      }
      setRequests(page?.requests || []);
      setRequestsTotal(total);
      setRequestsOffset(offset);
      // Filter state commits only with the page it describes; a failed
      // filter load leaves the previous filter (and rows) truthful.
      setRequestFilter(filter);
      setRequestsError(false);
      setRequestsLoaded(true);
    } catch {
      if (seq !== requestsSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      // Failed page load: offset and rows stay on the last good page.
      setRequestsError(true);
    } finally {
      if (seq === requestsSeqRef.current && restaurantIdRef.current === forRestaurant) {
        setRequestsLoading(false);
      }
    }
  }, [restaurantId, requestsOffset, requestFilter]);

  const loadIssues = useCallback(async (offset = issuesOffset, filter = issueFilter) => {
    const seq = ++issuesSeqRef.current;
    const forRestaurant = restaurantId;
    issuesAttemptRef.current = { offset, filter };
    setIssuesLoading(true);
    try {
      const page = await listInventorySupplierIssuePage(restaurantId, {
        limit: PAGE_SIZE, offset, ...(filter ? { status: filter } : {}),
      });
      if (seq !== issuesSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      const total = page?.total ?? (page?.issues || []).length;
      if (offset > 0 && offset >= total) {
        const last = total === 0 ? 0 : Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE;
        if (last !== offset) return loadIssues(last, filter);
      }
      setIssues(page?.issues || []);
      setIssuesTotal(total);
      setIssuesOffset(offset);
      setIssueFilter(filter);
      setIssuesError(false);
      setIssuesLoaded(true);
    } catch {
      if (seq !== issuesSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      setIssuesError(true);
    } finally {
      if (seq === issuesSeqRef.current && restaurantIdRef.current === forRestaurant) {
        setIssuesLoading(false);
      }
    }
  }, [restaurantId, issuesOffset, issueFilter]);

  const loadLedger = useCallback(async () => {
    const seq = ++ledgerSeqRef.current;
    const forRestaurant = restaurantId;
    setLedgerLoading(true);
    try {
      const rows = await listInventoryAdjustments(restaurantId, { limit: 50 });
      if (seq !== ledgerSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      setLedger(rows);
      setLedgerError(false);
    } catch {
      if (seq === ledgerSeqRef.current && restaurantIdRef.current === forRestaurant) setLedgerError(true);
    } finally {
      if (seq === ledgerSeqRef.current && restaurantIdRef.current === forRestaurant) setLedgerLoading(false);
    }
  }, [restaurantId]);

  const loadSuppliers = useCallback(async () => {
    const seq = ++suppliersSeqRef.current;
    const forRestaurant = restaurantId;
    const isCurrent = () => seq === suppliersSeqRef.current
      && restaurantIdRef.current === forRestaurant;
    try {
      const rows = await listInventorySuppliers(restaurantId, { includeInactive: 1 });
      if (!isCurrent()) return;
      setSuppliers(rows);
      setSuppliersError(false);
      setSuppliersLoaded(true);
    } catch {
      if (isCurrent()) setSuppliersError(true);
    }
  }, [restaurantId]);

  const loadAreas = useCallback(async () => {
    const seq = ++areasSeqRef.current;
    const forRestaurant = restaurantId;
    const isCurrent = () => seq === areasSeqRef.current
      && restaurantIdRef.current === forRestaurant;
    try {
      const rows = await listInventoryAreas(restaurantId, { includeInactive: 1 });
      if (!isCurrent()) return;
      setAreas(rows);
      setAreasError(false);
      setAreasLoaded(true);
    } catch {
      if (isCurrent()) setAreasError(true);
    }
  }, [restaurantId]);

  const loadIdentity = useCallback(() => {
    const forRestaurant = restaurantId;
    getFoodRestaurant(restaurantId).then((r) => {
      if (restaurantIdRef.current === forRestaurant) {
        setRestaurant(r?.restaurant || r);
        setIdentityError(false);
      }
    }).catch(() => {
      if (restaurantIdRef.current === forRestaurant) setIdentityError(true);
    });
  }, [restaurantId]);

  useEffect(() => {
    loadIdentity();
    loadSuppliers();
    loadAreas();
  }, [loadIdentity, loadSuppliers, loadAreas]);

  useEffect(() => { loadRequests(0, null); }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadIssues(0, null); }, [restaurantId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === 'ledger') loadLedger(); }, [tab, loadLedger]);

  const loadModifiers = useCallback(async () => {
    const seq = ++modifiersSeqRef.current;
    const forRestaurant = restaurantId;
    setModifierLoading(true);
    try {
      const [mappingsResult, optionsResult] = await Promise.allSettled([
        listInventoryModifierMappings(restaurantId),
        listInventoryModifierOptions(restaurantId),
      ]);
      if (seq !== modifiersSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      if (mappingsResult.status === 'fulfilled') setModifierMappings(mappingsResult.value);
      if (optionsResult.status === 'fulfilled') setModifierOptions(optionsResult.value);
      setModifierError(
        mappingsResult.status === 'rejected' || optionsResult.status === 'rejected'
      );
    } finally {
      if (seq === modifiersSeqRef.current && restaurantIdRef.current === forRestaurant) {
        setModifierLoading(false);
      }
    }
  }, [restaurantId]);

  useEffect(() => { if (tab === 'modifiers') loadModifiers(); }, [tab, loadModifiers]);

  const handleAutoReorder = async () => {
    setAutoReordering(true);
    try {
      const result = await draftAutoReorders(restaurantId);
      toast.success(t('food.inv.autoReorderDone', { drafted: result.drafted_count ?? 0, skipped: result.skipped_count ?? 0 }));
      loadRequests(0);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setAutoReordering(false);
    }
  };

  const handleRequestStatus = async (request, status) => {
    const key = `request-${request.id}-${status}`;
    if (busyKey) return;
    setBusyKey(key);
    try {
      await updateInventoryPurchaseRequest(restaurantId, request.id, { status });
      toast.success(t('food.inv.requestUpdated'));
      loadRequests();
      retryNow();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setBusyKey(null);
    }
  };

  const openLots = async (item) => {
    if (lotsFor?.itemId === item.id) { setLotsFor(null); return; }
    const seq = ++lotsSeqRef.current;
    const forRestaurant = restaurantId;
    setLotsLoading(true);
    try {
      const data = await listInventoryItemLots(restaurantId, item.id);
      if (seq !== lotsSeqRef.current || restaurantIdRef.current !== forRestaurant) return;
      setLotsFor({ itemId: item.id, item: data?.item || item, lots: data?.lots || [], untracked: data?.untracked_quantity });
    } catch (err) {
      if (seq === lotsSeqRef.current && restaurantIdRef.current === forRestaurant) {
        toast.error(apiErrorMessage(err, t('food.common.loadError')));
      }
    } finally {
      if (seq === lotsSeqRef.current && restaurantIdRef.current === forRestaurant) setLotsLoading(false);
    }
  };

  const refreshLots = async (item) => {
    const forRestaurant = restaurantId;
    const data = await listInventoryItemLots(restaurantId, item.id);
    if (restaurantIdRef.current !== forRestaurant) return;
    setLotsFor({ itemId: item.id, item: data?.item || item, lots: data?.lots || [], untracked: data?.untracked_quantity });
  };

  const handleLotAction = async (item, lot, action) => {
    const key = `lot-${lot.id}-${action}`;
    if (busyKey) return;
    if (action === 'writeOff' && !window.confirm(t('food.inv.writeOffConfirm'))) return;
    setBusyKey(key);
    try {
      // One stable operation id per lot action attempt, so a retry after
      // a lost response replays instead of double-posting.
      if (!lotOperationIdsRef.current.has(key)) {
        lotOperationIdsRef.current.set(key, operationId());
      }
      const lotOperationId = lotOperationIdsRef.current.get(key);
      if (action === 'quarantine') {
        await quarantineInventoryLot(restaurantId, item.id, lot.id, { clientOperationId: lotOperationId });
      } else if (action === 'release') {
        await releaseQuarantineInventoryLot(restaurantId, item.id, lot.id, { clientOperationId: lotOperationId });
      } else {
        await writeOffInventoryLot(restaurantId, item.id, lot.id, {
          clientOperationId: lotOperationId,
        });
      }
      lotOperationIdsRef.current.delete(key);
      toast.success(t('food.inv.adjusted'));
      await refreshLots(item);
      retryNow();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteItem = async (item) => {
    if (busyKey) return;
    if (!window.confirm(t('food.inv.deleteConfirm', { name: item.name }))) return;
    setBusyKey(`delete-${item.id}`);
    try {
      await deleteInventoryItem(restaurantId, item.id);
      toast.success(t('food.inv.itemDeleted'));
      retryNow();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setBusyKey(null);
    }
  };

  const modifierItemValid = activeItems.some(
    (item) => String(item.id) === String(modifierForm.inventoryItemId)
  );
  const saveModifierMapping = async () => {
    if (!canManageItems || modifierError || !modifierItemValid) return;
    if (!modifierForm.modifierId || !modifierForm.inventoryItemId || !(Number(modifierForm.requiredQuantity) > 0) || !modifierForm.usageLabel.trim()) return;
    setModifierSaving(true);
    try {
      await createInventoryModifierMapping(restaurantId, {
        modifierId: Number(modifierForm.modifierId),
        inventoryItemId: Number(modifierForm.inventoryItemId),
        requiredQuantity: Number(modifierForm.requiredQuantity),
        usageLabel: modifierForm.usageLabel.trim(),
      });
      toast.success(t('food.inv.modifierMappingSaved'));
      setModifierForm({ modifierId: '', inventoryItemId: '', requiredQuantity: '', usageLabel: '' });
      loadModifiers();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setModifierSaving(false);
    }
  };

  const handleAdjust = async ({ itemId, ...payload }) => {
    try {
      await adjustInventoryItem(restaurantId, itemId, payload);
      toast.success(t('food.inv.adjusted'));
      setAdjustItem(null);
      retryNow();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    }
  };

  const filteredItems = activeItems.filter((i) => {
    if (search && !i.name?.toLowerCase().includes(search.toLowerCase())) return false;
    if (stockFilter === 'low') return isLow(i);
    if (stockFilter === 'expiring') return num(i.expiring_soon_quantity) > 0 || num(i.expired_quantity) > 0;
    return true;
  });

  const lowItems = activeItems.filter(isLow);
  const risk = dashboard?.risk || {};
  const setupChecks = [
    {
      key: 'setupAddItem', done: itemsError ? null : activeItems.length > 0,
      action: canManageItems ? () => setShowAddItem(true) : null,
    },
    {
      key: 'setupSupplier', done: suppliersError || !suppliersLoaded ? null : activeSuppliers.length > 0,
      action: canCreateSupplier ? () => setShowAddSupplier(true) : null,
    },
    {
      key: 'setupArea', done: areasError || !areasLoaded ? null : activeAreas.length > 0,
      action: canCreateSupplier ? () => setShowAddArea(true) : null,
    },
    {
      key: 'setupPar',
      done: itemsError ? null : activeItems.some((i) => num(i.par_level) > 0 && num(i.reorder_point) > 0),
      action: canManageItems && activeItems.length > 0 ? () => setEditItem(activeItems[0]) : null,
    },
  ];
  const setupIncomplete = setupChecks.some((c) => c.done !== true);

  if (loading) {
    return (
      <PageShell hideNav hideFooter>
        <div className="food-experience food-experience--operator fd-page fd-empty fd-inventory-workspace" role="status">{t('food.common.loading')}</div>
      </PageShell>
    );
  }

  const riskKnown = Boolean(dashboard) && !dashboardError;
  const kpiValue = (value) => (riskKnown && value != null ? value : '—');
  const kpis = [
    {
      key: 'items', value: kpiValue(risk.total_items), label: t('food.inv.kpi_items'),
      onClick: () => { setTab('items'); setStockFilter(null); },
    },
    {
      key: 'low', value: kpiValue(risk.low_stock), label: t('food.inv.kpi_low'),
      warn: riskKnown && num(risk.low_stock) > 0,
      onClick: () => { setTab('items'); setStockFilter('low'); },
    },
    {
      key: 'expiring',
      value: kpiValue(risk.expiring_soon_items == null && risk.expired_items == null
        ? null : num(risk.expiring_soon_items) + num(risk.expired_items)),
      label: t('food.inv.kpi_expiring'),
      warn: riskKnown && (num(risk.expiring_soon_items) > 0 || num(risk.expired_items) > 0),
      onClick: () => { setTab('items'); setStockFilter('expiring'); },
    },
    {
      key: 'pending', value: kpiValue(risk.pending_approvals),
      label: t('food.inv.kpi_pending_approvals'),
      warn: riskKnown && num(risk.pending_approvals) > 0,
      onClick: () => { setTab('requests'); loadRequests(0, 'pending'); },
    },
    {
      key: 'issues', value: kpiValue(risk.supplier_issues), label: t('food.inv.kpi_issues'),
      warn: riskKnown && num(risk.supplier_issues) > 0,
      onClick: () => { setTab('issues'); loadIssues(0, 'open'); },
    },
  ];

  return (
    <PageShell hideNav hideFooter>
      <div className="food-experience food-experience--operator fd-inventory-workspace">
      <div className="fd-page ox-density-operator">
        <div className="fd-hero">
          <TenantIdentity
            name={restaurantName}
            logoUrl={restaurant?.logo_url || dashboard?.restaurant?.logo_url}
            workspaceLabel={t('food.inv.title')}
            accentHex={restaurant?.brand_accent_hex}
          />
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <Link className="fd-btn-secondary fd-btn-sm" to={restaurant?.business_id?"/restaurants/merchant?business="+encodeURIComponent(restaurant.business_id):"/restaurants/merchant"}>{t('food.common.back')}</Link>
          </div>
          {identityError && !restaurantName && (
            <SectionLoadError compact onRetry={loadIdentity} />
          )}
          {dashboard && !dashboardError && (
            <p className="fd-card-meta">
              {t('food.inv.scopeLine', {
                role: dashboard.user?.role || '',
                scope: dashboard.location_scope === 'assigned'
                  ? t('food.inv.scopeAssigned') : t('food.inv.scopeAll'),
                stores: locations.map((loc) => loc.name).join(', '),
              })}
            </p>
          )}
        </div>

        {pollOffline && !dashboardError && !itemsError && (
          <div className="fd-inv-alert" role="alert">
            {t('food.inv.pollError')} <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.a4070f708e.16">{t('food.common.retry')}</button>
          </div>
        )}
        {dashboardError && (
          <div className="fd-inv-alert" role="alert">
            {t('food.inv.dashboardError')} <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.a4070f708e.17">{t('food.common.retry')}</button>
          </div>
        )}
        {itemsError && (
          <div className="fd-inv-alert" role="alert">
            {t('food.inv.itemsError')} <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.a4070f708e.61">{t('food.common.retry')}</button>
          </div>
        )}
        {suppliersError && (
          <div className="fd-inv-alert" role="alert">
            {t('food.inv.suppliersError')} <button type="button" className="fd-btn fd-btn-sm" onClick={loadSuppliers} data-track="ui.a4070f708e.51">{t('food.common.retry')}</button>
          </div>
        )}
        {areasError && (
          <div className="fd-inv-alert" role="alert">
            {t('food.inv.areasError')} <button type="button" className="fd-btn fd-btn-sm" onClick={loadAreas} data-track="ui.a4070f708e.52">{t('food.common.retry')}</button>
          </div>
        )}
        {!dashboard && !dashboardError && (
          <div className="fd-inv-alert" role="note">{t('food.inv.permissionUnknown')}</div>
        )}
        {dashboard && !dashboardError && permissions.can_update !== true && (
          <div className="fd-inv-alert" role="note">{t('food.inv.viewOnly')}</div>
        )}

        <div className="fd-inv-kpis">
          {kpis.map((kpi) => (
            <button
              key={kpi.key}
              type="button"
              className={`fd-inv-kpi fd-inv-kpi--button${kpi.warn ? ' fd-inv-kpi--warn' : ''}`}
              onClick={kpi.onClick}
              data-track="ui.a4070f708e.30"
            >
              <div className="fd-inv-kpi-val">{kpi.value}</div>
              <div className="fd-inv-kpi-label">{kpi.label}</div>
            </button>
          ))}
        </div>

        {setupIncomplete && !dashboardError && canManage && (
          <div className="fd-inv-setup">
            <strong>{t('food.inv.setupTitle')}</strong>
            <span className="fd-card-meta">{t('food.inv.setupHint')}</span>
            <ul>
              {setupChecks.map((check) => (
                <li key={check.key} className={check.done ? 'fd-inv-setup-done' : ''}>
                  {check.done ? '✓ ' : check.done === null ? '? ' : '○ '}{t(`food.inv.${check.key}`)}
                  {check.done === false && check.action && (
                    <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={check.action} data-track="ui.a4070f708e.53">
                      {t('food.inv.setupAction')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {(suppliers.some((sup) => !isActiveSupplier(sup)) || areas.some((a) => !isActiveArea(a))) && (
          <div className="fd-inv-alert" role="note">
            {suppliers.filter((sup) => !isActiveSupplier(sup)).map((sup) => (
              <span key={`sup-${sup.id}`} className="fd-tag">
                {sup.name}: {sup.status === 'issue_reported' ? t('food.inv.supplierIssueReported') : t('food.inv.inactive')}
              </span>
            ))}
            {areas.filter((a) => !isActiveArea(a)).map((a) => (
              <span key={`area-${a.id}`} className="fd-tag">{a.name}: {t('food.inv.inactive')}</span>
            ))}
          </div>
        )}

        <div className="fd-inv-tabs">
          {TABS.map((tb) => (
            <button key={tb} className={`fd-inv-tab${tab === tb ? ' fd-active' : ''}`} aria-pressed={tab === tb} onClick={() => setTab(tb)} data-track="ui.a4070f708e.7">
              {t(`food.inv.tab_${tb}`)}
            </button>
          ))}
        </div>

        {tab === 'items' && (
          <div>
            <div className="fd-inv-bar">
              <input aria-label={t('food.inv.searchItems')} className="fd-searchbar" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('food.inv.searchItems')} />
              {canManageItems && (
                <button type="button" className="fd-btn fd-btn-sm" onClick={() => setShowAddItem(true)} data-track="ui.a4070f708e.31">
                  {t('food.inv.addItem')}
                </button>
              )}
              {canCreateSupplier && (
                <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={() => setShowAddSupplier(true)} data-track="ui.a4070f708e.54">
                  {t('food.inv.addSupplier')}
                </button>
              )}
              {canCreateSupplier && (
                <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={() => setShowAddArea(true)} data-track="ui.a4070f708e.55">
                  {t('food.inv.addArea')}
                </button>
              )}
              <button
                type="button"
                className="fd-btn-secondary fd-btn-sm"
                disabled={autoReordering || !canUpdateItems || activeItems.length === 0 || lowItems.length === 0}
                title={activeItems.length === 0 || lowItems.length === 0 ? t('food.inv.draftReordersNoLow') : undefined}
                onClick={handleAutoReorder}
                data-track="ui.a4070f708e.20"
              >
                {autoReordering ? t('food.common.saving') : t('food.inv.autoReorder')}
              </button>
              {!itemsError && (activeItems.length === 0 || lowItems.length === 0) && (
                <span className="fd-card-meta">{t('food.inv.draftReordersNoLow')}</span>
              )}
            </div>
            {stockFilter && (
              <div className="fd-inv-alert">
                {stockFilter === 'low' ? t('food.inv.filterLow') : t('food.inv.filterExpiring')}
                <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={() => setStockFilter(null)} data-track="ui.a4070f708e.32">
                  {t('food.inv.clearFilter')}
                </button>
              </div>
            )}
            {!itemsError && lowItems.length > 0 && (
              <div className="fd-inv-alert">
                ⚠ {t('food.inv.lowAlert', { n: lowItems.length })}
              </div>
            )}
            <div className="fd-inv-list">
              {activeItems.length === 0 && !itemsError && (
                <EmptyState
                  icon={Package}
                  title={t('food.inv.nothingTracked')}
                  actions={canManageItems ? (
                    <button type="button" className="fd-btn" onClick={() => setShowAddItem(true)} data-track="ui.a4070f708e.33">
                      {t('food.inv.addItem')}
                    </button>
                  ) : undefined}
                />
              )}
              {activeItems.length > 0 && filteredItems.length === 0 && !itemsError && (
                <EmptyState icon={Package} title={t('food.inv.noItems')} />
              )}
              {filteredItems.map((item) => {
                const low = isLow(item);
                return (
                  <div key={item.id}>
                    <div className={`fd-inv-item${low ? ' fd-inv-item--low' : ''}`}>
                      <div className="fd-inv-item-main">
                        <strong>{item.name}</strong>
                        <span className="fd-tag">{t(`food.inv.category_${item.category || 'general'}`)}</span>
                        {item.area_name && <span className="fd-card-meta">{item.area_name}</span>}
                        {item.supplier_display_name && <span className="fd-card-meta">{item.supplier_display_name}</span>}
                        <div className="fd-inv-item-stock">
                          {t('food.inv.usable')}: <span className={low ? 'fd-inv-low-text' : ''}>{num(item.usable_quantity ?? item.available_quantity)} {item.unit}</span>
                          {' · '}{t('food.inv.onHand')}: {num(item.quantity)}
                          {num(item.reserved_quantity) > 0 && <> {' · '}{t('food.inv.reserved')}: {num(item.reserved_quantity)}</>}
                          {num(item.expired_quantity) > 0 && <> {' · '}{t('food.inv.expired')}: {num(item.expired_quantity)}</>}
                          {num(item.quarantined_quantity) > 0 && <> {' · '}{t('food.inv.quarantined')}: {num(item.quarantined_quantity)}</>}
                          {num(item.untracked_quantity) > 0 && <> {' · '}{t('food.inv.untracked')}: {num(item.untracked_quantity)}</>}
                          {item.par_level != null && num(item.par_level) > 0 && <span className="fd-inv-par"> / {t('food.inv.par')} {item.par_level}</span>}
                        </div>
                      </div>
                      <button className="fd-btn-sm fd-btn-secondary" onClick={() => openLots(item)} data-track="ui.a4070f708e.21">
                        {lotsFor?.itemId === item.id ? t('food.inv.hideLots') : t('food.inv.showLots')}
                      </button>
                      {canUpdateItems && (
                        <button className="fd-btn-sm fd-btn-secondary" onClick={() => setAdjustItem({ item, initialType: 'receive' })} data-track="ui.a4070f708e.8">
                          {t('food.inv.adjust')}
                        </button>
                      )}
                      {canManageItems && (
                        <button className="fd-btn-sm fd-btn-secondary" onClick={() => setEditItem(item)} data-track="ui.a4070f708e.56">
                          {t('food.inv.editItem')}
                        </button>
                      )}
                      {canManageItems && (
                        <button className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleDeleteItem(item)} data-track="ui.a4070f708e.34">
                          {t('food.inv.deleteItem')}
                        </button>
                      )}
                    </div>
                    {lotsFor?.itemId === item.id && (
                      <div className="fd-inv-lots" data-testid={`inventory-lots-${item.id}`}>
                        <span className="fd-card-meta">{t('food.inv.expiryHint')}</span>
                        {lotsLoading ? (
                          <span className="fd-card-meta">{t('food.common.loading')}</span>
                        ) : (
                          <>
                            {num(lotsFor.untracked) > 0 && (
                              <div className="fd-inv-item">
                                <div className="fd-inv-item-main">
                                  <strong>{t('food.inv.untracked')}</strong>
                                </div>
                                <div className="fd-inv-item-stock">{num(lotsFor.untracked)} {item.unit}</div>
                              </div>
                            )}
                            {lotsFor.lots.length === 0 && num(lotsFor.untracked) === 0 && (
                              <span className="fd-card-meta">{t('food.inv.noLots')}</span>
                            )}
                            {lotsFor.lots.map((lot) => (
                              <div key={lot.id} className="fd-inv-item">
                                <div className="fd-inv-item-main">
                                  <strong>{lot.lot_number || t('food.inv.noLotNumber')}</strong>
                                  <span className="fd-tag">{t(`food.inv.lotStatus_${lot.status || 'active'}`)}</span>
                                  {lot.expires_at && (
                                    <span className="fd-card-meta">
                                      {t('food.inv.expires')} {new Date(lot.expires_at).toLocaleDateString(undefined, {
                                        timeZone: dashboard?.restaurant?.timezone || undefined,
                                      })}
                                      {lot.is_expired ? ` · ${t('food.inv.expired')}` : ''}
                                      {!lot.is_expired && lot.expires_soon ? ` · ${t('food.inv.expiresSoon')}` : ''}
                                    </span>
                                  )}
                                </div>
                                <div className="fd-inv-item-stock">{Number(lot.quantity)} {item.unit}</div>
                                {canUpdateItems && lot.status === 'active' && num(lot.quantity) > 0 && (
                                  <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleLotAction(item, lot, 'quarantine')} data-track="ui.a4070f708e.35">
                                    {t('food.inv.quarantine')}
                                  </button>
                                )}
                                {canUpdateItems && lot.status === 'quarantined' && num(lot.quantity) > 0 && !lot.is_expired && (
                                  <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleLotAction(item, lot, 'release')} data-track="ui.a4070f708e.43">
                                    {t('food.inv.releaseQuarantine')}
                                  </button>
                                )}
                                {canManageItems && lot.status !== 'written_off' && num(lot.quantity) > 0 && (
                                  <button type="button" className="fd-btn-sm fd-btn-danger" disabled={Boolean(busyKey)} onClick={() => handleLotAction(item, lot, 'writeOff')} data-track="ui.a4070f708e.36">
                                    {t('food.inv.writeOff')}
                                  </button>
                                )}
                              </div>
                            ))}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {tab === 'requests' && (
          <div>
            <div className="fd-inv-bar">
              {canUpdate && !requestsError && (
                <button className="fd-btn" onClick={() => setShowRequest(true)} data-track="ui.a4070f708e.9">{t('food.inv.newRequest')}</button>
              )}
            </div>
            {requestsError && (
              <div className="fd-inv-alert" role="alert">
                {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={() => loadRequests(requestsAttemptRef.current.offset, requestsAttemptRef.current.filter)} data-track="ui.a4070f708e.18">{t('food.common.retry')}</button>
              </div>
            )}
            {requestFilter && (
              <div className="fd-inv-alert">
                {t('food.inv.filterPendingApprovals')}
                <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={() => loadRequests(0, null)} data-track="ui.a4070f708e.57">
                  {t('food.inv.clearFilter')}
                </button>
              </div>
            )}
            <Pager offset={requestsOffset} total={requestsTotal} loaded={requestsLoaded} error={requestsError} loading={requestsLoading} onChange={(next) => loadRequests(next)} />
            <div className="fd-inv-list">
              {requestsLoading && requests.length === 0 && (
                <div className="fd-card-meta">{t('food.common.loading')}</div>
              )}
              {!requestsLoading && requests.length === 0 && !requestsError && (
                <EmptyState
                  icon={FileText}
                  title={t('food.inv.noRequests')}
                  actions={canUpdate && !requestsError ? (
                    <button type="button" className="fd-btn" onClick={() => setShowRequest(true)} data-track="ui.a4070f708e.10">
                      {t('food.inv.newRequest')}
                    </button>
                  ) : undefined}
                />
              )}
              {requests.map((r) => (
                <div key={r.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{r.item_name}</strong>
                    {r.supplier_name && <span className="fd-card-meta">{r.supplier_name}</span>}
                    {r.source === 'auto_reorder' && <span className="fd-tag">{t('food.inv.autoDraft')}</span>}
                    {r.approved_by && <span className="fd-card-meta">{t('food.inv.approved')}</span>}
                    {num(r.received_quantity) > 0 && (
                      <span className="fd-card-meta">
                        {t('food.inv.receivedOf', { received: num(r.received_quantity), requested: num(r.requested_quantity) })}
                      </span>
                    )}
                  </div>
                  <div className="fd-inv-item-stock">{r.requested_quantity} {r.unit}</div>
                  <span className={`fd-tag fd-inv-status-${r.status || 'pending'}`}>
                    {t(`food.inv.status_${r.status || 'pending'}`)}
                  </span>
                  {canManage && !requestsError && r.status === 'pending' && (
                    <>
                      {String(r.requested_by) !== String(currentUserId) && (
                        <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'approved')} data-track="ui.a4070f708e.22">
                          {t('food.inv.approve')}
                        </button>
                      )}
                      <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'rejected')} data-track="ui.a4070f708e.37">
                        {t('food.inv.reject')}
                      </button>
                    </>
                  )}
                  {canManage && !requestsError && r.status === 'approved' && String(r.requested_by) !== String(currentUserId) && (
                    <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'ordered')} data-track="ui.a4070f708e.23">
                      {t('food.inv.markOrdered')}
                    </button>
                  )}
                  {canManage && !requestsError && r.status === 'approved' && (
                    <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'rejected')} data-track="ui.a4070f708e.58">
                      {t('food.inv.reject')}
                    </button>
                  )}
                  {canUpdateItems && !requestsError && ['approved', 'ordered', 'partially_received'].includes(r.status) && (
                    <button type="button" className="fd-btn-sm fd-btn" onClick={() => setReceiveRequest(r)} data-track="ui.a4070f708e.38">
                      {t('food.inv.receive')}
                    </button>
                  )}
                  {canManage && !requestsError && r.status === 'partially_received' && String(r.requested_by) !== String(currentUserId) && (
                    <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'received')} data-track="ui.a4070f708e.39">
                      {t('food.inv.closeShort')}
                    </button>
                  )}
                  {canManage && !requestsError && (['pending', 'approved', 'ordered'].includes(r.status)
                    || (r.status === 'partially_received' && num(r.received_quantity) === 0)) && (
                    <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'cancelled')} data-track="ui.a4070f708e.40">
                      {t('food.inv.cancelRequest')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'issues' && (
          <div>
            <div className="fd-inv-bar">
              {canUpdate && !issuesError && (
                <button className="fd-btn" onClick={() => setShowIssue(true)} data-track="ui.a4070f708e.11">{t('food.inv.newIssue')}</button>
              )}
            </div>
            {issuesError && (
              <div className="fd-inv-alert" role="alert">
                {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={() => loadIssues(issuesAttemptRef.current.offset, issuesAttemptRef.current.filter)} data-track="ui.a4070f708e.19">{t('food.common.retry')}</button>
              </div>
            )}
            {issueFilter && (
              <div className="fd-inv-alert">
                {t('food.inv.filterOpenIssues')}
                <button type="button" className="fd-btn-secondary fd-btn-sm" onClick={() => loadIssues(0, null)} data-track="ui.a4070f708e.59">
                  {t('food.inv.clearFilter')}
                </button>
              </div>
            )}
            <Pager offset={issuesOffset} total={issuesTotal} loaded={issuesLoaded} error={issuesError} loading={issuesLoading} onChange={(next) => loadIssues(next)} />
            <div className="fd-inv-list">
              {issuesLoading && issues.length === 0 && (
                <div className="fd-card-meta">{t('food.common.loading')}</div>
              )}
              {!issuesLoading && issues.length === 0 && !issuesError && (
                <EmptyState
                  icon={AlertTriangle}
                  title={t('food.inv.noIssues')}
                  actions={canUpdate && !issuesError ? (
                    <button type="button" className="fd-btn" onClick={() => setShowIssue(true)} data-track="ui.a4070f708e.12">
                      {t('food.inv.newIssue')}
                    </button>
                  ) : undefined}
                />
              )}
              {issues.map((iss) => (
                <div key={iss.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{iss.supplier_name || t('food.inv.unknownSupplier')}</strong>
                    <span className="fd-card-meta">{iss.issue}</span>
                  </div>
                  <span className={`fd-tag fd-inv-status-${iss.status || 'open'}`}>{t(`food.inv.issueStatus_${iss.status || 'open'}`)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'waste' && (
          <div>
            <div className="fd-inv-bar">
              <span className="fd-card-meta">{t('food.inv.wasteHint')}</span>
            </div>
            <div className="fd-inv-list">
              {activeItems.length === 0 && !itemsError && (
                <EmptyState icon={Package} title={t('food.inv.nothingTracked')} />
              )}
              {activeItems.length > 0 && activeItems.every((item) => availableQty(item) <= 0) && !itemsError && (
                <EmptyState icon={Package} title={t('food.inv.noWasteItems')} />
              )}
              {activeItems.filter((item) => availableQty(item) > 0).map((item) => (
                <div key={item.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{item.name}</strong>
                    <span className="fd-card-meta">
                      {t('food.inv.available')}: {availableQty(item)} {item.unit}
                    </span>
                  </div>
                  {canUpdateItems && (
                    <button
                      className="fd-btn-sm fd-btn-danger"
                      onClick={() => { setAdjustItem({ item, initialType: 'waste' }); }} data-track="ui.a4070f708e.13"
                    >
                      {t('food.inv.logWaste')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'ledger' && (
          <div>
            <div className="fd-inv-bar">
              <span className="fd-card-meta">{t('food.inv.ledgerLatest', { count: 50 })}</span>
            </div>
            {ledgerError && (
              <div className="fd-inv-alert" role="alert">
                {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={loadLedger} data-track="ui.a4070f708e.41">{t('food.common.retry')}</button>
              </div>
            )}
            <div className="fd-inv-list">
              {ledgerLoading && ledger.length === 0 && (
                <div className="fd-card-meta">{t('food.common.loading')}</div>
              )}
              {!ledgerLoading && ledger.length === 0 && !ledgerError && (
                <EmptyState icon={FileText} title={t('food.inv.ledgerEmpty')} />
              )}
              {ledger.map((entry) => (
                <div key={entry.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{entry.item_name}</strong>
                    <span className="fd-tag">{t(`food.inv.adjType_${entry.adjustment_type}`)}</span>
                    {entry.adjusted_by_name && <span className="fd-card-meta">{entry.adjusted_by_name}</span>}
                    {entry.reason && <span className="fd-card-meta">{entry.reason}</span>}
                    <span className="fd-card-meta">{new Date(entry.created_at).toLocaleString()}</span>
                  </div>
                  <div className="fd-inv-item-stock">
                    {num(entry.quantity_delta) > 0 ? '+' : ''}{num(entry.quantity_delta)} {entry.unit}
                    {' → '}{num(entry.quantity_after)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'depth' && (
          <RestaurantInventoryDepth
            key={restaurantId}
            restaurantId={restaurantId}
            canUpdate={canUpdate}
            canManage={canManage}
            onChanged={loadDash}
          />
        )}

        {tab === 'modifiers' && (
          <div>
            <div className="fd-inv-bar">
              <span className="fd-card-meta">{t('food.inv.modifierHint')}</span>
            </div>
            {modifierError && (
              <div className="fd-inv-alert" role="alert">
                {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={loadModifiers} data-track="ui.a4070f708e.42">{t('food.common.retry')}</button>
              </div>
            )}
            {canManageItems && !modifierError && (
              <div className="fd-inv-bar">
                <select
                  aria-label={t('food.inv.modifierOption')}
                  value={modifierForm.modifierId}
                  onChange={(e) => setModifierForm((f) => ({ ...f, modifierId: e.target.value }))}
                >
                  <option value="">{t('food.inv.modifierOption')}</option>
                  {modifierOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.menu_item_name} · {opt.modifier_group_name} · {opt.modifier_name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t('food.inv.inventoryItem')}
                  value={modifierForm.inventoryItemId}
                  onChange={(e) => setModifierForm((f) => ({ ...f, inventoryItemId: e.target.value }))}
                >
                  <option value="">{t('food.inv.inventoryItem')}</option>
                  {activeItems.map((item) => (
                    <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>
                  ))}
                </select>
                <input
                  aria-label={t('food.inv.requiredQuantity')}
                  type="number"
                  step="0.001"
                  min="0"
                  placeholder={t('food.inv.requiredQuantity')}
                  value={modifierForm.requiredQuantity}
                  onChange={(e) => setModifierForm((f) => ({ ...f, requiredQuantity: e.target.value }))}
                />
                <input
                  aria-label={t('food.inv.usageLabel')}
                  placeholder={t('food.inv.usageLabel')}
                  value={modifierForm.usageLabel}
                  onChange={(e) => setModifierForm((f) => ({ ...f, usageLabel: e.target.value }))}
                />
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={modifierSaving || !modifierItemValid || !modifierForm.modifierId || !modifierForm.inventoryItemId || !(Number(modifierForm.requiredQuantity) > 0) || !modifierForm.usageLabel.trim()}
                  onClick={saveModifierMapping} data-track="ui.a4070f708e.24"
                >
                  {modifierSaving ? t('food.common.saving') : t('food.inv.addMapping')}
                </button>
              </div>
            )}
            <div className="fd-inv-list">
              {modifierLoading && modifierMappings.length === 0 && (
                <div className="fd-card-meta">{t('food.common.loading')}</div>
              )}
              {!modifierLoading && modifierMappings.length === 0 && !modifierError && (
                <EmptyState icon={Package} title={t('food.inv.noModifierMappings')} />
              )}
              {modifierMappings.map((mapping) => (
                <div key={mapping.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{mapping.menu_item_name} · {mapping.modifier_group_name} · {mapping.modifier_name}</strong>
                    <span className="fd-card-meta">{mapping.usage_label} · {mapping.required_quantity} {mapping.required_unit || ''}</span>
                  </div>
                  <div className="fd-inv-item-stock">{mapping.inventory_item_name}</div>
                  {canManageItems && !modifierError && (
                    <button
                      type="button"
                      className="fd-btn-sm fd-btn-secondary"
                      disabled={Boolean(busyKey)}
                      onClick={async () => {
                        if (busyKey || !canManageItems || modifierError) return;
                        setBusyKey(`mapping-${mapping.id}`);
                        try {
                          await deleteInventoryModifierMapping(restaurantId, mapping.id);
                          toast.success(t('food.inv.mappingDeleted'));
                          loadModifiers();
                        } catch (err) {
                          toast.error(apiErrorMessage(err, t('food.common.loadError')));
                        } finally {
                          setBusyKey(null);
                        }
                      }} data-track="ui.a4070f708e.25"
                    >
                      {t('food.common.delete')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {adjustItem && canUpdateItems && !dashboardError && (
        <AdjustModal
          item={adjustItem.item}
          initialType={adjustItem.initialType}
          onSave={handleAdjust}
          onClose={() => setAdjustItem(null)}
        />
      )}
      {showAddItem && canManageItems && !dashboardError && (
        <AddItemModal
          restaurantId={restaurantId}
          suppliers={activeSuppliers}
          areas={activeAreas}
          allSuppliers={suppliers}
          allItems={items}
          locations={locations}
          canCreateSupplier={canCreateSupplier}
          suppliersError={suppliersError}
          areasError={areasError}
          suppliersLoaded={suppliersLoaded}
          areasLoaded={areasLoaded}
          currencyCode={dashboard?.restaurant?.currency_code}
          onSaved={() => {
            retryNow();
            loadSuppliers();
          }}
          onClose={() => setShowAddItem(false)}
        />
      )}
      {showRequest && canUpdate && !requestsError && !itemsError && !dashboardError && (
        <RequestModal
          restaurantId={restaurantId}
          items={activeItems}
          suppliers={activeSuppliers}
          suppliersError={suppliersError}
          locations={locations}
          onSaved={() => { loadRequests(0); }}
          onClose={() => setShowRequest(false)}
        />
      )}
      {receiveRequest && canUpdateItems && !requestsError && !dashboardError && (
        <ReceiveModal
          restaurantId={restaurantId}
          request={receiveRequest}
          items={activeItems}
          suppliers={activeSuppliers}
          suppliersError={suppliersError}
          onRetrySuppliers={loadSuppliers}
          locations={locations}
          canManage={canManage}
          currencyCode={dashboard?.restaurant?.currency_code}
          onSaved={() => { loadRequests(); retryNow(); }}
          onClose={() => setReceiveRequest(null)}
        />
      )}
      {editItem && canManageItems && !dashboardError && (
        <EditItemModal
          restaurantId={restaurantId}
          item={editItem}
          onSaved={retryNow}
          onClose={() => setEditItem(null)}
        />
      )}
      {showAddArea && canCreateSupplier && !areasError && !dashboardError && (
        <AreaModal
          restaurantId={restaurantId}
          areas={areas}
          onSaved={loadAreas}
          onClose={() => setShowAddArea(false)}
        />
      )}
      {showAddSupplier && canCreateSupplier && !suppliersError && !dashboardError && (
        <SupplierModal
          restaurantId={restaurantId}
          suppliers={suppliers}
          onSaved={loadSuppliers}
          onClose={() => setShowAddSupplier(false)}
        />
      )}
      {showIssue && canUpdate && !issuesError && !dashboardError && (
        <IssueModal
          restaurantId={restaurantId}
          onSaved={() => { loadIssues(0); }}
          onClose={() => setShowIssue(false)}
        />
      )}
      <PoweredByOxSteed />
      </div>
    </PageShell>
  );
}

export default function RestaurantInventoryPage() {
  const { restaurantId } = useParams();
  const {user}=useAuth();
  return <RestaurantInventoryPageInner key={JSON.stringify([user?.id,currentAuthEpoch(),restaurantId])} />;
}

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
  updateInventoryPurchaseRequest,
  writeOffInventoryLot,
} from '../../api/restaurants';
import { useDisplayPoller } from '../../hooks/useDisplayPoller';
import { FoodBrand, apiErrorMessage } from './foodShared';
import PageShell from '../../components/PageShell';
import '../../styles/FoodPages.css';

const TABS = ['items', 'requests', 'issues', 'waste', 'ledger', 'modifiers'];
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

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function isLow(item) {
  if (item.is_low === true) return true;
  if (num(item.reorder_point) > 0) return num(item.available_quantity ?? item.usable_quantity) <= num(item.reorder_point);
  return false;
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fd-modal-overlay" role="presentation" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
      <div className="fd-modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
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
  const [clientOperationId] = useState(operationId);

  const handle = async () => {
    if (qty === '') return;
    setSaving(true);
    const payload = type === 'count'
      ? { type, quantity: parseFloat(qty), note, clientOperationId }
      : { type, delta: parseFloat(qty), note, clientOperationId };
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
        <select aria-label={t('food.inv.adjustType')} value={type} onChange={(e) => setType(e.target.value)}>
          {ADJ_TYPES.map((at) => (
            <option key={at} value={at}>{t(`food.inv.adjType_${at}`)}</option>
          ))}
        </select>
      </Field>
      <Field label={`${t('food.inv.quantity')} (${item.unit || 'units'})`}>
        <input aria-label={t('food.inv.quantity')} type="number" step="0.001" min={type === 'correction' ? undefined : '0'} value={qty} onChange={(e) => setQty(e.target.value)} placeholder="0" />
        {type === 'correction' && <span className="fd-card-meta">{t('food.inv.correctionHint')}</span>}
      </Field>
      {(type === 'receive' || type === 'correction' || type === 'count') && (
        <>
          <Field label={`${t('food.inv.lotNumber')} (${t('food.inv.optional')})`}>
            <input aria-label={t('food.inv.lotNumber')} value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} />
          </Field>
          <Field label={`${t('food.inv.expiryDate')} (${t('food.inv.optional')})`}>
            <input aria-label={t('food.inv.expiryDate')} type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
            <span className="fd-card-meta">{t('food.inv.expiryEndOfDay')}</span>
          </Field>
        </>
      )}
      <Field label={t('food.inv.note')}>
        <input aria-label={t('food.inv.note')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('food.inv.notePlaceholder')} />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.1">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || qty === ''} data-track="ui.a4070f708e.2">
          {saving ? t('food.common.saving') : t('food.inv.adjust')}
        </button>
      </div>
    </Modal>
  );
}

function AddItemModal({ restaurantId, suppliers, areas, locations, canCreateSupplier, currencyCode, onSaved, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    name: '', unit: 'ea', category: 'general', quantity: '', reorderPoint: '',
    criticalLevel: '', parLevel: '', unitCost: '', currency: currencyCode || '',
    supplierId: '', newSupplierName: '', storageAreaId: '', lotNumber: '', expiresAt: '',
    locationId: locations?.[0] ? String(locations[0].id) : '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const handle = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      let supplierId = form.supplierId ? Number(form.supplierId) : undefined;
      let supplierName;
      if (!supplierId && form.newSupplierName.trim()) {
        const supplier = await createInventorySupplier(restaurantId, { name: form.newSupplierName.trim() });
        supplierId = supplier?.id ? Number(supplier.id) : undefined;
        supplierName = form.newSupplierName.trim();
      }
      await createInventoryItem(restaurantId, {
        name: form.name.trim(),
        unit: form.unit || 'ea',
        category: form.category,
        quantity: form.quantity === '' ? 0 : Number(form.quantity),
        reorderPoint: form.reorderPoint === '' ? 0 : Number(form.reorderPoint),
        criticalLevel: form.criticalLevel === '' ? 0 : Number(form.criticalLevel),
        parLevel: form.parLevel === '' ? 0 : Number(form.parLevel),
        unitCost: form.unitCost === '' ? 0 : Number(form.unitCost),
        unitCostCurrencyCode: form.currency.trim().toUpperCase() || undefined,
        supplierId,
        supplierName,
        storageAreaId: form.storageAreaId ? Number(form.storageAreaId) : undefined,
        locationId: form.locationId ? Number(form.locationId) : undefined,
        lotNumber: form.lotNumber || undefined,
        expiresAt: form.expiresAt || undefined,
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
    <Modal title={t('food.inv.addItem')} onClose={onClose}>
      <Field label={t('food.inv.itemName')}>
        <input aria-label={t('food.inv.itemName')} value={form.name} onChange={(e) => set('name', e.target.value)} />
      </Field>
      <Field label={t('food.inv.unit')}>
        <input aria-label={t('food.inv.unit')} value={form.unit} onChange={(e) => set('unit', e.target.value)} />
      </Field>
      <Field label={t('food.inv.category')}>
        <select aria-label={t('food.inv.category')} value={form.category} onChange={(e) => set('category', e.target.value)}>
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
        <input aria-label={t('food.inv.unitCost')} type="number" step="0.01" min="0" value={form.unitCost} onChange={(e) => set('unitCost', e.target.value)} />
      </Field>
      <Field label={t('food.inv.currency')}>
        <input aria-label={t('food.inv.currency')} value={form.currency} maxLength={3} onChange={(e) => set('currency', e.target.value)} />
      </Field>
      <Field label={t('food.inv.supplier')}>
        <select aria-label={t('food.inv.supplier')} value={form.supplierId} onChange={(e) => set('supplierId', e.target.value)}>
          <option value="">{t('food.inv.noSupplier')}</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </Field>
      {!form.supplierId && canCreateSupplier && (
        <Field label={t('food.inv.newSupplierName')}>
          <input aria-label={t('food.inv.newSupplierName')} value={form.newSupplierName} onChange={(e) => set('newSupplierName', e.target.value)} />
        </Field>
      )}
      {locations?.length > 1 && (
        <Field label={t('food.inv.store')}>
          <select aria-label={t('food.inv.store')} value={form.locationId} onChange={(e) => set('locationId', e.target.value)}>
            {locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
          </select>
        </Field>
      )}
      {areas.length > 0 && (
        <Field label={t('food.inv.storageArea')}>
          <select aria-label={t('food.inv.storageArea')} value={form.storageAreaId} onChange={(e) => set('storageAreaId', e.target.value)}>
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
        <button className="fd-btn" onClick={handle} disabled={saving || !form.name.trim()} data-track="ui.a4070f708e.27">
          {saving ? t('food.common.saving') : t('food.inv.addItem')}
        </button>
      </div>
    </Modal>
  );
}

function ReceiveModal({ restaurantId, request, items, currencyCode, onSaved, onClose }) {
  const { t } = useTranslation();
  const remaining = Math.max(0, num(request.requested_quantity) - num(request.received_quantity));
  const matched = items.find((i) => Number(i.id) === Number(request.inventory_item_id))
    || items.find((i) => i.name?.trim().toLowerCase() === request.item_name?.trim().toLowerCase());
  const [form, setForm] = useState({
    itemId: matched ? String(matched.id) : '',
    receivedQuantity: String(remaining || ''),
    acceptedQuantity: String(remaining || ''),
    lotNumber: '', expiresAt: '', invoiceNumber: '', invoiceTotal: '',
    invoiceCurrency: currencyCode || '',
  });
  const [saving, setSaving] = useState(false);
  const [clientOperationId] = useState(operationId);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const handle = async () => {
    if (!form.itemId || form.acceptedQuantity === '') return;
    setSaving(true);
    try {
      const result = await createInventoryReceipt(restaurantId, {
        supplierName: request.supplier_name || t('food.inv.unknownSupplier'),
        supplierId: request.supplier_id ? Number(request.supplier_id) : undefined,
        purchaseRequestId: Number(request.id),
        invoiceNumber: form.invoiceNumber || undefined,
        invoiceTotalCents: form.invoiceTotal === '' ? undefined : Math.round(Number(form.invoiceTotal) * 100),
        invoiceCurrencyCode: form.invoiceCurrency.trim().toUpperCase() || undefined,
        clientOperationId,
        lines: [{
          itemId: Number(form.itemId),
          expectedQuantity: remaining,
          receivedQuantity: Number(form.receivedQuantity || form.acceptedQuantity),
          acceptedQuantity: Number(form.acceptedQuantity),
          lotNumber: form.lotNumber || undefined,
          expiresAt: form.expiresAt || undefined,
        }],
      });
      toast.success(result?.receipt?.status === 'partial' ? t('food.inv.partialReceipt') : t('food.inv.receiptSaved'));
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
      </p>
      <Field label={t('food.inv.inventoryItem')}>
        <select aria-label={t('food.inv.inventoryItem')} value={form.itemId} disabled={Boolean(request.inventory_item_id)} onChange={(e) => set('itemId', e.target.value)}>
          <option value="">{t('food.inv.pickItem')}</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
        </select>
      </Field>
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
        <input aria-label={t('food.inv.invoiceTotal')} type="number" step="0.01" min="0" value={form.invoiceTotal} onChange={(e) => set('invoiceTotal', e.target.value)} />
      </Field>
      <Field label={t('food.inv.currency')}>
        <input aria-label={t('food.inv.currency')} value={form.invoiceCurrency} maxLength={3} onChange={(e) => set('invoiceCurrency', e.target.value)} />
      </Field>
      <div className="fd-pos-modal-actions">
        <button className="fd-btn-secondary" onClick={onClose} data-track="ui.a4070f708e.28">{t('food.common.cancel')}</button>
        <button className="fd-btn" onClick={handle} disabled={saving || !form.itemId} data-track="ui.a4070f708e.29">
          {saving ? t('food.common.saving') : t('food.inv.receive')}
        </button>
      </div>
    </Modal>
  );
}

function RequestModal({ restaurantId, items, suppliers, locations, onSaved, onClose }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    itemId: '', itemName: '', supplierId: '', supplierName: '', requestedQuantity: '',
    unit: '', note: '', locationId: locations?.[0] ? String(locations[0].id) : '',
  });
  const [saving, setSaving] = useState(false);
  const [clientOperationId] = useState(operationId);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const pickItem = (id) => {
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
    if (!form.itemName) return;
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
        clientOperationId,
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
        <select aria-label={t('food.inv.supplier')} value={form.supplierId} onChange={(e) => set('supplierId', e.target.value)}>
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
      {locations?.length > 1 && (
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
        <button className="fd-btn" onClick={handle} disabled={saving || !form.itemName} data-track="ui.a4070f708e.4">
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
  const [clientOperationId] = useState(operationId);
  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

  const handle = async () => {
    if (!form.issue) return;
    setSaving(true);
    try {
      await createInventorySupplierIssue(restaurantId, {
        supplierName: form.supplierName,
        issue: form.issue,
        clientOperationId,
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
        <button className="fd-btn" onClick={handle} disabled={saving || !form.issue} data-track="ui.a4070f708e.6">
          {saving ? t('food.common.saving') : t('food.inv.submit')}
        </button>
      </div>
    </Modal>
  );
}

function Pager({ offset, total, onChange }) {
  const { t } = useTranslation();
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(total, offset + PAGE_SIZE);
  return (
    <div className="fd-inv-bar">
      <span className="fd-card-meta">{t('food.inv.showing', { from, to, total })}</span>
      <button type="button" className="fd-btn-secondary fd-btn-sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - PAGE_SIZE))} data-track="ui.a4070f708e.14">{t('food.inv.previous')}</button>
      <button type="button" className="fd-btn-secondary fd-btn-sm" disabled={offset + PAGE_SIZE >= total} onClick={() => onChange(offset + PAGE_SIZE)} data-track="ui.a4070f708e.15">{t('food.inv.next')}</button>
    </div>
  );
}

export default function RestaurantInventoryPage() {
  const { restaurantId } = useParams();
  const { t } = useTranslation();

  const [restaurant, setRestaurant] = useState(null);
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
  const [dashError, setDashError] = useState(false);
  const [tab, setTab] = useState('items');
  const [stockFilter, setStockFilter] = useState(null);

  const [adjustItem, setAdjustItem] = useState(null);
  const [showAddItem, setShowAddItem] = useState(false);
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

  // Permissions are opt-in facts from the server: until the dashboard
  // proves them, every write control stays hidden.
  const permissions = dashboard?.permissions || { can_view: false, can_update: false, can_manage: false };
  const canUpdate = permissions.can_update === true;
  const canManage = permissions.can_manage === true;
  const currentUserId = dashboard?.user?.id || null;
  const locations = dashboard?.locations || [];
  const canCreateSupplier = canManage && dashboard?.location_scope !== 'assigned';
  const restaurantName = dashboard?.restaurant?.name
    || restaurant?.display_name || restaurant?.name || '';

  useEffect(() => {
    document.title = restaurantName
      ? `${restaurantName}: ${t('food.inv.title')}`
      : t('food.inv.title');
  }, [restaurantName, t]);

  const loadDash = useCallback(async () => {
    try {
      const [dashResult, listResult] = await Promise.allSettled([
        getInventoryDashboard(restaurantId),
        listInventoryItems(restaurantId),
      ]);
      if (dashResult.status === 'fulfilled') setDashboard(dashResult.value);
      if (listResult.status === 'fulfilled') setItems(listResult.value);
      const failed = dashResult.status === 'rejected' || listResult.status === 'rejected';
      setDashError(failed);
      if (failed) {
        throw (dashResult.status === 'rejected' ? dashResult.reason : listResult.reason);
      }
    } finally {
      if (!settledRef.current) {
        settledRef.current = true;
        setLoading(false);
      }
    }
  }, [restaurantId]);

  const { offline: pollOffline, retryNow } = useDisplayPoller(loadDash, { intervalMs: 10000 });

  const loadRequests = useCallback(async (offset = requestsOffset) => {
    try {
      const page = await listInventoryPurchaseRequestPage(restaurantId, { limit: PAGE_SIZE, offset });
      setRequests(page?.requests || []);
      setRequestsTotal(page?.total ?? (page?.requests || []).length);
      setRequestsError(false);
    } catch {
      setRequestsError(true);
    } finally {
      setRequestsLoading(false);
    }
  }, [restaurantId, requestsOffset]);

  const loadIssues = useCallback(async (offset = issuesOffset) => {
    try {
      const page = await listInventorySupplierIssuePage(restaurantId, { limit: PAGE_SIZE, offset });
      setIssues(page?.issues || []);
      setIssuesTotal(page?.total ?? (page?.issues || []).length);
      setIssuesError(false);
    } catch {
      setIssuesError(true);
    } finally {
      setIssuesLoading(false);
    }
  }, [restaurantId, issuesOffset]);

  const loadLedger = useCallback(async () => {
    setLedgerLoading(true);
    try {
      setLedger(await listInventoryAdjustments(restaurantId, { limit: 50 }));
      setLedgerError(false);
    } catch {
      setLedgerError(true);
    } finally {
      setLedgerLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    Promise.allSettled([
      getFoodRestaurant(restaurantId),
      listInventorySuppliers(restaurantId),
      listInventoryAreas(restaurantId),
    ]).then(([restaurantResult, suppliersResult, areasResult]) => {
      if (restaurantResult.status === 'fulfilled') {
        const r = restaurantResult.value;
        setRestaurant(r?.restaurant || r);
      }
      if (suppliersResult.status === 'fulfilled') setSuppliers(suppliersResult.value);
      if (areasResult.status === 'fulfilled') setAreas(areasResult.value);
    });
  }, [restaurantId]);

  useEffect(() => { loadRequests(); }, [loadRequests]);
  useEffect(() => { loadIssues(); }, [loadIssues]);
  useEffect(() => { if (tab === 'ledger') loadLedger(); }, [tab, loadLedger]);

  const loadModifiers = useCallback(async () => {
    setModifierLoading(true);
    try {
      const [mappingsResult, optionsResult] = await Promise.allSettled([
        listInventoryModifierMappings(restaurantId),
        listInventoryModifierOptions(restaurantId),
      ]);
      if (mappingsResult.status === 'fulfilled') setModifierMappings(mappingsResult.value);
      if (optionsResult.status === 'fulfilled') setModifierOptions(optionsResult.value);
      setModifierError(
        mappingsResult.status === 'rejected' || optionsResult.status === 'rejected'
      );
    } finally {
      setModifierLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => { if (tab === 'modifiers') loadModifiers(); }, [tab, loadModifiers]);

  const handleAutoReorder = async () => {
    setAutoReordering(true);
    try {
      const result = await draftAutoReorders(restaurantId);
      toast.success(t('food.inv.autoReorderDone', { drafted: result.drafted_count ?? 0, skipped: result.skipped_count ?? 0 }));
      setRequestsOffset(0);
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
    setLotsLoading(true);
    try {
      const data = await listInventoryItemLots(restaurantId, item.id);
      setLotsFor({ itemId: item.id, item: data?.item || item, lots: data?.lots || [], untracked: data?.untracked_quantity });
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.common.loadError')));
    } finally {
      setLotsLoading(false);
    }
  };

  const refreshLots = async (item) => {
    const data = await listInventoryItemLots(restaurantId, item.id);
    setLotsFor({ itemId: item.id, item: data?.item || item, lots: data?.lots || [], untracked: data?.untracked_quantity });
  };

  const handleLotAction = async (item, lot, action) => {
    const key = `lot-${lot.id}-${action}`;
    if (busyKey) return;
    if (action === 'writeOff' && !window.confirm(t('food.inv.writeOffConfirm'))) return;
    setBusyKey(key);
    try {
      if (action === 'quarantine') {
        await quarantineInventoryLot(restaurantId, item.id, lot.id, {});
      } else if (action === 'release') {
        await releaseQuarantineInventoryLot(restaurantId, item.id, lot.id, {});
      } else {
        // One stable operation id per lot write-off attempt, so a retry
        // after a lost response replays instead of double-posting.
        if (!lotOperationIdsRef.current.has(key)) {
          lotOperationIdsRef.current.set(key, operationId());
        }
        await writeOffInventoryLot(restaurantId, item.id, lot.id, {
          clientOperationId: lotOperationIdsRef.current.get(key),
        });
        lotOperationIdsRef.current.delete(key);
      }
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

  const saveModifierMapping = async () => {
    if (!modifierForm.modifierId || !modifierForm.inventoryItemId || !modifierForm.requiredQuantity || !modifierForm.usageLabel.trim()) return;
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

  const filteredItems = items.filter((i) => {
    if (search && !i.name?.toLowerCase().includes(search.toLowerCase())) return false;
    if (stockFilter === 'low') return isLow(i);
    if (stockFilter === 'expiring') return num(i.expiring_soon_quantity) > 0 || num(i.expired_quantity) > 0;
    return true;
  });

  const lowItems = items.filter(isLow);
  const risk = dashboard?.risk || {};
  const setupChecks = [
    { key: 'setupAddItem', done: items.length > 0 },
    { key: 'setupSupplier', done: suppliers.length > 0 },
    { key: 'setupArea', done: areas.length > 0 },
    { key: 'setupPar', done: items.some((i) => num(i.par_level) > 0 && num(i.reorder_point) > 0) },
  ];
  const setupIncomplete = setupChecks.some((c) => !c.done);

  if (loading) {
    return (
      <PageShell>
        <div className="fd-page fd-empty">{t('food.common.loading')}</div>
      </PageShell>
    );
  }

  const kpis = [
    {
      key: 'items', value: risk.total_items ?? items.length, label: t('food.inv.kpi_items'),
      onClick: () => { setTab('items'); setStockFilter(null); },
    },
    {
      key: 'low', value: risk.low_stock ?? lowItems.length, label: t('food.inv.kpi_low'),
      warn: (risk.low_stock ?? lowItems.length) > 0,
      onClick: () => { setTab('items'); setStockFilter('low'); },
    },
    {
      key: 'expiring', value: risk.expiring_soon_items ?? items.filter((i) => num(i.expiring_soon_quantity) > 0).length,
      label: t('food.inv.kpi_expiring'),
      warn: (risk.expiring_soon_items ?? 0) > 0 || (risk.expired_items ?? 0) > 0,
      onClick: () => { setTab('items'); setStockFilter('expiring'); },
    },
    {
      key: 'pending', value: risk.pending_approvals ?? requests.filter((r) => r.status === 'pending').length,
      label: t('food.inv.kpi_pending_approvals'),
      onClick: () => setTab('requests'),
    },
    {
      key: 'issues', value: risk.supplier_issues ?? issues.filter((i) => i.status === 'open').length,
      label: t('food.inv.kpi_issues'),
      onClick: () => setTab('issues'),
    },
  ];

  return (
    <PageShell>
      <div className="fd-page">
        <div className="fd-hero" style={{ marginBottom: '1.5rem' }}>
          <FoodBrand />
          <h1 className="fd-hero-title">
            {restaurantName ? `${restaurantName}: ` : ''}{t('food.inv.title')}
          </h1>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <Link className="fd-btn-secondary fd-btn-sm" to="/restaurants/merchant">{t('food.common.back')}</Link>
          </div>
        </div>

        {pollOffline && (
          <div className="fd-inv-alert" role="alert">
            {t('food.inv.pollError')} <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.a4070f708e.16">{t('food.common.retry')}</button>
          </div>
        )}
        {dashError && items.length === 0 && (
          <div className="fd-inv-alert" role="alert">
            {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={retryNow} data-track="ui.a4070f708e.17">{t('food.common.retry')}</button>
          </div>
        )}
        {!canUpdate && (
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

        {setupIncomplete && !dashError && (
          <div className="fd-inv-setup">
            <strong>{t('food.inv.setupTitle')}</strong>
            <span className="fd-card-meta">{t('food.inv.setupHint')}</span>
            <ul>
              {setupChecks.map((check) => (
                <li key={check.key} className={check.done ? 'fd-inv-setup-done' : ''}>
                  {check.done ? '✓ ' : '○ '}{t(`food.inv.${check.key}`)}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="fd-inv-tabs">
          {TABS.map((tb) => (
            <button key={tb} className={`fd-inv-tab${tab === tb ? ' fd-active' : ''}`} onClick={() => setTab(tb)} data-track="ui.a4070f708e.7">
              {t(`food.inv.tab_${tb}`)}
            </button>
          ))}
        </div>

        {tab === 'items' && (
          <div>
            <div className="fd-inv-bar">
              <input aria-label={t('food.inv.searchItems')} className="fd-searchbar" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('food.inv.searchItems')} />
              {canManage && (
                <button type="button" className="fd-btn fd-btn-sm" onClick={() => setShowAddItem(true)} data-track="ui.a4070f708e.31">
                  {t('food.inv.addItem')}
                </button>
              )}
              <button
                type="button"
                className="fd-btn-secondary fd-btn-sm"
                disabled={autoReordering || !canUpdate || items.length === 0 || lowItems.length === 0}
                title={items.length === 0 || lowItems.length === 0 ? t('food.inv.draftReordersNoLow') : undefined}
                onClick={handleAutoReorder}
                data-track="ui.a4070f708e.20"
              >
                {autoReordering ? t('food.common.saving') : t('food.inv.autoReorder')}
              </button>
              {(items.length === 0 || lowItems.length === 0) && (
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
            {lowItems.length > 0 && (
              <div className="fd-inv-alert">
                ⚠ {t('food.inv.lowAlert', { n: lowItems.length })}
              </div>
            )}
            <div className="fd-inv-list">
              {items.length === 0 && !dashError && (
                <EmptyState
                  icon={Package}
                  title={t('food.inv.nothingTracked')}
                  actions={canManage ? (
                    <button type="button" className="fd-btn" onClick={() => setShowAddItem(true)} data-track="ui.a4070f708e.33">
                      {t('food.inv.addItem')}
                    </button>
                  ) : undefined}
                />
              )}
              {items.length > 0 && filteredItems.length === 0 && !dashError && (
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
                      {canUpdate && (
                        <button className="fd-btn-sm fd-btn-secondary" onClick={() => setAdjustItem({ item, initialType: 'receive' })} data-track="ui.a4070f708e.8">
                          {t('food.inv.adjust')}
                        </button>
                      )}
                      {canManage && (
                        <button className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleDeleteItem(item)} data-track="ui.a4070f708e.34">
                          {t('food.common.delete')}
                        </button>
                      )}
                    </div>
                    {lotsFor?.itemId === item.id && (
                      <div className="fd-inv-lots" data-testid={`inventory-lots-${item.id}`}>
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
                                {canUpdate && lot.status === 'active' && num(lot.quantity) > 0 && (
                                  <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleLotAction(item, lot, 'quarantine')} data-track="ui.a4070f708e.35">
                                    {t('food.inv.quarantine')}
                                  </button>
                                )}
                                {canUpdate && lot.status === 'quarantined' && num(lot.quantity) > 0 && !lot.is_expired && (
                                  <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleLotAction(item, lot, 'release')} data-track="ui.a4070f708e.43">
                                    {t('food.inv.releaseQuarantine')}
                                  </button>
                                )}
                                {canManage && lot.status !== 'written_off' && num(lot.quantity) > 0 && (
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
              {canUpdate && (
                <button className="fd-btn" onClick={() => setShowRequest(true)} data-track="ui.a4070f708e.9">{t('food.inv.newRequest')}</button>
              )}
            </div>
            {requestsError && (
              <div className="fd-inv-alert" role="alert">
                {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={() => loadRequests()} data-track="ui.a4070f708e.18">{t('food.common.retry')}</button>
              </div>
            )}
            <Pager offset={requestsOffset} total={requestsTotal} onChange={(next) => { setRequestsOffset(next); loadRequests(next); }} />
            <div className="fd-inv-list">
              {requestsLoading && requests.length === 0 && (
                <div className="fd-card-meta">{t('food.common.loading')}</div>
              )}
              {!requestsLoading && requests.length === 0 && !requestsError && (
                <EmptyState
                  icon={FileText}
                  title={t('food.inv.noRequests')}
                  actions={canUpdate ? (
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
                  {canManage && r.status === 'pending' && (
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
                  {canManage && r.status === 'approved' && String(r.requested_by) !== String(currentUserId) && (
                    <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'ordered')} data-track="ui.a4070f708e.23">
                      {t('food.inv.markOrdered')}
                    </button>
                  )}
                  {canUpdate && ['approved', 'ordered', 'partially_received'].includes(r.status) && (
                    <button type="button" className="fd-btn-sm fd-btn" onClick={() => setReceiveRequest(r)} data-track="ui.a4070f708e.38">
                      {t('food.inv.receive')}
                    </button>
                  )}
                  {canManage && r.status === 'partially_received' && String(r.requested_by) !== String(currentUserId) && (
                    <button type="button" className="fd-btn-sm fd-btn-secondary" disabled={Boolean(busyKey)} onClick={() => handleRequestStatus(r, 'received')} data-track="ui.a4070f708e.39">
                      {t('food.inv.closeShort')}
                    </button>
                  )}
                  {canManage && (['pending', 'approved', 'ordered'].includes(r.status)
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
              {canUpdate && (
                <button className="fd-btn" onClick={() => setShowIssue(true)} data-track="ui.a4070f708e.11">{t('food.inv.newIssue')}</button>
              )}
            </div>
            {issuesError && (
              <div className="fd-inv-alert" role="alert">
                {t('food.common.loadError')} <button type="button" className="fd-btn fd-btn-sm" onClick={() => loadIssues()} data-track="ui.a4070f708e.19">{t('food.common.retry')}</button>
              </div>
            )}
            <Pager offset={issuesOffset} total={issuesTotal} onChange={(next) => { setIssuesOffset(next); loadIssues(next); }} />
            <div className="fd-inv-list">
              {issuesLoading && issues.length === 0 && (
                <div className="fd-card-meta">{t('food.common.loading')}</div>
              )}
              {!issuesLoading && issues.length === 0 && !issuesError && (
                <EmptyState
                  icon={AlertTriangle}
                  title={t('food.inv.noIssues')}
                  actions={canUpdate ? (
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
              {items.length === 0 && !dashError && (
                <EmptyState icon={Package} title={t('food.inv.nothingTracked')} />
              )}
              {items.map((item) => (
                <div key={item.id} className="fd-inv-item">
                  <div className="fd-inv-item-main">
                    <strong>{item.name}</strong>
                    <span className="fd-card-meta">
                      {t('food.inv.usable')}: {num(item.usable_quantity ?? item.available_quantity)} {item.unit}
                    </span>
                  </div>
                  {canUpdate && (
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
            {canManage && (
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
                  {items.map((item) => (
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
                  disabled={modifierSaving || !modifierForm.modifierId || !modifierForm.inventoryItemId || !modifierForm.requiredQuantity || !modifierForm.usageLabel.trim()}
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
                  {canManage && (
                    <button
                      type="button"
                      className="fd-btn-sm fd-btn-secondary"
                      disabled={Boolean(busyKey)}
                      onClick={async () => {
                        if (busyKey) return;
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

      {adjustItem && (
        <AdjustModal
          item={adjustItem.item}
          initialType={adjustItem.initialType}
          onSave={handleAdjust}
          onClose={() => setAdjustItem(null)}
        />
      )}
      {showAddItem && (
        <AddItemModal
          restaurantId={restaurantId}
          suppliers={suppliers}
          areas={areas}
          locations={locations}
          canCreateSupplier={canCreateSupplier}
          currencyCode={dashboard?.restaurant?.currency_code}
          onSaved={() => {
            retryNow();
            listInventorySuppliers(restaurantId).then(setSuppliers).catch(() => {});
          }}
          onClose={() => setShowAddItem(false)}
        />
      )}
      {showRequest && (
        <RequestModal
          restaurantId={restaurantId}
          items={items}
          suppliers={suppliers}
          locations={locations}
          onSaved={() => { setRequestsOffset(0); loadRequests(0); }}
          onClose={() => setShowRequest(false)}
        />
      )}
      {receiveRequest && (
        <ReceiveModal
          restaurantId={restaurantId}
          request={receiveRequest}
          items={items}
          currencyCode={dashboard?.restaurant?.currency_code}
          onSaved={() => { loadRequests(); retryNow(); }}
          onClose={() => setReceiveRequest(null)}
        />
      )}
      {showIssue && (
        <IssueModal
          restaurantId={restaurantId}
          onSaved={() => { setIssuesOffset(0); loadIssues(0); }}
          onClose={() => setShowIssue(false)}
        />
      )}
    </PageShell>
  );
}

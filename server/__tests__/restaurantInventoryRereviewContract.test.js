'use strict';

// Re-review client contract regressions: operator honesty on the inventory
// page (dashboard failure, KPI fallbacks, permission-unknown, modal
// operation-id reset, zero guards, legal receive picker, waste hiding,
// approved reject, setup actions, scope/role line, currency exponent).
// Source assertions because the page has no component test harness; each
// pins a behavior the re-review found broken.

const fs = require('fs');
const path = require('path');

const page = fs.readFileSync(
  path.join(__dirname, '../../client/src/pages/food/RestaurantInventoryPage.jsx'),
  'utf8'
);
const orderDetails = fs.readFileSync(
  path.join(__dirname, '../../client/src/pages/OrderDetailsPage.jsx'), 'utf8');
const merchant = fs.readFileSync(
  path.join(__dirname, '../../client/src/pages/food/FoodMerchantPage.jsx'), 'utf8');
const foodApi = fs.readFileSync(
  path.join(__dirname, '../../client/src/api/food.js'), 'utf8');
const foodController = fs.readFileSync(
  path.join(__dirname, '../controllers/foodController.js'), 'utf8');
const foodShared = fs.readFileSync(
  path.join(__dirname, '../../client/src/pages/food/foodShared.jsx'),
  'utf8'
);

describe('inventory re-review client contract', () => {
  test('dashboard failure banner shows regardless of items, KPIs never fall back', () => {
    expect(page).toContain('{dashboardError && (');
    expect(page).toContain('{itemsError && (');
    expect(page).toContain("t('food.inv.itemsError')");
    expect(page).toContain('const riskKnown = Boolean(dashboard) && !dashboardError;');
    expect(page).not.toContain('dashError');
    expect(page).not.toContain('dashError && items.length === 0');
    expect(page).not.toContain('risk.total_items ?? items.length');
    expect(page).not.toContain("requests.filter((r) => r.status === 'pending').length");
    expect(page).toContain("const kpiValue = (value) => (riskKnown && value != null ? value : '—')");
    expect(page).toContain("t('food.inv.permissionUnknown')");
    expect(page).toContain("t('food.inv.scopeLine'");
  });

  test('modal operation ids reset when payload is edited after an attempt', () => {
    expect(page).toContain('function useOperationId()');
    expect(page).toContain('operation.payloadEdited()');
    expect(page).toContain('itemOperation.payloadEdited()');
    expect(page).toContain('supplierClientOperationId: supplierOperation.id');
    expect(page).toContain('openingStockClientOperationId: openingOperation.id');
  });

  test('zero guards on request, receive, adjust, and modifier quantities', () => {
    expect(page).toContain('Number(form.requestedQuantity) > 0');
    expect(page).toContain('received > 0');
    expect(page).toContain('accepted <= received');
    expect(page).toContain("type === 'correction' ? qtyNumber !== 0");
    expect(page).toContain('Number(modifierForm.requiredQuantity) > 0');
  });

  test('receive picker offers legal items only and substitute approval UI', () => {
    expect(page).toContain('const legalItems = items.filter');
    expect(page).toContain('legalItems.map');
    expect(page).toContain('substituteSupplierApproved');
    expect(page).toContain("t('food.inv.substituteReason')");
    expect(page).toContain('parseMoneyInput(form.invoiceTotal, effectiveInvoiceCurrency)');
    expect(page).not.toContain('?? 0)');
    expect(page).not.toContain('Number(form.invoiceTotal) * 100');
  });

  test('setup actions, area create, edit levels, approved reject, waste hiding', () => {
    expect(page).toContain('function AreaModal');
    expect(page).toContain('function EditItemModal');
    expect(page).toContain('function SupplierModal');
    expect(page).toContain("t('food.inv.setupAction')");
    expect(page).toContain("r.status === 'approved'");
    expect(page).toContain("handleRequestStatus(r, 'rejected')");
    expect(page).toContain('activeItems.filter((item) => availableQty(item) > 0)');
    expect(page).toContain("t('food.inv.suppliersError')");
    expect(page).toContain("t('food.inv.areasError')");
  });

  test('MED7-10 honesty: pager loaded gate, reactivate, supplier-error lock, strict store, money validity', () => {
    expect(page).toContain('if (!loaded) return null;');
    expect(page).toContain('loaded={requestsLoaded}');
    expect(page).toContain('loaded={issuesLoaded}');
    expect(page).toContain("status: 'active', isActive: true");
    expect(page).toContain('reactivate: Boolean(inactiveArea), clientOperationId: operation.id');
    expect(page).toContain('suppliersError={suppliersError}');
    expect(page).toContain('disabled={Boolean(suppliersError)}');
    expect(page).toContain('const effectiveStore = request.location_id');
    expect(page).toContain('Number(i.location_id) === Number(effectiveStore)');
    expect(page).toContain('!moneyValid');
    expect(page).toContain("t('food.inv.invalidAmount')");
    expect(page).toContain("t('food.inv.invalidCurrency')");
    expect(foodShared).toContain('export function parseMoneyInput');
    expect(foodShared).toContain('export function isValidCurrencyCode');
  });

  test('receive exempt from available cap; edit numerics normalized; restore signals surfaced', () => {
    expect(page).toContain("type === 'receive' || qtyNumber <= availableQty(item)");
    expect(page).toContain('function normalizeNumericInput');
    expect(page).toContain('unitCost: normalizeNumericInput(item.unit_cost)');
    expect(page).toContain('const supplierKnown = !suppliersError');
    expect(page).toContain('const safeOffset =');
    expect(page).toContain('permissions.can_update === true && !dashboardError');
    // MED5 end to end: status unwrap merges the sibling, merchant toasts
    // on cancel and refund, customer cancel restores server-side with no
    // dead customer alert, tracked merge removed.
    expect(foodApi).toContain('inventoryRestore: r.data.inventoryRestore || null');
    expect(foodApi).not.toContain('track/${trackingToken}`).then((r) => (r.data?.order ? { ...r.data.order, inventoryRestore');
    expect(merchant).toContain('const notifyRestoreSignals');
    // Cancel, online-card refund, and POS refund (D-2701 restock) each
    // surface restore signals exactly once.
    expect(merchant.match(/notifyRestoreSignals\(/g)).toHaveLength(3);
    expect(orderDetails).not.toContain('inventoryRestore');
    expect(foodController).toContain('await restoreInventoryForOrder(client, {\n        restaurantId: order.restaurant_id,');
  });

  test('pager sequence, stale gating, switch reset, reactivation, currency escape', () => {
    expect(page).toContain('const seq = ++requestsSeqRef.current;');
    expect(page).toContain('const seq = ++issuesSeqRef.current;');
    expect(page).toContain('setRequestsLoading(true);');
    expect(page).toContain('onChange={(next) => loadRequests(next)}');
    expect(page).not.toContain('setRequestsOffset(next); loadRequests(next)');
    expect(page).toContain("loadRequests(0, 'pending')");
    expect(page).toContain("loadIssues(0, 'open')");
    expect(page).toContain('const canUpdateItems = canUpdate && !itemsError;');
    expect(page).toContain('showAddItem && canManageItems && !dashboardError');
    // The remount key now also includes the actor and auth epoch, preventing stale cross-account state.
    expect(page).toContain('<RestaurantInventoryPageInner key={JSON.stringify([user?.id,currentAuthEpoch(),restaurantId])} />');
    expect(page).toContain('check.done === false && check.action');
    expect(page).toContain('permissions.can_update !== true');
    expect(page).toContain('restaurantIdRef.current = restaurantId;');
    expect(page).toContain('setShowAddItem(false); setShowAddArea(false); setShowAddSupplier(false);');
    expect(page).toContain("t('food.inv.reactivateSupplierConfirm'");
    expect(page).toContain("t('food.inv.reactivateAreaConfirm'");
    expect(page).toContain("'food.inv.reactivateItemConfirm'");
    expect(page).toContain("'food.inv.deletedItemConfirm'");
    expect(page).toContain("t('food.inv.supplierIssueReported')");
    expect(page).toContain('const moneyValid = costValid && (currencyValid || moneyEmpty);');
    expect(page).toContain('const valid = (currencyValid || moneyEmpty) && costValid');
  });

  test('seq guards, modifier gating, confirm-before-write, filter commit, loaded gating', () => {
    // Out-of-order dashboard/supplier/area loads drop whole, and the
    // switch reset is declared before the load effects it would
    // otherwise invalidate.
    expect(page).toContain('const seq = ++dashSeqRef.current;');
    expect(page).toContain('const seq = ++suppliersSeqRef.current;');
    expect(page).toContain('const seq = ++areasSeqRef.current;');
    expect(page.indexOf('dashSeqRef.current += 1;'))
      .toBeLessThan(page.indexOf('useDisplayPoller(loadDash'));
    // Modifier picker offers active items only and its form/delete
    // gate on canManageItems (itemsError included), never bare canManage.
    expect(page).toContain('{activeItems.map((item) => (');
    expect(page).not.toContain('canManage && !modifierError');
    expect(page.match(/canManageItems && !modifierError/g)).toHaveLength(2);
    expect(page).toContain('const modifierItemValid = activeItems.some(');
    // AddItem: active twin suppresses the twin prompt, every confirm
    // precedes the supplier write, and empty fields are omitted so
    // reactivation preserves recorded values.
    expect(page).toContain('const activeTwin = (allItems || []).some(');
    expect(page).toContain('const inactiveItem = activeTwin ? null :');
    expect(page.indexOf("'food.inv.deletedItemConfirm'"))
      .toBeLessThan(page.indexOf('await createInventorySupplier(restaurantId, {'));
    expect(page.indexOf("t('food.inv.reactivateSupplierConfirm'"))
      .toBeLessThan(page.indexOf('await createInventorySupplier(restaurantId, {'));
    expect(page).toContain('category: reactivating && !categoryTouched ? undefined : form.category,');
    expect(page).toContain("reorderPoint: form.reorderPoint === '' ? undefined : Number(form.reorderPoint),");
    expect(page).toContain("unitCost: form.unitCost === '' ? undefined : form.unitCost,");
    // Pager filters commit only with a successful page; clicks never
    // pre-commit filter state a failed load would leave lying.
    expect(page).toContain('setRequestFilter(filter);');
    expect(page).toContain('setIssueFilter(filter);');
    expect(page).not.toContain("setRequestFilter('pending')");
    expect(page).not.toContain("setIssueFilter('open')");
    expect(page).not.toContain('setRequestFilter(null); loadRequests');
    expect(page).not.toContain('setIssueFilter(null); loadIssues');
    // Supplier creation and AddItem supplier/area fields require the
    // lists to have loaded, not merely to have not errored yet.
    expect(page).toContain(
      "const canCreateSupplier = canManage && dashboard?.location_scope !== 'assigned' && suppliersLoaded && areasLoaded && !suppliersError && !areasError;"
    );
    expect(page).toContain('disabled={Boolean(suppliersError) || !suppliersLoaded}');
    expect(page).toContain('disabled={Boolean(areasError) || !areasLoaded}');
    expect(page).toContain('suppliersLoaded={suppliersLoaded}');
    expect(page).toContain('areasLoaded={areasLoaded}');
    expect(page).toContain('const supplierFieldsReady =');
  });

  test('twin pick mirrors server, retry replays attempt, touched supplier/area clears', () => {
    // Client twin pick: non-deleted first, then lowest id, matching
    // the server ORDER BY deleted_at NULLS FIRST, id, so the quantity
    // guard and confirm branch agree with the server branch.
    expect(page).toContain('.filter((item) => !isActiveItem(item) && matchesIdentity(item))');
    expect(page).toContain('.sort((a, b) => (Boolean(a.deleted_at) - Boolean(b.deleted_at))');
    expect(page).toContain('|| (Number(a.id) - Number(b.id)))[0] || null;');
    expect(page.indexOf('(Number(a.id) - Number(b.id))'))
      .toBeLessThan(page.indexOf("t('food.inv.reactivateItemQuantity')"));
    expect(page).not.toContain('const inactiveItem = activeTwin ? null : (allItems || []).find(');
    // Filter/pager retry replays the last attempted offset+filter for
    // both lists, never the last good committed page.
    expect(page).toContain('const requestsAttemptRef = useRef({ offset: 0, filter: null });');
    expect(page).toContain('const issuesAttemptRef = useRef({ offset: 0, filter: null });');
    expect(page).toContain('requestsAttemptRef.current = { offset, filter };');
    expect(page).toContain('issuesAttemptRef.current = { offset, filter };');
    expect(page).toContain('onClick={() => loadRequests(requestsAttemptRef.current.offset, requestsAttemptRef.current.filter)}');
    expect(page).toContain('onClick={() => loadIssues(issuesAttemptRef.current.offset, issuesAttemptRef.current.filter)}');
    expect(page).not.toContain('onClick={() => loadRequests()} data-track="ui.a4070f708e.18"');
    expect(page).not.toContain('onClick={() => loadIssues()} data-track="ui.a4070f708e.19"');
    // Untouched supplier/area preserve on reactivation; touched and
    // emptied is an explicit null clear.
    expect(page).toContain('supplierId: supplierId ?? (supplierTouched ? null : undefined),');
    expect(page).toContain('storageAreaId: form.storageAreaId ? Number(form.storageAreaId) : (areaTouched ? null : undefined),');
    expect(page).toContain('setSupplierTouched(true); set(\'supplierId\', e.target.value);');
    expect(page).toContain('setAreaTouched(true); set(\'storageAreaId\', e.target.value);');
  });

  test('currency exponent helper covers JPY and KWD', () => {
    expect(foodShared).toContain('export function majorToMinorUnits');
    expect(foodShared).toContain("'JPY'");
    expect(foodShared).toContain("'KWD'");
    expect(page).toContain('minorUnitStep(form.invoiceCurrency || currencyCode)');
  });
});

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
    expect(page).toContain('items.filter((item) => availableQty(item) > 0)');
    expect(page).toContain("t('food.inv.suppliersError')");
    expect(page).toContain("t('food.inv.areasError')");
  });

  test('MED7-10 honesty: pager loaded gate, reactivate, supplier-error lock, strict store, money validity', () => {
    expect(page).toContain('if (!loaded) return null;');
    expect(page).toContain('loaded={requestsLoaded}');
    expect(page).toContain('loaded={issuesLoaded}');
    expect(page).toContain("status: 'active', isActive: true");
    expect(page).toContain('isActive: true, clientOperationId: operation.id');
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
    expect(orderDetails).toContain('inventoryRestore?.signals?.length');
    expect(merchant).toContain('inventoryRestore?.signals?.length');
  });

  test('currency exponent helper covers JPY and KWD', () => {
    expect(foodShared).toContain('export function majorToMinorUnits');
    expect(foodShared).toContain("'JPY'");
    expect(foodShared).toContain("'KWD'");
    expect(page).toContain('minorUnitStep(form.invoiceCurrency || currencyCode)');
  });
});

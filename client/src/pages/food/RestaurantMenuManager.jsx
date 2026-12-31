import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import {
  createFoodCategory,
  createFoodMenuItem,
  createFoodModifierGroup,
  deleteFoodCategory,
  deleteFoodModifierGroup,
  duplicateFoodMenuItem,
  formatFoodMoney,
  getManagedFoodMenu,
  updateFoodCategory,
  updateFoodMenuItem,
  updateFoodModifierGroup,
  uploadFoodAsset,
} from '../../api/food';
import { listMenuFoodCosts } from '../../api/restaurants';
import { apiErrorMessage } from './foodShared';
import QuickMenuImport from '../../components/quick/QuickMenuImport';
import { useTranslation } from 'react-i18next';
import WritingAssistant from '../../components/writing/WritingAssistant';
import { Search, Package, Utensils } from 'lucide-react';
import { useCatalogDialog } from './RestaurantCatalogDialog';
import './RestaurantCatalog.css';

const blankItem = () => ({
  name: '',
  price: '',
  description: '',
  categoryId: '',
  imageUrl: '',
  tags: '',
  allergens: '',
  taxRatePercent: '',
  taxExempt: false,
  isAvailable: true,
  publicationStatus: 'published',
});

const blankModifier = () => ({
  id: null,
  name: '',
  required: false,
  maxSelect: 1,
  options: [{ name: '', price: '', isAvailable: true }],
});

function splitList(value) {
  return String(value || '').split(',').map((part) => part.trim()).filter(Boolean);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') {
      value += '"';
      index += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      row.push(value.trim());
      value = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(value.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      value = '';
    } else {
      value += char;
    }
  }
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  if (!rows.length) return [];
  const headers = rows.shift().map((header) => header.toLowerCase().replace(/[^a-z]/g, ''));
  return rows.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index] || ''])));
}

export default function RestaurantMenuManager({ t, restaurant }) {
  const { t: accessT } = useTranslation('common');
  const [menuData, setMenuData] = useState({ menu: [], uncategorizedItems: [] });
  const readOnly = menuData?.canEditBrandMenu === false;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('');
  const [catalogView, setCatalogView] = useState('items');
  const [working, setWorking] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [itemEditor, setItemEditor] = useState(null);
  const [categoryEditor, setCategoryEditor] = useState(null);
  const [modifierEditor, setModifierEditor] = useState(null);
  // Phase 6 (gap 10): plate cost / margin, computed on read from the live
  // recipe mappings. Null until the operator opens the view.
  const [foodCosts, setFoodCosts] = useState(null);
  const [foodCostLoading, setFoodCostLoading] = useState(false);
  const [foodCostSort, setFoodCostSort] = useState('margin_asc');
  const csvInputRef = useRef(null);

  const loadFoodCosts = useCallback(async (sort) => {
    setFoodCostLoading(true);
    try {
      const data = await listMenuFoodCosts(restaurant.id, { sort });
      setFoodCosts(data?.food_costs || []);
      setFoodCostSort(data?.sort || sort);
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchant.menuError', 'Could not load the menu')));
    } finally {
      setFoodCostLoading(false);
    }
  }, [restaurant.id, t]);

  const foodCostById = useMemo(
    () => new Map((foodCosts || []).map((entry) => [entry.menu_item_id, entry])),
    [foodCosts]
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMenuData(await getManagedFoodMenu(restaurant.id));
      setLoadError(false);
    } catch (error) {
      setLoadError(true);
      toast.error(apiErrorMessage(error, t('food.merchant.menuError', 'Could not load the menu')));
    } finally {
      setLoading(false);
    }
  }, [restaurant.id, t]);

  useEffect(() => {
    setSelectedIds(new Set());
    load();
  }, [load]);

  const sections = useMemo(() => {
    const categories = (menuData.menu || []).map((category) => ({ ...category, category }));
    const uncategorized = menuData.uncategorizedItems?.length
      ? [{ id: null, name: t('food.restaurant.otherItems', 'Other items'), items: menuData.uncategorizedItems, category: null }]
      : [];
    return [...categories, ...uncategorized].map((section) => ({
      ...section,
      items: (section.items || []).filter((item) => showArchived || !item.archived_at),
    }));
  }, [menuData, showArchived, t]);

  const allItems = useMemo(
    () => sections.flatMap((section) => section.items || []),
    [sections]
  );
  const activeItems = allItems.filter((item) => !item.archived_at);
  const matchesItem = (item) => {
    const term = query.trim().toLocaleLowerCase();
    return (!term || [item.name, item.description, ...(item.tags || []), ...(item.modifierGroups || []).map(group => group.name)].some(value => String(value || '').toLocaleLowerCase().includes(term))) &&
      (!statusFilter || (item.publication_status || 'published') === statusFilter) &&
      (!availabilityFilter || (availabilityFilter === 'available' ? item.is_available !== false : item.is_available === false)) &&
      (catalogView !== 'modifiers' || Boolean(item.modifierGroups?.length));
  };
  const shownSections = sections.filter(section => !categoryFilter || String(section.id ?? 'none') === categoryFilter);
  const hasFilter = Boolean(query.trim() || categoryFilter || statusFilter || availabilityFilter || catalogView === 'modifiers');
  const shownCount = shownSections.reduce((count, section) => count + section.items.filter(matchesItem).length, 0);
  const draftCount = activeItems.filter((item) => item.publication_status === 'draft').length;
  const soldOutCount = activeItems.filter((item) => !item.is_available).length;

  const mutate = async (action, successMessage) => {
    setWorking(true);
    try {
      await action();
      if (successMessage) toast.success(successMessage);
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchant.menuError', 'Could not update the menu')));
    } finally {
      setWorking(false);
    }
  };

  const toggleSelected = (itemId) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const applyBulk = async (payload, message) => {
    // Per-item results: a single failure used to fail the whole batch
    // with a generic error while some items had already applied. Now
    // every item is reported, applied items clear, and failed items stay
    // selected so the operator can retry just those.
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const names = new Map(allItems.map((item) => [item.id, item.name]));
    setWorking(true);
    try {
      const results = await Promise.allSettled(ids.map((itemId) => updateFoodMenuItem(restaurant.id, itemId, payload)));
      const failedIds = [];
      const failedNames = [];
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          failedIds.push(ids[index]);
          failedNames.push(names.get(ids[index]) || `#${ids[index]}`);
        }
      });
      const updated = ids.length - failedIds.length;
      setSelectedIds(new Set(failedIds));
      await load();
      if (failedIds.length === 0) {
        if (message) toast.success(message);
      } else if (updated > 0) {
        toast.error(t('food.menuManager.bulkPartial', { updated, failed: failedIds.length, names: failedNames.join(', ') }));
      } else {
        toast.error(t('food.menuManager.bulkFailed', { failed: failedIds.length, names: failedNames.join(', ') }));
      }
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchant.menuError', 'Could not update the menu')));
    } finally {
      setWorking(false);
    }
  };

  const moveCategory = (category, direction) => {
    const activeCategories = (menuData.menu || []).filter((entry) => entry.is_active !== false);
    const index = activeCategories.findIndex((entry) => entry.id === category.id);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= activeCategories.length) return;
    const reordered = [...activeCategories];
    [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
    mutate(() => Promise.all(reordered.map((entry, sortOrder) => (
      updateFoodCategory(restaurant.id, entry.id, { sortOrder })
    ))));
  };

  const moveItem = (item, sectionItems, direction) => {
    const visible = sectionItems.filter((entry) => !entry.archived_at);
    const index = visible.findIndex((entry) => entry.id === item.id);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= visible.length) return;
    const reordered = [...visible];
    [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
    mutate(() => Promise.all(reordered.map((entry, sortOrder) => (
      updateFoodMenuItem(restaurant.id, entry.id, { sortOrder })
    ))));
  };

  const CSV_IMPORT_LIMIT = 300;

  // Shared by the CSV import (published) and Quick menu import (drafts).
  const runMenuImport = async (rows, publicationStatus = 'published') => {
    const report = { imported: 0, truncated: rows.length > CSV_IMPORT_LIMIT, skipped: [], failed: [] };
    const skipRow = (rowNumber, name, reason) => report.skipped.push({ rowNumber, name: name || '-', reason });
    await mutate(async () => {
      const categoryByName = new Map((menuData.menu || []).map((category) => [category.name.toLowerCase(), category.id]));
      let rowNumber = 1; // header is row 1
      for (const row of rows.slice(0, CSV_IMPORT_LIMIT)) {
        rowNumber += 1;
        const name = (row.name || row.item || row.itemname || '').trim();
        const price = Number(row.price || row.amount);
        if (!name) { skipRow(rowNumber, name, t('food.merchant.csvReasonNoName', 'missing name')); continue; }
        if (!Number.isFinite(price) || price < 0) { skipRow(rowNumber, name, t('food.merchant.csvReasonBadPrice', 'invalid price')); continue; }
        if (price === 0) { skipRow(rowNumber, name, t('food.merchant.csvReasonZeroPrice', 'price is $0')); continue; }
        if (price > 500) { skipRow(rowNumber, name, t('food.merchant.csvReasonHighPrice', 'price over $500 looks like a typo')); continue; }
        // Per-row results: a failed create records the row and the import
        // continues, so a mid-file failure no longer aborts the file or
        // reports a partial import as a clean success count.
        try {
          let categoryId = null;
          const categoryName = row.category?.trim();
          if (categoryName) {
            categoryId = categoryByName.get(categoryName.toLowerCase());
            if (!categoryId) {
              const category = await createFoodCategory(restaurant.id, { name: categoryName, sortOrder: categoryByName.size });
              categoryId = category.id;
              categoryByName.set(categoryName.toLowerCase(), categoryId);
            }
          }
          await createFoodMenuItem(restaurant.id, {
            name,
            priceCents: Math.round(price * 100),
            description: row.description || undefined,
            categoryId: categoryId || undefined,
            tags: splitList(row.tags),
            allergens: splitList(row.allergens),
            publicationStatus,
          });
          report.imported += 1;
        } catch (err) {
          report.failed.push({ rowNumber, name, reason: apiErrorMessage(err, t('food.merchant.menuError', 'Could not update the menu')) });
        }
      }
    });
    return report;
  };

  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const handleQuickMenuImport = async (items) => {
    const report = await runMenuImport(items.map((item) => ({ name: item.name, price: item.price, category: item.category, description: item.description })), 'draft');
    const problems = report.skipped.length + report.failed.length;
    if (report.imported) toast.success(t('quickMenu.importedDrafts', { count: report.imported }));
    if (problems) toast.error(t('quickMenu.importProblems', { count: problems, rows: [...report.skipped, ...report.failed].map((entry) => `${entry.name}: ${entry.reason}`).join('; ') }));
    if (report.imported) setQuickMenuOpen(false);
  };

  const handleCsvImport = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const rows = parseCsv(await file.text());
    if (!rows.length) {
      toast.error(t('food.menuManager.csvEmpty', 'No menu rows were found in that CSV file.'));
      return;
    }
    const report = await runMenuImport(rows, 'published');
    const reasonCounts = new Map();
    report.skipped.forEach((entry) => reasonCounts.set(entry.reason, (reasonCounts.get(entry.reason) || 0) + 1));
    const reasons = [...reasonCounts.entries()].map(([reason, count]) => `${count} ${reason}`).join(', ');
    const skippedText = report.skipped.length
      ? ` ${t('food.merchant.csvSkippedSummary', '{{count}} rows skipped: {{reasons}}', { count: report.skipped.length, reasons })}`
      : '';
    const failedText = report.failed.length
      ? ` ${t('food.merchant.csvFailedSummary', { count: report.failed.length, rows: report.failed.map((entry) => `#${entry.rowNumber} ${entry.name}: ${entry.reason}`).join('; ') })}`
      : '';
    const truncatedText = report.truncated
      ? ` ${t('food.merchant.csvTruncated', 'Only the first {{limit}} rows were imported.', { limit: CSV_IMPORT_LIMIT })}`
      : '';
    if (report.imported === 0) {
      toast.error(t('food.merchant.csvNothingImported', 'No items were imported.{{skipped}}{{truncated}}', {
        skipped: skippedText,
        truncated: truncatedText,
      }));
      if (report.failed.length) toast.error(failedText.trim());
    } else if (report.failed.length) {
      // Partial import: report the success count and the failures
      // together, never a clean success toast for a partial file.
      toast.error(t('food.merchant.csvImportedPartial', '{{count}} items imported and published.{{failed}}{{skipped}}{{truncated}}', {
        count: report.imported,
        failed: failedText,
        skipped: skippedText,
        truncated: truncatedText,
      }));
    } else {
      toast.success(t('food.merchant.csvImportedSummary', '{{count}} items imported and published.{{skipped}}{{truncated}}', {
        count: report.imported,
        skipped: skippedText,
        truncated: truncatedText,
      }));
    }
  };

  const downloadTemplate = () => {
    const blob = new Blob(['name,price,category,description,tags,allergens\nJerk Chicken Plate,14.99,Entrees,Served with rice,"popular,spicy",\n'], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'oxsteed-menu-template.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  };

  if (loading) return <div className="fd-menu-manager-loading" role="status">{t('food.common.loading', 'Loading menu…')}</div>;

  if (loadError) return <section className="fd-menu-manager fd-catalog-surface" role="alert"><h2>{t('food.merchant.menu')}</h2><p>{t('food.common.loadError')}</p><button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.e0bc80ad9e.52">{t('food.common.retry')}</button></section>;

  return (
    <section className="fd-menu-manager fd-catalog-surface" aria-labelledby="fd-menu-manager-title">
      <header className="fd-menu-manager-header">
        <div>
          <p className="fd-menu-manager-kicker">{t('food.menuManager.kicker', 'Menu workspace')}</p>
          <h2 id="fd-menu-manager-title">{t('food.catalog.title')}</h2>
          <p>{t('food.menuManager.subtitle', 'Keep prices, availability, photos, options, and publishing in one place.')}</p>
        </div>
        <div className="fd-menu-manager-primary-actions">
          <Link className="fd-btn fd-btn-secondary" to={`/restaurants/inventory/${restaurant.id}`}><Package size={17} aria-hidden="true" />{t('food.merchant.openInventory')}</Link>
          <Link className="fd-btn fd-btn-secondary" to={`/restaurants/r/${restaurant.id}`} target="_blank" rel="noreferrer">
            {t('food.menuManager.preview', 'Preview customer menu')}
          </Link>
          {!readOnly && (
          <button type="button" className="fd-btn" onClick={() => setItemEditor({ item: null, form: blankItem() })} data-track="ui.e0bc80ad9e.1">
            + {t('food.menuManager.addItem', 'Add item')}
          </button>
          )}
        </div>
      </header>
      <div className="fd-catalog-scope" role="note">
        <strong>{t('food.catalog.brandScopeTitle')}</strong>
        <p>{readOnly ? accessT('progressiveAccess.menu.storeScoped') : t('food.catalog.brandScopeBody')}</p>
      </div>

      <div className="fd-menu-manager-stats" aria-label={t('food.menuManager.summary', 'Menu summary')}>
        <span><strong>{activeItems.length}</strong> {t('food.menuManager.items', 'items')}</span>
        <span><strong>{draftCount}</strong> {t('food.menuManager.drafts', 'drafts')}</span>
        <span><strong>{soldOutCount}</strong> {t('food.menuManager.soldOut', 'sold out')}</span>
      </div>

      {!readOnly && <div className="fd-menu-manager-tools">
        <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setCategoryEditor({ id: null, name: '', description: '', isActive: true })} data-track="ui.e0bc80ad9e.2">
          + {t('food.merchant.addCategory', 'Add category')}
        </button>
        <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => csvInputRef.current?.click()} data-track="ui.e0bc80ad9e.3">
          {t('food.menuManager.importCsv', 'Import CSV')}
        </button>
        <button type="button" className="fd-btn fd-btn-ghost fd-btn-sm" onClick={downloadTemplate} data-track="ui.e0bc80ad9e.4">
          {t('food.menuManager.csvTemplate', 'Download template')}
        </button>
        <label className="fd-menu-manager-toggle">
          <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} data-track="ui.e0bc80ad9e.5" />
          {t('food.menuManager.showArchived', 'Show archived')}
        </label>
        <button
          type="button"
          className="fd-btn fd-btn-secondary fd-btn-sm"
          onClick={() => {
            if (foodCosts) setFoodCosts(null);
            else loadFoodCosts(foodCostSort);
          }} data-track="ui.e0bc80ad9e.47"
        >
          {foodCosts
            ? t('food.menuManager.hideFoodCost')
            : t('food.menuManager.showFoodCost')}
        </button>
        <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setQuickMenuOpen((open) => !open)} aria-expanded={quickMenuOpen} data-track="ui.e0bc80ad9e.51">
          {t('quickMenu.open')}
        </button>
        <input ref={csvInputRef} type="file" accept=".csv,text/csv" hidden onChange={handleCsvImport} />
      </div>}

      {quickMenuOpen && <QuickMenuImport limit={CSV_IMPORT_LIMIT} onImport={handleQuickMenuImport} onClose={() => setQuickMenuOpen(false)} />}

      {foodCosts && (
        <section className="fd-menu-food-cost" aria-label={t('food.menuManager.foodCostTitle')} data-testid="menu-food-cost">
          <header className="fd-menu-category-header">
            <div>
              <h3>{t('food.menuManager.foodCostTitle')}</h3>
              <span>{t('food.menuManager.foodCostHint')}</span>
            </div>
            <div className="fd-menu-category-actions">
              <button type="button" className="fd-btn fd-btn-sm" disabled={foodCostSort === 'margin_asc'} onClick={() => loadFoodCosts('margin_asc')} data-track="ui.e0bc80ad9e.48">
                {t('food.menuManager.sortLowestMargin')}
              </button>
              <button type="button" className="fd-btn fd-btn-sm" disabled={foodCostSort === 'margin_desc'} onClick={() => loadFoodCosts('margin_desc')} data-track="ui.e0bc80ad9e.49">
                {t('food.menuManager.sortHighestMargin')}
              </button>
              <button type="button" className="fd-btn fd-btn-sm" disabled={foodCostSort === 'name'} onClick={() => loadFoodCosts('name')} data-track="ui.e0bc80ad9e.50">
                {t('food.menuManager.sortName')}
              </button>
            </div>
          </header>
          {foodCostLoading ? (
            <p className="fd-card-meta">{t('food.common.loading', 'Loading menu…')}</p>
          ) : foodCosts.length === 0 ? (
            <p className="fd-card-meta">{t('food.menuManager.noFoodCost')}</p>
          ) : (
            <table className="fd-table">
              <thead>
                <tr>
                  <th>{t('food.menuManager.foodCostItem')}</th>
                  <th>{t('food.menuManager.foodCostPrice')}</th>
                  <th>{t('food.menuManager.foodCostCost')}</th>
                  <th>{t('food.menuManager.foodCostMargin')}</th>
                </tr>
              </thead>
              <tbody>
                {foodCosts.map((entry) => (
                  <tr key={entry.menu_item_id}>
                    <td>{entry.name}</td>
                    <td>{formatFoodMoney(entry.price_cents, entry.currency_code)}</td>
                    <td>
                      {!entry.has_mappings
                        ? t('food.menuManager.noRecipe')
                        : formatFoodMoney(entry.cost_cents, entry.cost_currency_code)}
                    </td>
                    <td>
                      {entry.margin_percent == null
                        ? (entry.currency_mismatch
                          ? t('food.menuManager.currencyMismatch')
                          : '—')
                        : `${entry.margin_percent}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {!readOnly && selectedIds.size > 0 && (
        <div className="fd-menu-bulkbar" role="region" aria-label={t('food.menuManager.bulkActions', 'Bulk actions')}>
          <strong>{t('food.menuManager.selectedCount', '{{count}} selected', { count: selectedIds.size })}</strong>
          <button type="button" onClick={() => applyBulk({ publicationStatus: 'published' }, t('food.menuManager.published', 'Items published'))} data-track="ui.e0bc80ad9e.6">{t('food.menuManager.publish', 'Publish')}</button>
          <button type="button" onClick={() => applyBulk({ isAvailable: false }, t('food.menuManager.soldOutUpdated', 'Items marked sold out'))} data-track="ui.e0bc80ad9e.7">{t('food.merchant.markSoldOut', 'Mark sold out')}</button>
          <button type="button" onClick={() => applyBulk({ archived: true }, t('food.menuManager.archived', 'Items archived'))} data-track="ui.e0bc80ad9e.8">{t('food.menuManager.archive', 'Archive')}</button>
          <button type="button" onClick={() => setSelectedIds(new Set())} data-track="ui.e0bc80ad9e.9">{t('food.common.cancel', 'Cancel')}</button>
        </div>
      )}

      <div className="fd-catalog-filters">
        <div className="fd-catalog-tabs" aria-label={t('food.merchant.menu')}>
          {[['categories','food.catalog.categories'], ['items','food.inv.kpi_items'], ['modifiers','food.inv.tab_modifiers']].map(([key, label]) => <button type="button" key={key} aria-pressed={catalogView === key} onClick={() => setCatalogView(key)} data-track="ui.e0bc80ad9e.53">{t(label)}</button>)}
        </div>
        {catalogView !== 'categories' && <div className="fd-catalog-filter-grid">
          <label className="fd-catalog-search"><Search size={18} aria-hidden="true"/><input type="search" aria-label={t('food.inv.searchItems')} placeholder={t('food.inv.searchItems')} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
          <label><span>{t('food.merchant.itemCategory')}</span><select aria-label={t('food.merchant.itemCategory')} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}><option value="">{t('common.all')}</option>{sections.map(section => <option key={section.id ?? 'none'} value={String(section.id ?? 'none')}>{section.name}</option>)}</select></label>
          <label><span>{t('food.merchant.statusLabel')}</span><select aria-label={t('food.merchant.statusLabel')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="">{t('common.all')}</option><option value="published">{t('food.catalog.published')}</option><option value="draft">{t('food.catalog.draft')}</option></select></label>
          <label><span>{t('food.storeMenu.availability')}</span><select aria-label={t('food.storeMenu.availability')} value={availabilityFilter} onChange={(e) => setAvailabilityFilter(e.target.value)}><option value="">{t('common.all')}</option><option value="available">{t('food.storeMenu.available')}</option><option value="soldOut">{t('food.restaurant.soldOut')}</option></select></label>
        </div>}
      </div>
      {catalogView !== 'categories' && <p className="fd-catalog-count" role="status">{t('food.menuManager.itemCount','{{count}} items',{count: shownCount})}</p>}
      {catalogView !== 'categories' && hasFilter && shownCount === 0 && sections.length > 0 && <div className="fd-menu-manager-empty"><h3>{t('common.noResults')}</h3><button type="button" className="fd-btn fd-btn-secondary" onClick={() => {setQuery('');setCategoryFilter('');setStatusFilter('');setAvailabilityFilter('');setCatalogView('items');}} data-track="ui.e0bc80ad9e.54">{t('food.inv.clearFilter')}</button></div>}
      {sections.length === 0 ? (
        <div className="fd-menu-manager-empty">
          <span aria-hidden>🍽️</span>
          <h3>{t('food.menuManager.emptyTitle', 'Build your first menu')}</h3>
          <p>{t('food.menuManager.emptyBody', 'Create a category or add an item. Only the name and price are required.')}</p>
          <button type="button" className="fd-btn" disabled={readOnly} onClick={() => setItemEditor({ item: null, form: blankItem() })} data-track="ui.e0bc80ad9e.10">{t('food.menuManager.addFirst', 'Add first item')}</button>
        </div>
      ) : (catalogView === 'categories' ? sections : shownSections).filter(section => catalogView === 'categories' || !hasFilter || section.items.some(matchesItem)).map((section) => {
        const sectionIndex = sections.indexOf(section);
        return (
        <article key={section.id ?? 'uncategorized'} className={`fd-menu-category${section.is_active === false ? ' fd-menu-category--archived' : ''}`}>
          <header className="fd-menu-category-header">
            <div>
              <h3>{section.name}</h3>
              <span>{t('food.menuManager.itemCount', '{{count}} items', { count: section.items.length })}</span>
            </div>
            {section.category && !readOnly && (
              <div className="fd-menu-category-actions">
                <button type="button" disabled={working || sectionIndex === 0} onClick={() => moveCategory(section, -1)} aria-label={t('food.menuManager.moveCategoryUp', 'Move category up')} data-track="ui.e0bc80ad9e.11">↑</button>
                <button type="button" disabled={working || sectionIndex === sections.length - 1} onClick={() => moveCategory(section, 1)} aria-label={t('food.menuManager.moveCategoryDown', 'Move category down')} data-track="ui.e0bc80ad9e.12">↓</button>
                <button type="button" onClick={() => setCategoryEditor({ id: section.id, name: section.name, description: section.description || '', isActive: section.is_active !== false, itemCount: section.items.length })} data-track="ui.e0bc80ad9e.13">{t('food.common.edit', 'Edit')}</button>
              </div>
            )}
          </header>

          {catalogView !== 'categories' && <div className="fd-menu-owner-items">
            {section.items.length === 0 && <p className="fd-menu-category-empty">{t('food.menuManager.categoryEmpty', 'No items in this category yet.')}</p>}
            {section.items.filter(matchesItem).map((item) => {
              const itemIndex = section.items.indexOf(item);
              return (
              <div key={item.id} className={`fd-menu-owner-item${item.archived_at ? ' fd-menu-owner-item--archived' : ''}${readOnly ? ' fd-menu-owner-item--readonly' : ''}${itemEditor?.item?.id === item.id ? ' fd-menu-owner-item--selected' : ''}`}>
                {!readOnly && <label className="fd-menu-owner-select" aria-label={t('food.menuManager.selectItem', 'Select {{name}}', { name: item.name })}>
                  <input type="checkbox" checked={selectedIds.has(item.id)} onChange={() => toggleSelected(item.id)} data-track="ui.e0bc80ad9e.14" />
                </label>}
                <div className="fd-menu-owner-thumb">
                  {item.image_url ? <img src={item.image_preview_url || item.image_url} alt="" /> : <Utensils size={22} aria-hidden="true" />}
                </div>
                <div className="fd-menu-owner-copy">
                  <div className="fd-menu-owner-title-row">
                    <strong>{item.name}</strong>
                    <span>{formatFoodMoney(item.price_cents, restaurant.currency_code)}</span>
                  </div>
                  {foodCostById.has(item.id) && (
                    <p className="fd-card-meta">
                      {foodCostById.get(item.id).has_mappings
                        ? t('food.menuManager.itemFoodCost', {
                          cost: formatFoodMoney(foodCostById.get(item.id).cost_cents, foodCostById.get(item.id).cost_currency_code),
                          margin: foodCostById.get(item.id).margin_percent ?? '—',
                        })
                        : t('food.menuManager.noRecipe')}
                    </p>
                  )}
                  <p>{item.description || t('food.menuManager.noDescription', 'No description')}</p>
                  <div className="fd-menu-owner-badges">
                    <span className={item.publication_status === 'draft' ? 'fd-state-draft' : 'fd-state-live'}>{item.publication_status === 'draft' ? t('food.catalog.draft') : t('food.catalog.published')}</span>
                    {item.is_available !== false ? <span className="fd-state-live">{t('food.storeMenu.available')}</span> : <span className="fd-state-soldout">{t('food.restaurant.soldOut', 'Sold out')}</span>}
                    {item.archived_at && <span>{t('food.menuManager.archivedLabel', 'Archived')}</span>}
                    {(item.modifierGroups?.length || 0) > 0 && <span>{t('food.menuManager.optionGroups', '{{count}} option groups', { count: item.modifierGroups.length })}</span>}
                  </div>
                  {catalogView === 'modifiers' && <ul className="fd-catalog-modifier-list">{(item.modifierGroups || []).map(group => <li key={group.id}>{group.name} · {t('food.menuManager.optionsCount','{{count}} options',{count: group.options?.length || 0})}</li>)}</ul>}
                </div>
                {!readOnly && <div className="fd-menu-owner-actions">
                  <button type="button" disabled={working || itemIndex === 0} onClick={() => moveItem(item, section.items, -1)} aria-label={t('food.menuManager.moveItemUp', 'Move item up')} data-track="ui.e0bc80ad9e.15">↑</button>
                  <button type="button" disabled={working || itemIndex === section.items.length - 1} onClick={() => moveItem(item, section.items, 1)} aria-label={t('food.menuManager.moveItemDown', 'Move item down')} data-track="ui.e0bc80ad9e.16">↓</button>
                  <button type="button" onClick={() => setItemEditor({ item, form: itemToForm(item) })} data-track="ui.e0bc80ad9e.17">{t('food.common.edit', 'Edit')}</button>
                  <button type="button" onClick={() => mutate(() => duplicateFoodMenuItem(restaurant.id, item.id), t('food.menuManager.duplicated', 'Draft copy created'))} data-track="ui.e0bc80ad9e.18">{t('food.menuManager.duplicate', 'Duplicate')}</button>
                  <button type="button" onClick={() => mutate(() => updateFoodMenuItem(restaurant.id, item.id, { archived: !item.archived_at }), item.archived_at ? t('food.menuManager.restored', 'Item restored') : t('food.menuManager.archived', 'Item archived'))} data-track="ui.e0bc80ad9e.19">
                    {item.archived_at ? t('food.menuManager.restore', 'Restore') : t('food.menuManager.archive', 'Archive')}
                  </button>
                </div>}
              </div>
            );})}
          </div>}
        </article>
      );})}

      {itemEditor && (
        <ItemEditor
          t={t}
          restaurant={restaurant}
          categories={menuData.menu || []}
          editor={itemEditor}
          working={working}
          onClose={() => setItemEditor(null)}
          onSave={(form) => {
            // A modifier-group failure must not orphan the item or
            // duplicate it on retry: on partial failure the editor stays
            // open with the created item attached, so Save again updates
            // that item and creates only the groups that are still missing.
            const run = async () => {
              setWorking(true);
              try {
                const payload = formToPayload(form);
                const savedIndexes = new Set(itemEditor.savedGroupIndexes || []);
                let item = itemEditor.item;
                if (item) {
                  await updateFoodMenuItem(restaurant.id, item.id, payload);
                } else {
                  item = await createFoodMenuItem(restaurant.id, payload);
                }
                const groups = (form.modifierGroups || [])
                  .map((groupForm, index) => ({ index, groupPayload: modifierToPayload(groupForm) }))
                  .filter(({ groupPayload }) => groupPayload.name && groupPayload.options.length > 0)
                  .filter(({ index }) => !savedIndexes.has(index));
                const failed = [];
                for (const { index, groupPayload } of groups) {
                  try {
                    await createFoodModifierGroup(restaurant.id, item.id, groupPayload);
                    savedIndexes.add(index);
                  } catch (err) {
                    failed.push({ index, error: apiErrorMessage(err, t('food.merchant.menuError', 'Could not update the menu')) });
                  }
                }
                if (failed.length > 0) {
                  const firstError = failed[0].error;
                  setItemEditor((current) => current
                    ? { ...current, item, savedGroupIndexes: [...savedIndexes], partialError: t('food.menuManager.partialGroups', { failed: failed.length, total: (itemEditor.savedGroupIndexes || []).length + groups.length, firstError }) }
                    : current);
                  toast.error(t('food.menuManager.partialGroups', { failed: failed.length, total: (form.modifierGroups || []).length, firstError }));
                } else {
                  setItemEditor(null);
                  toast.success(t('food.menuManager.itemSaved', 'Menu item saved'));
                  await load();
                }
              } catch (error) {
                toast.error(apiErrorMessage(error, t('food.merchant.menuError', 'Could not update the menu')));
              } finally {
                setWorking(false);
              }
            };
            run();
          }}
          onModifier={(group) => setModifierEditor({ item: itemEditor.item, group, form: modifierToForm(group) })}
          onDeleteModifier={(groupId) => mutate(() => deleteFoodModifierGroup(restaurant.id, groupId), t('food.menuManager.modifierDeleted', 'Option group deleted'))}
        />
      )}

      {categoryEditor && (
        <CategoryEditor
          t={t}
          editor={categoryEditor}
          working={working}
          onClose={() => setCategoryEditor(null)}
          onSave={(form) => mutate(async () => {
            if (form.id) await updateFoodCategory(restaurant.id, form.id, { name: form.name, description: form.description, isActive: form.isActive });
            else await createFoodCategory(restaurant.id, { name: form.name, description: form.description, sortOrder: menuData.menu?.length || 0 });
            setCategoryEditor(null);
          }, t('food.menuManager.categorySaved', 'Category saved'))}
          onDelete={(categoryId) => mutate(async () => {
            await deleteFoodCategory(restaurant.id, categoryId);
            setCategoryEditor(null);
          }, t('food.menuManager.categoryDeleted', 'Empty category deleted'))}
        />
      )}

      {modifierEditor && (
        <ModifierEditor
          t={t}
          editor={modifierEditor}
          currency={restaurant.currency_code}
          working={working}
          onClose={() => setModifierEditor(null)}
          onSave={(form) => mutate(async () => {
            const payload = modifierToPayload(form);
            if (modifierEditor.group?.id) await updateFoodModifierGroup(restaurant.id, modifierEditor.group.id, payload);
            else await createFoodModifierGroup(restaurant.id, modifierEditor.item.id, payload);
            setModifierEditor(null);
            setItemEditor(null);
          }, t('food.menuManager.modifierSaved', 'Option group saved'))}
        />
      )}
    </section>
  );
}

function itemToForm(item) {
  return {
    name: item.name || '',
    price: (Number(item.price_cents || 0) / 100).toFixed(2),
    description: item.description || '',
    categoryId: item.category_id ? String(item.category_id) : '',
    imageUrl: item.image_url || '',
    imagePreviewUrl: item.image_preview_url || '',
    tags: (item.tags || []).join(', '),
    allergens: (item.allergens || []).join(', '),
    taxRatePercent: item.tax_rate_bps == null ? '' : String(Number(item.tax_rate_bps) / 100),
    taxExempt: item.tax_exempt === true,
    isAvailable: item.is_available !== false,
    publicationStatus: item.publication_status || 'published',
  };
}

function formToPayload(form) {
  return {
    name: form.name.trim(),
    priceCents: Math.round(Number(form.price) * 100),
    description: form.description.trim() || '',
    categoryId: form.categoryId ? Number(form.categoryId) : null,
    imageUrl: form.imageUrl || '',
    tags: splitList(form.tags),
    allergens: splitList(form.allergens),
    taxRateBps: form.taxRatePercent === '' ? null : Math.round(Number(form.taxRatePercent) * 100),
    taxExempt: form.taxExempt,
    isAvailable: form.isAvailable,
    publicationStatus: form.publicationStatus,
  };
}

function modifierToForm(group) {
  if (!group) return blankModifier();
  return {
    id: group.id,
    name: group.name || '',
    required: group.isRequired === true,
    maxSelect: Number(group.maxSelect || 1),
    options: (group.options || []).map((option) => ({
      name: option.name || '',
      price: (Number(option.priceDeltaCents || 0) / 100).toFixed(2),
      isAvailable: option.isAvailable !== false,
    })),
  };
}

function modifierToPayload(form) {
  return {
    name: form.name.trim(),
    minSelect: form.required ? 1 : 0,
    maxSelect: Math.max(1, Number(form.maxSelect) || 1),
    isRequired: form.required,
    options: form.options.filter((option) => option.name.trim()).map((option) => ({
      name: option.name.trim(),
      priceDeltaCents: Math.round(Number(option.price || 0) * 100),
      isAvailable: option.isAvailable,
    })),
  };
}

function ItemEditor({ t, restaurant, categories, editor, working, onClose, onSave, onModifier, onDeleteModifier }) {
  const dialogRef = useCatalogDialog(onClose);
  const [form, setForm] = useState(editor.form);
  const [uploading, setUploading] = useState(false);
  // For brand-new items, modifier groups are collected locally and created
  // right after the item, so the whole item saves in one pass.
  const [pendingGroups, setPendingGroups] = useState([]);
  const [pendingEditor, setPendingEditor] = useState(null); // { index: number|null, form }
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));
  const valid = form.name.trim() && Number.isFinite(Number(form.price)) && Number(form.price) >= 0;
  const priceValue = Number(form.price);
  const showZeroPriceWarning = form.price !== '' && priceValue === 0;
  const showHighPriceWarning = Number.isFinite(priceValue) && priceValue > 500;
  const [highPriceConfirmed, setHighPriceConfirmed] = useState(false);
  const canSave = valid && (!showHighPriceWarning || highPriceConfirmed);
  const uploadImage = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await uploadFoodAsset(file, 'food-menu-item', restaurant.id);
      setForm((current) => ({ ...current, imageUrl: uploaded?.url || current.imageUrl, imagePreviewUrl: uploaded?.preview_url || uploaded?.url || current.imagePreviewUrl }));
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.menuManager.imageError', 'Could not upload the image')));
    } finally {
      setUploading(false);
    }
  };
  return (<>
    <div className="fd-owner-editor-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <form className="fd-owner-editor" ref={dialogRef} data-catalog-dialog role="dialog" aria-modal="true" aria-label={editor.item ? t('food.menuManager.editItem', 'Edit item') : t('food.menuManager.newItem', 'New item')} onSubmit={(event) => { event.preventDefault(); if (canSave) onSave({ ...form, modifierGroups: pendingGroups }); }} data-track="ui.e0bc80ad9e.20">
        <header><div><p>{editor.item ? t('food.menuManager.editItem', 'Edit item') : t('food.menuManager.newItem', 'New item')}</p><h3>{form.name || t('food.menuManager.untitledItem', 'Untitled item')}</h3></div><button type="button" onClick={onClose} aria-label={t('food.common.close', 'Close')} data-track="ui.e0bc80ad9e.21">×</button></header>
        {editor.partialError && <p role="alert" className="fd-card-meta">{editor.partialError}</p>}
        <div className="fd-owner-editor-body">
          <div className="fd-menu-editor-grid">
            <div className="fd-field"><label htmlFor="menu-item-name">{t('food.merchant.itemName', 'Item name')} *</label><input id="menu-item-name" value={form.name} onChange={set('name')} maxLength={160} autoFocus /></div>
            <div className="fd-field"><label htmlFor="menu-item-price">{t('food.merchant.itemPrice', 'Price')} ({restaurant.currency_code}) *</label><input id="menu-item-price" value={form.price} onChange={(event) => { set('price')(event); setHighPriceConfirmed(false); }} type="number" min="0" step="0.01" inputMode="decimal" />
              {showZeroPriceWarning && <small className="fd-price-warning">{t('food.merchant.zeroPriceWarning', 'This item is priced at $0. Customers can order it for free.')}</small>}
              {showHighPriceWarning && (
                <span className="fd-price-warning">
                  <small>{t('food.merchant.highPriceWarning', 'That price looks like a typo. Did you mean {{suggested}}?', { suggested: formatFoodMoney(Math.round(priceValue / 100) * 100, restaurant.currency_code) })}</small>
                  <label className="fd-menu-manager-toggle"><input type="checkbox" checked={highPriceConfirmed} onChange={(event) => setHighPriceConfirmed(event.target.checked)} data-track="ui.e0bc80ad9e.22" />{t('food.merchant.highPriceConfirm', 'The price is correct')}</label>
                </span>
              )}
            </div>
          </div>
          <div className="fd-field"><label htmlFor="menu-item-description">{t('food.merchant.itemDescription', 'Description')}</label><textarea id="menu-item-description" value={form.description} onChange={set('description')} rows={3} maxLength={2000} /><WritingAssistant value={form.description} onChange={(description) => setForm((current) => ({ ...current, description }))} surface="menus" /></div>
          <div className="fd-menu-editor-grid">
            <div className="fd-field"><label htmlFor="menu-item-category">{t('food.merchant.itemCategory', 'Category')}</label><select id="menu-item-category" value={form.categoryId} onChange={set('categoryId')}><option value="">{t('food.merchant.noCategory', 'No category')}</option>{categories.filter((category) => category.is_active !== false).map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
            <div className="fd-field"><label htmlFor="menu-item-status">{t('food.menuManager.publishStatus', 'Publishing')}</label><select id="menu-item-status" value={form.publicationStatus} onChange={set('publicationStatus')}><option value="published">{t('food.catalog.published')}</option><option value="draft">{t('food.menuManager.draftNotVisible', 'Draft: not visible')}</option></select></div>
          </div>
          <div className="fd-menu-image-field">
            <div className="fd-menu-image-preview">{form.imageUrl ? <img src={form.imagePreviewUrl || form.imageUrl} alt="" /> : <span aria-hidden>📷</span>}</div>
            <div><label className="fd-btn fd-btn-secondary fd-btn-sm">{uploading ? t('food.common.saving', 'Uploading…') : t('food.menuManager.uploadPhoto', 'Upload photo')}<input type="file" accept="image/*" onChange={uploadImage} hidden disabled={uploading} /></label>{form.imageUrl && <button type="button" className="fd-btn fd-btn-ghost fd-btn-sm" onClick={() => setForm((current) => ({ ...current, imageUrl: '', imagePreviewUrl: '' }))} data-track="ui.e0bc80ad9e.23">{t('food.common.remove', 'Remove')}</button>}</div>
          </div>
          <details className="fd-menu-editor-advanced"><summary>{t('food.menuManager.dietaryDetails', 'Dietary details')}</summary><div className="fd-menu-editor-grid"><div className="fd-field"><label htmlFor="menu-item-tags">{t('food.menuManager.tags', 'Tags')}</label><input id="menu-item-tags" value={form.tags} onChange={set('tags')} placeholder="vegan, spicy, popular" /></div><div className="fd-field"><label htmlFor="menu-item-allergens">{t('food.menuManager.allergens', 'Allergens')}</label><input id="menu-item-allergens" value={form.allergens} onChange={set('allergens')} placeholder="milk, peanuts, wheat" /></div><div className="fd-field"><label htmlFor="menu-item-tax-rate">{t('food.menuManager.itemTaxRate', 'Item tax rate (%)')}</label><input id="menu-item-tax-rate" type="number" min="0" max="100" step="0.001" value={form.taxRatePercent} onChange={set('taxRatePercent')} placeholder={t('food.menuManager.taxRateInherit', 'Inherit store rate')} /></div><label className="fd-owner-switch"><input type="checkbox" checked={form.taxExempt} onChange={set('taxExempt')} data-track="ui.e0bc80ad9e.46" /><span><strong>{t('food.menuManager.taxExempt', 'Tax exempt')}</strong><small>{t('food.menuManager.taxExemptHint', 'Exclude this item from sales tax.')}</small></span></label></div></details>
          <label className="fd-owner-switch"><input type="checkbox" checked={form.isAvailable} onChange={set('isAvailable')} data-track="ui.e0bc80ad9e.24" /><span><strong>{t('food.menuManager.availableNow', 'Available for ordering')}</strong><small>{t('food.menuManager.availableHint', 'Turn this off to mark the item sold out without removing it.')}</small></span></label>
          {editor.item && <section className="fd-modifier-summary"><div className="fd-modifier-summary-head"><div><h4>{t('food.menuManager.optionsTitle', 'Options and modifiers')}</h4><p>{t('food.menuManager.optionsHint', 'Sizes, add-ons, sides, preparation choices, and extras.')}</p></div><button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => onModifier(null)} data-track="ui.e0bc80ad9e.25">+ {t('food.menuManager.addOptionGroup', 'Add group')}</button></div>{(editor.item.modifierGroups || []).map((group) => <div className="fd-modifier-summary-row" key={group.id}><div><strong>{group.name}</strong><span>{t('food.menuManager.optionsCount', '{{count}} options', { count: group.options?.length || 0 })}{group.isRequired ? ` · ${t('food.menuManager.required', 'Required')}` : ''}</span></div><div><button type="button" onClick={() => onModifier(group)} data-track="ui.e0bc80ad9e.26">{t('food.common.edit', 'Edit')}</button><button type="button" onClick={() => onDeleteModifier(group.id)} data-track="ui.e0bc80ad9e.27">{t('food.common.delete', 'Delete')}</button></div></div>)}</section>}
          {!editor.item && (
            <section className="fd-modifier-summary">
              <div className="fd-modifier-summary-head">
                <div><h4>{t('food.menuManager.optionsTitle', 'Options and modifiers')}</h4><p>{t('food.menuManager.optionsHint', 'Sizes, add-ons, sides, preparation choices, and extras.')}</p></div>
                <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setPendingEditor({ index: null, form: blankModifier() })} data-track="ui.e0bc80ad9e.28">
                  + {t('food.menuManager.addOptionGroup', 'Add group')}
                </button>
              </div>
              {pendingGroups.map((group, index) => (
                <div className="fd-modifier-summary-row" key={index}>
                  <div><strong>{group.name || t('food.menuManager.newOptionGroup', 'New option group')}</strong><span>{t('food.menuManager.optionsCount', '{{count}} options', { count: group.options.filter((option) => option.name.trim()).length })}{group.required ? ` · ${t('food.menuManager.required', 'Required')}` : ''}</span></div>
                  <div>
                    <button type="button" onClick={() => setPendingEditor({ index, form: group })} data-track="ui.e0bc80ad9e.29">{t('food.common.edit', 'Edit')}</button>
                    <button type="button" onClick={() => setPendingGroups((current) => current.filter((_, i) => i !== index))} data-track="ui.e0bc80ad9e.30">{t('food.common.delete', 'Delete')}</button>
                  </div>
                </div>
              ))}
              {pendingGroups.length === 0 && <p className="fd-card-meta">{t('food.merchant.noOptionGroups', 'No option groups yet. Add sizes, add-ons, or choices before saving.')}</p>}
            </section>
          )}
        </div>
        <footer><button type="button" className="fd-btn fd-btn-secondary" onClick={onClose} data-track="ui.e0bc80ad9e.31">{t('food.common.cancel', 'Cancel')}</button><button className="fd-btn" type="submit" disabled={!canSave || working || uploading} data-track="ui.e0bc80ad9e.32">{working ? t('food.common.saving', 'Saving…') : t('food.common.save', 'Save item')}</button></footer>
      </form>
    </div>
    {pendingEditor && (
      <ModifierEditor
        t={t}
        editor={pendingEditor}
        currency={restaurant.currency_code}
        working={false}
        onClose={() => setPendingEditor(null)}
        onSave={(groupForm) => {
          setPendingGroups((current) => (pendingEditor.index == null
            ? [...current, groupForm]
            : current.map((group, index) => (index === pendingEditor.index ? groupForm : group))));
          setPendingEditor(null);
        }}
      />
    )}
  </>);
}

function CategoryEditor({ t, editor, working, onClose, onSave, onDelete }) {
  const dialogRef = useCatalogDialog(onClose);
  const [form, setForm] = useState(editor);
  return <div className="fd-modal-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="fd-modal" ref={dialogRef} data-catalog-dialog role="dialog" aria-modal="true" aria-label={form.id ? t('food.menuManager.editCategory', 'Edit category') : t('food.menuManager.newCategory', 'New category')} onSubmit={(event) => { event.preventDefault(); if (form.name.trim()) onSave(form); }} data-track="ui.e0bc80ad9e.33"><h3>{form.id ? t('food.menuManager.editCategory', 'Edit category') : t('food.menuManager.newCategory', 'New category')}</h3><div className="fd-field"><label htmlFor="menu-category-name">{t('food.menuManager.categoryName', 'Category name')} *</label><input id="menu-category-name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} autoFocus maxLength={120} /></div><div className="fd-field"><label htmlFor="menu-category-description">{t('food.menuManager.categoryDescription', 'Description')}</label><textarea id="menu-category-description" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} rows={2} /></div>{form.id && <label className="fd-owner-switch"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm((current) => ({ ...current, isActive: event.target.checked }))} data-track="ui.e0bc80ad9e.34" /><span><strong>{t('food.menuManager.categoryVisible', 'Category visible')}</strong><small>{t('food.menuManager.categoryVisibleHint', 'Hidden categories and their items do not appear to customers.')}</small></span></label>}{form.id && form.itemCount > 0 && <p className="fd-helper-text">{t('food.menuManager.categoryDeleteHint', 'This category contains items. Hide it to remove it from the customer menu, or move its items before deleting it.')}</p>}<div className="fd-row" style={{ justifyContent: 'space-between' }}>{form.id && form.itemCount === 0 ? <button type="button" className="fd-btn fd-btn-danger" onClick={() => onDelete(form.id)} data-track="ui.e0bc80ad9e.35">{t('food.menuManager.deleteEmptyCategory', 'Delete empty category')}</button> : <span />}<span className="fd-row"><button type="button" className="fd-btn fd-btn-secondary" onClick={onClose} data-track="ui.e0bc80ad9e.36">{t('food.common.cancel', 'Cancel')}</button><button className="fd-btn" disabled={!form.name.trim() || working} data-track="ui.e0bc80ad9e.37">{t('food.common.save', 'Save')}</button></span></div></form></div>;
}

function ModifierEditor({ t, editor, currency, working, onClose, onSave }) {
  const dialogRef = useCatalogDialog(onClose);
  const [form, setForm] = useState(editor.form);
  const updateOption = (index, patch) => setForm((current) => ({ ...current, options: current.options.map((option, optionIndex) => optionIndex === index ? { ...option, ...patch } : option) }));
  const valid = form.name.trim() && form.options.some((option) => option.name.trim());
  return <div className="fd-owner-editor-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="fd-owner-editor fd-modifier-editor" ref={dialogRef} data-catalog-dialog role="dialog" aria-modal="true" aria-label={t('food.menuManager.optionGroup', 'Option group')} onSubmit={(event) => { event.preventDefault(); if (valid) onSave(form); }} data-track="ui.e0bc80ad9e.38"><header><div><p>{t('food.menuManager.optionGroup', 'Option group')}</p><h3>{form.name || t('food.menuManager.newOptionGroup', 'New option group')}</h3></div><button type="button" onClick={onClose} aria-label={t('food.common.close')} data-track="ui.e0bc80ad9e.39">×</button></header><div className="fd-owner-editor-body"><div className="fd-field"><label htmlFor="modifier-name">{t('food.menuManager.groupName', 'Group name')} *</label><input id="modifier-name" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Choose a size" autoFocus /></div><div className="fd-menu-editor-grid"><label className="fd-owner-switch"><input type="checkbox" checked={form.required} onChange={(event) => setForm((current) => ({ ...current, required: event.target.checked }))} data-track="ui.e0bc80ad9e.40" /><span><strong>{t('food.menuManager.customerMustChoose', 'Customer must choose')}</strong><small>{t('food.menuManager.requiredChoiceHint', 'At least one option will be required.')}</small></span></label><div className="fd-field"><label htmlFor="modifier-max">{t('food.merchant.maxSelect', 'Maximum selections')}</label><input id="modifier-max" type="number" min="1" max="30" value={form.maxSelect} onChange={(event) => setForm((current) => ({ ...current, maxSelect: event.target.value }))} /></div></div><div className="fd-modifier-options-head"><h4>{t('food.menuManager.optionRows', 'Options')}</h4><button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => setForm((current) => ({ ...current, options: [...current.options, { name: '', price: '', isAvailable: true }] }))} data-track="ui.e0bc80ad9e.41">+ {t('food.menuManager.addOption', 'Add option')}</button></div><div className="fd-modifier-option-list">{form.options.map((option, index) => <div className="fd-modifier-option-row" key={index}><input aria-label={t('food.menuManager.optionName', 'Option name')} value={option.name} onChange={(event) => updateOption(index, { name: event.target.value })} placeholder="Large" /><div className="fd-modifier-price-input"><span>{currency}</span><input aria-label={t('food.menuManager.extraPrice', 'Extra price')} type="number" step="0.01" value={option.price} onChange={(event) => updateOption(index, { price: event.target.value })} placeholder="0.00" /></div><label title={t('food.menuManager.optionAvailable', 'Available')}><input type="checkbox" checked={option.isAvailable} onChange={(event) => updateOption(index, { isAvailable: event.target.checked })} data-track="ui.e0bc80ad9e.42" /></label><button type="button" aria-label={t('food.common.remove', 'Remove')} onClick={() => setForm((current) => ({ ...current, options: current.options.filter((_, optionIndex) => optionIndex !== index) }))} data-track="ui.e0bc80ad9e.43">×</button></div>)}</div></div><footer><button type="button" className="fd-btn fd-btn-secondary" onClick={onClose} data-track="ui.e0bc80ad9e.44">{t('food.common.cancel', 'Cancel')}</button><button className="fd-btn" disabled={!valid || working} data-track="ui.e0bc80ad9e.45">{working ? t('food.common.saving', 'Saving…') : t('food.common.save', 'Save group')}</button></footer></form></div>;
}

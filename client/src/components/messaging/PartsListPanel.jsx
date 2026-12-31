import ChatActionDialog from './ChatActionDialog';
import React, { useCallback, useEffect, useState,useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus, Search, ShoppingCart, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import WorkList from '../workList/WorkList';
import { cartApi, jobKitsApi, marketplaceApi, shareApi } from '../../api/marketplaceApi';
import { createMessageRequestId } from '../../lib/messageRequestId';
import { SuggestDropdown } from '../SuggestDropdown';
import '../helperProfile/chat/MessengerDock.css';
import './PartsListPanel.css';

function formatMoney(cents, currency, locale) {
  const amount = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: /^[A-Za-z]{3}$/.test(String(currency || '')) ? String(currency).toUpperCase() : 'USD',
    }).format(amount);
  } catch {
    return `$${amount.toFixed(2)}`;
  }
}

function kitLabel(t, jobType) {
  return t(`partsList.kits.${jobType}.label`, { defaultValue: jobType });
}

/**
 * Provider UI: pick a job kit, review the draft parts cart, share it into the thread.
 * Prices shown are the live DB prices returned by the job-kit build endpoint.
 */
export default function PartsListPanel({
  open = false,
  onClose,
  conversationId = null,
  jobId = null,
  onShared,
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const locale = i18n.language || 'en';
  const [step, setStep] = useState('pick'); // pick | review
  const [kits, setKits] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedJobType, setSelectedJobType] = useState(null);
  const [building, setBuilding] = useState(false);
  const [draft, setDraft] = useState(null); // { cartId, name, currency, items, omitted }
  const [error, setError] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [addingId, setAddingId] = useState(null);
  const [mutating, setMutating] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [removedItem, setRemovedItem] = useState(null);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateSaved, setTemplateSaved] = useState(false);

  const loadKits = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await jobKitsApi.listKits();
      setKits(Array.isArray(data?.kits) ? data.kits : []);
    } catch {
      setError(t('partsList.loadFailed'));
      setKits([]);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (open) {
      setStep('pick');
      setSelectedJobType(null);
      setDraft(null);
      setSearchQuery('');
      setSearchResults([]);
      setError(null);
      loadKits();
    }
  }, [open, loadKits]);

  const buildDraft = async () => {
    if (!selectedJobType) return;
    setBuilding(true);
    setError(null);
    try {
      const { data } = await jobKitsApi.buildKit(selectedJobType, {
        name: t('partsList.defaultName', { kit: kitLabel(t, selectedJobType) }),
        jobId: jobId || undefined,
      });
      setDraft({
        cartId: data.cartId,
        name: data.name,
        currency: data.currency || 'USD',
        items: Array.isArray(data.items) ? data.items : [],
        omitted: Array.isArray(data.omitted) ? data.omitted : [],
      });
      setStep('review');
    } catch {
      setError(t('partsList.buildFailed'));
    } finally {
      setBuilding(false);
    }
  };

  const refreshLine = (item, quantity) => ({
    ...item,
    quantity,
    lineTotalCents: quantity * (Number(item.unitPriceCents) || 0),
  });

  const removeItem = async (item) => {
    if (!draft?.cartId || mutating) return;
    setMutating(true);
    setError(null);
    try {
      await cartApi.removeItem(draft.cartId, item.id);
      setRemovedItem(item);
      setDraft((d) => (d ? { ...d, items: d.items.filter((it) => it.id !== item.id) } : d));
    } catch {
      setError(t('partsList.buildFailed'));
    } finally {
      setMutating(false);
    }
  };

  const updateQuantity = async (item, delta) => {
    if (!draft?.cartId || mutating) return;
    const nextQty = (Number(item.quantity) || 1) + delta;
    if (nextQty < 1) {
      removeItem(item);
      return;
    }
    setMutating(true);
    setError(null);
    try {
      await cartApi.updateItem(draft.cartId, item.id, nextQty);
      setDraft((d) => (d ? { ...d, items: d.items.map((it) => (it.id === item.id ? refreshLine(it, nextQty) : it)) } : d));
    } catch {
      setError(t('partsList.buildFailed'));
    } finally {
      setMutating(false);
    }
  };

  const search = async (overrideQuery) => {
    const q = (overrideQuery ?? searchQuery).trim();
    if (!q || searching) return;
    setSearching(true);
    try {
      const { data } = await marketplaceApi.searchProducts(q, null, null, null, 1, 8);
      setSearchResults(data?.data || data?.products || []);
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  // Debounced typeahead suggestions as the user types. The explicit search
  // button / Enter behavior below stays unchanged.
  const [suggestItems, setSuggestItems] = useState([]);
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setSuggestItems([]);
      return undefined;
    }
    const timer = setTimeout(async () => {
      try {
        const { data } = await marketplaceApi.searchProducts(q, null, null, null, 1, 6);
        const products = data?.data || data?.products || [];
        setSuggestItems(
          products.map((p) => ({
            id: `product:${p.id}`,
            title: p.name || '',
            meta: formatMoney(p.price_cents, p.currency || draft?.currency, locale),
            product: p,
          }))
        );
      } catch {
        setSuggestItems([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery, draft, locale]);

  const addProduct = async (product) => {
    if (!draft?.cartId || addingId) return;
    const existing = draft.items.find((it) => String(it.productId) === String(product.id));
    if (existing) {
      updateQuantity(existing, 1);
      return;
    }
    setAddingId(product.id);
    setError(null);
    try {
      const { data } = await cartApi.addItem(draft.cartId, product.id, 1);
      const unitPriceCents = Number(product.price_cents) || 0;
      const quantity = Number(data?.quantity) || 1;
      setDraft((d) => (d ? {
        ...d,
        items: [...d.items, {
          id: data?.id || data?.item?.id || `local-${product.id}-${Date.now()}`,
          productId: product.id,
          name: product.name,
          quantity,
          unitPriceCents,
          lineTotalCents: quantity * unitPriceCents,
          notes: '',
          imageUrl: product.product_image_url || '',
        }],
      } : d));
    } catch {
      setError(t('partsList.buildFailed'));
    } finally {
      setAddingId(null);
    }
  };

  const shareOperation=useRef(null);
  const share = async () => {
    if (!draft?.cartId || sharing) return;
    setSharing(true);
    setError(null);
    try {
      const { data } = await shareApi.shareCart(
        draft.cartId,
        null,
        true,
        undefined,
        conversationId,
        (shareOperation.current?.cartId===draft.cartId&&shareOperation.current?.conversationId===conversationId?shareOperation.current:(shareOperation.current={cartId:draft.cartId,conversationId,id:createMessageRequestId()})).id,
      );
      shareOperation.current=null;
      onShared?.(data);
      onClose?.();
    } catch {
      setError(t('partsList.shareFailed'));
    } finally {
      setSharing(false);
    }
  };

  const undoRemove = async () => {
    if (!removedItem || !draft?.cartId) return;
    const item = removedItem;
    setRemovedItem(null);
    await addProduct({ id: item.productId, name: item.name, price_cents: item.unitPriceCents, product_image_url: item.imageUrl });
    if ((Number(item.quantity) || 1) > 1) {
      // Re-add lands at quantity 1; restore the removed quantity.
      setDraft((d) => (d ? {
        ...d,
        items: d.items.map((it) => (String(it.productId) === String(item.productId)
          ? refreshLine(it, Number(item.quantity) || 1) : it)),
      } : d));
    }
  };

  const saveTemplate = async () => {
    if (!draft?.cartId || savingTemplate) return;
    setSavingTemplate(true);
    setError(null);
    try {
      await cartApi.saveAsTemplate(draft.cartId, draft.name);
      setTemplateSaved(true);
    } catch {
      setError(t('partsList.buildFailed'));
    } finally {
      setSavingTemplate(false);
    }
  };

  if (!open) return null;

  const subtotalCents = draft
    ? draft.items.reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unitPriceCents) || 0), 0)
    : 0;

  return (
    <ChatActionDialog onClose={onClose} busy={building || sharing} className="quote-share-panel parts-list-panel" aria-label={t('partsList.title')}>
      <header className="quote-share-panel__head">
        <h3>
          <ShoppingCart className="w-4 h-4" aria-hidden />
          {step === 'pick' ? t('partsList.title') : t('partsList.reviewTitle')}
        </h3>
        <button type="button" className="quote-share-panel__close" disabled={building || sharing} onClick={onClose} aria-label={t('common.close')} data-track="ui.36964654c6.1">
          <X className="w-4 h-4" />
        </button>
      </header>

      <div className="quote-share-panel__body">
        {step === 'pick' ? (
          <>
            <p className="parts-list-panel__subtitle">{t('partsList.pickKit')}</p>
            {loading ? (
              <p className="quote-share-panel__muted">
                <Loader2 className="w-4 h-4 animate-spin" /> {t('common.loading')}
              </p>
            ) : kits.length === 0 && !error ? (
              <p className="quote-share-panel__muted">{t('partsList.empty')}</p>
            ) : (
              <ul className="quote-share-panel__list">
                {kits.map((kit) => {
                  const label = kitLabel(t, kit.jobType);
                  const disabled = !kit.buildable;
                  return (
                    <li key={kit.jobType}>
                      <label className={`${selectedJobType === kit.jobType ? 'is-selected' : ''}${disabled ? ' is-disabled' : ''}`}>
                        <input
                          type="radio"
                          name="parts-kit-pick"
                          checked={selectedJobType === kit.jobType}
                          disabled={disabled}
                          onChange={() => setSelectedJobType(kit.jobType)} data-track="ui.36964654c6.2"
                        />
                        <span className="quote-share-panel__pick-main">
                          <strong>{label}</strong>
                          <small>{t(`partsList.kits.${kit.jobType}.hint`)}</small>
                          <small>
                            {Number(kit.availableCount) || 0}/{Number(kit.itemCount) || 0}
                            {' · '}
                            {t('partsList.estimatedTotal')}: {formatMoney(kit.estimatedTotalCents, kit.currency, locale)}
                          </small>
                          {disabled && (
                            <small className="parts-list-panel__unavailable">{t('partsList.kitUnavailable')}</small>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : (
          <>
            {draft && draft.omitted.length > 0 && (
              <p className="parts-list-panel__note" role="note">
                {t('partsList.omittedNote', { count: draft.omitted.length })}
              </p>
            )}
            <WorkList
              hideHead
              title={draft?.name || t('partsList.reviewTitle')}
              subtitle={t('partsList.approvalPending')}
              rows={[
                ...(draft?.items || []).map((item) => ({
                  id: item.id,
                  imageUrl: item.imageUrl,
                  title: item.name,
                  statusLabel: t('partsList.available'),
                  statusTone: 'good',
                  note: item.notes || null,
                  requiredLabel: item.notes ? t('partsList.required') : null,
                  supplierLabel: item.source ? t('partsList.suppliedBy', { seller: item.source }) : null,
                  stockLabel: item.stockQuantity != null
                    ? t(item.stockQuantity <= 5 ? 'partsList.lowStock' : 'partsList.inStock', { count: item.stockQuantity })
                    : null,
                  contextLabel: item.category || null,
                  approvalLabel: t('partsList.approvalPending'),
                  quantity: item.quantity,
                  unitLabel: formatMoney(item.unitPriceCents, draft.currency, locale),
                  lineLabel: formatMoney(item.lineTotalCents, draft.currency, locale),
                  raw: item,
                })),
                ...(draft?.omitted || []).map((item, index) => ({
                  id: `omitted-${item.sku || index}`,
                  title: item.productName || item.sku,
                  statusLabel: t('partsList.unavailable'),
                  statusTone: 'bad',
                  requiredLabel: t('partsList.required'),
                  quantity: item.quantity,
                  editable: false,
                })),
              ]}
              emptyLabel={t('partsList.empty')}
              onQuantity={(row, delta) => updateQuantity(row.raw, delta)}
              onRemove={(row) => removeItem(row.raw)}
              removedLabel={removedItem ? t('partsList.removedItem', { name: removedItem.name }) : null}
              onUndoRemove={undoRemove}
              mutating={mutating}
              rail={draft ? {
                lines: [
                  { label: t('partsList.itemsCount'), value: String(draft.items.reduce((n, it) => n + (Number(it.quantity) || 0), 0)) },
                  { label: t('partsList.subtotal'), value: formatMoney(subtotalCents, draft.currency, locale), emphasis: true },
                  { label: t('partsList.taxUnknown'), unknown: true },
                ],
                note: templateSaved ? t('partsList.templateSaved') : t('partsList.returnsNote'),
                primary: {
                  label: t('partsList.checkout'),
                  disabled: draft.items.length === 0,
                  onClick: () => { onClose?.(); navigate(`/cart/${draft.cartId}`); },
                },
                secondary: {
                  label: sharing ? t('partsList.sharing') : t('partsList.share'),
                  disabled: sharing || draft.items.length === 0,
                  onClick: share,
                },
                quiet: {
                  label: t('partsList.saveTemplate'),
                  disabled: savingTemplate || draft.items.length === 0,
                  onClick: saveTemplate,
                },
              } : null}
            />
            <div className="parts-list-panel__add">
              <div className="parts-list-panel__search-row">
                <SuggestDropdown
                  id="parts-list-search"
                  items={suggestItems}
                  value={searchQuery}
                  onQueryChange={setSearchQuery}
                  onSelect={(item) => {
                    const name = item?.title || '';
                    setSearchQuery(name);
                    search(name);
                  }}
                  recentsKey="oxsteed_parts_search_recents"
                  placeholder={t('partsList.searchPlaceholder')}
                  ariaLabel={t('partsList.searchPlaceholder')}
                  className="parts-list-panel__suggest"
                />
                <button type="button" onClick={() => search()} disabled={searching || !searchQuery.trim()} aria-label={t('common.search')} data-track="ui.36964654c6.6">
                  {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                </button>
              </div>
              {searchResults.length > 0 && (
                <ul className="parts-list-panel__results">
                  {searchResults.map((product) => (
                    <li key={product.id}>
                      <span>
                        {product.name}
                        <small>{formatMoney(product.price_cents, product.currency || draft?.currency, locale)}</small>
                      </span>
                      <button type="button" onClick={() => addProduct(product)} disabled={addingId === product.id} data-track="ui.36964654c6.7">
                        {addingId === product.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                        {t('partsList.addItem')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>

      {error && (
        <p className="quote-share-panel__error" role="alert">
          {error}
        </p>
      )}

      <footer className="quote-share-panel__foot">
        <button type="button" className="quote-share-panel__cancel" onClick={onClose} disabled={building || sharing} data-track="ui.36964654c6.8">
          {t('common.cancel')}
        </button>
        {step === 'pick' ? (
          <button type="button" className="quote-share-panel__send" onClick={buildDraft} disabled={building || !selectedJobType} data-track="ui.36964654c6.9">
            {building ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
            {t('partsList.build')}
          </button>
        ) : null}
      </footer>
    </ChatActionDialog>
  );
}

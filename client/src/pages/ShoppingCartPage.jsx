import { copyOrSelect } from '../utils/copyOrSelect.mjs';
import { useModalFocus } from '../hooks/useModalFocus';
import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Copy, ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import PageMeta from '../components/PageMeta';
import PageLoadingState from '../components/PageLoadingState';
import useShoppingCart from '../hooks/useShoppingCart';
import { shareApi } from '../api/marketplaceApi';
import '../styles/ShoppingCartPage.css';
import { formatMoney } from '../shared/money.js';
import { marketplaceCategoryLabel } from '../utils/marketplaceCategories';
import WorkList from '../components/workList/WorkList';

export default function ShoppingCartPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { cartId } = useParams();
  const {
    cart,
    items,
    loading,
    error,
    fetchCart,
    addItem,
    updateItem,
    removeItem,
    updateCart,
    saveAsTemplate,
    shareCart,
    calculateTotals,
    isItemPending,
  } = useShoppingCart(cartId);

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [showShareModal, setShowShareModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [shareUrl, setShareUrl] = useState('');
  const [sharedCartId, setSharedCartId] = useState('');
  const shareDialog = useModalFocus(showShareModal,()=>setShowShareModal(false));
  const templateDialog = useModalFocus(showTemplateModal,()=>setShowTemplateModal(false));
  const [removedItem, setRemovedItem] = useState(null);
  const [undoing, setUndoing] = useState(false);
  useEffect(() => { setRemovedItem(null); }, [cartId]);

  useEffect(() => {
    if (cart) {
      setEditName(cart.name || '');
      setEditDescription(cart.description || '');
    }
  }, [cart]);

  const handleUpdateCart = async () => {
    try {
      await updateCart(editName, editDescription);
      setIsEditing(false);
    } catch (err) {
      // Error already shown in hook
    }
  };

  const handleSaveAsTemplate = async () => {
    if (!templateName.trim()) {
      toast.error(t('marketplace.templateNameRequired'));
      return;
    }

    try {
      await saveAsTemplate(templateName);
      setShowTemplateModal(false);
      setTemplateName('');
      toast.success(t('marketplace.templateSaved'));
    } catch (err) {
      // Error already shown in hook
    }
  };

  const handleShareCart = async () => {
    try {
      const response = await shareCart(null, true);
      setShareUrl(response.shareUrl);
      setSharedCartId(response.sharedCartId);
      setShowShareModal(true);
    } catch (err) {
      // Error already shown in hook
    }
  };

  const copyShareLink = async () => {
    const copied = await copyOrSelect(shareUrl,{select:()=>{const input=shareDialog.current?.querySelector('input'); input?.focus();input?.select();}});
    if(copied) toast.success(t('marketplace.linkCopied'));
    else toast.error(t('delivery.tracking.customer.copyFailed'));
  };

  const totals = calculateTotals();

  if (loading) {
    return <PageLoadingState />;
  }

  if (!cart && error) {
    return (
      <div className="scp-empty" role="alert">
        <p>{t('common.sectionLoadFailed')}</p>
        <button onClick={() => fetchCart()} className="scp-back-btn" data-track-private>
          {t('common.retry')}
        </button>
      </div>
    );
  }

  if (!cart) {
    return (
      <div className="scp-empty">
        <p>{t('marketplace.cartNotFound')}</p>
        <button onClick={() => navigate('/products')} className="scp-back-btn" data-track="ui.21ecd8206a.1">
          <ArrowLeft size={16} />
          {t('common.goBack')}
        </button>
      </div>
    );
  }

  return (
    <>
      <PageMeta title={cart.name || t('marketplace.myCart')} />

      <div className="scp-container">
        {/* Header */}
        <div className="scp-header">
          <button aria-label={t("common.back")} onClick={() => navigate(-1)} className="scp-back-btn" data-track="ui.21ecd8206a.2">
            <ArrowLeft size={20} />
          </button>
          <div className="scp-header-content">
            {isEditing ? (
              <div className="scp-edit-header">
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="scp-edit-name"
                  placeholder={t('marketplace.cartName')}
                />
                <textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="scp-edit-description"
                  placeholder={t('marketplace.cartDescription')}
                  rows="2"
                />
                <div className="scp-edit-actions">
                  <button
                    onClick={() => setIsEditing(false)}
                    className="scp-edit-btn-cancel" data-track="ui.21ecd8206a.3"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    onClick={handleUpdateCart}
                    className="scp-edit-btn-save" data-track="ui.21ecd8206a.4"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <h1>{cart.name}</h1>
                  {cart.description && (
                    <p className="scp-description">{cart.description}</p>
                  )}
                </div>
                <button
                  onClick={() => setIsEditing(true)}
                  className="scp-edit-btn" data-track="ui.21ecd8206a.5"
                >
                  {t('common.edit')}
                </button>
                {/* G1-B6: the merchant return queue lives where the helper
                    already works (their carts), not on a page nobody visits. */}
                <button
                  onClick={() => navigate('/marketplace/returns')}
                  className="scp-edit-btn" data-track="ui.21ecd8206a.16"
                >
                  {t('marketplace.viewReturnRequests')}
                </button>
              </>
            )}
          </div>
        </div>

        <WorkList
          mutating={undoing}
          hideHead
          title={cart.name}
          subtitle={cart.description || null}
          rows={items.map((item) => ({
            id: item.id,
            imageUrl: item.product_image_url,
            title: item.variant_label ? `${item.product_name} · ${item.variant_label}` : item.product_name,
            note: item.notes || null,
            statusLabel: item.is_available === false ? t('partsList.unavailable') : t('partsList.available'),
            statusTone: item.is_available === false ? 'bad' : 'good',
            requiredLabel: item.notes ? t('partsList.required') : null,
            supplierLabel: item.source ? t('partsList.suppliedBy', { seller: item.source }) : null,
            contextLabel: item.category ? marketplaceCategoryLabel(t, item.category) : null,
            quantity: item.quantity,
            unitLabel: formatMoney(item.unit_price_cents || 0, cart.currency || 'USD', i18n.language),
            lineLabel: formatMoney((item.unit_price_cents || 0) * item.quantity, cart.currency || 'USD', i18n.language),
            raw: item,
            mutating: isItemPending(item.id),
          }))}
          emptyLabel={t('marketplace.noItems')}
          onQuantity={(row, delta) => { updateItem(row.raw.id, Math.max(1, row.raw.quantity + delta)).catch(() => {}); }}
          onRemove={async (row) => { try { await removeItem(row.raw.id); setRemovedItem(row.raw); } catch { /* hook reports rejection */ } }}
          removedLabel={removedItem ? t('partsList.removedItem', { name: removedItem.product_name }) : null}
          onUndoRemove={async () => {
            if (undoing || !removedItem) return;
            const item = removedItem;
            setUndoing(true);
            try {
              await addItem(item.product_id, item.quantity, item.notes || undefined);
              setRemovedItem(current => current === item ? null : current);
            } catch { /* retain undo after a failed restore */ }
            finally { setUndoing(false); }
          }}
          rail={items.length === 0 ? null : {
            lines: [
              { label: t('marketplace.subtotal'), value: formatMoney(totals.subtotal, cart.currency || 'USD', i18n.language) },
              { label: t('partsList.taxUnknown'), unknown: true },
              { label: t('marketplace.total'), unknown: true, emphasis: true },
            ],
            note: t('partsList.returnsNote'),
            primary: items.length > 0 ? {
              label: t('marketplace.proceedToCheckout'),
              onClick: () => navigate(`/checkout/${cartId}`),
            } : null,
            secondary: { label: t('marketplace.shareCart'), onClick: handleShareCart },
            quiet: { label: t('marketplace.saveAsTemplate'), onClick: () => setShowTemplateModal(true) },
          }}
        />

        {/* Share Modal */}
        {showShareModal && shareUrl && (
          <div className="scp-modal-overlay" onClick={() => setShowShareModal(false)}>
            <div className="scp-modal" role="dialog" aria-modal="true" aria-labelledby="share-cart-title" tabIndex={-1} ref={shareDialog} onClick={(e) => e.stopPropagation()}>
              <h2 id="share-cart-title">{t('marketplace.shareYourCart')}</h2>
              <p>{t('marketplace.shareInstructions')}</p>

              <div className="scp-share-link-container">
                <input
                  type="text"
                  value={shareUrl}
                  readOnly
                  aria-label={t("marketplace.shareYourCart")}
                  className="scp-share-link-input"
                />
                <button onClick={copyShareLink} className="scp-copy-btn" data-track="ui.21ecd8206a.12">
                  <Copy size={18} />
                  {t('common.copy')}
                </button>
              </div>

              <button
                onClick={() => setShowShareModal(false)}
                className="scp-modal-close-btn" data-track="ui.21ecd8206a.13"
              >
                {t('common.close')}
              </button>
            </div>
          </div>
        )}

        {/* Template Modal */}
        {showTemplateModal && (
          <div className="scp-modal-overlay" onClick={() => setShowTemplateModal(false)}>
            <div className="scp-modal" role="dialog" aria-modal="true" aria-labelledby="save-template-title" tabIndex={-1} ref={templateDialog} onClick={(e) => e.stopPropagation()}>
              <h2 id="save-template-title">{t('marketplace.saveAsTemplate')}</h2>
              <input
                type="text"
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder={t('marketplace.templateNamePlaceholder')}
                className="scp-modal-input"
                aria-label={t("marketplace.templateNamePlaceholder")}
              />
              <div className="scp-modal-actions">
                <button
                  onClick={() => setShowTemplateModal(false)}
                  className="scp-modal-btn-cancel" data-track="ui.21ecd8206a.14"
                >
                  {t('common.cancel')}
                </button>
                <button
                  onClick={handleSaveAsTemplate}
                  className="scp-modal-btn-save" data-track="ui.21ecd8206a.15"
                >
                  {t('common.save')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

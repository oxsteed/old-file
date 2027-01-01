/**
 * Product Management Tab
 * Business owner interface for managing product catalog, inventory, and variants.
 * Used as a tab inside BusinessHubPage.
 */

import MarketplaceFulfillmentPanel from '../marketplace/MarketplaceFulfillmentPanel';
import RetailSettlementReviewPanel from './RetailSettlementReviewPanel';
import MarketplaceMerchantReturns from '../business/MarketplaceMerchantReturns';
import React, { useState, useCallback } from 'react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Eye, Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import '../../styles/ProductManagement.css';
import QuickAddRow, { autoSku } from '../quick/QuickAddRow';
import WritingAssistant from '../writing/WritingAssistant';
import WorkspaceRoomState from './WorkspaceRoomState';
import BusinessWorkspaceDialog from './BusinessWorkspaceDialog';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';

const EMPTY_PRODUCT = { name: '', category: '', description: '', price: '', cost: '', sku: '' };
const EMPTY_VARIANT = { variantName: '', sku: '', priceAdjustment: 0, stock: 0, reorderLevel: 10 };
function displayProductPrice(value, t) {
  // Presentation only. Preserve the catalogue's existing two-digit display,
  // but do not invent a zero for missing or malformed prices.
  const numeric = typeof value === 'number' || (typeof value === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(value.trim()));
  const amount = numeric ? Number(value) : NaN;
  return Number.isFinite(amount) ? `$${amount.toFixed(2)}` : t('businessHub.financialAmountUnavailable');
}
function requireRows(data) {
  if (!Array.isArray(data) || data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid product workspace response');
  return data;
}

export function ProductManagement({ businessId, scopeKey, canManageMarketplace=false,canViewRetailEvidence=false }) {
  const { t } = useTranslation();
  const [showNewProductModal, setShowNewProductModal] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState(null);
  const [showVariantModal, setShowVariantModal] = useState(false);
  const [productForm, setProductForm] = useState(EMPTY_PRODUCT);
  const [variantForm, setVariantForm] = useState(EMPTY_VARIANT);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const readProducts = useCallback(async () => {
    const res = await api.get(`/businesses/${businessId}/products`, { params: { limit: 100 } });
    return requireRows(res.data?.data);
  }, [businessId]);
  const productsResource = useWorkspaceResource({ scopeKey: scopeKey || businessId, enabled: Boolean(businessId), read: readProducts });
  const products = productsResource.data || [];
  const selectedProduct = products.find(row => String(row.id) === String(selectedProductId));
  const loadProducts = productsResource.reload;
  const readAlerts = useCallback(async () => {
    const res = await api.get(`/businesses/${businessId}/products/alerts/low-stock`);
    return requireRows(res.data?.data);
  }, [businessId]);
  const alertsResource = useWorkspaceResource({ scopeKey: scopeKey || businessId, enabled: Boolean(businessId), read: readAlerts });
  const lowStockAlerts = alertsResource.data || [];
  const loadLowStockAlerts = alertsResource.reload;
  const readHistory = useCallback(async () => {
    const res = await api.get(`/businesses/${businessId}/products/${selectedProductId}/stock-history`);
    return requireRows(res.data?.data);
  }, [businessId, selectedProductId]);
  const historyResource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey || businessId, selectedProductId]), enabled: Boolean(businessId && selectedProduct), read: readHistory });
  const stockHistory = historyResource.data || [];
  function openProduct() { setProductForm(EMPTY_PRODUCT); setFormError(''); setShowNewProductModal(true); }
  function openVariant(product) { setSelectedProductId(product.id); setVariantForm(EMPTY_VARIANT); setFormError(''); setShowVariantModal(true); }

  const handleCreateProduct = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!productForm.name || !productForm.category || !productForm.sku) {
      setFormError(t('common.fillRequiredFields'));
      return;
    }
    setBusy(true); setFormError('');
    try {
      await api.post(`/businesses/${businessId}/products`, {
        name:        productForm.name,
        category:    productForm.category,
        description: productForm.description,
        price:       parseFloat(productForm.price),
        cost:        productForm.cost ? parseFloat(productForm.cost) : 0,
        sku:         productForm.sku,
      });
      setProductForm(EMPTY_PRODUCT);
      setShowNewProductModal(false);
      toast.success(t('products.created'));
      await loadProducts(); await loadLowStockAlerts();
    } catch (err) {
      setFormError(err?.response?.data?.error || t('common.errorCreating'));
    } finally { setBusy(false); }
  };

  const handleDeleteProduct = async (productId) => {
    if (!window.confirm(t('common.confirmDeleteProduct'))) return;
    try {
      await api.delete(`/businesses/${businessId}/products/${productId}`);
      if (selectedProduct?.id === productId) setSelectedProductId(null);
      await loadProducts(); await loadLowStockAlerts();
      toast.success(t('common.deleted'));
    } catch {
      toast.error(t('common.failedToDelete'));
    }
  };

  const handleCreateVariant = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!selectedProduct || !variantForm.variantName || !variantForm.sku) {
      setFormError(t('common.fillRequiredFields'));
      return;
    }
    setBusy(true); setFormError('');
    try {
      await api.post(
        `/businesses/${businessId}/products/${selectedProduct.id}/variants`,
        {
          variantName:     variantForm.variantName,
          sku:             variantForm.sku,
          priceAdjustment: parseFloat(variantForm.priceAdjustment),
          stock:           parseInt(variantForm.stock),
          reorderLevel:    parseInt(variantForm.reorderLevel),
        }
      );
      setVariantForm(EMPTY_VARIANT);
      setShowVariantModal(false);
      await loadProducts(); await loadLowStockAlerts();
      toast.success(t('products.variantCreated'));
    } catch (err) {
      setFormError(err?.response?.data?.error || t('common.errorCreating'));
    } finally { setBusy(false); }
  };

  const handleUpdateInventory = async (variantId, quantityChange, reason) => {
    try {
      await api.put(
        `/businesses/${businessId}/products/${selectedProduct.id}/variants/${variantId}/inventory`,
        { quantityChange: parseInt(quantityChange), reason }
      );
      loadProducts();
      loadLowStockAlerts();
      toast.success(t('inventory.updated'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('common.failedToUpdate'));
    }
  };

  return (
    <div className="product-management">
      {/* Header */}
      <div className="pm-header">
        <h2>{t('products.management')}</h2>
        <button className="pm-btn-primary" onClick={openProduct} data-track="ui.4585c3174b.1">
          + {t('products.addProduct')}
        </button>
      </div>

      <QuickAddRow
        label={t('quickAdd.product')}
        withCategory
        onAdd={async ({ name, price, category }) => {
          try {
            await api.post(`/businesses/${businessId}/products`, {
              name, category: category || t('quickAdd.generalCategory'), description: '', price, cost: 0, sku: autoSku(name),
            });
            await loadProducts(); await loadLowStockAlerts();
            toast.success(t('products.created'));
            return true;
          } catch (err) {
            toast.error(err?.response?.data?.error || t('quickAdd.failed'));
            return false;
          }
        }}
      />

      {/* Low Stock Alerts */}
      <section aria-label={t('inventory.lowStockAlerts')}>
      <WorkspaceRoomState resource={alertsResource} loadingLabel={t('common.loading')}>
      {lowStockAlerts.length > 0 && (
        <div className="pm-alerts">
          <h3>⚠️ {t('inventory.lowStockAlerts')} ({lowStockAlerts.length})</h3>
          <div className="pm-alert-list">
            {lowStockAlerts.map(alert => (
              <div key={alert.variantId} className="pm-alert-item">
                <span><strong>{alert.productName}</strong>: {alert.variantName} <small>({alert.sku})</small></span>
                <span className="pm-stock-warning">{alert.currentStock} / {alert.reorderLevel}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      </WorkspaceRoomState>
      </section>

      <MarketplaceFulfillmentPanel key={scopeKey||businessId} businessId={businessId} scopeKey={scopeKey} canManage={canManageMarketplace}/>
      <MarketplaceMerchantReturns businessId={businessId} canManage={canManageMarketplace}/>
      {canViewRetailEvidence&&<RetailSettlementReviewPanel businessId={businessId} scopeKey={scopeKey}/>}
      {/* Products Table */}
      <div className="pm-products">
        <WorkspaceRoomState resource={productsResource} loadingLabel={t('common.loading')}>
        {products.length === 0 ? (
          <div className="pm-empty">
            <p>{t('products.noProducts')}</p>
            <button className="pm-btn-secondary" onClick={openProduct} data-track="ui.4585c3174b.2">
              {t('products.createFirst')}
            </button>
          </div>
        ) : (
          <div className="pm-table-scroll" role="region" aria-label={t('products.management')} tabIndex={0}><table className="pm-table">
            <thead>
              <tr>
                <th>{t('common.name')}</th>
                <th>{t('products.category')}</th>
                <th>{t('products.sku')}</th>
                <th>{t('common.price')}</th>
                <th>{t('inventory.stock')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {products.map(product => (
                <tr key={product.id}>
                  <td><strong>{product.name}</strong></td>
                  <td>{product.category}</td>
                  <td className="pm-monospace">{product.sku || '-'}</td>
                  <td>{displayProductPrice(product.price, t)}</td>
                  <td>
                    <span className={product.totalStock === 0 ? 'pm-out-of-stock' : ''}>
                      {product.totalStock}
                    </span>
                  </td>
                  <td className="pm-actions">
                    <button className="pm-btn-small" onClick={() => setSelectedProductId(product.id)} title={t('common.view')} aria-label={t('common.view')+' '+product.name} data-track="ui.4585c3174b.3"><Eye size={18} /></button>
                    <button className="pm-btn-small" onClick={() => openVariant(product)} title={t('products.addVariant')} aria-label={t('products.addVariant')+' '+product.name} data-track="ui.4585c3174b.4"><Plus size={18} /></button>
                    <button className="pm-btn-small pm-btn-delete" onClick={() => handleDeleteProduct(product.id)} title={t('common.delete')} aria-label={t('common.delete')+' '+product.name} data-track="ui.4585c3174b.5"><Trash2 size={18} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        </WorkspaceRoomState>
      </div>

      {/* New Product Modal */}
      {showNewProductModal && (
        <BusinessWorkspaceDialog title={t('products.createNew')} busy={busy} dirty={JSON.stringify(productForm)!==JSON.stringify(EMPTY_PRODUCT)} onClose={() => setShowNewProductModal(false)}>
            <form className="pm-dialog-form" onSubmit={handleCreateProduct} data-track="ui.4585c3174b.6">
              <label className="bh-field"><span>{t('common.name')}</span><input type="text" placeholder={`${t('common.name')} *`} value={productForm.name} onChange={e => setProductForm({ ...productForm, name: e.target.value })} required /></label>
              <label className="bh-field"><span>{t('products.category')}</span><input type="text" placeholder={`${t('products.category')} *`} value={productForm.category} onChange={e => setProductForm({ ...productForm, category: e.target.value })} required /></label>
              <label className="bh-field"><span>{t('products.sku')}</span><input type="text" placeholder={`${t('products.sku')} *`} value={productForm.sku} onChange={e => setProductForm({ ...productForm, sku: e.target.value })} required /></label>
              <label className="bh-field"><span>{t('common.price')}</span><input type="number" placeholder={`${t('common.price')} *`} value={productForm.price} onChange={e => setProductForm({ ...productForm, price: e.target.value })} step="0.01" min="0" required /></label>
              <label className="bh-field"><span>{t('products.cost')}</span><input type="number" placeholder={t('products.cost')} value={productForm.cost} onChange={e => setProductForm({ ...productForm, cost: e.target.value })} step="0.01" min="0" /></label>
              <label className="bh-field"><span>{t('common.description')}</span><textarea placeholder={t('common.description')} value={productForm.description} onChange={e => setProductForm({ ...productForm, description: e.target.value })} rows="3" /></label>
              <WritingAssistant value={productForm.description} onChange={(description) => setProductForm((f) => ({ ...f, description }))} surface="listings" businessId={businessId} />
              {formError && <p role="alert" className="bh-error">{formError}</p>}
              <div className="pm-modal-actions">
                <button type="button" className="bh-btn" data-workspace-dialog-cancel data-track="ui.4585c3174b.7">{t('common.cancel')}</button>
                <button type="submit" className="pm-btn-primary" data-track="ui.4585c3174b.8">{t('common.create')}</button>
              </div>
            </form>
        </BusinessWorkspaceDialog>
      )}

      {/* Variant Modal */}
      {showVariantModal && selectedProduct && (
        <BusinessWorkspaceDialog title={t('products.addVariant')+': '+selectedProduct.name} busy={busy} dirty={JSON.stringify(variantForm)!==JSON.stringify(EMPTY_VARIANT)} onClose={() => setShowVariantModal(false)}>
            <form className="pm-dialog-form" onSubmit={handleCreateVariant} data-track="ui.4585c3174b.9">
              <label className="bh-field"><span>{t('products.variantName')}</span><input type="text" placeholder={`${t('products.variantName')} *`} value={variantForm.variantName} onChange={e => setVariantForm({ ...variantForm, variantName: e.target.value })} required /></label>
              <label className="bh-field"><span>{t('products.sku')}</span><input type="text" placeholder={`${t('products.sku')} *`} value={variantForm.sku} onChange={e => setVariantForm({ ...variantForm, sku: e.target.value })} required /></label>
              <label className="bh-field"><span>{t('products.priceAdjustment')}</span><input type="number" placeholder={t('products.priceAdjustment')} value={variantForm.priceAdjustment} onChange={e => setVariantForm({ ...variantForm, priceAdjustment: e.target.value })} step="0.01" /></label>
              <label className="bh-field"><span>{t('inventory.initialStock')}</span><input type="number" placeholder={`${t('inventory.initialStock')} *`} value={variantForm.stock} onChange={e => setVariantForm({ ...variantForm, stock: e.target.value })} min="0" required /></label>
              <label className="bh-field"><span>{t('inventory.reorderLevel')}</span><input type="number" placeholder={t('inventory.reorderLevel')} value={variantForm.reorderLevel} onChange={e => setVariantForm({ ...variantForm, reorderLevel: e.target.value })} min="0" /></label>
              {formError && <p role="alert" className="bh-error">{formError}</p>}
              <div className="pm-modal-actions">
                <button type="button" className="bh-btn" data-workspace-dialog-cancel data-track="ui.4585c3174b.10">{t('common.cancel')}</button>
                <button type="submit" className="pm-btn-primary" data-track="ui.4585c3174b.11">{t('common.create')}</button>
              </div>
            </form>
        </BusinessWorkspaceDialog>
      )}

      {/* Product Detail Panel */}
      {selectedProduct && !showVariantModal && (
        <div className="pm-detail">
          <div className="pm-detail-header">
            <h3>{selectedProduct.name}</h3>
            <button className="pm-btn-close" onClick={() => setSelectedProductId(null)} aria-label={t('common.close')} data-track="ui.4585c3174b.12"><X size={18} /></button>
          </div>
          {selectedProduct.variants && selectedProduct.variants.length > 0 && (
            <div className="pm-detail-section">
              <h4>{t('products.variants')} ({selectedProduct.variants.length})</h4>
              <div className="pm-table-scroll" tabIndex={0} role="region" aria-label={t('products.variants')}><table className="pm-variant-table">
                <thead>
                  <tr>
                    <th>{t('common.name')}</th>
                    <th>SKU</th>
                    <th>{t('inventory.stock')}</th>
                    <th>{t('inventory.reorderLevel')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {selectedProduct.variants.map(variant => (
                    <tr key={variant.id}>
                      <td>{variant.name}</td>
                      <td className="pm-monospace">{variant.sku}</td>
                      <td>{variant.stock}</td>
                      <td>{variant.reorderLevel}</td>
                      <td>
                        {variant.stock <= variant.reorderLevel && (
                          <span className="pm-alert-badge">{t('inventory.lowStock')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          )}
          <div className="pm-detail-section">
            <h4>{t('inventory.stockHistory')}</h4>
            <WorkspaceRoomState resource={historyResource} loadingLabel={t('common.loading')}>
            {stockHistory.length === 0 ? (
              <p>{t('inventory.noStockHistory')}</p>
            ) : (
              <div className="pm-table-scroll" tabIndex={0} role="region" aria-label={t('inventory.stockHistory')}><table className="pm-variant-table">
                <tbody>
                  {stockHistory.map(entry => (
                    <tr key={entry.id}>
                      <td>{{
                        sale: t('inventory.movementSale'),
                        return: t('inventory.movementReturn'),
                        restock: t('inventory.movementRestock'),
                        initial: t('inventory.movementInitial'),
                        adjustment: t('inventory.movementAdjustment'),
                        damage: t('inventory.movementDamage'),
                      }[entry.changeType] || entry.changeType}</td>
                      <td>{entry.variantName} ({entry.sku})</td>
                      <td>{entry.quantityChange > 0 ? `+${entry.quantityChange}` : entry.quantityChange}</td>
                      <td>{entry.reason || ''}</td>
                      <td>{new Date(entry.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
            </WorkspaceRoomState>
          </div>
        </div>
      )}
    </div>
  );
}

export default ProductManagement;

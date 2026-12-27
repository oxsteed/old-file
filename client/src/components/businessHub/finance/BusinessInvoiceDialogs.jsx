import { useTranslation } from 'react-i18next';
import BusinessWorkspaceDialog, { WorkspaceDialogLoading } from '../BusinessWorkspaceDialog';
import SectionLoadError from '../../SectionLoadError';
import { hubInvoicePreview, hubMajor } from './financePresentation';

// Presentation only; parent owns the scoped detail request, current grants,
// form baseline and unchanged mutation callbacks.
export default function BusinessInvoiceDialogs({
  modal, canOpen, canWriteInvoice, loadingBiz, saving, invoiceFormDirty,
  form, selected, formErr, businessCurrency, closeModal, openInvoiceEdit,
  fc, updateLineItem, removeLineItem, addLineItem, calcTotals,
  handleSaveInvoice, handleMarkInvoicePaid,
}) {
  const { t } = useTranslation();
  return <>
        {/* ── Modal: Add / Edit Invoice ─────────────────────────────── */}
        {modal === 'edit-inv-loading' && canOpen && <WorkspaceDialogLoading onClose={closeModal} />}
        {modal === 'edit-inv-error' && canOpen && (
          <BusinessWorkspaceDialog title={t('businessHub.modalEditInvoice')} onClose={closeModal} busy={loadingBiz}>
            <SectionLoadError onRetry={() => openInvoiceEdit(selected)} />
            <div className="bh-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('businessHub.btnCancel')}</button></div>
          </BusinessWorkspaceDialog>
        )}
        {(modal === 'add-inv' || modal === 'edit-inv') && canOpen && (
          <BusinessWorkspaceDialog title={modal === 'add-inv' ? t('businessHub.modalNewInvoice') : t('businessHub.modalEditInvoice')} onClose={closeModal} dirty={invoiceFormDirty} busy={saving || loadingBiz}>
              <div className="bh-field-row">
                <div className="bh-field"><label htmlFor="bh-invoice-client">{t('businessHub.fieldClientNameRequired')}</label><input id="bh-invoice-client" name="client_name" value={form.client_name || ''} onChange={fc} /></div>
                <div className="bh-field"><label htmlFor="bh-invoice-email">{t('businessHub.fieldClientEmail')}</label><input type="email" id="bh-invoice-email" name="client_email" value={form.client_email || ''} onChange={fc} /></div>
              </div>
              <div className="bh-field-row">
                <div className="bh-field"><label htmlFor="bh-invoice-company">{t('businessHub.fieldCompany')}</label><input id="bh-invoice-company" name="client_company" value={form.client_company || ''} onChange={fc} /></div>
                <div className="bh-field"><label htmlFor="bh-invoice-due">{t('businessHub.fieldDueDateRequired')}</label><input type="date" id="bh-invoice-due" name="due_date" value={form.due_date || ''} onChange={fc} /></div>
              </div>
              {(modal === 'add-inv' || selected?.status === 'draft') ? <>
                <div className="bh-field"><label htmlFor="bh-invoice-tax">{t('businessHub.fieldTaxRate')}</label><input id="bh-invoice-tax" type="number" name="invoice_tax_rate" value={form.invoice_tax_rate ?? ''} onChange={fc} placeholder="0" min="0" max="100" step="0.01" /></div>
              {/* Line items */}
              <div className="bh-field"><label>{t('businessHub.fieldLineItems')}</label></div>
              <div className="bh-line-items">
                {(form.line_items || []).map((li, i) => (
                  <div key={i} className="bh-line-item">
                    <select
                      aria-label={t('businessHub.lineItemType')}
                      value={li.type || 'item'}
                      onChange={e => updateLineItem(i, 'type', e.target.value)}
                      className="bh-line-type"
                    >
                      <option value="item">{t('businessHub.lineItemTypeItem')}</option>
                      <option value="discount">{t('businessHub.lineItemTypeDiscount')}</option>
                      <option value="fee">{t('businessHub.lineItemTypeFee')}</option>
                    </select>
                    <input aria-label={t('businessHub.placeholderLineDesc')} placeholder={t('businessHub.placeholderLineDesc')} value={li.description || ''} onChange={e => updateLineItem(i, 'description', e.target.value)} />
                    <input type="number" aria-label={t('businessHub.placeholderLineQty')} placeholder={t('businessHub.placeholderLineQty')} value={li.quantity || ''} onChange={e => updateLineItem(i, 'quantity', e.target.value)} min="0" step="0.01" />
                    <input type="number" aria-label={t('businessHub.placeholderLineUnit')} placeholder={t('businessHub.placeholderLineUnit')} value={li.unit_price || ''} onChange={e => updateLineItem(i, 'unit_price', e.target.value)} min="0" step="0.01" />
                    <button type="button" aria-label={t('common.remove')} className="bh-line-remove" onClick={() => removeLineItem(i)} disabled={(form.line_items || []).length <= 1} data-track="ui.83b215c0c9.14">×</button>
                  </div>
                ))}
                <button className="bh-line-add" onClick={addLineItem} data-track="ui.83b215c0c9.15">{t('businessHub.addLineItem')}</button>
              </div>

              {/* Live totals preview */}
              {(() => {
                const { subtotal, taxAmt, total, discountTotal, feeTotal } = calcTotals(form.line_items, form.invoice_tax_rate);
                return (
                  <div className="bh-totals">
                    <div>{t('businessHub.subtotal')}: {hubInvoicePreview(subtotal, modal === 'edit-inv' ? selected?.currency_code : businessCurrency, t)}</div>
                    {discountTotal > 0 && <div>{t('businessHub.discountTotal')}: -{hubInvoicePreview(discountTotal, modal === 'edit-inv' ? selected?.currency_code : businessCurrency, t)}</div>}
                    {taxAmt > 0 && <div>{t('businessHub.taxLabel')} ({form.invoice_tax_rate || 0}%): {hubInvoicePreview(taxAmt, modal === 'edit-inv' ? selected?.currency_code : businessCurrency, t)}</div>}
                    {feeTotal > 0 && <div>{t('businessHub.feeTotal')}: {hubInvoicePreview(feeTotal, modal === 'edit-inv' ? selected?.currency_code : businessCurrency, t)}</div>}
                    <div className="grand">{t('businessHub.total')}: {hubInvoicePreview(total, modal === 'edit-inv' ? selected?.currency_code : businessCurrency, t)}</div>
                  </div>
                );
              })()}

              </> : <div className="bh-totals"><p>{t('businessHub.invoiceAmountsLocked')}</p><div className="grand">{t('businessHub.total')}: {hubMajor(selected?.total, selected?.currency_code, t, selected?.currencyMinorUnits)}</div></div>}
              <div className="bh-field"><label htmlFor="bh-invoice-notes">{t('businessHub.fieldNotes')}</label><textarea id="bh-invoice-notes" name="notes" value={form.notes || ''} onChange={fc} rows={2} /></div>
              {formErr && <p role="alert" className="bh-invpay-error">{formErr}</p>}
              <div className="bh-modal-actions">
                <button type="button" className="bh-btn" data-workspace-dialog-cancel disabled={saving || loadingBiz} data-track="ui.83b215c0c9.16">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSaveInvoice} disabled={saving || !canWriteInvoice} data-track="ui.83b215c0c9.17">{saving ? t('businessHub.btnSaving') : modal === 'add-inv' ? t('businessHub.btnCreateInvoice') : t('businessHub.btnSaveChanges')}</button>
              </div>
          </BusinessWorkspaceDialog>
        )}

        {/* ── Modal: Mark Invoice Paid ──────────────────────────────── */}
        {modal === 'pay-inv' && selected && canOpen && (
          <BusinessWorkspaceDialog title={t('businessHub.modalMarkInvoicePaid')} onClose={closeModal} dirty={invoiceFormDirty} busy={saving || loadingBiz}>
              <p style={{ fontSize: '0.88rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>
                {t('businessHub.invoiceTotalLabel', { num: selected.invoice_number, total: hubMajor(selected.total, selected.currency_code, t, selected.currencyMinorUnits) })}
              </p>
              <p className="text-sm text-fg-gray-muted mb-3">{t('businessHub.invoiceMarkPaidMakerCheckerNote')}</p>
              <div className="bh-field"><label htmlFor="bh-invoice-proof">{t('businessHub.fieldPaymentProofReference')}</label><input id="bh-invoice-proof" name="paymentProofReference" value={form.paymentProofReference || ''} onChange={fc} required placeholder={t('businessHub.placeholderPaymentProof')} /></div>
              <div className="bh-field"><label htmlFor="bh-invoice-attachment">{t('businessHub.fieldPaymentProofAttachment')}</label><input id="bh-invoice-attachment" name="paymentProofAttachment" value={form.paymentProofAttachment || ''} onChange={fc} placeholder={t('businessHub.placeholderPaymentProofAttachment')} /></div>
              <div className="bh-field"><label htmlFor="bh-invoice-amount">{t('businessHub.fieldAmountReceived')}</label><input type="number" id="bh-invoice-amount" name="amount" value={form.amount || ''} onChange={fc} min="0" step="0.01" /></div>
              {formErr && <p role="alert" className="bh-invpay-error">{formErr}</p>}
              <div className="bh-modal-actions">
                <button type="button" className="bh-btn" data-workspace-dialog-cancel disabled={saving || loadingBiz} data-track="ui.83b215c0c9.18">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleMarkInvoicePaid} disabled={saving || !canWriteInvoice} data-track="ui.83b215c0c9.19">{saving ? t('businessHub.btnSaving') : t('businessHub.btnMarkPaid')}</button>
              </div>
          </BusinessWorkspaceDialog>
        )}

  </>;
}

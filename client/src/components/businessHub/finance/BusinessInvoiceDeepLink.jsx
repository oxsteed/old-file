import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import useWorkspaceResource from '../../../hooks/useWorkspaceResource';
import { getInvoice } from '../../../api/businesses';
import { hubMajor, fmtDate } from './financePresentation';
import { invoiceActions } from '../../../utils/businessHubFinanceAccess';

// An analytics row opens the actual authorized invoice, not a page of
// unrelated invoices or a financial editor the viewer cannot use.
export default function BusinessInvoiceDeepLink({ businessId, invoiceId, scopeKey, canWrite, onBack, onEdit, onPay }) {
  const {t}=useTranslation();
  const read=useCallback(async()=>{
    const inv=await getInvoice(businessId,invoiceId);
    if(!inv||String(inv.id)!==String(invoiceId)||String(inv.business_id)!==String(businessId))throw Error('Invalid invoice scope');
    return inv;
  },[businessId,invoiceId]);
  const resource=useWorkspaceResource({scopeKey:JSON.stringify([scopeKey,invoiceId]),enabled:Boolean(businessId&&invoiceId),read});
  const inv=resource.data, actions=invoiceActions(inv,canWrite);
  return <section className="bh-card" aria-busy={resource.status==='loading'} data-track-private>
    <header className="bh-card-header">
      <h2>{inv?.invoice_number || t('businessHub.invoicesSection')}</h2>
      <button type="button" className="bh-btn" onClick={onBack}>{t('common.back')}</button>
    </header>
    {resource.status==='loading'&&<p role="status">{t('businessHub.loadingInvoices')}</p>}
    {resource.status==='error'&&<div role="alert" className="bh-empty"><p>{t('businessHub.toastLoadInvoicesFail')}</p><button type="button" className="bh-btn" onClick={resource.reload}>{t('common.retry')}</button></div>}
    {inv&&<>
      <dl className="bh-field-row">
        <div><dt>{t('businessHub.colClient')}</dt><dd>{inv.client_name}</dd></div>
        <div><dt>{t('businessHub.colStatus')}</dt><dd>{inv.status}</dd></div>
        <div><dt>{t('businessHub.colDue')}</dt><dd>{fmtDate(inv.due_date)}</dd></div>
        <div><dt>{t('businessHub.colTotal')}</dt><dd>{hubMajor(inv.total,inv.currency_code,t,inv.currencyMinorUnits)}</dd></div>
        <div><dt>{t('businessHub.colPaid')}</dt><dd>{hubMajor(inv.amount_paid,inv.currency_code,t,inv.currencyMinorUnits)}</dd></div>
      </dl>
      <div className="bh-invoice-actions">
        {actions.edit&&<button type="button" className="bh-btn" onClick={()=>onEdit(inv)}>{t('businessHub.btnEdit')}</button>}
        {actions.pay&&<button type="button" className="bh-btn" onClick={()=>onPay(inv)}>{t('businessHub.btnMarkPaid')}</button>}
      </div>
    </>}
  </section>;
}

import { Fragment, useState, lazy, Suspense } from 'react';
const HubSupplierInbox = import.meta.env?.VITE_HUB_OPERATIONS === 'true' && import.meta.env?.VITE_HUB_TRIAL !== 'true' ? lazy(() => import('../../../pages/logistics/hub/HubSupplierMaterials').then(m => ({default:m.HubSupplierInbox}))) : null;
import { useTranslation } from 'react-i18next';
import WorkspaceRoomState from '../WorkspaceRoomState';
import KPI from '../WorkspaceKPI';
import InvoiceMatchedPayments from './InvoiceMatchedPayments';
import { invoiceActions } from '../../../utils/businessHubFinanceAccess';
import { validFinancialRows, hubMajor, fmtDate } from './financePresentation';

function InvoicesTab({data,businessId,canWrite,canCreate=true,mutationBusy,scopeKey,onNew,onEdit,onPay,onDelete,onSend,onPage,onVoid,statusFilter,search,onFilter}) {
  const { t } = useTranslation();
  const invalidData = data && (!validFinancialRows(data.invoices) || !data.summary);
  const invoices = validFinancialRows(data?.invoices) ? data.invoices : [];
  const summary  = data?.summary  || {};
  const [expandedInvoiceId, setExpandedInvoiceId] = useState(null);
  const [query,setQuery]=useState(search||'');

  const statusLabel = (status) => {
    const map = {
      draft: t('businessHub.invoiceStatusDraft'),
      partial: t('invoices.statusPartial'),
      sent: t('businessHub.invoiceStatusSent'),
      paid: t('businessHub.invoiceStatusPaid'),
      overdue: t('businessHub.invoiceStatusOverdue'),
      cancelled: t('businessHub.statusCancelled'),
    };
    return map[status] || status;
  };

  if (invalidData) return <div role="alert">{t('businessHub.financialAmountUnavailable')}</div>;

  return (
    <>
      {canWrite && HubSupplierInbox && <Suspense fallback={null}><HubSupplierInbox businessId={businessId}/></Suspense>}
      {/* Summary counts */}
      <div className="bh-kpi-grid" style={{ marginBottom: '1rem' }}>
        <KPI label={t('businessHub.invoiceStatusDraft')}       value={summary.draft       || 0} />
        <KPI label={t('businessHub.invoiceStatusSent')}        value={summary.sent        || 0} />
        <KPI label={t('invoices.statusPartial')} value={summary.partial??t('businessHub.financialAmountUnavailable')} />
        <KPI label={t('businessHub.invoiceStatusPaid')}        value={summary.paid        || 0} cls="positive" />
        <KPI label={t('businessHub.invoiceStatusOverdue')}     value={summary.overdue     || 0} cls="negative" />
        {validFinancialRows(summary.outstandingByCurrency) ? (
          summary.outstandingByCurrency.length ? summary.outstandingByCurrency.map(row => (
            <KPI key={row.currency_code ?? 'unknown'} label={`${t('businessHub.invoiceStatusOutstanding')} · ${row.currency_code || t('businessHub.financialAmountUnavailable')}`} value={hubMajor(row.outstanding_total, row.currency_code, t, row.currencyMinorUnits)} cls="warn" />
          )) : <KPI label={t('businessHub.invoiceStatusOutstanding')} value="0" cls="warn" />
        ) : <KPI label={t('businessHub.invoiceStatusOutstanding')} value={t('businessHub.financialAmountUnavailable')} cls="warn" />}
      </div>

      <div className="bh-card">
        <div className="bh-card-header">
          <div><h2>{t('businessHub.invoicesSection')}</h2></div>
          {canWrite && <button className="bh-btn primary sm" onClick={onNew} disabled={mutationBusy || !canCreate} data-track="ui.83b215c0c9.49">{t('businessHub.btnNewInvoice')}</button>}
        </div>

        {onFilter&&<form className="bh-field-row" onSubmit={e=>{e.preventDefault();onFilter({status:statusFilter||'',search:query.trim()});}} data-track-private>
          <label className="bh-field">{t('businessHub.colStatus')}<select value={statusFilter||''} onChange={e=>onFilter({status:e.target.value,search:query.trim()})}><option value="">{t('common.all')}</option>{['draft','sent','partial','paid','overdue','cancelled'].map(status=><option key={status} value={status}>{statusLabel(status)}</option>)}</select></label>
          <label className="bh-field">{t('common.search')}<input type="search" value={query} onChange={e=>setQuery(e.target.value)} maxLength={200}/></label><button type="submit" className="bh-btn">{t('common.search')}</button>
        </form>}
        {invoices.length === 0 ? (
          <div className="bh-empty"><p>{t('businessHub.noInvoicesYet')}</p></div>
        ) : (
          <div className="bh-table-wrap" role="region" tabIndex={0} aria-label={t('businessHub.invoicesSection')}>
            <table className="bh-table">
              <thead>
                <tr>
                  <th>{t('businessHub.colNumber')}</th><th>{t('businessHub.colClient')}</th><th>{t('businessHub.colStatus')}</th><th>{t('businessHub.colDue')}</th>
                  <th className="num">{t('businessHub.colTotal')}</th><th className="num">{t('businessHub.colPaid')}</th><th></th>
                </tr>
              </thead>
              <tbody>
                {invoices.map(inv => { const actions = invoiceActions(inv, canWrite); return (
                  <Fragment key={inv.id}>
                  <tr>
                    <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{inv.invoice_number}</td>
                    <td>
                      <div>{inv.client_name}</div>
                      {inv.client_company && <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)' }}>{inv.client_company}</div>}
                    </td>
                    <td><span className={`bh-status ${inv.status}`}>{statusLabel(inv.status)}</span></td>
                    <td style={{ whiteSpace: 'nowrap', color: inv.status === 'overdue' ? '#f87171' : undefined }}>{fmtDate(inv.due_date)}</td>
                    <td className="num">{hubMajor(inv.total, inv.currency_code, t, inv.currencyMinorUnits)}</td>
                    <td className="num">{hubMajor(inv.amount_paid, inv.currency_code, t, inv.currencyMinorUnits)}</td>
                    <td><div className="bh-invoice-actions">
                      {actions.send && (
                        <button className="bh-btn sm" style={{ marginRight: '0.3rem' }} onClick={() => onSend(inv)} disabled={mutationBusy} data-track="ui.83b215c0c9.51">{t('businessHub.btnSendInvoice')}</button>
                      )}
                      {canWrite&&['sent','partial','overdue'].includes(inv.status)&&<button className="bh-btn sm" disabled={mutationBusy} onClick={()=>{if(window.confirm(t('businessHub.invoiceReplaceLink')))onSend(inv);}} data-track-private>{t('businessHub.invoiceResend')}</button>}
                      {onVoid&&canWrite&&['draft','sent','overdue'].includes(inv.status)&&Number(inv.amount_paid)===0&&<button className="bh-btn sm danger" disabled={mutationBusy} onClick={()=>onVoid(inv)} data-track-private>{t('businessHub.invoiceVoid')}</button>}
                      {actions.pay && (
                        <button className="bh-btn sm" style={{ marginRight: '0.3rem' }} onClick={() => onPay(inv)} disabled={mutationBusy} data-track="ui.83b215c0c9.52">{t('businessHub.btnMarkPaid')}</button>
                      )}
                      {actions.edit && <button className="bh-btn sm" onClick={() => onEdit(inv)} disabled={mutationBusy} data-track="ui.83b215c0c9.53">{t('businessHub.btnEdit')}</button>}
                      {actions.remove && <button className="bh-btn sm danger" onClick={() => onDelete(inv)} disabled={mutationBusy} data-track="ui.83b215c0c9.54">{t('businessHub.btnDelete')}</button>}
                      <button className="bh-btn sm bh-invpay-toggle" aria-expanded={expandedInvoiceId === inv.id} aria-controls={expandedInvoiceId === inv.id ? `bh-invoice-match-${inv.id}` : undefined} onClick={() => setExpandedInvoiceId(expandedInvoiceId === inv.id ? null : inv.id)} data-track="ui.83b215c0c9.115">{t('businessHub.invoiceMatchedPayments')}</button>
                    </div></td>
                  </tr>
                  {expandedInvoiceId === inv.id && (
                    <tr><td id={`bh-invoice-match-${inv.id}`} colSpan={7}><InvoiceMatchedPayments businessId={businessId} invoice={inv} canWrite={canWrite && !mutationBusy} scopeKey={scopeKey} /></td></tr>
                  )}
                  </Fragment>
                ); })}
              </tbody>
            </table>
          </div>
        )}
        {data?.pagination?.offset > 0 && <button type="button" className="bh-btn" onClick={() => onPage(Math.max(0, data.pagination.offset - data.pagination.limit))} data-track="ui.83b215c0c9.130">{t('reviewW11Learn.previousPage')}</button>}
        {data?.pagination?.hasMore && <button type="button" className="bh-btn" onClick={() => onPage(data.pagination.nextOffset)} data-track="ui.83b215c0c9.131">{t('reviewW11Learn.nextPage')}</button>}
      </div>
    </>
  );
}


export default function BusinessInvoicesWorkspace({ resource, businessId, canWrite, canCreate=true, mutationBusy, scopeKey, onPage, onNew, onEdit, onSend, onPay, onDelete, onAccessRefresh,onVoid,statusFilter,search,onFilter }) {
  const { t } = useTranslation();
  return <WorkspaceRoomState resource={resource} loadingLabel={t('businessHub.loadingInvoices')}
    onForbiddenRetry={onAccessRefresh} forbiddenLabel={t('businessHub.deniedSectionsDescription')}>
    <InvoicesTab data={resource.data} businessId={businessId} canWrite={canWrite} canCreate={canCreate} mutationBusy={mutationBusy}
      scopeKey={scopeKey} onPage={onPage} onNew={onNew} onEdit={onEdit}
      onSend={onSend} onPay={onPay} onDelete={onDelete} {...{onVoid,statusFilter,search,onFilter}} />
  </WorkspaceRoomState>;
}

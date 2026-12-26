import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Package, Truck, CheckCircle2, Clock3 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { listAllocations, listDeliveries, getDashboardCounts } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import AllocationPreview from '../../components/logistics/AllocationPreview';
import { useMarketplaceReads, readCounts, confirmedRows, confirmedSection, readTotalRows, listTotal, scopedStatusCount, legacyWarehouseCountsCompatible } from './marketplaceWorkspaceReads';
import { MarketplaceReadState, MarketplaceMetrics, MarketplacePanel } from './MarketplaceDashboardPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/MarketplaceDashboard.css';

const READERS = {
  allocations: () => listAllocations({limit:100}).then(readTotalRows),
  deliveries: () => listDeliveries({limit:100}).then(readTotalRows),
  counts: () => getDashboardCounts('distributor').then(readCounts),
};
export default function DistributionPage() {
  const { user } = useAuth();
  return <DistributionWorkspace key={`${user?.id || 'guest'}:${user?.role || ''}:${user?.logistics_role || ''}`} user={user}/>;
}
function DistributionWorkspace({ user }) {
  const { t } = useTranslation();
  const [previewId,setPreviewId] = useState(null);
  const { sections,reload,reloadSection } = useMarketplaceReads(READERS);
  const allocations=confirmedRows(sections.allocations);
  const deliveries=confirmedRows(sections.deliveries);
  const counts=confirmedSection(sections.counts)?sections.counts.value:null;
  const metrics=[
    {label:t('logistics.distribution.stats.allocations'),value:listTotal(sections.allocations),icon:Package},
    {label:t('logistics.distribution.stats.released'),value:scopedStatusCount(sections.allocations,counts,'totalAllocations','releasedAllocations',row=>row.status==='released',legacyWarehouseCountsCompatible(user)),icon:CheckCircle2},
    {label:t('logistics.distribution.stats.deliveryOrders'),value:listTotal(sections.deliveries),icon:Truck},
    {label:t('logistics.distribution.stats.inTransit'),value:scopedStatusCount(sections.deliveries,counts,'totalDeliveries','inTransitDeliveries',row=>row.status==='in_transit',legacyWarehouseCountsCompatible(user)),icon:Clock3},
  ];
  const currentPreview = previewId !== null && allocations.some(row=>String(row.id)===String(previewId));
  return <PageShell>
    <LogisticsLayout className="logistics-experience lxm-dashboard lxm-distribution" title={t('logistics.distribution.title')} subtitle={t('logistics.distribution.subtitle')} actions={<button type="button" className="lx-btn-secondary" onClick={()=>{setPreviewId(null);reload();}} data-track="ui.fe5427f8a4.1">{t('common.refresh')}</button>}>
      <div className="lx-workspaces lxm-content">
        <MarketplaceReadState section={sections.counts} onRetry={()=>reloadSection('counts')}/>
        <MarketplaceMetrics metrics={metrics}/>
        <div className="lxm-two-col">
          <MarketplacePanel title={t('logistics.distribution.sections.allocationQueue')} link="/logistics/warehousing" linkLabel={t('logistics.distribution.sections.openWarehousing')} section={sections.allocations} onRetry={()=>reloadSection('allocations')} rows={allocations} emptyLabel={t('logistics.distribution.empty.allocations')}>
            <p className="logistics-muted">{t('logistics.marketplace.loadedRecords')}: {allocations.length}</p>
            <div className="lxm-record-list">{allocations.map(row=><article key={row.id} className="lxm-record lxm-flow-record"><div><strong>{row.buyer_name || t('logistics.distribution.defaults.buyerAllocation')}</strong><small>{row.warehouse_name || t('logistics.distribution.defaults.warehouse')} · {row.release_method?.replace(/_/g,' ') || t('logistics.distribution.defaults.releasePending')}</small></div><LogisticsStatusPill status={row.status}/><span>{t('logistics.distribution.labels.allocatedQty')}: <b>{row.allocated_qty ?? row.qty ?? '—'}</b></span><button type="button" className="lx-action-ghost" onClick={()=>setPreviewId(row.id)} data-track="ui.fe5427f8a4.2">{t('logistics.tables.preview')}</button></article>)}</div>
          </MarketplacePanel>
          <MarketplacePanel title={t('logistics.distribution.sections.deliveryExecution')} section={sections.deliveries} onRetry={()=>reloadSection('deliveries')} rows={deliveries} emptyLabel={t('logistics.distribution.empty.deliveries')}>
            <p className="logistics-muted">{t('logistics.marketplace.loadedRecords')}: {deliveries.length}</p>
            <div className="lxm-record-list">{deliveries.map(row=><article key={row.id} className="lxm-record lxm-flow-record"><div><strong>{row.recipient_name || t('logistics.distribution.defaults.recipient')}</strong><small>{row.delivery_city || '—'}{row.delivery_country?` · ${row.delivery_country}`:''}</small></div><LogisticsStatusPill status={row.status}/><div><small>{t('logistics.distribution.labels.mode')}: {row.method?.replace(/_/g,' ') || '—'}</small>{row.tracking_number&&<small>{t('logistics.distribution.labels.tracking')}: <bdi>{row.tracking_number}</bdi></small>}</div></article>)}</div>
          </MarketplacePanel>
        </div>
      </div>
    </LogisticsLayout>
    <AllocationPreview key={previewId} id={previewId} open={currentPreview} onClose={()=>setPreviewId(null)}/>
  </PageShell>;
}

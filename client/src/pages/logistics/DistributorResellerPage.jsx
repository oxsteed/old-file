import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Package, Truck, Warehouse, AlertTriangle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import WorkspaceOverviewStrip from '../../components/logistics/LogisticsWorkspacePanels';
import { listAllocations, listDeliveries, getDashboardCounts } from '../../api/logistics';
import { useMarketplaceReads, readCounts, confirmedSection, confirmedRows, exactCount, readTotalRows, listTotal, scopedStatusCount, legacyWarehouseCountsCompatible } from './marketplaceWorkspaceReads';
import { MarketplaceReadState, MarketplaceMetrics, MarketplacePanel } from './MarketplaceDashboardPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/MarketplaceDashboard.css';

const READERS = {
  counts: () => getDashboardCounts('distributor').then(readCounts),
  allocations: () => listAllocations({ limit: 100 }).then(readTotalRows),
  deliveries: () => listDeliveries({ limit: 100 }).then(readTotalRows),
};
export default function DistributorResellerPage() {
  const { user } = useAuth();
  return <DistributorWorkspace key={`${user?.id || 'guest'}:${user?.role || ''}:${user?.logistics_role || ''}`} user={user} />;
}
function DistributorWorkspace({ user }) {
  const { t, i18n } = useTranslation();
  const { sections, reload, reloadSection } = useMarketplaceReads(READERS);
  const counts = confirmedSection(sections.counts) ? sections.counts.value : null;
  const allocations = confirmedRows(sections.allocations);
  const deliveries = confirmedRows(sections.deliveries);
  const pendingRelease = scopedStatusCount(sections.allocations,counts,'totalAllocations','pendingAllocations',row=>row.status!=='released',legacyWarehouseCountsCompatible(user));
  const inTransit = scopedStatusCount(sections.deliveries,counts,'totalDeliveries','inTransitDeliveries',row=>row.status==='in_transit',legacyWarehouseCountsCompatible(user));
  const failed = scopedStatusCount(sections.deliveries,counts,'totalDeliveries','failedDeliveries',row=>['failed','cancelled'].includes(row.status),legacyWarehouseCountsCompatible(user));
  const scheduled = scopedStatusCount(sections.deliveries,counts,'totalDeliveries','scheduledDeliveries',row=>row.status==='assigned',legacyWarehouseCountsCompatible(user));
  const warehoused = exactCount(counts, 'warehousedOrders');
  const totalAllocations = listTotal(sections.allocations);
  const released = scopedStatusCount(sections.allocations,counts,'totalAllocations','releasedAllocations',row=>row.status==='released',legacyWarehouseCountsCompatible(user));
  const totalDeliveries = listTotal(sections.deliveries);
  const unavailable = t('logistics.distributor.metrics.unavailableNote');
  const metrics = [
    { label:t('logistics.distributor.stats.pendingRelease.label'), value:pendingRelease, icon:Package, note:t('logistics.distributor.stats.pendingRelease.meta') },
    { label:t('logistics.distributor.stats.inTransit.label'), value:inTransit, icon:Truck, note:t('logistics.distributor.stats.inTransit.meta') },
    { label:t('logistics.distributor.stats.failed.label'), value:failed, icon:AlertTriangle, note:t('logistics.distributor.stats.failed.meta'), tone: failed > 0 ? 'pending' : 'info' },
    { label:t('logistics.distributor.metrics.warehousedOrders.label'), value:warehoused, icon:Warehouse, note:t('logistics.distributor.metrics.warehousedOrders.note') },
  ];
  const nextStep = failed == null || pendingRelease == null ? null : failed > 0
    ? { kind:'link', href:'/logistics/distribution', label:t('logistics.workspace.distributor.nextStep.failedDeliveries.label'), hint:t('logistics.workspace.distributor.nextStep.failedDeliveries.hint',{count:failed}) }
    : pendingRelease > 0
      ? { kind:'link', href:'/logistics/distribution', label:t('logistics.workspace.distributor.nextStep.releaseLots.label'), hint:t('logistics.workspace.distributor.nextStep.releaseLots.hint',{count:pendingRelease}) }
      : { kind:'link', href:'/logistics/warehousing', label:t('logistics.workspace.distributor.nextStep.warehouse.label'), hint:t('logistics.workspace.distributor.nextStep.warehouse.hint') };
  const recentActivity = [
    ...deliveries.map(row => ({key:`delivery-${row.id}`, label:row.recipient_name || t('logistics.distributor.activity.deliveryFallback',{id:row.id}),href:'/logistics/distribution',date:row.updated_at || row.created_at || row.scheduled_date})),
    ...allocations.map(row => ({key:`allocation-${row.id}`,label:row.reference || t('logistics.distributor.activity.allocationFallback',{id:row.id}),href:`/logistics/allocations/${row.id}`,date:row.updated_at || row.created_at})),
  ].filter(row => row.date && !Number.isNaN(new Date(row.date).getTime())).sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,5);
  const date = value => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleDateString(i18n.language) : '—';
  return <PageShell><LogisticsLayout className="logistics-experience lxm-dashboard lxm-distributor" title={t('logistics.distributor.title')} subtitle={t('logistics.distributor.subtitle')} actions={<><Link to="/logistics/distribution" className="lx-btn-primary lx-next-step-action">{t('logistics.distributor.actions.openBoard')}</Link><Link to="/logistics/warehousing" className="lx-action-ghost">{t('logistics.distributor.actions.warehouseReadiness')}</Link><button type="button" className="lx-btn-secondary" onClick={reload} data-track-private>{t('common.refresh')}</button></>}>
    <div className="lx-workspaces lxm-content">
      <MarketplaceReadState section={sections.counts} onRetry={()=>reloadSection('counts')} />
      <MarketplaceMetrics metrics={metrics.map(m => ({...m,note:m.value == null ? unavailable : m.note}))}/>
      <WorkspaceOverviewStrip loading={sections.counts.loading || sections.allocations.loading || sections.deliveries.loading} loadError={sections.counts.error || sections.allocations.error || sections.deliveries.error} nextStep={nextStep} recentActivity={recentActivity} emptyActivityText={t('logistics.workspace.distributor.recentActivity.empty')}/>
      <div className="lxm-two-col">
        <MarketplacePanel title={t('logistics.distributor.queue.title')} link="/logistics/distribution" linkLabel={t('logistics.distributor.queue.open')} section={sections.allocations} onRetry={()=>reloadSection('allocations')} rows={allocations} emptyLabel={t('logistics.distributor.queue.empty')}>
          <div className="lxm-record-list">{allocations.slice(0,10).map(row=><article key={row.id} className="lxm-record"><div><strong><Link to={`/logistics/allocations/${row.id}`}>{row.recipient_name || row.buyer_name || row.reference || t('logistics.distributor.queue.assignedBuyer')}</Link></strong><small>{row.warehouse_name || t('logistics.distributor.queue.warehousePending')}</small><small>{row.release_method?.replace(/_/g,' ') || t('logistics.distributor.queue.methodPending')}</small></div><LogisticsStatusPill status={row.status}/></article>)}</div>
        </MarketplacePanel>
        <MarketplacePanel title={t('logistics.distributor.execution.title')} link="/logistics/distribution" linkLabel={t('logistics.distributor.execution.seeAll')} section={sections.deliveries} onRetry={()=>reloadSection('deliveries')} rows={deliveries} emptyLabel={t('logistics.distributor.execution.empty')}>
          <div className="lxm-record-list">{deliveries.slice(0,10).map(row=><article key={row.id} className="lxm-record"><div><strong>{row.recipient_name || t('logistics.distributor.execution.recipientFallback')}</strong><small>{row.method?.replace(/_/g,' ') || '—'}</small><small>{date(row.scheduled_date)}</small></div><LogisticsStatusPill status={row.status}/></article>)}</div>
        </MarketplacePanel>
      </div>
      <MarketplacePanel title={t('logistics.distributor.pressure.title')}>
        <dl className="lxm-summary-grid">
          <div><dt>{t('logistics.distributor.metrics.allocatedLots.label')}</dt><dd>{totalAllocations ?? '—'}</dd></div>
          <div><dt>{t('logistics.distributor.metrics.releasedLots.label')}</dt><dd>{released ?? '—'}</dd></div>
          <div><dt>{t('logistics.distributor.metrics.deliveryOrders.label')}</dt><dd>{totalDeliveries ?? '—'}</dd></div>
          <div><dt>{t('logistics.distributor.pressure.scheduled.label')}</dt><dd>{scheduled ?? '—'}</dd></div>
        </dl>
        <p className="logistics-muted">{t('logistics.distributor.posture.releaseFirst.hint')}</p>
      </MarketplacePanel>
    </div>
  </LogisticsLayout></PageShell>;
}

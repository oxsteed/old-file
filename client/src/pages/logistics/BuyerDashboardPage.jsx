import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Search, Truck, Package, ShieldCheck } from 'lucide-react';
import { listSourcingRequests, listOrders, listShipments, listAllocations, listDeliveries, listMyClaims, listRefundCases, getDashboardCounts } from '../../api/logistics';
import { useAuth } from '../../context/AuthContext';
import { formatMoney } from '../../lib/format';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import WorkspaceOverviewStrip from '../../components/logistics/LogisticsWorkspacePanels';
import { useMarketplaceReads, readRows, readCounts, confirmedSection, confirmedRows, exactCount, readTotalRows, listTotal, scopedStatusCount, legacyWarehouseCountsCompatible } from './marketplaceWorkspaceReads';
import { MarketplaceReadState, MarketplaceMetrics, MarketplacePanel } from './MarketplaceDashboardPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/MarketplaceDashboard.css';

const READERS = {
  counts: () => getDashboardCounts('buyer').then(readCounts),
  requests: () => listSourcingRequests({ limit: 12 }).then(r => readRows(r, 'requests')),
  orders: () => listOrders({ limit: 8 }).then(r => readRows(r, 'orders')),
  shipments: () => listShipments({ limit: 8 }).then(r => readRows(r, 'shipments')),
  allocations: () => listAllocations({ limit: 8 }).then(readTotalRows),
  deliveries: () => listDeliveries({ limit: 8 }).then(readTotalRows),
  claims: () => listMyClaims().then(readRows),
  refunds: () => listRefundCases().then(readRows),
};

export default function BuyerDashboardPage() {
  const { user } = useAuth();
  return <BuyerWorkspace key={`${user?.id || 'guest'}:${user?.role || ''}:${user?.logistics_role || ''}`} user={user} />;
}
function BuyerWorkspace({ user }) {
  const { t, i18n } = useTranslation();
  const { sections, reload, reloadSection } = useMarketplaceReads(READERS);
  const counts = confirmedSection(sections.counts) ? sections.counts.value : null;
  const requests = confirmedRows(sections.requests);
  const orders = confirmedRows(sections.orders);
  const shipments = confirmedRows(sections.shipments);
  const allocations = confirmedRows(sections.allocations);
  const claims = confirmedRows(sections.claims);
  const deliveries = confirmedRows(sections.deliveries);
  const totalRequests = exactCount(counts, 'totalRequests');
  const activeRequests = exactCount(counts, 'activeRequests');
  const atRiskShipments = exactCount(counts, 'atRiskShipments');
  const totalShipments = exactCount(counts, 'totalShipments');
  const pendingAllocations = scopedStatusCount(sections.allocations,counts,'totalAllocations','pendingAllocations',row=>row.status!=='released',legacyWarehouseCountsCompatible(user));
  // The server fields are historical counts, not counts of open cases.
  const recordedClaims = exactCount(counts, 'activeClaims');
  const refundCases = exactCount(counts, 'refundCases');
  const cases = recordedClaims != null && refundCases != null ? recordedClaims + refundCases : null;
  const deliveriesTracked = listTotal(sections.deliveries);
  const unavailable = t('logistics.buyer.metrics.unavailableNote');
  const metrics = [
    { label: t('logistics.buyer.stats.openRequests.label'), value: activeRequests, icon: Search, note: totalRequests == null ? unavailable : `${t('logistics.buyer.requests.title')}: ${totalRequests}` },
    { label: t('logistics.buyer.stats.attentionShipments.label'), value: atRiskShipments, icon: Truck, note: atRiskShipments == null ? unavailable : atRiskShipments ? t('logistics.buyer.metrics.watchShipments.noteRisk', { count: atRiskShipments }) : t('logistics.buyer.metrics.watchShipments.noteClear'), tone: atRiskShipments > 0 ? 'pending' : 'info' },
    { label: t('logistics.buyer.metrics.pendingAllocations.label'), value: pendingAllocations, icon: Package, note: pendingAllocations == null ? unavailable : pendingAllocations ? t('logistics.buyer.metrics.pendingAllocations.notePending') : t('logistics.buyer.metrics.pendingAllocations.noteClear') },
    { label: t('logistics.buyer.metrics.claimsRefunds.label'), value: cases, icon: ShieldCheck, note: cases == null ? unavailable : cases ? t('logistics.marketplace.casesRecordedNote') : t('logistics.marketplace.casesEmptyNote') },
  ];
  const nextStep = !counts || activeRequests == null || atRiskShipments == null ? null
    : atRiskShipments > 0 ? { kind: 'link', href: '/logistics/shipments', label: t('logistics.workspace.buyer.nextStep.reviewShipments.label'), hint: t('logistics.workspace.buyer.nextStep.reviewShipments.hint', { count: atRiskShipments }) }
    : activeRequests === 0 ? { kind: 'link', href: '/logistics/campaigns', label: t('logistics.workspace.buyer.nextStep.browseCampaigns.label'), hint: t('logistics.workspace.buyer.nextStep.browseCampaigns.hint') }
    : { kind: 'link', href: '/logistics/requests/new', label: t('logistics.workspace.buyer.nextStep.startRequest.label'), hint: t('logistics.workspace.buyer.nextStep.startRequest.hint') };
  const recentActivity = [
    ...requests.map(row => ({ key: `request-${row.id}`, label: row.title, href: `/logistics/requests/${row.id}`, date: row.created_at || row.updated_at })),
    ...shipments.map(row => ({ key: `shipment-${row.id}`, label: row.reference, href: `/logistics/shipments/${row.id}`, date: row.updated_at || row.created_at })),
    ...claims.map(row => ({ key: `claim-${row.id}`, label: row.reference || t('logistics.buyer.activity.claimFallback', { id: row.id }), href: '/logistics/finance', date: row.created_at || row.updated_at })),
  ].filter(item => item.date && !Number.isNaN(new Date(item.date).getTime())).sort((a,b) => new Date(b.date)-new Date(a.date)).slice(0,5);
  const latestDelivery = deliveries.map(row => row.scheduled_date || row.created_at).filter(value => value && !Number.isNaN(new Date(value).getTime())).sort().at(-1);
  const date = value => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleDateString(i18n.language) : '—';
  // The persisted total_landed_usd column is a major-unit USD decimal.
  // Missing is not a zero price; no arithmetic is performed here.
  const landed = value => formatMoney(value, { currency: 'USD', locale: i18n.language, fallback: '—' });

  return <PageShell><LogisticsLayout className="logistics-experience lxm-dashboard lxm-buyer" title={t('logistics.buyer.title')} subtitle={t('logistics.buyer.subtitle')} actions={
    <><Link to="/logistics/requests/new" className="lx-btn-primary lx-next-step-action">{t('logistics.buyer.actions.startRequest')}</Link><Link to="/logistics/shipments" className="lx-action-ghost">{t('logistics.buyer.actions.watchShipments')}</Link><button type="button" className="lx-btn-secondary" onClick={reload} data-track-private>{t('common.refresh')}</button></>
  }>
    <div className="lx-workspaces lxm-content">
      <MarketplaceReadState section={sections.counts} onRetry={() => reloadSection('counts')} />
      <MarketplaceMetrics metrics={metrics} />
      <WorkspaceOverviewStrip loading={sections.counts.loading || sections.requests.loading || sections.shipments.loading || sections.claims.loading} loadError={sections.counts.error || sections.requests.error || sections.shipments.error || sections.claims.error} nextStep={nextStep} recentActivity={recentActivity} emptyActivityText={t('logistics.workspace.buyer.recentActivity.empty')} />
      <MarketplacePanel title={t('logistics.buyer.requests.title')} link="/logistics/sourcing" linkLabel={t('logistics.buyer.requests.viewAll')} section={sections.requests} onRetry={() => reloadSection('requests')} emptyLabel={t('logistics.buyer.requests.empty')} rows={requests}>
        <div className="lxm-record-list">{requests.slice(0,8).map(request => <article key={request.id} className="lxm-record"><div><strong><Link to={`/logistics/requests/${request.id}`}>{request.title || '—'}</Link></strong><small>{request.category || '—'}</small></div><span>{t('logistics.buyer.requests.headers.quotes')}: <b>{request.quote_count ?? '—'}</b></span><LogisticsStatusPill status={request.status} /></article>)}</div>
      </MarketplacePanel>
      <MarketplacePanel title={t('logistics.orders.title')} link="/logistics/orders" linkLabel={t('logistics.buyer.requests.viewAll')} section={sections.orders} onRetry={() => reloadSection('orders')} emptyLabel={t('logistics.orders.empty')} rows={orders}>
        <div className="lxm-record-list">{orders.map(order => <article key={order.id} className="lxm-record"><div><strong><Link to={`/logistics/orders/${order.id}`}>{order.reference || `#${order.id}`}</Link></strong><small>{order.product_title || '—'}</small></div><span><small>{t('logistics.orders.headers.landedCost')}</small><b className="logistics-amount"><bdi>{landed(order.total_landed_usd)} {order.total_landed_usd != null ? 'USD' : ''}</bdi></b></span><LogisticsStatusPill status={order.status} /></article>)}</div>
      </MarketplacePanel>
      <div className="lxm-two-col">
        <MarketplacePanel title={t('logistics.buyer.flow.title')} link="/logistics/distribution" linkLabel={t('logistics.buyer.flow.openDistribution')}>
          <MarketplaceReadState section={sections.shipments} onRetry={() => reloadSection('shipments')} />
          <MarketplaceReadState section={sections.allocations} onRetry={() => reloadSection('allocations')} />
          <div className="lxm-record-list">{shipments.slice(0,4).map(row => <article key={`s-${row.id}`} className="lxm-record"><div><Link to={`/logistics/shipments/${row.id}`}>{row.reference || '—'}</Link><small>{date(row.eta)}</small></div><LogisticsStatusPill status={row.status} /></article>)}
            {allocations.slice(0,4).map(row => <article key={`a-${row.id}`} className="lxm-record"><div><Link to={`/logistics/allocations/${row.id}`}>{row.reference || t('logistics.buyer.flow.allocationFallback', { id: row.id })}</Link><small>{row.recipient_name || row.warehouse_name || '—'}</small></div><LogisticsStatusPill status={row.status} /></article>)}</div>
          {confirmedSection(sections.shipments) && confirmedSection(sections.allocations) && !shipments.length && !allocations.length && <p className="lxm-empty">{t('logistics.buyer.flow.empty')}</p>}
        </MarketplacePanel>
        <MarketplacePanel title={t('logistics.buyer.claims.title')} link="/logistics/finance" linkLabel={t('logistics.buyer.claims.openFinance')}>
          <div className="lxm-detail-list"><div><strong>{recordedClaims == null ? unavailable : t('logistics.marketplace.claimsRecorded',{count:recordedClaims})}</strong><p>{t('logistics.buyer.claims.activeClaimsHint')}</p></div><div><strong>{refundCases == null ? unavailable : t('logistics.buyer.claims.refundCases',{count:refundCases})}</strong><p>{t('logistics.marketplace.casesRecordedNote')}</p></div><div><strong>{deliveriesTracked == null ? unavailable : t('logistics.buyer.claims.deliveriesTracked',{count:deliveriesTracked})}</strong><p>{confirmedSection(sections.deliveries) ? latestDelivery ? t('logistics.buyer.rhythm.latestDelivery.withDate',{date:date(latestDelivery)}) : t('logistics.buyer.rhythm.latestDelivery.noDate') : unavailable}</p></div></div>
          <MarketplaceReadState section={sections.claims} onRetry={() => reloadSection('claims')} /><MarketplaceReadState section={sections.refunds} onRetry={() => reloadSection('refunds')} /><MarketplaceReadState section={sections.deliveries} onRetry={() => reloadSection('deliveries')} />
        </MarketplacePanel>
      </div>
      <p className="logistics-muted lxm-footnote">{t('logistics.buyer.metrics.watchShipments.label')}: {totalShipments ?? '—'}</p>
    </div>
  </LogisticsLayout></PageShell>;
}

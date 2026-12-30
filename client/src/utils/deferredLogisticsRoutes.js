// Load the logistics page preload metadata only on a selected logistics route.
// Authorization and recovery continue to belong to the existing route wrappers.
export const routes = Object.freeze({
  CampaignsPage: () => import('../pages/logistics/CampaignsPage'),
  CampaignDetailPage: () => import('../pages/logistics/CampaignDetailPage'),
  NewCampaignPage: () => import('../pages/logistics/NewCampaignPage'),
  EditCampaignPage: () => import('../pages/logistics/EditCampaignPage'),
  SourcingPage: () => import('../pages/logistics/SourcingPage'),
  MarketplaceReturnsRoutesPage: () => import('../pages/logistics/MarketplaceReturnsRoutesPage'),
  NewRequestPage: () => import('../pages/logistics/NewRequestPage'),
  RequestDetailPage: () => import('../pages/logistics/RequestDetailPage'),
  OrdersPage: () => import('../pages/logistics/OrdersPage'),
  OrderDetailPage: () => import('../pages/logistics/OrderDetailPage'),
  ShipmentsPage: () => import('../pages/logistics/ShipmentsPage'),
  ShipmentDetailPage: () => import('../pages/logistics/ShipmentDetailPage'),
  WarehousingPage: () => import('../pages/logistics/WarehousingPage'),
  DistributionPage: () => import('../pages/logistics/DistributionPage'),
  CompliancePage: () => import('../pages/logistics/CompliancePage'),
  LogisticsFinancePage: () => import('../pages/logistics/LogisticsFinancePage'),
  LogisticsPaymentsPage: () => import('../pages/logistics/LogisticsPaymentsPage'),
});

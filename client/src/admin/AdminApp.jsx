import { SkeletonTable } from '../components/ui/Skeleton';
import PwaRuntime from '../components/PwaRuntime';
import { Suspense } from 'react';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import AdminLayout from './layouts/AdminLayout';
import GrantGuard from './lib/GrantGuard';
import AdminErrorState from './lib/AdminErrorState';
import { adminRoute } from './adminRouteManifest';
import TwoFactorSetup from '../pages/Settings/TwoFactorSetup';
import CommandPalette from '../components/CommandPaletteExperience';
import SessionRecoveryPanel from '../components/SessionRecoveryPanel';

const adminQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

// Super Admin pages
const SuperDashboard = lazyWithRetry(() => import('./pages/super/Dashboard'));
const UserDetail = lazyWithRetry(() => import('./pages/super/UserDetail'));
const Customer360 = lazyWithRetry(() => import('./pages/Customer360'));
const ReportDetailPage = lazyWithRetry(() => import('./pages/ReportDetailPage'));
const AdminNotFound = lazyWithRetry(() => import('./pages/AdminNotFound'));
const WorkspaceHomePage = lazyWithRetry(() => import('./pages/WorkspaceHomePage'));
const Customer360Ops = lazyWithRetry(() => import('./pages/customer360/OpsPage'));
const ConversationsAdmin = lazyWithRetry(() => import('./pages/super/ConversationsAdmin'));
const Financials = lazyWithRetry(() => import('./pages/super/Financials'));
const PlatformSettings = lazyWithRetry(() => import('./pages/super/PlatformSettings'));
const AccessControl = lazyWithRetry(() => import('./pages/AccessControl'));
const AuditLog = lazyWithRetry(() => import('./pages/super/AuditLog'));
const FeeConfig = lazyWithRetry(() => import('./pages/super/FeeConfig'));
const PricingConfig = lazyWithRetry(() => import('./pages/super/PricingConfig'));
const PricingOverrides = lazyWithRetry(() => import('./pages/super/PricingOverrides'));
const CountryPacks = lazyWithRetry(() => import('./pages/super/CountryPacks'));
const ModePolicies = lazyWithRetry(() => import('./pages/super/ModePolicies'));
const ModeApprovals = lazyWithRetry(() => import('./pages/super/ModeApprovals'));
const GovernancePage = lazyWithRetry(() => import('./pages/super/workspaces/GovernancePage'));
const Revenue = lazyWithRetry(() => import('./pages/super/Revenue'));
const MoneyPage = lazyWithRetry(() => import('./pages/super/MoneyPage'));
// ADM-016: dual-approval queue for above-threshold money movements.
const MoneyApprovals = lazyWithRetry(() => import('./pages/super/MoneyApprovals'));
const Payouts = lazyWithRetry(() => import('./pages/super/Payouts'));
const RestaurantPayouts = lazyWithRetry(() => import('./pages/super/RestaurantPayouts'));
const RestaurantPayRuns = lazyWithRetry(() => import('./pages/super/RestaurantPayRuns'));
const AffiliatePayouts = lazyWithRetry(() => import('./pages/super/AffiliatePayouts'));
const AffiliateQueues = lazyWithRetry(() => import('./pages/super/AffiliateQueues'));
const PaymentDisputes = lazyWithRetry(() => import('./pages/super/PaymentDisputes'));
const Chargebacks = lazyWithRetry(() => import('./pages/super/Chargebacks'));
const SubscriptionsAdminPage = lazyWithRetry(() => import('./pages/super/SubscriptionsAdminPage'));
const TreasuryPage = lazyWithRetry(() => import('./pages/super/workspaces/TreasuryPage'));
const ReliabilityPage = lazyWithRetry(() => import('./pages/super/workspaces/ReliabilityPage'));
const ServiceOpsPage = lazyWithRetry(() => import('./pages/super/workspaces/ServiceOpsPage'));
const ReconciliationExceptions = lazyWithRetry(() => import('./pages/ReconciliationExceptions'));
const AdminAccounts = lazyWithRetry(() => import('./pages/super/AdminAccounts'));
const SearchLogs = lazyWithRetry(() => import('./pages/super/SearchLogs'));
const PermissionGrants = lazyWithRetry(() => import('./pages/super/PermissionGrants'));
const WorkforcePage = lazyWithRetry(() => import('./pages/super/workspaces/WorkforcePage'));
const CreateUser = lazyWithRetry(() => import('./pages/super/CreateUser'));
const RegionsManager = lazyWithRetry(() => import('./pages/super/RegionsManager'));
const LogisticsInternalAccess = lazyWithRetry(() => import('./pages/super/LogisticsInternalAccess'));
const AccessGateLockouts = lazyWithRetry(() => import('./pages/super/AccessGateLockouts'));
const AuditLogUserActions = lazyWithRetry(() => import('./pages/super/AuditLogUserActions'));
const OneTruthPage = lazyWithRetry(() => import('./pages/super/OneTruthPage'));
const CorporateOrgChart = lazyWithRetry(() => import('./pages/super/CorporateOrgChart'));
const CorporateAssignments = lazyWithRetry(() => import('./pages/super/CorporateAssignments'));
const CorporateDepartments = lazyWithRetry(() => import('./pages/super/CorporateDepartments'));
const FranchiseHQPage = lazyWithRetry(() => import('./pages/super/FranchiseHQPage'));
const FranchiseRoyaltyFailuresPage = lazyWithRetry(() => import('./pages/super/FranchiseRoyaltyFailuresPage'));
const CareersAdmin = lazyWithRetry(() => import('./pages/super/CareersAdmin'));
const RestaurantCreditAdmin = lazyWithRetry(() => import('./pages/super/RestaurantCreditAdmin'));
const RestaurantTopupApprovals = lazyWithRetry(() => import('./pages/super/RestaurantTopupApprovals'));
const FeaturedPlacementReview = lazyWithRetry(() => import('./pages/super/FeaturedPlacementReview'));
const StatementOperations = lazyWithRetry(() => import('./pages/super/StatementOperations'));
const OxsteedCreditOverviewPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/OverviewPage'));
const OxsteedCreditApprovalsPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/ApprovalsPage'));
const OxsteedCreditDisputesPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/DisputesPage'));
const OxsteedCreditSettlementsPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/SettlementsPage'));
const OxsteedCreditCurrencyQuotesPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/CurrencyQuotesPage'));
const OxsteedCreditReconciliationPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/ReconciliationPage'));
const OxsteedCreditCompliancePage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/CompliancePage'));
const OxsteedCreditReservesPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/ReservesPage'));
const OxsteedCreditPartnersPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/PartnersPage'));
const OxsteedCreditHealthPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/HealthPage'));
const OxsteedCreditAuditPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/AuditPage'));
const OxsteedCreditAuditRequestsPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/AuditRequestsPage'));
const OxsteedCreditCustomersPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/CustomersPage'));
const OxsteedCreditMoneyOutPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/MoneyOutPage'));
const OxsteedCreditCardsPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/CardsPage'));
const OxsteedCreditLedgerPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/LedgerPage'));
const OxsteedCreditBackfillPage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/BackfillPage'));
const OxsteedCreditLicencePage = lazyWithRetry(() => import('./pages/super/oxsteedCredit/LicencePage'));

// OxSteed Logistics admin pages (migration 247)
const LogisticsAdminDashboard = lazyWithRetry(() => import('./pages/logistics/LogisticsAdminDashboard'));
const LanesManagement = lazyWithRetry(() => import('./pages/logistics/LanesManagement'));
const SuppliersManagement = lazyWithRetry(() => import('./pages/logistics/SuppliersManagement'));
const QuotesManagement = lazyWithRetry(() => import('./pages/logistics/QuotesManagement'));
const CampaignsAdmin = lazyWithRetry(() => import('./pages/logistics/CampaignsAdmin'));
const PurchaseOrdersAdmin = lazyWithRetry(() => import('./pages/logistics/PurchaseOrdersAdmin'));
const ShipmentsAdmin = lazyWithRetry(() => import('./pages/logistics/ShipmentsAdmin'));
const CustomsAdmin = lazyWithRetry(() => import('./pages/logistics/CustomsAdmin'));
const WarehousesAdmin = lazyWithRetry(() => import('./pages/logistics/WarehousesAdmin'));
const AllocationsAdmin = lazyWithRetry(() => import('./pages/logistics/AllocationsAdmin'));
const PricingAdmin = lazyWithRetry(() => import('./pages/logistics/PricingAdmin'));
const RestrictionsAdmin = lazyWithRetry(() => import('./pages/logistics/RestrictionsAdmin'));
const DisputesAdmin = lazyWithRetry(() => import('./pages/logistics/DisputesAdmin'));
const RefundsAdmin = lazyWithRetry(() => import('./pages/logistics/RefundsAdmin'));
const SourcingOpsAdmin = lazyWithRetry(() => import('./pages/logistics/SourcingOpsAdmin'));
const OrganizerApprovalsAdmin = lazyWithRetry(() => import('./pages/logistics/OrganizerApprovalsAdmin'));
const ShipmentOpsAdmin = lazyWithRetry(() => import('./pages/logistics/ShipmentOpsAdmin'));
const WarehouseOpsDashboard = lazyWithRetry(() => import('./pages/logistics/WarehouseOpsDashboard'));
const ComplianceReviewAdmin = lazyWithRetry(() => import('./pages/logistics/ComplianceReviewAdmin'));
const SuperAdminLogisticsControl = lazyWithRetry(() => import('./pages/logistics/SuperAdminLogisticsControl'));

// Shared admin pages
const UsersList = lazyWithRetry(() => import('./pages/UsersList'));
const ReportsList = lazyWithRetry(() => import('./pages/ReportsList'));
const BusinessModeration = lazyWithRetry(() => import('./pages/BusinessModeration'));
const BusinessDetail = lazyWithRetry(() => import('./pages/BusinessDetail'));
const Business360 = lazyWithRetry(() => import('./pages/Business360'));
const ToolRentalModeration = lazyWithRetry(() => import('./pages/ToolRentalModeration'));
const PlannedNeedsAdmin = lazyWithRetry(() => import('./pages/PlannedNeedsAdmin'));
const PaymentsList = lazyWithRetry(() => import('./pages/PaymentsList'));
const Disputes = lazyWithRetry(() => import('./pages/Disputes'));
const DisputeResolve = lazyWithRetry(() => import('./pages/DisputeResolve'));
const MarketZipCodes = lazyWithRetry(() => import('./pages/MarketZipCodes'));
const DirectServiceAreas = lazyWithRetry(() => import('./pages/DirectServiceAreas'));
const DirectCatalog = lazyWithRetry(() => import('./pages/DirectCatalog'));
const JobsList = lazyWithRetry(() => import('./pages/JobsList'));
const JobDetail = lazyWithRetry(() => import('./pages/JobDetail'));
const Moderation = lazyWithRetry(() => import('./pages/Moderation'));
const SkillsManager = lazyWithRetry(() => import('./pages/SkillsManager'));
const LicensesManager = lazyWithRetry(() => import('./pages/LicensesManager'));
const CountryAccess = lazyWithRetry(() => import('./pages/CountryAccess'));
const WritingAssistantAdmin = lazyWithRetry(() => import('./pages/WritingAssistantAdmin'));
const PromoLifecycleAdmin = lazyWithRetry(() => import('./pages/PromoLifecycleAdmin'));
const CreditCashbackStationsAdmin = lazyWithRetry(() => import('./pages/CreditCashbackStationsAdmin'));
const OxsteedVerifyAdmin = lazyWithRetry(() => import('./pages/OxsteedVerifyAdmin'));
const OxsteedLogisticsAdmin = lazyWithRetry(() => import('./pages/OxsteedLogisticsAdmin'));
const LocalEconomyAdmin = lazyWithRetry(() => import('./pages/LocalEconomyAdmin'));
const ContentRemovals = lazyWithRetry(() => import('./pages/ContentRemovals'));
const SupportCallbacks = lazyWithRetry(() => import('./pages/SupportCallbacks'));
const QueueOversight = lazyWithRetry(() => import('./pages/QueueOversight'));
const BusinessReviews = lazyWithRetry(() => import('./pages/BusinessReviews'));
const SupportBookingDetail = lazyWithRetry(() => import('./pages/SupportBookingDetail'));
const QuoteRequestsInbox = lazyWithRetry(() => import('./pages/QuoteRequestsInbox'));
const MediaFlags = lazyWithRetry(() => import('./pages/MediaFlags'));
const AccessRequestsQueue = lazyWithRetry(() => import('./pages/AccessRequestsQueue'));
const ServiceAccountCredentials = lazyWithRetry(() => import('./pages/ServiceAccountCredentials'));
const InvestReviewQueue = lazyWithRetry(() => import('./pages/InvestReviewQueue'));
const LenderOversight = lazyWithRetry(() => import('./pages/LenderOversight'));
const RestaurantSupport = lazyWithRetry(() => import('./pages/RestaurantSupport'));
const RestaurantSupportCase = lazyWithRetry(() => import('./pages/RestaurantSupportCase'));
const AdminRestaurants = lazyWithRetry(() => import('./pages/AdminRestaurants'));
const AdminRestaurantDetail = lazyWithRetry(() => import('./pages/AdminRestaurantDetail'));
const RestaurantMediaFlags = lazyWithRetry(() => import('./pages/RestaurantMediaFlags'));
const FoodFraudSignals = lazyWithRetry(() => import('./pages/FoodFraudSignals'));
const WebhookReceipts = lazyWithRetry(() => import('./pages/WebhookReceipts'));
const RestaurantWalletIntegrity = lazyWithRetry(() => import('./pages/RestaurantWalletIntegrity'));
const BusinessAuditLog = lazyWithRetry(() => import('./pages/BusinessAuditLog'));
const RestaurantAnalytics = lazyWithRetry(() => import('./pages/RestaurantAnalytics'));
const AdminFoodOrders = lazyWithRetry(() => import('./pages/AdminFoodOrders'));
const AdminFoodOrderDetail = lazyWithRetry(() => import('./pages/AdminFoodOrderDetail'));
const AdminSearch = lazyWithRetry(() => import('./pages/AdminSearch'));
const AdminMessages = lazyWithRetry(() => import('./pages/AdminMessages'));
const ConsultingDashboard = lazyWithRetry(() => import('./pages/ConsultingDashboard'));
const ConsultingPayments = lazyWithRetry(() => import('./pages/ConsultingPayments'));
const ConsultingScheduler = lazyWithRetry(() => import('./pages/ConsultingScheduler'));
const ConsultingAnalyticsDashboard = lazyWithRetry(() => import('./pages/ConsultingAnalyticsDashboard'));
const AdminQueryBuilderPage = lazyWithRetry(() => import('../pages/admin/AdminQueryBuilderPage'));
const GrowthInsights = lazyWithRetry(() => import('./pages/growth/GrowthInsights'));
const GrowthCampaignManager = lazyWithRetry(() => import('./pages/growth/CampaignManager'));
const GrowthPartnerManager = lazyWithRetry(() => import('./pages/growth/PartnerManager'));
const BusinessLaunchAdmin = lazyWithRetry(() => import('./pages/BusinessLaunchAdmin'));
const ConsultingSessionsAdmin = lazyWithRetry(() => import('./pages/ConsultingSessionsAdmin'));
const OrderManagement = lazyWithRetry(() => import('./pages/OrderManagement'));
const TemplateManagement = lazyWithRetry(() => import('./pages/TemplateManagement'));
const TemplatePreviewPage = lazyWithRetry(() => import('./pages/TemplatePreviewPage'));
const AdminLogin = lazyWithRetry(() => import('./pages/Login'));
const SupportCSATAnalytics = lazyWithRetry(() => import('./pages/SupportCSATAnalytics'));
const SupportEscalationManager = lazyWithRetry(() => import('./pages/SupportEscalationManager'));
const SupportTeamHierarchy = lazyWithRetry(() => import('./pages/SupportTeamHierarchy'));
const SupportSettingsPage = lazyWithRetry(() => import('./pages/SupportSettingsPage'));
const SupportSLAPolicyPage = lazyWithRetry(() => import('./pages/super/SupportSLAPolicyPage'));
const SupportAuditLog = lazyWithRetry(() => import('./pages/SupportAuditLog'));
const SupportAgentDashboard = lazyWithRetry(() => import('./pages/SupportAgentDashboard'));
const SupportAgentOnboarding = lazyWithRetry(() => import('./pages/SupportAgentOnboarding'));
const SupportShiftsManager = lazyWithRetry(() => import('./pages/SupportShiftsManager'));
const SupportAgentManagement = lazyWithRetry(() => import('./pages/SupportAgentManagement'));
const SupportAgentChat = lazyWithRetry(() => import('./pages/SupportAgentChat'));
const SupportKnowledgeBase = lazyWithRetry(() => import('./pages/SupportKnowledgeBase'));
const SupportTemplates = lazyWithRetry(() => import('./pages/SupportTemplates'));
const SupportMetricsDashboard = lazyWithRetry(() => import('./pages/SupportMetricsDashboard'));
const SupportSLADashboard = lazyWithRetry(() => import('./pages/SupportSLADashboard'));
const SupportPerformanceAnalytics = lazyWithRetry(() => import('./pages/SupportPerformanceAnalytics'));
const SupportQAReviews = lazyWithRetry(() => import('./pages/SupportQAReviews'));
const AdminLegalAcceptancesPage = lazyWithRetry(() => import('./pages/AdminLegalAcceptancesPage'));
const AdminLegalAuditLogPage = lazyWithRetry(() => import('./pages/AdminLegalAuditLogPage'));
const AdminComplianceMetricsPage = lazyWithRetry(() => import('./pages/AdminComplianceMetricsPage'));
const AdminCCPARequestsPage = lazyWithRetry(() => import('./pages/AdminCCPARequestsPage'));
const AdminCcpaErasureReviewPage = lazyWithRetry(() => import('./pages/AdminCcpaErasureReviewPage'));
const AdminGrowthErasureParkedPage = lazyWithRetry(() => import('./pages/AdminGrowthErasureParkedPage'));
const AdminUserSettingsPage = lazyWithRetry(() => import('../pages/admin/AdminUserSettingsPage'));
const AdminReportsDashboard = lazyWithRetry(() => import('./pages/AdminReportsDashboard'));
const AdminEnforcementDashboard = lazyWithRetry(() => import('./pages/AdminEnforcementDashboard'));
const VisitorHistoryPage = lazyWithRetry(() => import('./pages/VisitorHistoryPage'));
const ProfileVisibilityPage = lazyWithRetry(() => import('./pages/ProfileVisibilityPage'));
const PageVisibilityPage = lazyWithRetry(() => import('./pages/PageVisibilityPage'));
const SiteLinksPage = lazyWithRetry(() => import('./pages/SiteLinksPage'));
const LearnSubmissionsAdmin = lazyWithRetry(() => import('./pages/LearnSubmissionsAdmin'));
const LearnProductLinksAdmin = lazyWithRetry(() => import('./pages/LearnProductLinksAdmin'));
const LearnAiSuggestionsAdmin = lazyWithRetry(() => import('./pages/LearnAiSuggestionsAdmin'));
const LearnAssessmentsAdmin = lazyWithRetry(() => import('./pages/LearnAssessmentsAdmin'));
const LearnCohortsAdmin = lazyWithRetry(() => import('./pages/LearnCohortsAdmin'));
const LearnCorrectionsAdmin = lazyWithRetry(() => import('./pages/LearnCorrectionsAdmin'));
const LearnMentorsAdmin = lazyWithRetry(() => import('./pages/LearnMentorsAdmin'));
const OperationsOverview = lazyWithRetry(() => import('./pages/OperationsOverview'));
const IncidentManagement = lazyWithRetry(() => import('./pages/IncidentManagement'));
const ProviderHealthPage = lazyWithRetry(() => import('./pages/ProviderHealthPage'));
const OpsIntegrationsPage = lazyWithRetry(() => import('./pages/OpsIntegrationsPage'));
const UnifiedDashboard = lazyWithRetry(() => import('./pages/UnifiedDashboard'));

// One Case: /admin/support is the agent workspace. Deep links from
// search and user detail carry ?ticket=<case id>; the workspace
// opens that case, so the query rides through the redirect.
function SupportHomeRedirect() {
  const location = useLocation();
  return <Navigate to={{ pathname: adminRoute('supportChat').path, search: location.search }} replace />;
}

function AdminGuard({ children, superOnly = false }) {
  const { user, loading, verificationUnavailable } = useAuth();
  const { t } = useTranslation();

  if (loading) return (
    <div className="min-h-screen p-6">
      <SkeletonTable rows={8} />
    </div>
  );

  // D-2767: verification unavailable is not a sign-out. A direct admin
  // load during a transient failure recovers in place, never bounces to
  // the login page (which read as "reload logs me out").
  if (!user && verificationUnavailable) return (
    <div className="min-h-screen p-6"><SessionRecoveryPanel /></div>
  );
  if (!user) return <Navigate to="/admin/login" replace />;
  if (!['admin','super_admin'].includes(user.role)) {
    // Audit L9: an authenticated non-admin must NOT be bounced to "/".
    // "/" is not a route in the admin SPA, so the "*" catch-all sent them
    // back to /admin/dashboard -> AdminGuard -> "/" ... an infinite
    // redirect loop. Render an access-denied panel instead, which
    // terminates the navigation.
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950 p-6 flex items-start justify-center">
        <div className="w-full max-w-xl mt-16">
          <AdminErrorState
            title={t('adminGrantGuard.title')}
            message={t('adminGrantGuard.message', { grant: 'admin' })}
          />
        </div>
      </div>
    );
  }
  if (superOnly && user.role !== 'super_admin') {
    return <Navigate to="/admin/dashboard" replace />;
  }
  return children;
}

export default function AdminApp() {
  return (
    <QueryClientProvider client={adminQueryClient}>
    <BrowserRouter>
      <PwaRuntime />
      <CommandPalette />
      <Suspense fallback={(
        <div role="status" className="min-h-screen flex items-center justify-center text-gray-700">
          Loading admin screen…
        </div>
      )}>
      <Routes>
        {/* Public login route */}
        <Route path={adminRoute('login').path} element={<AdminLogin />} />
        <Route path={adminRoute('twoFactorSetup').path} element={
          <AdminGuard><TwoFactorSetup adminSetup /></AdminGuard>
        } />

        {/* Full-width template preview (no sidebar) - still requires admin auth */}
        <Route path={adminRoute('templatePreview').path} element={
          <GrantGuard grant={adminRoute('templatePreview').grant}>
            <TemplatePreviewPage />
          </GrantGuard>
        } />

        {/* Protected admin routes */}
        <Route path={adminRoute('root').path} element={
          <AdminGuard>
            <AdminLayout />
          </AdminGuard>
        }>
          {/* Default redirect */}
          <Route index element={<Navigate to="/admin/dashboard" replace />} />

          {/* Regular admin */}
          <Route path={adminRoute('dashboard').relative} element={<GrantGuard grant={adminRoute('dashboard').grant}><SuperDashboard /></GrantGuard>} />
          <Route path={adminRoute('unifiedDashboard').relative} element={<GrantGuard grant={adminRoute('unifiedDashboard').grant}><UnifiedDashboard /></GrantGuard>} />
          <Route path={adminRoute('unifiedDashboardGroup').relative} element={<GrantGuard grant={adminRoute('unifiedDashboardGroup').grant}><UnifiedDashboard /></GrantGuard>} />
          <Route path={adminRoute('operations').relative} element={<GrantGuard grant={adminRoute('operations').grant}><OperationsOverview /></GrantGuard>} />
          <Route path={adminRoute('incidents').relative} element={
            <GrantGuard grant={adminRoute('incidents').grant}><IncidentManagement /></GrantGuard>
          } />
          <Route path={adminRoute('providerHealth').relative} element={
            <GrantGuard grant={adminRoute('providerHealth').grant}><ProviderHealthPage /></GrantGuard>
          } />
          <Route path={adminRoute('opsIntegrations').relative} element={
            <GrantGuard grant={adminRoute('opsIntegrations').grant}><OpsIntegrationsPage /></GrantGuard>
          } />
          <Route path={adminRoute('users').relative} element={<GrantGuard grant={adminRoute('users').grant}><UsersList /></GrantGuard>} />
          <Route path={adminRoute('userDetail').relative} element={<GrantGuard grant={adminRoute('userDetail').grant}><UserDetail /></GrantGuard>} />
          <Route path={adminRoute('customer360').relative} element={<GrantGuard grant={adminRoute('customer360').grant}><Customer360 /></GrantGuard>} />
          <Route path={adminRoute('customer360Queues').relative} element={<GrantGuard grant={adminRoute('customer360Queues').grant}><Customer360Ops view="queues" /></GrantGuard>} />
          <Route path={adminRoute('customer360Anomalies').relative} element={<GrantGuard grant={adminRoute('customer360Anomalies').grant}><Customer360Ops view="anomalies" /></GrantGuard>} />
          <Route path={adminRoute('customer360Summaries').relative} element={<GrantGuard grant={adminRoute('customer360Summaries').grant}><Customer360Ops view="summaries" /></GrantGuard>} />
          <Route path={adminRoute('jobs').relative} element={<GrantGuard grant={adminRoute('jobs').grant}><JobsList /></GrantGuard>} />
          <Route path={adminRoute('jobDetail').relative} element={<GrantGuard grant={adminRoute('jobDetail').grant}><JobDetail /></GrantGuard>} />
          <Route path={adminRoute('reports').relative} element={<GrantGuard grant={adminRoute('reports').grant}><ReportsList /></GrantGuard>} />
          <Route path={adminRoute('workspaceHome').relative} element={<WorkspaceHomePage />} />
          <Route path={adminRoute('reportDetail').relative} element={<GrantGuard grant={adminRoute('reportDetail').grant}><ReportDetailPage /></GrantGuard>} />
          <Route path={adminRoute('moderation').relative} element={<GrantGuard grant={adminRoute('moderation').grant}><Moderation /></GrantGuard>} />
          <Route path={adminRoute('disputeList').relative} element={<GrantGuard grant={adminRoute('disputeList').grant}><Disputes /></GrantGuard>} />
          <Route path={adminRoute('disputeDetail').relative} element={<GrantGuard grant={adminRoute('disputeDetail').grant}><DisputeResolve /></GrantGuard>} />
          <Route path={adminRoute('markets').relative} element={<GrantGuard grant={adminRoute('markets').grant}><MarketZipCodes /></GrantGuard>} />
          <Route path={adminRoute('directServiceAreas').relative} element={<GrantGuard grant={adminRoute('directServiceAreas').grant}><DirectServiceAreas /></GrantGuard>} />
          <Route path={adminRoute('directCatalog').relative} element={<GrantGuard grant={adminRoute('directCatalog').grant}><DirectCatalog embedded /></GrantGuard>} />
          <Route path={adminRoute('skills').relative} element={<GrantGuard grant={adminRoute('skills').grant}><SkillsManager /></GrantGuard>} />
          <Route path={adminRoute('licenses').relative} element={<GrantGuard grant={adminRoute('licenses').grant}><LicensesManager /></GrantGuard>} />
          <Route path={adminRoute('countryAccess').relative} element={<GrantGuard grant={adminRoute('countryAccess').grant}><CountryAccess /></GrantGuard>} />
          <Route path={adminRoute('writingAssistant').relative} element={<GrantGuard grant={adminRoute('writingAssistant').grant}><WritingAssistantAdmin /></GrantGuard>} />
          <Route path={adminRoute('promoLifecycle').relative} element={<GrantGuard grant={adminRoute('promoLifecycle').grant}><PromoLifecycleAdmin /></GrantGuard>} />
          <Route path={adminRoute('creditCashbackStations').relative} element={<GrantGuard grant={adminRoute('creditCashbackStations').grant}><CreditCashbackStationsAdmin /></GrantGuard>} />
          <Route path={adminRoute('oxsteedVerify').relative} element={<GrantGuard grant={adminRoute('oxsteedVerify').grant}><OxsteedVerifyAdmin /></GrantGuard>} />
          <Route path={adminRoute('oxsteedLogistics').relative} element={<GrantGuard grant={adminRoute('oxsteedLogistics').grant}><OxsteedLogisticsAdmin /></GrantGuard>} />
          <Route path={adminRoute('localEconomy').relative} element={<GrantGuard grant={adminRoute('localEconomy').grant}><LocalEconomyAdmin /></GrantGuard>} />
          <Route path={adminRoute('contentRemovals').relative} element={<GrantGuard grant={adminRoute('contentRemovals').grant}><ContentRemovals /></GrantGuard>} />
          <Route path={adminRoute('mediaFlags').relative} element={<GrantGuard grant={adminRoute('mediaFlags').grant}><MediaFlags /></GrantGuard>} />
          <Route path={adminRoute('accessRequests').relative} element={<GrantGuard grant={adminRoute('accessRequests').grant}><AccessRequestsQueue /></GrantGuard>} />
          <Route path={adminRoute('serviceAccounts').relative} element={<GrantGuard grant={adminRoute('serviceAccounts').grant}><ServiceAccountCredentials /></GrantGuard>} />
          <Route path={adminRoute('investReviewQueue').relative} element={<GrantGuard grants={adminRoute('investReviewQueue').grants}><InvestReviewQueue /></GrantGuard>} />
          <Route path={adminRoute('lenderOversight').relative} element={<GrantGuard grants={adminRoute('lenderOversight').grants}><LenderOversight /></GrantGuard>} />
          <Route path={adminRoute('restaurantSupport').relative} element={<GrantGuard grant={adminRoute('restaurantSupport').grant}><RestaurantSupport /></GrantGuard>} />
          <Route path={adminRoute('restaurantSupportCase').relative} element={<GrantGuard grant={adminRoute('restaurantSupportCase').grant}><RestaurantSupportCase /></GrantGuard>} />
          <Route path={adminRoute('restaurants').relative} element={<GrantGuard grant={adminRoute('restaurants').grant}><AdminRestaurants /></GrantGuard>} />
          <Route path={adminRoute('restaurantDetail').relative} element={<GrantGuard grant={adminRoute('restaurantDetail').grant}><AdminRestaurantDetail /></GrantGuard>} />
          <Route path={adminRoute('restaurantMediaFlags').relative} element={<GrantGuard grant={adminRoute('restaurantMediaFlags').grant}><RestaurantMediaFlags /></GrantGuard>} />
          <Route path={adminRoute('foodFraudSignals').relative} element={<GrantGuard grant={adminRoute('foodFraudSignals').grant}><FoodFraudSignals /></GrantGuard>} />
          <Route path={adminRoute('webhookReceipts').relative} element={<AdminGuard superOnly={adminRoute('webhookReceipts').superOnly}><WebhookReceipts /></AdminGuard>} />
          <Route path={adminRoute('restaurantWalletIntegrity').relative} element={<AdminGuard superOnly={adminRoute('restaurantWalletIntegrity').superOnly}><RestaurantWalletIntegrity /></AdminGuard>} />
          <Route path={adminRoute('businessAudit').relative} element={<GrantGuard grant={adminRoute('businessAudit').grant}><BusinessAuditLog /></GrantGuard>} />
          <Route path={adminRoute('restaurantAnalytics').relative} element={<GrantGuard grant={adminRoute('restaurantAnalytics').grant}><RestaurantAnalytics /></GrantGuard>} />
          <Route path={adminRoute('foodOrders').relative} element={<GrantGuard grant={adminRoute('foodOrders').grant}><AdminFoodOrders /></GrantGuard>} />
          <Route path={adminRoute('foodOrderDetail').relative} element={<GrantGuard grant={adminRoute('foodOrderDetail').grant}><AdminFoodOrderDetail /></GrantGuard>} />
          <Route path={adminRoute('support').relative} element={<SupportHomeRedirect />} />
          <Route path={adminRoute('supportCallbacks').relative} element={<GrantGuard grant={adminRoute('supportCallbacks').grant}><SupportCallbacks /></GrantGuard>} />
          <Route path={adminRoute('queueOversight').relative} element={<GrantGuard grant={adminRoute('queueOversight').grant}><QueueOversight /></GrantGuard>} />
          <Route path={adminRoute('businessReviews').relative} element={<GrantGuard grant={adminRoute('businessReviews').grant}><BusinessReviews /></GrantGuard>} />
          <Route path={adminRoute('supportTicketDetail').relative} element={<Navigate to={adminRoute('supportChat').path} replace />} />
          <Route path={adminRoute('supportBooking').relative} element={<GrantGuard grant={adminRoute('supportBooking').grant}><SupportBookingDetail /></GrantGuard>} />
          <Route path={adminRoute('supportChat').relative} element={<GrantGuard grant={adminRoute('supportChat').grant}><SupportAgentChat /></GrantGuard>} />
          <Route path={adminRoute('quoteRequests').relative} element={<GrantGuard grant={adminRoute('quoteRequests').grant}><QuoteRequestsInbox /></GrantGuard>} />
          <Route path={adminRoute('search').relative} element={<GrantGuard grant={adminRoute('search').grant}><AdminSearch /></GrantGuard>} />
          <Route path={adminRoute('messages').relative} element={
            <GrantGuard grant={adminRoute('messages').grant}><AdminMessages /></GrantGuard>
          } />
          <Route path={adminRoute('businesses').relative} element={<GrantGuard grant={adminRoute('businesses').grant}><BusinessModeration /></GrantGuard>} />
          <Route path={adminRoute('businessDetail').relative} element={<GrantGuard grant={adminRoute('businessDetail').grant}><BusinessDetail /></GrantGuard>} />
          <Route path={adminRoute('business360').relative} element={<GrantGuard grant={adminRoute('business360').grant}><Business360 /></GrantGuard>} />
          <Route path={adminRoute('toolRentals').relative} element={<GrantGuard grant={adminRoute('toolRentals').grant}><ToolRentalModeration /></GrantGuard>} />
          <Route path={adminRoute('plannedNeeds').relative} element={<GrantGuard grant={adminRoute('plannedNeeds').grant}><PlannedNeedsAdmin /></GrantGuard>} />
          <Route path={adminRoute('payments').relative} element={
            <GrantGuard grant={adminRoute('payments').grant}><PaymentsList /></GrantGuard>
          } />
          <Route path={adminRoute('orders').relative} element={<GrantGuard grant={adminRoute('orders').grant}><OrderManagement /></GrantGuard>} />
          <Route path={adminRoute('templates').relative} element={<GrantGuard grant={adminRoute('templates').grant}><TemplateManagement /></GrantGuard>} />
          <Route path={adminRoute('consulting').relative} element={<GrantGuard grant={adminRoute('consulting').grant}><ConsultingDashboard /></GrantGuard>} />
          <Route path={adminRoute('consultingPayments').relative} element={<GrantGuard grant={adminRoute('consultingPayments').grant}><ConsultingPayments /></GrantGuard>} />
          <Route path={adminRoute('scheduling').relative} element={<GrantGuard grant={adminRoute('scheduling').grant}><ConsultingScheduler /></GrantGuard>} />
          <Route path={adminRoute('consultingAnalytics').relative} element={<GrantGuard grant={adminRoute('consultingAnalytics').grant}><ConsultingAnalyticsDashboard /></GrantGuard>} />
          <Route path={adminRoute('queryBuilder').relative} element={<GrantGuard grant={adminRoute('queryBuilder').grant}><AdminQueryBuilderPage /></GrantGuard>} />
          <Route path={adminRoute('growthOverview').relative} element={<GrantGuard grant={adminRoute('growthOverview').grant}><GrowthInsights section="overview" /></GrantGuard>} />
          <Route path={adminRoute('growthDemand').relative} element={<GrantGuard grant={adminRoute('growthDemand').grant}><GrowthInsights section="demand" /></GrantGuard>} />
          <Route path={adminRoute('growthClusters').relative} element={<GrantGuard grant={adminRoute('growthClusters').grant}><GrowthInsights section="clusters" /></GrantGuard>} />
          <Route path={adminRoute('growthSegments').relative} element={<GrantGuard grant={adminRoute('growthSegments').grant}><GrowthInsights section="segments" /></GrantGuard>} />
          <Route path={adminRoute('growthSuggestions').relative} element={<GrantGuard grant={adminRoute('growthSuggestions').grant}><GrowthInsights section="suggestions" /></GrantGuard>} />
          <Route path={adminRoute('growthCampaigns').relative} element={<GrantGuard grant={adminRoute('growthCampaigns').grant}><GrowthInsights section="campaigns" /></GrantGuard>} />
          <Route path={adminRoute('growthCampaignDetail').relative} element={<GrantGuard grant={adminRoute('growthCampaignDetail').grant}><GrowthCampaignManager /></GrantGuard>} />
          <Route path={adminRoute('growthPartners').relative} element={<GrantGuard grant={adminRoute('growthPartners').grant}><GrowthInsights section="partners" /></GrantGuard>} />
          <Route path={adminRoute('growthPartnerTools').relative} element={<GrantGuard grant={adminRoute('growthPartnerTools').grant}><GrowthPartnerManager /></GrantGuard>} />
          <Route path={adminRoute('growthTaxonomy').relative} element={<GrantGuard grant={adminRoute('growthTaxonomy').grant}><GrowthInsights section="taxonomy" /></GrantGuard>} />
          <Route path={adminRoute('growthSettings').relative} element={<GrantGuard grant={adminRoute('growthSettings').grant}><GrowthInsights section="settings" /></GrantGuard>} />
          <Route path={adminRoute('businessLaunch').relative} element={<GrantGuard grant={adminRoute('businessLaunch').grant}><BusinessLaunchAdmin /></GrantGuard>} />
          <Route path={adminRoute('consultingSessions').relative} element={<GrantGuard grant={adminRoute('consultingSessions').grant}><ConsultingSessionsAdmin /></GrantGuard>} />
          <Route path={adminRoute('supportAgentDashboard').relative} element={<GrantGuard grant={adminRoute('supportAgentDashboard').grant}><SupportAgentDashboard /></GrantGuard>} />
          <Route path={adminRoute('supportAgentOnboarding').relative} element={<GrantGuard grant={adminRoute('supportAgentOnboarding').grant}><SupportAgentOnboarding /></GrantGuard>} />
          <Route path={adminRoute('supportShifts').relative} element={<GrantGuard grant={adminRoute('supportShifts').grant}><SupportShiftsManager /></GrantGuard>} />
          <Route path={adminRoute('supportAgents').relative} element={<GrantGuard grant={adminRoute('supportAgents').grant}><SupportAgentManagement /></GrantGuard>} />
          <Route path={adminRoute('supportKnowledgeBase').relative} element={<GrantGuard grant={adminRoute('supportKnowledgeBase').grant}><SupportKnowledgeBase /></GrantGuard>} />
          <Route path={adminRoute('supportTemplates').relative} element={<GrantGuard grant={adminRoute('supportTemplates').grant}><SupportTemplates /></GrantGuard>} />
          <Route path={adminRoute('supportMetrics').relative} element={<GrantGuard grant={adminRoute('supportMetrics').grant}><SupportMetricsDashboard /></GrantGuard>} />
          <Route path={adminRoute('supportSla').relative} element={<GrantGuard grant={adminRoute('supportSla').grant}><SupportSLADashboard /></GrantGuard>} />
          <Route path={adminRoute('supportPerformance').relative} element={<GrantGuard grant={adminRoute('supportPerformance').grant}><SupportPerformanceAnalytics /></GrantGuard>} />
          <Route path={adminRoute('supportCsat').relative} element={<GrantGuard grant={adminRoute('supportCsat').grant}><SupportCSATAnalytics /></GrantGuard>} />
          <Route path={adminRoute('supportQa').relative} element={<GrantGuard grant={adminRoute('supportQa').grant}><SupportQAReviews /></GrantGuard>} />
          <Route path={adminRoute('supportEscalations').relative} element={<GrantGuard grant={adminRoute('supportEscalations').grant}><SupportEscalationManager /></GrantGuard>} />
          <Route path={adminRoute('supportTeamHierarchy').relative} element={<GrantGuard grant={adminRoute('supportTeamHierarchy').grant}><SupportTeamHierarchy /></GrantGuard>} />
          <Route path={adminRoute('supportSettings').relative} element={<GrantGuard grant={adminRoute('supportSettings').grant}><SupportSettingsPage /></GrantGuard>} />
          <Route path={adminRoute('supportSlaPolicy').relative} element={<AdminGuard superOnly={adminRoute('supportSlaPolicy').superOnly}><SupportSLAPolicyPage /></AdminGuard>} />
          <Route path={adminRoute('supportAudit').relative} element={<GrantGuard grant={adminRoute('supportAudit').grant}><SupportAuditLog /></GrantGuard>} />

          {/* Learn Mode */}
          <Route path={adminRoute('learnSubmissions').relative} element={<GrantGuard grant={adminRoute('learnSubmissions').grant}><LearnSubmissionsAdmin /></GrantGuard>} />
          <Route path={adminRoute('learnProductLinks').relative} element={<GrantGuard grant={adminRoute('learnProductLinks').grant}><LearnProductLinksAdmin /></GrantGuard>} />
          <Route path={adminRoute('learnAiSuggestions').relative} element={<GrantGuard grant={adminRoute('learnAiSuggestions').grant}><LearnAiSuggestionsAdmin /></GrantGuard>} />
          <Route path={adminRoute('learnAssessments').relative} element={<GrantGuard grant={adminRoute('learnAssessments').grant}><LearnAssessmentsAdmin /></GrantGuard>} />
          <Route path={adminRoute('learnCohorts').relative} element={<GrantGuard grant={adminRoute('learnCohorts').grant}><LearnCohortsAdmin /></GrantGuard>} />
          <Route path={adminRoute('learnCorrections').relative} element={<GrantGuard grant={adminRoute('learnCorrections').grant}><LearnCorrectionsAdmin /></GrantGuard>} />
          <Route path={adminRoute('learnMentors').relative} element={<GrantGuard grant={adminRoute('learnMentors').grant}><LearnMentorsAdmin /></GrantGuard>} />

          {/* Reputation & Enforcement */}
          <Route path={adminRoute('reportsDashboard').relative} element={<GrantGuard grant={adminRoute('reportsDashboard').grant}><AdminReportsDashboard /></GrantGuard>} />
          <Route path={adminRoute('enforcement').relative} element={<GrantGuard grant={adminRoute('enforcement').grant}><AdminEnforcementDashboard /></GrantGuard>} />

          {/* Legal & Compliance */}
          <Route path={adminRoute('legalAcceptances').relative} element={<GrantGuard grant={adminRoute('legalAcceptances').grant}><AdminLegalAcceptancesPage /></GrantGuard>} />
          <Route path={adminRoute('legalAuditLog').relative} element={<GrantGuard grant={adminRoute('legalAuditLog').grant}><AdminLegalAuditLogPage /></GrantGuard>} />
          <Route path={adminRoute('legalComplianceMetrics').relative} element={<GrantGuard grant={adminRoute('legalComplianceMetrics').grant}><AdminComplianceMetricsPage /></GrantGuard>} />
          <Route path={adminRoute('legalCcpaRequests').relative} element={<GrantGuard grant={adminRoute('legalCcpaRequests').grant}><AdminCCPARequestsPage /></GrantGuard>} />
          <Route path={adminRoute('legalCcpaErasureReview').relative} element={<GrantGuard grant={adminRoute('legalCcpaErasureReview').grant}><AdminCcpaErasureReviewPage /></GrantGuard>} />
          <Route path={adminRoute('growthErasureParked').relative} element={<GrantGuard grant={adminRoute('growthErasureParked').grant}><AdminGrowthErasureParkedPage /></GrantGuard>} />

          {/* Super admin and grant-gated routes.
              GrantGuard checks the admin's permission grants (super-admins
              bypass via their implicit all-grants status). Pages whose server
              endpoints have no backing grant scope stay superOnly: super/fees
              (no manage_fees scope; fee mutations are super-only), and
              super/franchises + super/careers (no franchise/careers scopes). */}
          <Route path={adminRoute('superDashboard').relative} element={
            <AdminGuard superOnly={adminRoute('superDashboard').superOnly}><SuperDashboard /></AdminGuard>
          } />
          <Route path={adminRoute('revenue').relative} element={
            <GrantGuard grant={adminRoute('revenue').grant}><Revenue /></GrantGuard>
          } />
          <Route path={adminRoute('money').relative} element={
            <GrantGuard grant={adminRoute('money').grant}><MoneyPage /></GrantGuard>
          } />
          <Route path={adminRoute('moneyApprovals').relative} element={
            <GrantGuard grants={adminRoute('moneyApprovals').grants}><MoneyApprovals /></GrantGuard>
          } />
          <Route path={adminRoute('restaurantCredit').relative} element={
            <AdminGuard superOnly={adminRoute('restaurantCredit').superOnly}><RestaurantCreditAdmin /></AdminGuard>
          } />
          <Route path={adminRoute('restaurantTopupApprovals').relative} element={
            <GrantGuard grant={adminRoute('restaurantTopupApprovals').grant}><RestaurantTopupApprovals /></GrantGuard>
          } />
          <Route path={adminRoute('featuredPlacements').relative} element={<GrantGuard grant={adminRoute('featuredPlacements').grant}><FeaturedPlacementReview /></GrantGuard>} />
          <Route path={adminRoute('statementOperations').relative} element={
            <GrantGuard grant={adminRoute('statementOperations').grant}><StatementOperations /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCredit').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCredit').grant}><OxsteedCreditOverviewPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditApprovals').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditApprovals').grant}><OxsteedCreditApprovalsPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditDisputes').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditDisputes').grant}><OxsteedCreditDisputesPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditSettlements').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditSettlements').grant}><OxsteedCreditSettlementsPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditCurrencyQuotes').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditCurrencyQuotes').grant}><OxsteedCreditCurrencyQuotesPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditReconciliation').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditReconciliation').grant}><OxsteedCreditReconciliationPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditCompliance').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditCompliance').grant}><OxsteedCreditCompliancePage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditReserves').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditReserves').grant}><OxsteedCreditReservesPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditPartners').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditPartners').grant}><OxsteedCreditPartnersPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditHealth').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditHealth').grant}><OxsteedCreditHealthPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditAudit').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditAudit').grant}><OxsteedCreditAuditPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditAuditRequests').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditAuditRequests').grant}><OxsteedCreditAuditRequestsPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditCustomers').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditCustomers').grant}><OxsteedCreditCustomersPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditMoneyOut').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditMoneyOut').grant}><OxsteedCreditMoneyOutPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditCards').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditCards').grant}><OxsteedCreditCardsPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditLedger').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditLedger').grant}><OxsteedCreditLedgerPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditBackfill').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditBackfill').grant}><OxsteedCreditBackfillPage /></GrantGuard>
          } />
          <Route path={adminRoute('oxsteedCreditLicence').relative} element={
            <GrantGuard grant={adminRoute('oxsteedCreditLicence').grant}><OxsteedCreditLicencePage /></GrantGuard>
          } />
          <Route path={adminRoute('financials').relative} element={
            <GrantGuard grant={adminRoute('financials').grant}><Financials /></GrantGuard>
          } />
          <Route path={adminRoute('visitors').relative} element={
            <GrantGuard grant={adminRoute('visitors').grant}><VisitorHistoryPage /></GrantGuard>
          } />
          <Route path={adminRoute('profileVisibility').relative} element={
            <GrantGuard grant={adminRoute('profileVisibility').grant}><ProfileVisibilityPage /></GrantGuard>
          } />
          <Route path={adminRoute('pageVisibility').relative} element={
            <GrantGuard grant={adminRoute('pageVisibility').grant}><PageVisibilityPage /></GrantGuard>
          } />
          <Route path={adminRoute('siteLinks').relative} element={
            <GrantGuard grant={adminRoute('siteLinks').grant}><SiteLinksPage /></GrantGuard>
          } />
          <Route path={adminRoute('payouts').relative} element={
            <GrantGuard grant={adminRoute('payouts').grant}><Payouts /></GrantGuard>
          } />
          <Route path={adminRoute('restaurantPayouts').relative} element={
            <GrantGuard grant={adminRoute('restaurantPayouts').grant}><RestaurantPayouts /></GrantGuard>
          } />
          <Route path={adminRoute('restaurantPayRuns').relative} element={
            <GrantGuard grant={adminRoute('restaurantPayRuns').grant}><RestaurantPayRuns /></GrantGuard>
          } />
          <Route path={adminRoute('affiliatePayouts').relative} element={
            <GrantGuard grant={adminRoute('affiliatePayouts').grant}><AffiliatePayouts /></GrantGuard>
          } />
          <Route path={adminRoute('affiliateQueues').relative} element={
            <GrantGuard grant={adminRoute('affiliateQueues').grant}><AffiliateQueues /></GrantGuard>
          } />
          <Route path={adminRoute('paymentDisputes').relative} element={
            <GrantGuard grant={adminRoute('paymentDisputes').grant}><PaymentDisputes /></GrantGuard>
          } />
          <Route path={adminRoute('chargebacks').relative} element={
            <AdminGuard superOnly={adminRoute('chargebacks').superOnly}><Chargebacks /></AdminGuard>
          } />
          <Route path={adminRoute('adminSubscriptions').relative} element={
            <AdminGuard superOnly={adminRoute('adminSubscriptions').superOnly}><SubscriptionsAdminPage /></AdminGuard>
          } />
          <Route path={adminRoute('reconciliationExceptions').relative} element={
            <GrantGuard grant={adminRoute('reconciliationExceptions').grant}><ReconciliationExceptions /></GrantGuard>
          } />
          <Route path={adminRoute('conversations').relative} element={
            <AdminGuard superOnly={adminRoute('conversations').superOnly}><ConversationsAdmin /></AdminGuard>
          } />
          <Route path={adminRoute('settings').relative} element={
            <GrantGuard grant={adminRoute('settings').grant}><PlatformSettings /></GrantGuard>
          } />
          <Route path={adminRoute('accessControl').relative} element={
            <GrantGuard grant={adminRoute('accessControl').grant}><AccessControl /></GrantGuard>
          } />
          <Route path={adminRoute('auditLog').relative} element={
            <GrantGuard grant={adminRoute('auditLog').grant}><AuditLog /></GrantGuard>
          } />
          {/* Stays superOnly: no manage_fees scope exists in the permission
              catalogue, and the fee mutations (/api/fee-config PUT + reset)
              are super-only on the server. */}
          <Route path={adminRoute('feeConfig').relative} element={
            <AdminGuard superOnly={adminRoute('feeConfig').superOnly}><FeeConfig /></AdminGuard>
          } />
          <Route path={adminRoute('pricingConfig').relative} element={
            <AdminGuard superOnly={adminRoute('pricingConfig').superOnly}><PricingConfig /></AdminGuard>
          } />
          <Route path={adminRoute('pricingOverrides').relative} element={
            <AdminGuard superOnly={adminRoute('pricingOverrides').superOnly}><PricingOverrides /></AdminGuard>
          } />
          <Route path={adminRoute('countryPacks').relative} element={
            <AdminGuard superOnly={adminRoute('countryPacks').superOnly}><CountryPacks /></AdminGuard>
          } />
          <Route path={adminRoute('modePolicies').relative} element={
            <AdminGuard superOnly={adminRoute('modePolicies').superOnly}><ModePolicies /></AdminGuard>
          } />
          <Route path={adminRoute('modeApprovals').relative} element={
            <AdminGuard superOnly={adminRoute('modeApprovals').superOnly}><ModeApprovals /></AdminGuard>
          } />
          <Route path={adminRoute('governance').relative} element={
            <AdminGuard superOnly={adminRoute('governance').superOnly}><GovernancePage /></AdminGuard>
          } />
          <Route path={adminRoute('adminAccounts').relative} element={
            <GrantGuard grant={adminRoute('adminAccounts').grant}><AdminAccounts /></GrantGuard>
          } />
          <Route path={adminRoute('searchLogs').relative} element={
            <AdminGuard superOnly={adminRoute('searchLogs').superOnly}><SearchLogs /></AdminGuard>
          } />
          <Route path={adminRoute('permissions').relative} element={
            <GrantGuard grant={adminRoute('permissions').grant}><PermissionGrants /></GrantGuard>
          } />
          <Route path={adminRoute('workforce').relative} element={
            <GrantGuard grant={adminRoute('workforce').grant}><WorkforcePage /></GrantGuard>
          } />
          <Route path={adminRoute('treasury').relative} element={
            <GrantGuard grant={adminRoute('treasury').grant}><TreasuryPage /></GrantGuard>
          } />
          <Route path={adminRoute('reliability').relative} element={
            <GrantGuard grant={adminRoute('reliability').grant}><ReliabilityPage /></GrantGuard>
          } />
          <Route path={adminRoute('serviceOps').relative} element={
            <GrantGuard grant={adminRoute('serviceOps').grant}><ServiceOpsPage /></GrantGuard>
          } />
          <Route path={adminRoute('createUser').relative} element={
            <AdminGuard superOnly={adminRoute('createUser').superOnly}><CreateUser /></AdminGuard>
          } />
          <Route path={adminRoute('regions').relative} element={
            <AdminGuard superOnly={adminRoute('regions').superOnly}><RegionsManager /></AdminGuard>
          } />
          <Route path={adminRoute('internalAccess').relative} element={
            <AdminGuard superOnly={adminRoute('internalAccess').superOnly}><LogisticsInternalAccess /></AdminGuard>
          } />
          <Route path={adminRoute('gateLockouts').relative} element={
            <AdminGuard superOnly={adminRoute('gateLockouts').superOnly}><AccessGateLockouts /></AdminGuard>
          } />
          <Route path={adminRoute('userActionLog').relative} element={
            <GrantGuard grant={adminRoute('userActionLog').grant}><AuditLogUserActions /></GrantGuard>
          } />
          <Route path={adminRoute('oneTruth').relative} element={
            <AdminGuard superOnly={adminRoute('oneTruth').superOnly}><OneTruthPage /></AdminGuard>
          } />
          {/* Stays superOnly: no franchise/careers scopes exist in the
              permission catalogue, so there is no grant to honor. */}
          <Route path={adminRoute('franchiseHq').relative} element={
            <AdminGuard superOnly={adminRoute('franchiseHq').superOnly}><FranchiseHQPage /></AdminGuard>
          } />
          <Route path={adminRoute('franchiseRoyaltyFailures').relative} element={
            <AdminGuard superOnly={adminRoute('franchiseRoyaltyFailures').superOnly}><FranchiseRoyaltyFailuresPage /></AdminGuard>
          } />
          <Route path={adminRoute('careers').relative} element={
            <AdminGuard superOnly={adminRoute('careers').superOnly}><CareersAdmin /></AdminGuard>
          } />

          {/* Corporate hierarchy (migration 246) - org chart open to all admins,
              assignments + departments restricted by controller-level guards. */}
          <Route path={adminRoute('orgChart').relative} element={<GrantGuard grant={adminRoute('orgChart').grant}><CorporateOrgChart /></GrantGuard>} />
          <Route path={adminRoute('corporateAssignments').relative} element={<GrantGuard grant={adminRoute('corporateAssignments').grant}><CorporateAssignments /></GrantGuard>} />
          <Route path={adminRoute('corporateSetup').relative} element={
            <AdminGuard superOnly={adminRoute('corporateSetup').superOnly}><CorporateDepartments /></AdminGuard>
          } />

          {/* OxSteed Logistics branch (migration 247) */}
          <Route path={adminRoute('logistics').relative} element={<GrantGuard grant={adminRoute('logistics').grant}><LogisticsAdminDashboard /></GrantGuard>} />
          <Route path={adminRoute('logisticsSourcingOps').relative} element={<GrantGuard grant={adminRoute('logisticsSourcingOps').grant}><SourcingOpsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsOrganizerApprovals').relative} element={<GrantGuard grant={adminRoute('logisticsOrganizerApprovals').grant}><OrganizerApprovalsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsLanes').relative} element={<GrantGuard grant={adminRoute('logisticsLanes').grant}><LanesManagement /></GrantGuard>} />
          <Route path={adminRoute('logisticsSuppliers').relative} element={<GrantGuard grant={adminRoute('logisticsSuppliers').grant}><SuppliersManagement /></GrantGuard>} />
          <Route path={adminRoute('logisticsQuotes').relative} element={<GrantGuard grant={adminRoute('logisticsQuotes').grant}><QuotesManagement /></GrantGuard>} />
          <Route path={adminRoute('logisticsCampaigns').relative} element={<GrantGuard grant={adminRoute('logisticsCampaigns').grant}><CampaignsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsPurchaseOrders').relative} element={<GrantGuard grant={adminRoute('logisticsPurchaseOrders').grant}><PurchaseOrdersAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsShipmentOps').relative} element={<GrantGuard grant={adminRoute('logisticsShipmentOps').grant}><ShipmentOpsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsShipments').relative} element={<GrantGuard grant={adminRoute('logisticsShipments').grant}><ShipmentsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsComplianceReview').relative} element={<GrantGuard grant={adminRoute('logisticsComplianceReview').grant}><ComplianceReviewAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsCustoms').relative} element={<GrantGuard grant={adminRoute('logisticsCustoms').grant}><CustomsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsWarehouseOps').relative} element={<GrantGuard grant={adminRoute('logisticsWarehouseOps').grant}><WarehouseOpsDashboard /></GrantGuard>} />
          <Route path={adminRoute('logisticsWarehouses').relative} element={<GrantGuard grant={adminRoute('logisticsWarehouses').grant}><WarehousesAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsAllocations').relative} element={<GrantGuard grant={adminRoute('logisticsAllocations').grant}><AllocationsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsPricing').relative} element={<GrantGuard grant={adminRoute('logisticsPricing').grant}><PricingAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsRestrictions').relative} element={<GrantGuard grant={adminRoute('logisticsRestrictions').grant}><RestrictionsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsDisputes').relative} element={<GrantGuard grant={adminRoute('logisticsDisputes').grant}><DisputesAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsRefunds').relative} element={<GrantGuard grant={adminRoute('logisticsRefunds').grant}><RefundsAdmin /></GrantGuard>} />
          <Route path={adminRoute('logisticsControl').relative} element={<AdminGuard superOnly={adminRoute('logisticsControl').superOnly}><SuperAdminLogisticsControl /></AdminGuard>} />
          <Route path={adminRoute('userSettings').relative} element={<AdminGuard><AdminUserSettingsPage /></AdminGuard>} />
        </Route>

        {/* Catch-all */}
        <Route path="*" element={<AdminNotFound />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
    </QueryClientProvider>
  );
}

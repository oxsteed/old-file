import PwaRuntime from './components/PwaRuntime';
import PageShell from './components/PageShell';
import PageLoadingState from './components/PageLoadingState';
import { FeatureAccessProvider } from './components/featureAccess/FeatureAccessContext';
import FeatureAccessRouteGate from './components/featureAccess/FeatureAccessRouteGate';
import { hasPartialHomepageLocales } from './i18n/homepageLocaleAccess.mjs';
import ModeHomeRoute from './components/ModeHomeRoute';
import SessionRecoveryBoundary from './components/SessionRecoveryBoundary';
import LogisticsRouteBoundary from './components/logistics/LogisticsRouteBoundary';
import { Fragment, Suspense, useEffect, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { Toaster } from 'react-hot-toast';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import api from './api/axios';
import { CookieConsentProvider } from './context/CookieConsentContext';
import './i18n'; // initialise i18next before any component renders
import ProtectedRoute from './components/ProtectedRoute';
import ErrorBoundary, { RouterAwareErrorBoundary } from './components/ErrorBoundary';
import RouteErrorBoundary from './components/RouteErrorBoundary';
import ScrollToTop from './components/ScrollToTop';
import LegalModalHost from './components/LegalModalHost';
import StepUpHost from './components/stepup/StepUpHost';
import {
  detectDisplayStandalone,
  resolveDisplayInstallRedirect,
} from './utils/displayInstall';
import PageviewBeacon from './components/PageviewBeacon';
import ActivityTracker from './growth/ActivityTracker';
import PolicyNotice from './growth/PolicyNotice';
const GrowthPrivacy = lazyWithRetry(() => import('./growth/PrivacyControls'));
const GrowthOffer = lazyWithRetry(() => import('./growth/OfferPage'));
import ImpersonationBanner from './components/ImpersonationBanner';
import { lazyWithRetry } from './utils/lazyWithRetry';
import { settingsAccessRedirectTarget } from './utils/settingsAccessRedirect';
import { subscribeSocketReconnect } from './hooks/useSocket';
import { routeLoaders } from './utils/routePrefetch';
import { scheduleNextPage } from './utils/adaptivePreload';
import { RESERVED_ROUTE_ALIASES } from './shared/legalLinks.js';
const LogisticsOperatorGuard = lazyWithRetry(() => import('./components/LogisticsOperatorGuard'));
const InternalWorkspaceGuard = lazyWithRetry(() => import('./components/InternalWorkspaceGuard'));
const GrantGuard = lazyWithRetry(() => import('./admin/lib/GrantGuard'));
const DeviceOrStaffRoute = lazyWithRetry(() => import('./components/DeviceOrStaffRoute'));
const ImpersonatePage = lazyWithRetry(() => import('./pages/ImpersonatePage'));
// Page Visibility (D-1763): admin-only banner, lazy so its code stays out
// of the PWA startup bundle; it renders null for everyone except admins
// on a hidden page.
const HiddenPageBanner = lazyWithRetry(() => import('./components/HiddenPageBanner'));
// Do not download the private practice banner for ordinary deployments.
const PracticeBanner = lazyWithRetry(() => import('./components/PracticeBanner'));
// Page Visibility route guard (ADMIN-A8/D-1974): lazy like the banner so
// it stays out of the PWA startup bundle; it renders NotFound for guests
// and non-admins who reach a hidden route inside the loaded SPA.
const HiddenPageRouteGate = lazyWithRetry(() => import('./components/HiddenPageRouteGate'));
// Early-access pages render only on gated routes; lazy like every other
// page so they stay out of the PWA startup bundle.
const EarlyAccessPage = lazyWithRetry(() => import('./pages/EarlyAccessPage'));
const SectorEarlyAccessPage = lazyWithRetry(() => import('./pages/SectorEarlyAccessPage'));
const HomepageLocaleGate = lazyWithRetry(() => import('./components/HomepageLocaleGate'));
const HomePage = lazyWithRetry(() => import('./pages/HomePage'));
const StarterHome = lazyWithRetry(() => import('./components/featureAccess/StarterHome'));
const Login = lazyWithRetry(() => import('./pages/Login'));
const InvestorInvitePage = lazyWithRetry(() => import('./pages/InvestorInvitePage'));
const JoinPage = lazyWithRetry(() => import('./pages/JoinPage'));
// Defer rarely requested route dependency/preload maps until the route is selected.
const deferredMediaRoute = name => () => import('./utils/deferredMediaRoutes').then(module => module.routes[name]());
const deferredCareerRoute = name => () => import('./utils/deferredCareerRoutes').then(module => module.routes[name]());
const deferredDiscoveryRoute = name => () => import('./utils/deferredDiscoveryRoutes').then(module => module.routes[name]());
const deferredLogisticsRoute = name => () => import('./utils/deferredLogisticsRoutes').then(module => module.routes[name]());
const deferredCapitalRoute = name => () => import('./utils/deferredCapitalRoutes').then(module => module.routes[name]());
const deferredFinanceRoute = name => () => import('./utils/deferredFinanceRoutes').then(module => module.routes[name]());
const ConsultingIntakePage = lazyWithRetry(deferredDiscoveryRoute('ConsultingIntakePage'));
const ClinicLaunchGate = lazyWithRetry(() => import('./pages/clinic/ClinicLaunchGate'));
const ClinicHomePage = lazyWithRetry(() => import('./pages/clinic/ClinicHomePage'));
const ClinicWorkspacePage = lazyWithRetry(() => import('./pages/clinic/ClinicWorkspacePage'));
const ConsultingFeedbackPage = lazyWithRetry(deferredDiscoveryRoute('ConsultingFeedbackPage'));
const BusinessLaunchStatusPage = lazyWithRetry(() => import('./pages/BusinessLaunchStatusPage'));
const FranchiseIntakePage = lazyWithRetry(deferredDiscoveryRoute('FranchiseIntakePage'));
const FranchiseApplicantDashboard = lazyWithRetry(deferredDiscoveryRoute('FranchiseApplicantDashboard'));
const FranchiseTerritoryOpsPage = lazyWithRetry(deferredDiscoveryRoute('FranchiseTerritoryOpsPage'));
const FranchiseMyLocations = lazyWithRetry(deferredDiscoveryRoute('FranchiseMyLocations'));
const FranchiseTerritoryInvitationPage = lazyWithRetry(deferredDiscoveryRoute('FranchiseTerritoryInvitationPage'));
const SmartDashboard = lazyWithRetry(routeLoaders.dashboard, { name: 'dashboard' });
const HelperDashboard = lazyWithRetry(() => import('./pages/HelperDashboard'));
const ClientManagementPage = lazyWithRetry(routeLoaders.clientManagement, { name: 'clientManagement' });
const UpgradePage = lazyWithRetry(() => import('./pages/UpgradePage'));
const ActivityPage = lazyWithRetry(() => import('./pages/ActivityPage'));
const JobListPage = lazyWithRetry(routeLoaders.jobs, { name: 'jobs' });
const SavedSearchesPage = lazyWithRetry(() => import('./pages/SavedSearchesPage'));
const JobDetailPage = lazyWithRetry(() => import('./pages/JobDetailPage'));
const JobEditPage = lazyWithRetry(() => import('./pages/JobEditPage'));
const BidDetailPage = lazyWithRetry(() => import('./pages/BidDetailPage'));
const PostJobPage = lazyWithRetry(() => import('./pages/PostJobPage'));
const NotFoundPage = lazyWithRetry(() => import('./pages/NotFoundPage'));
const TermsPage = lazyWithRetry(() => import('./pages/terms'));
const PrivacyPage = lazyWithRetry(() => import('./pages/privacy'));
const DoNotSellPage = lazyWithRetry(() => import('./pages/donotsell'));
const SecurityPage = lazyWithRetry(() => import('./pages/security'));
const CookiePolicyPage = lazyWithRetry(() => import('./pages/cookiepolicy'));
const AccessibilityPage = lazyWithRetry(() => import('./pages/accessibility'));
const BackgroundCheckPage = lazyWithRetry(() => import('./pages/BackgroundCheckPage'));
const ArbitrationPage = lazyWithRetry(() => import('./pages/ArbitrationPage'));
const EscrowPolicyPage = lazyWithRetry(() => import('./pages/EscrowPolicyPage'));
const CreditTermsPage = lazyWithRetry(() => import('./pages/CreditTermsPage'));
const AccountTerminationPage = lazyWithRetry(() => import('./pages/AccountTerminationPage'));
const DisputeResolutionPage = lazyWithRetry(() => import('./pages/DisputeResolutionPage'));
const IndependentContractorPage = lazyWithRetry(() => import('./pages/IndependentContractorPage'));
const AboutPage = lazyWithRetry(() => import('./pages/about'));
const CareersPage = lazyWithRetry(routeLoaders.careers, { name: 'careers' });
const CareerOpeningPage = lazyWithRetry(deferredCareerRoute('CareerOpeningPage'));
const MyCareerApplicationsPage = lazyWithRetry(deferredCareerRoute('MyCareerApplicationsPage'));
const CareerEmployersPage = lazyWithRetry(deferredCareerRoute('CareerEmployersPage'));
const CareerEmployerPage = lazyWithRetry(deferredCareerRoute('CareerEmployerPage'));
const CareerSalariesPage = lazyWithRetry(deferredCareerRoute('CareerSalariesPage'));
const CareerInterviewTipsPage = lazyWithRetry(deferredCareerRoute('CareerInterviewTipsPage'));
const FoodTrucksPage = lazyWithRetry(() => import('./pages/FoodTrucksPage'));
const CommunityPage = lazyWithRetry(deferredDiscoveryRoute('CommunityPage'));
const BlogPage = lazyWithRetry(deferredDiscoveryRoute('BlogPage'));
const PressPage = lazyWithRetry(deferredDiscoveryRoute('PressPage'));
const FaqsPage = lazyWithRetry(() => import('./pages/FaqsPage'));
const PricingPage = lazyWithRetry(() => import('./pages/PricingPage'));
const ReferralsPage = lazyWithRetry(() => import('./pages/ReferralsPage'));
const SafetyPage = lazyWithRetry(() => import('./pages/SafetyPage'));
const TrustPage = lazyWithRetry(() => import('./pages/TrustPage'));
const ProPage = lazyWithRetry(() => import('./pages/ProPage'));
const TopRatedPage = lazyWithRetry(() => import('./pages/TopRatedPage'));
const CareerInterviewRoomPage = lazyWithRetry(deferredCareerRoute('CareerInterviewRoomPage'));
const ForgotPasswordPage = lazyWithRetry(() => import('./pages/ForgotPassword'));
const ResetPasswordPage = lazyWithRetry(() => import('./pages/ResetPassword'));
const ConfirmEmailChangePage = lazyWithRetry(() => import('./pages/ConfirmEmailChangePage')); // Dec 2 audit batch (A4/D-1100)
const PrivacyErasureVerifyPage = lazyWithRetry(() => import('./pages/PrivacyErasureVerifyPage'));
const PrivacyDataDownloadPage = lazyWithRetry(() => import('./pages/PrivacyDataDownloadPage')); // Dec 2 audit batch (A11/D-1104)
const TwoFactorSetup = lazyWithRetry(() => import('./pages/Settings/TwoFactorSetup'));
const PasskeysSetup = lazyWithRetry(() => import('./pages/Settings/PasskeysSetup'));
const SessionsSetup = lazyWithRetry(() => import('./pages/Settings/SessionsSetup'));
const SettingsAccessPage = lazyWithRetry(() => import('./pages/Settings/SettingsAccessPage'));
const AccessPage = lazyWithRetry(() => import('./pages/AccessPage'));
const AccessWelcomePage = lazyWithRetry(() => import('./pages/AccessPage').then((m) => ({ default: m.AccessWelcomePage })));
const YourData = lazyWithRetry(() => import('./pages/Settings/YourData'));
const NotificationSettings = lazyWithRetry(() => import('./pages/Settings/Notifications'));
const SavedLocations = lazyWithRetry(() => import('./pages/Settings/SavedLocations'));
const HouseholdPage = lazyWithRetry(() => import('./pages/HouseholdPage'));
const CountrySettings = lazyWithRetry(() => import('./pages/Settings/Country'));
const SettingsPage = lazyWithRetry(() => import('./pages/SettingsPage'));
const PracticeAccountPage = lazyWithRetry(() => import('./pages/PracticeAccountPage'));
const PracticeEnterPage = lazyWithRetry(() => import('./pages/PracticeEnterPage'));
const PracticeHomePage = lazyWithRetry(() => import('./pages/PracticeHomePage'));
const PracticeInboxPage = lazyWithRetry(() => import('./pages/PracticeInboxPage'));
const HelperCancellationSettings = lazyWithRetry(() => import('./pages/HelperCancellationSettings'));
const PublicProfile = lazyWithRetry(() => import('./pages/PublicProfile'));
const BookHelperPage = lazyWithRetry(() => import('./pages/BookHelperPage'));
const BookBusinessPage = lazyWithRetry(() => import('./pages/BookBusinessPage'));
const TemplatePicker = lazyWithRetry(() => import('./pages/TemplatePicker'));
const BusinessProfilePage = lazyWithRetry(() => import('./pages/BusinessProfilePage'));
const RootSlugPage = lazyWithRetry(() => import('./pages/RootSlugPage'));
const HelperBusinessProfilePage = lazyWithRetry(() => import('./pages/HelperBusinessProfilePage'));
const HelpersDirectoryPage = lazyWithRetry(() => import('./pages/HelpersDirectoryPage'));
const DisputeCenter = lazyWithRetry(() => import('./pages/disputes/DisputeCenter'));
const DisputeDetail = lazyWithRetry(() => import('./pages/disputes/DisputeDetail'));
const MessagesPage = lazyWithRetry(routeLoaders.messages, { name: 'messages' });
const PlannedNeedsPage = lazyWithRetry(() => import('./pages/PlannedNeedsPage'));
const CarCarePage = lazyWithRetry(() => import('./pages/CarCarePage'));
// OxSteed Food - restaurant online + in-store ordering (migration 305)
const FoodHomePage = lazyWithRetry(routeLoaders.restaurants, { name: 'restaurants' });
const FoodRestaurantPage = lazyWithRetry(() => import('./pages/food/FoodRestaurantPage'));
const FoodMerchantPage = lazyWithRetry(() => import('./pages/food/FoodMerchantPage'));
// Phase 3: restaurant-branded employee portal (own route per restaurant).
const RestaurantEmployeePortalPage = lazyWithRetry(() => import('./pages/food/RestaurantEmployeePortalPage'));
const FoodKitchenPage = lazyWithRetry(() => import('./pages/food/FoodKitchenPage'));
const KitchenPairingPage = lazyWithRetry(() => import('./pages/food/KitchenPairingPage'));
const FoodQueueBoardPage = lazyWithRetry(() => import('./pages/food/FoodQueueBoardPage'));
const FoodTrackPage = lazyWithRetry(() => import('./pages/food/FoodTrackPage'));
const FoodKioskPage = lazyWithRetry(() => import('./pages/food/FoodKioskPage'));
const ManagedRestaurantScreen = lazyWithRetry(() => import('./restaurantScreens/ManagedScreen'));
const RestaurantPOSPage = lazyWithRetry(() => import('./pages/food/RestaurantPOSPage'));
const RestaurantInventoryPage = lazyWithRetry(() => import('./pages/food/RestaurantInventoryPage'));
const RestaurantRunnerPage = lazyWithRetry(() => import('./pages/food/RestaurantRunnerPage'));
const RestaurantCreditPage = lazyWithRetry(deferredFinanceRoute('RestaurantCreditPage'));
const OxsteedCreditPage = lazyWithRetry(deferredFinanceRoute('OxsteedCreditPage'));
const CreditCashbackStationsPage = lazyWithRetry(deferredFinanceRoute('CreditCashbackStationsPage'));
const OxsteedVerifyPage = lazyWithRetry(() => import('./pages/OxsteedVerifyPage'));
const VerifyProductsPage = lazyWithRetry(() => import('./pages/VerifyProductsPage'));
const OxsteedParcelsPage = lazyWithRetry(() => import('./pages/OxsteedParcelsPage'));
const CreditStatementsPage = lazyWithRetry(deferredFinanceRoute('CreditStatementsPage'));
const StatementCenterPage = lazyWithRetry(deferredFinanceRoute('StatementCenterPage'));
const TaxReportsPage = lazyWithRetry(deferredFinanceRoute('TaxReportsPage'));
const StatementArchivePage = lazyWithRetry(deferredFinanceRoute('StatementArchivePage'));
const StatementExportPage = lazyWithRetry(deferredFinanceRoute('StatementExportPage'));
const AuditRequestsPage = lazyWithRetry(deferredFinanceRoute('AuditRequestsPage'));
const AcceptAuditInvitationPage = lazyWithRetry(deferredFinanceRoute('AcceptAuditInvitationPage'));
const StatementTransactionView = lazyWithRetry(deferredFinanceRoute('StatementTransactionView'));
const StatementAccessibleView = lazyWithRetry(deferredFinanceRoute('StatementAccessibleView'));
const WalletPage = lazyWithRetry(deferredFinanceRoute('WalletPage'));
const OxsteedCreditCardsPage = lazyWithRetry(deferredFinanceRoute('OxsteedCreditCardsPage'));
const OxsteedCreditTransactionPage = lazyWithRetry(deferredFinanceRoute('OxsteedCreditTransactionPage'));
// OxSteed Logistics branch
const LogisticsHomePage = lazyWithRetry(routeLoaders.logistics, { name: 'logistics' });
// Local Economy Backbone P1: invite-only unseen via FeatureAccessRouteGate.
const LocalEconomyPage = lazyWithRetry(() => import('./pages/LocalEconomyPage'));
const DeliveryPage = lazyWithRetry(() => import('./pages/DeliveryPage'));
const DeliveryDetailPage = lazyWithRetry(() => import('./pages/DeliveryDetailPage'));
const DriverPayoutHistoryPage = lazyWithRetry(() => import('./pages/DriverPayoutHistoryPage'));
// Group 14 Slice 5j (747, D-790): the single-payout detail view.
const DriverPayoutDetailPage = lazyWithRetry(() => import('./pages/DriverPayoutDetailPage'));
// Group 9 Slice F (item 495): the driver's weekly work report page.
const DriverWeeklyReportPage = lazyWithRetry(() => import('./pages/DriverWeeklyReportPage'));
// Group 9 Slice G (item 500): the driver's shift and closeout page.
const DriverShiftPage = lazyWithRetry(() => import('./pages/DriverShiftPage'));
const DeliveryDispatchPage = lazyWithRetry(() => import('./pages/DeliveryDispatchPage'));
const DeliveryTrackingOpsPage = lazyWithRetry(() => import('./pages/DeliveryTrackingOpsPage'));
const PublicTrackingPage = lazyWithRetry(() => import('./pages/PublicTrackingPage'));
const BuyerDashboardPage = lazyWithRetry(deferredLogisticsRoute('BuyerDashboardPage'));
const OrganizerDashboardPage = lazyWithRetry(deferredLogisticsRoute('OrganizerDashboardPage'));
const BusinessProcurementPage = lazyWithRetry(deferredLogisticsRoute('BusinessProcurementPage'));
const DistributorResellerPage = lazyWithRetry(deferredLogisticsRoute('DistributorResellerPage'));
const OperationsWorkspacePage = lazyWithRetry(deferredLogisticsRoute('OperationsWorkspacePage'));
const ComplianceWorkspacePage = lazyWithRetry(deferredLogisticsRoute('ComplianceWorkspacePage'));
const AdminControlWorkspacePage = lazyWithRetry(deferredLogisticsRoute('AdminControlWorkspacePage'));
const SourcingOpsAdmin = lazyWithRetry(deferredLogisticsRoute('SourcingOpsAdmin'));
const OrganizerApprovalsAdmin = lazyWithRetry(deferredLogisticsRoute('OrganizerApprovalsAdmin'));
const ShipmentOpsAdmin = lazyWithRetry(deferredLogisticsRoute('ShipmentOpsAdmin'));
const WarehouseOpsDashboard = lazyWithRetry(deferredLogisticsRoute('WarehouseOpsDashboard'));
const AllocationsAdmin = lazyWithRetry(deferredLogisticsRoute('AllocationsAdmin'));
const DisputesAdmin = lazyWithRetry(deferredLogisticsRoute('DisputesAdmin'));
const ComplianceReviewAdmin = lazyWithRetry(deferredLogisticsRoute('ComplianceReviewAdmin'));
const CustomsAdmin = lazyWithRetry(deferredLogisticsRoute('CustomsAdmin'));
const RestrictionsAdmin = lazyWithRetry(deferredLogisticsRoute('RestrictionsAdmin'));
const LogisticsOperatorLoginPage = lazyWithRetry(() => import('./pages/logistics/LogisticsOperatorLoginPage'));
const InternalWorkspaceLoginPage = lazyWithRetry(() => import('./pages/internal/InternalWorkspaceLoginPage'));
const InternalDepartmentWorkspacePage = lazyWithRetry(() => import('./pages/internal/InternalDepartmentWorkspacePage'));
const CampaignsPage = lazyWithRetry(deferredLogisticsRoute('CampaignsPage'));
const CampaignDetailPage = lazyWithRetry(deferredLogisticsRoute('CampaignDetailPage'));
const NewCampaignPage = lazyWithRetry(deferredLogisticsRoute('NewCampaignPage'));
const EditCampaignPage = lazyWithRetry(deferredLogisticsRoute('EditCampaignPage'));
const SourcingPage = lazyWithRetry(deferredLogisticsRoute('SourcingPage'));
const MarketplaceReturnsRoutesPage = lazyWithRetry(deferredLogisticsRoute('MarketplaceReturnsRoutesPage'));
const NewRequestPage = lazyWithRetry(deferredLogisticsRoute('NewRequestPage'));
const RequestDetailPage = lazyWithRetry(deferredLogisticsRoute('RequestDetailPage'));
const OrdersPage = lazyWithRetry(deferredLogisticsRoute('OrdersPage'));
const OrderDetailPage = lazyWithRetry(deferredLogisticsRoute('OrderDetailPage'));
const ShipmentsPage = lazyWithRetry(deferredLogisticsRoute('ShipmentsPage'));
const ShipmentDetailPage = lazyWithRetry(deferredLogisticsRoute('ShipmentDetailPage'));
const WarehousingPage = lazyWithRetry(deferredLogisticsRoute('WarehousingPage'));
const DistributionPage = lazyWithRetry(deferredLogisticsRoute('DistributionPage'));
const CompliancePage = lazyWithRetry(deferredLogisticsRoute('CompliancePage'));
const LogisticsFinancePage = lazyWithRetry(deferredLogisticsRoute('LogisticsFinancePage'));
const LogisticsCheckoutPage = lazyWithRetry(() => import('./pages/logistics/CheckoutPage'));
const LogisticsOperationsFinancePage=lazyWithRetry(()=>import('./pages/logistics/OperationsFinancePage'));
const AllocationDetailPage=lazyWithRetry(()=>import('./pages/logistics/AllocationDetailPage'));
const LogisticsPaymentsPage = lazyWithRetry(deferredLogisticsRoute('LogisticsPaymentsPage'));
const BusinessHubPage = lazyWithRetry(routeLoaders.businessWorkspace, { name: 'businessWorkspace' });
// F-A4 (G7 slice 4): external property owners (owner_user_id, not
// business members) get a user-scoped approvals and incidents surface
// at /my-properties; the owner console inside the business hub is
// unreachable for them. Not an admin route.
const PropertyOwnerHome = lazyWithRetry(() => import('./components/businessHub/g56/PropertyConsolePanel').then((m) => ({ default: m.PropertyOwnerHome })));
const BusinessOnboardingPage = lazyWithRetry(() => import('./pages/BusinessOnboardingPage'));
const CreditApplyPage = lazyWithRetry(deferredFinanceRoute('CreditApplyPage'));
const LocationReconciliationPage = lazyWithRetry(() => import('./pages/food/LocationReconciliationPage'));
const VortexPage = lazyWithRetry(() => import('./pages/VortexPage'));
const NetworkAppsPage = lazyWithRetry(() => import('./pages/NetworkAppsPage'));
const AccessGateRecoveryPage = lazyWithRetry(() => import('./pages/AccessGateRecoveryPage'));
const VerifyIdentityPage = lazyWithRetry(() => import('./pages/VerifyIdentityPage'));
const VerifyEmailPage = lazyWithRetry(() => import('./pages/VerifyEmailPage'));
const PublicInvoiceView = lazyWithRetry(() => import('./pages/PublicInvoiceView'));
const PublicBookingStatusPage = lazyWithRetry(() => import('./pages/PublicBookingStatusPage'));
const PublicPortfolioPage = lazyWithRetry(() => import('./pages/PublicPortfolioPage'));
const PublicApplicationResultPage = lazyWithRetry(() => import('./pages/PublicApplicationResultPage'));
const ToolRentalsBrowse = lazyWithRetry(deferredDiscoveryRoute('ToolRentalsBrowse'));
const DiscoverPage = lazyWithRetry(() => import('./pages/DiscoverPage.jsx'));
const MyBookingsPage = lazyWithRetry(() => import('./pages/MyBookingsPage'));
const ReceiptsPage = lazyWithRetry(() => import('./pages/ReceiptsPage'));
const MyQuotesPage = lazyWithRetry(() => import('./pages/MyQuotesPage'));
const ToolRentalsAnalytics = lazyWithRetry(deferredDiscoveryRoute('ToolRentalsAnalytics'));
const QRCodeGeneratorPage = lazyWithRetry(routeLoaders.qrGenerator, { name: 'qrGenerator' });
const WorkAgreementPage = lazyWithRetry(() => import('./pages/WorkAgreementPage'));
const NewWorkAgreementPage = lazyWithRetry(() => import('./pages/NewWorkAgreementPage'));
const QrGeneratorLandingPage = lazyWithRetry(() => import('./pages/QrGeneratorLandingPage'));
const DeliveryLandingPage = lazyWithRetry(() => import('./pages/DeliveryLandingPage'));
const QrPaySetupPage = lazyWithRetry(() => import('./pages/QrPaySetupPage'));
const PayByQrPage = lazyWithRetry(() => import('./pages/PayByQrPage'));
const JobPublicPage = lazyWithRetry(() => import('./pages/JobPublicPage'));
const ConsultingFullPortal = lazyWithRetry(deferredDiscoveryRoute('ConsultingFullPortal'));
const ConsultingPortalPage = lazyWithRetry(deferredDiscoveryRoute('ConsultingPortalPage'));
const ConsultantAvailabilityPage = lazyWithRetry(() => import('./pages/ConsultantAvailabilityPage'));
const ConsultantContractorDashboard = lazyWithRetry(() => import('./pages/ConsultantContractorDashboard'));
const ConsultantPublicProfilePage = lazyWithRetry(() => import('./pages/ConsultantPublicProfilePage'));
const InvoicesPage = lazyWithRetry(() => import('./pages/InvoicesPage'));
const CalendarPage = lazyWithRetry(() => import('./pages/CalendarPage'));
const CalendarAppointmentDetailPage = lazyWithRetry(() => import('./pages/CalendarAppointmentDetailPage'));
const AIPreviewPage = lazyWithRetry(() => import('./pages/AIPreviewPage'));
const ProductMarketplacePage = lazyWithRetry(() => import('./pages/ProductMarketplacePage'));
const ShoppingCartPage = lazyWithRetry(() => import('./pages/ShoppingCartPage'));
const SharedCartPage = lazyWithRetry(() => import('./pages/SharedCartPage'));
const CheckoutPage = lazyWithRetry(() => import('./pages/CheckoutPage'));
const MarketplaceOrderPage = lazyWithRetry(() => import('./pages/MarketplaceOrderPage'));
const KitPreviewPage = lazyWithRetry(() => import('./pages/KitPreviewPage'));
const MarketplaceReturnsPage = lazyWithRetry(() => import('./pages/MarketplaceReturnsPage'));
const LifeExpensesPage = lazyWithRetry(() => import('./pages/LifeExpensesPage'));
const LifeGoalsPage = lazyWithRetry(() => import('./pages/LifeGoalsPage'));
const LifeHomeTasksPage = lazyWithRetry(() => import('./pages/LifeHomeTasksPage'));
const LifeVehiclesPage = lazyWithRetry(() => import('./pages/LifeVehiclesPage'));
const LifeHomesPage = lazyWithRetry(() => import('./pages/LifeHomesPage'));
const OrderHistoryPage = lazyWithRetry(() => import('./pages/OrderHistoryPage'));
const OrderDetailsPage = lazyWithRetry(() => import('./pages/OrderDetailsPage'));
const MyCallbacksPage = lazyWithRetry(() => import('./pages/MyCallbacksPage'));
const RestaurantSupportCasePage = lazyWithRetry(() => import('./pages/RestaurantSupportCasePage'));
const RestaurantSupportCasesPage = lazyWithRetry(() => import('./pages/RestaurantSupportCases'));
const RestaurantMerchantSupportPage = lazyWithRetry(() => import('./pages/RestaurantMerchantSupport'));
const SupportHubPage = lazyWithRetry(() => import('./pages/SupportHubPage'));
const SupportMyCasesPage = lazyWithRetry(() => import('./pages/SupportMyCasesPage'));
const SupportCaseDetailPage = lazyWithRetry(() => import('./pages/SupportCaseDetailPage'));
const SupportGuestCasePage = lazyWithRetry(() => import('./pages/SupportGuestCasePage'));
const SupportAgentPortalPage = lazyWithRetry(() => import('./pages/SupportAgentPortalPage'));
const SupportAgentWorkspacePage = lazyWithRetry(() => import('./pages/SupportAgentWorkspacePage'));
const StatusPage = lazyWithRetry(() => import('./pages/StatusPage'));
const InventoryHelpCenterPage = lazyWithRetry(() => import('./pages/InventoryHelpCenterPage'));
const MyJobsPage = lazyWithRetry(() => import('./pages/MyJobsPage'));
const MyBidsPage = lazyWithRetry(() => import('./pages/MyBidsPage'));
const HelperPayoutsPage = lazyWithRetry(() => import('./pages/helper/HelperPayoutsPage'));
const HelperProfileEditPage = lazyWithRetry(() => import('./pages/helper/HelperProfileEditPage'));
const EnforcementPolicyPage = lazyWithRetry(() => import('./pages/EnforcementPolicyPage'));
const FeatureGuidePage = lazyWithRetry(() => import('./pages/FeatureGuidePage'));
const ExperienceGuidePage = lazyWithRetry(() => import('./pages/ExperienceGuidePage'));
const LearnModePage = lazyWithRetry(deferredDiscoveryRoute('LearnModePage'));
const PromotePage = lazyWithRetry(() => import('./pages/PromotePage'));
const DirectCatalogLanding = lazyWithRetry(routeLoaders.direct, { name: 'direct' });
const DirectPortalPage = lazyWithRetry(() => import('./pages/DirectPortalPage'));
const SharedBusinessQuotePage = lazyWithRetry(() => import('./pages/SharedBusinessQuotePage'));
const DirectCatalogDirectoryPage = lazyWithRetry(() => import('./pages/DirectCatalogDirectoryPage'));
const DirectBookSlotPage = lazyWithRetry(() => import('./pages/DirectBookSlotPage'));
const DirectAdminPortalPage = lazyWithRetry(() => import('./pages/DirectAdminPortalPage'));
const DirectCatalog = lazyWithRetry(() => import('./admin/pages/DirectCatalog'));
const MediaShell = lazyWithRetry(deferredMediaRoute('MediaShell'));
const MediaFeedPage = lazyWithRetry(deferredMediaRoute('MediaFeedPage'));
const MediaPostDetailPage = lazyWithRetry(deferredMediaRoute('MediaPostDetailPage'));
const MediaComposePage = lazyWithRetry(deferredMediaRoute('MediaComposePage'));
const MediaBookmarksPage = lazyWithRetry(deferredMediaRoute('MediaBookmarksPage'));
const MediaSearchPage = lazyWithRetry(deferredMediaRoute('MediaSearchPage'));
const MediaCommunitiesPage = lazyWithRetry(deferredMediaRoute('MediaCommunitiesPage'));
const MediaCommunityPage = lazyWithRetry(deferredMediaRoute('MediaCommunityPage'));
const MediaNotificationsPage = lazyWithRetry(deferredMediaRoute('MediaNotificationsPage'));
const MediaMessagesPage = lazyWithRetry(deferredMediaRoute('MediaMessagesPage'));
const MediaLaunchGate = lazyWithRetry(() => import('./pages/media/MediaLaunchGate'));
const CreatorMarketplaceLaunchGate = lazyWithRetry(() => import('./pages/media/CreatorMarketplaceLaunchGate'));
const MediaActorPage = lazyWithRetry(deferredMediaRoute('MediaActorPage'));
const MediaVerificationPage = lazyWithRetry(deferredMediaRoute('MediaVerificationPage'));
const MediaCreatorPage = lazyWithRetry(deferredMediaRoute('MediaCreatorPage'));
const MaintenanceRequestPage = lazyWithRetry(() => import('./pages/MaintenanceRequestPage'));
const TradesDiagnosticRequestPage = lazyWithRetry(() => import('./pages/TradesDiagnosticRequestPage'));
const BeautyIntakeRequestPage = lazyWithRetry(() => import('./pages/BeautyIntakeRequestPage'));
const CreativeIntakeRequestPage = lazyWithRetry(() => import('./pages/CreativeIntakeRequestPage'));
const ProfessionalIntakeRequestPage = lazyWithRetry(() => import('./pages/ProfessionalIntakeRequestPage'));
const ContinuityIntakeRequestPage = lazyWithRetry(() => import('./pages/ContinuityIntakeRequestPage'));
const InvestorDashboardPage = lazyWithRetry(() => import('./pages/InvestorDashboardPage'));
const InvestmentsWorkspacePage = lazyWithRetry(() => import('./pages/InvestmentsWorkspacePage'));
// OxSteed Invest (investor-facing participation surfaces; NOT the platform
// reporting dashboard above). Routes are authenticated; invest access is
// rendered from the access projection, never from a role or mode.
const InvestDirectoryPage = lazyWithRetry(deferredCapitalRoute('InvestDirectoryPage'));
const InvestOpportunityPage = lazyWithRetry(deferredCapitalRoute('InvestOpportunityPage'));
const InvestApplicationPage = lazyWithRetry(deferredCapitalRoute('InvestApplicationPage'));
const InvestCommitPage = lazyWithRetry(deferredCapitalRoute('InvestCommitPage'));
const InvestMyInvestmentsPage = lazyWithRetry(deferredCapitalRoute('InvestMyInvestmentsPage'));
const InvestEntityRaisePage = lazyWithRetry(deferredCapitalRoute('InvestEntityRaisePage'));
const InvestEntityRaiseEditPage = lazyWithRetry(deferredCapitalRoute('InvestEntityRaiseEditPage'));
const LenderDashboardPage = lazyWithRetry(deferredCapitalRoute('LenderDashboardPage'));
const LenderRaisesPage = lazyWithRetry(deferredCapitalRoute('LenderRaisesPage'));
const LenderRaisePage = lazyWithRetry(deferredCapitalRoute('LenderRaisePage'));
const LenderInvitePage = lazyWithRetry(() => import('./pages/lender/LenderInvitePage'));
const InvestEntityRaisesPage = lazyWithRetry(deferredCapitalRoute('InvestEntityRaisesPage'));
const InvestEntityManagePage = lazyWithRetry(deferredCapitalRoute('InvestEntityManagePage'));
const AffiliateDashboardPage = lazyWithRetry(() => import('./pages/AffiliateDashboardPage'));

import CookieConsent from './components/CookieConsent';
import TermsGate from './components/TermsGate';
import { ThemeProvider } from './context/ThemeContext';
import { DeferredSupportWidget as SupportWidget, DeferredCommandPalette as CommandPalette } from './components/DeferredShellWidgets';
import { isSupportWidgetSuppressedPath } from './components/supportWidgetState';
import PwaInstallPrompt from './components/PwaInstallPrompt';
import PushSoftAsk from './components/PushSoftAsk';
import { LanguageProvider } from './context/LanguageContext';
import { getLaunchRedirect, LAUNCH_VISIBILITY } from './utils/launchScope';
import { resolveLegacyRegisterPath } from './utils/legacyDeepLinks';
import { useTranslation } from 'react-i18next';
import { resolveRouteMeta, applyRouteMeta } from './utils/seoMeta';

// Create a client for React Query
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000, // 5 minutes
      gcTime: 10 * 60 * 1000, // 10 minutes (formerly cacheTime)
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// PWA silent updates (D-446): after a socket reconnect, re-fetch the active
// queries so the page shows live data instead of the pre-drop snapshot.
// Registered once at module scope; the hook's registry runs listeners only
// on a connect that follows a disconnect, never on the initial connect.
subscribeSocketReconnect(() => queryClient.invalidateQueries());

// Wraps each route element in its own error boundary so a crash in one page
// doesn't blank the entire app - only that route shows an error.
// Plain ErrorBoundary is fine here: these are already inside <Router>.
function Guarded({ children }) {
 return <LogisticsRouteBoundary>{children}</LogisticsRouteBoundary>;
}

// Public landing for visitors, operational page for signed-in users.
// Preserves the ProtectedRoute gates (auth, onboarding, email verification)
// for the operational view while letting crawlers and visitors see the landing.
function DeliveryRoute() {
  const { user, loading } = useAuth();
  if (loading) {
    return <PageShell><PageLoadingState /></PageShell>;
  }
  return user ? (
    <ProtectedRoute><RouteErrorBoundary><DeliveryPage /></RouteErrorBoundary></ProtectedRoute>
  ) : (
    <RouteErrorBoundary><DeliveryLandingPage /></RouteErrorBoundary>
  );
}

function QrGeneratorRoute() {
  const { user, loading } = useAuth();
  if (loading) {
    return <PageShell><PageLoadingState /></PageShell>;
  }
  return user ? (
    <ProtectedRoute><RouteErrorBoundary><QRCodeGeneratorPage /></RouteErrorBoundary></ProtectedRoute>
  ) : (
    <RouteErrorBoundary><QrGeneratorLandingPage /></RouteErrorBoundary>
  );
}

// Legacy helper profile URLs redirect forever to the canonical root slug
// (D-2361); a UUID has no root slug, so it lands on /helpers/:uuid, which
// itself canonicalizes to the root slug when one is claimed. Preserves the
// query string (e.g. ?lang=es).
function LegacyHelperProfileRedirect() {
  const { helperId } = useParams();
  const location = useLocation();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(helperId || ''));
  const pathname = isUuid ? `/helpers/${helperId}` : `/${String(helperId || '').toLowerCase()}`;
  return <Navigate to={{ pathname, search: location.search, hash: location.hash }} replace />;
}

// One Case (Phase 2): a ticket-era detail link lands on the same
// record's case page. The Phase 1 migration folded every ticket into
// a case, and the case detail serves both id shapes.
function LegacySupportTicketRedirect() {
  const { ticketId } = useParams();
  const location = useLocation();
  return <Navigate to={{ pathname: `/support/cases/${ticketId}`, search: location.search, hash: location.hash }} replace />;
}

// One Case (Phase 2): the ticket-era doors (chat, escalation, report)
// redirect into the one door with their area preset. Route state and
// query params ride along: contextual handoffs carry their drafted
// first message in state and their linkage (job, booking, access
// request) in the query string, and dropping either would make the
// user retype it or lose the record the case is about.
function LegacySupportDoorRedirect({ area }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  if (area && !params.get('area')) params.set('area', area);
  const search = params.toString();
  return <Navigate to={{ pathname: '/support', search: search ? `?${search}` : '' }} state={location.state} replace />;
}

// Settings Access absorbs Settings Applications. The old path redirects
// preserving ?apply= / ?request= and the hash, so emailed and bookmarked
// deep links land in the same state on /settings/access.
function LegacyApplicationsRedirect() {
  const location = useLocation();
  return <Navigate to={settingsAccessRedirectTarget(location.search, location.hash)} replace />;
}

// Former /register/<mode> entry points land on the join flow with the
// matching intent card preselected (legacyDeepLinks.js owns the map); modes
// with no join card land on the customer-first join flow, never a 404.
function LegacyRegisterRedirect() {
  const { mode } = useParams();
  return <Navigate to={resolveLegacyRegisterPath(mode)} replace />;
}

// C-15: /orders/:id resolves the order's family instead of assuming food.
// A marketplace order the caller owns lands on its marketplace page; anything
// else falls through to the food order route (which shows its own not-found).
function OrderIdRedirect() {
  const { id } = useParams();
  const location = useLocation();
  const [target, setTarget] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api.get(`/orders/${encodeURIComponent(id)}`)
      .then(() => { if (!cancelled) setTarget(`/marketplace/orders/${id}`); })
      .catch(() => { if (!cancelled) setTarget(`/food/orders/${id}`); });
    return () => { cancelled = true; };
  }, [id]);
  if (!target) return <PageShell><PageLoadingState /></PageShell>;
  return <Navigate to={{ pathname: target, search: location.search }} replace />;
}

function RouteLoadingFallback() {
  const { pathname } = useLocation();
  // While a real anonymous document preview is visible, avoid mounting a
  // second expensive navigation/footer loading shell behind it. Keep a
  // minimal honest fallback ready if the preview times out or is dismissed
  // by a recovered account/error. Other routes retain their normal shell.
  const [preview, setPreview] = useState(() => typeof window !== 'undefined' && Boolean(window.__oxFinishPreview));
  useEffect(() => {
    if (!preview) return;
    const finish = () => setPreview(false);
    window.addEventListener('oxsteed:preview-finished', finish);
    if (!window.__oxFinishPreview) finish();
    return () => window.removeEventListener('oxsteed:preview-finished', finish);
  }, [preview]);
  const immersive = preview || /^\/(?:media(?:\/|$)|(?:restaurants|food)\/(?:kitchen|queue|kiosk|screens|pos)(?:\/|$))/.test(pathname);
  return immersive
    ? <main id="main-content"><PageLoadingState /></main>
    : <PageShell><PageLoadingState /></PageShell>;
}

// Route-level SEO meta (client/src/utils/seoMeta.js). Runs on every route
// change and sets a generic title/description/canonical/OG/Twitter/hreflang
// set for public routes, or robots noindex,nofollow for private,
// transactional, tokenized, and redirect routes. Renders nothing and adds no
// interactive elements. Pages that render their own PageMeta load after this
// effect and override the generic fallback with dynamic entity data.
function RouteMeta() {
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation();
  useEffect(() => scheduleNextPage(pathname), [pathname]);
  useEffect(() => {
    const resolved = resolveRouteMeta(pathname, { mediaLaunched: LAUNCH_VISIBILITY.oxsteedMedia });
    if (resolved.noIndex) {
      applyRouteMeta({ noIndex: true });
      return;
    }
    const ogType = resolved.detailKind === 'restaurant'
      ? 'restaurant'
      : resolved.detailKind === 'helper' || resolved.detailKind === 'business'
        ? 'profile'
        : 'website';
    applyRouteMeta({
      title: t(`seoRoute.${resolved.key}.title`, resolved.titleParams),
      description: t(`seoRoute.${resolved.key}.description`, resolved.titleParams),
      canonicalPath: resolved.canonicalPath,
      localized: resolved.localized,
      type: ogType,
    });
  }, [pathname, i18n.language, t]);
  return null;
}

// The old banner already queried this public no-store status endpoint on
// each navigation. Cache only the confirmed deployment mode in component
// memory; normal pages never download practice-only UI or query a world.
function PracticeBannerGate() {
  const { pathname } = useLocation();
  const [mode, setMode] = useState(null);
  useEffect(() => {
    if (mode !== null) return undefined;
    let live = true;
    api.get('/practice/status').then(({ data }) => {
      if (live && typeof data?.practiceMode === 'boolean') setMode(data);
    }).catch(() => {}); // unknown: fail closed and retry on navigation
    return () => { live = false; };
  }, [pathname, mode]);
  if (mode?.practiceMode !== true) return null;
  return <Suspense fallback={null}><PracticeBanner returnUrl={mode.returnUrl} /></Suspense>;
}

function LaunchScopeRouteGate({ children }) {
  const location = useLocation();
  const redirect = getLaunchRedirect(location.pathname);
  if (redirect && redirect !== location.pathname) {
    return <Navigate to={redirect} replace />;
  }
  return children;
}

function DirectAdminRouteGate({ children }) {
  // Keep the SPA entry gate aligned with the server's `requirePermission
  // ('manage_operations')` checks. Role alone is not enough for a regular
  // admin, and an approved business/customer capability must never imply
  // privileged Direct operations access.
  return <GrantGuard grant="manage_operations">{children}</GrantGuard>;
}

// Legacy logistics operator login URLs redirect to the single canonical
// /logistics/login entry point, preserving the mode and any ?next= target.
function LegacyLogisticsLoginRedirect({ mode }) {
  const { search } = useLocation();
  const suffix = search ? `${search}&mode=${mode}` : `?mode=${mode}`;
  return <Navigate to={`/logistics/login${suffix}`} replace />;
}

// Installed display apps (Add to Home Screen) launch at the manifest
// start_url ('/'), losing the display screen they were installed from.
// When this is a standalone launch at a bare start_url AND a display
// destination was saved by DisplayInstallPrompt, restore it. Never fires in
// a regular browser tab; the destination helper only returns valid display
// routes.
function DisplayInstallRestore() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const target = resolveDisplayInstallRedirect({
      standalone: detectDisplayStandalone({
        matchMedia: window.matchMedia?.bind(window),
        standalone: window.navigator?.standalone,
      }),
      pathname: window.location.pathname,
    });
    if (target) window.location.replace(target);
  }, []);
  return null;
}

export default function App() {
  // Stable for this document: hydration must not replace the wrapper or remount
  // the app after the full catalog becomes ready. Other entry routes use Fragment.
  const [LocaleGate] = useState(() => hasPartialHomepageLocales() ? HomepageLocaleGate : Fragment);
  const isStatusHost = typeof window !== 'undefined'
    && window.location.hostname.toLowerCase() === 'status.oxsteed.com';

  // Page Visibility (D-1760): warm the hidden-patterns cache once per
  // session. Render paths (nav, footer, palette) only read the pure
  // match cache; they must never fire a fetch during render, or inert
  // sandboxes (customerProfilePreview fixture) see an unexpected fetch.
  // The fetch layer is dynamically imported so its code stays out of the
  // PWA startup bundle. Later renders filter with warm data, and the
  // server still 404s a hidden page until then.
  useEffect(() => {
    import('./utils/pageVisibilityClient').then((m) => m.ensureHiddenPagePatterns());
  }, []);

  // D-3122: the floating launcher never renders over a surface that
  // carries its own support door or composer (support, media, messages,
  // merchant operator). One shared predicate owns the list.
  function SupportWidgetGate() {
    const { pathname } = useLocation();
    if (isSupportWidgetSuppressedPath(pathname)) return null;
    return <SupportWidget />;
  }

  return (
    <HelmetProvider>
      <LanguageProvider>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          {/*
            Root boundary: RouterAwareErrorBoundary must sit INSIDE <Router> so
            useNavigate() is available. The outer ThemeProvider/HelmetProvider
            layer is stateless - catastrophic failures there are vanishingly rare
            and would prevent the Router from mounting anyway.
          */}
          <Router>
            {/* Single shared cookie-consent state - Footer and CookieConsent
                both consume this via useCookieConsentContext(). */}
            <CookieConsentProvider>
              <RouterAwareErrorBoundary>
                <AuthProvider>
                <Suspense fallback={<RouteLoadingFallback />}>
                <LocaleGate>
                <PwaRuntime />
                <ActivityTracker>
                <PolicyNotice />
                <DisplayInstallRestore />
                <ScrollToTop />
                {/* Terms/Privacy links open in a modal over the current
                    page site-wide (item 29); full pages stay real. */}
                <LegalModalHost />
                <StepUpHost />
                <RouteMeta />
                <PageviewBeacon />
                <ImpersonationBanner />
                <PracticeBannerGate />
                <Suspense fallback={null}>
                  <HiddenPageBanner />
                </Suspense>
                <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
                <CommandPalette />
                <PwaInstallPrompt />
                <PushSoftAsk />
                <TermsGate>
                  <SessionRecoveryBoundary>
                  <FeatureAccessProvider>
                  <Suspense fallback={<RouteLoadingFallback />}>
                  <HiddenPageRouteGate notFound={<NotFoundPage />} loading={<RouteLoadingFallback />}>
                  <FeatureAccessRouteGate>
                  <LaunchScopeRouteGate>
                  <Suspense fallback={<RouteLoadingFallback />}>
                  <Routes>
                    <Route path="/practice/enter" element={<Guarded><PracticeEnterPage /></Guarded>} />
                    <Route path="/practice/home" element={<Guarded><ProtectedRoute><PracticeHomePage /></ProtectedRoute></Guarded>} />
                    <Route path="/practice/inbox" element={<Guarded><ProtectedRoute><PracticeInboxPage /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/practice" element={<Guarded><ProtectedRoute><PracticeAccountPage /></ProtectedRoute></Guarded>} />
                    {/* ── Impersonation landing (super-admin only, new tab) ── */}
                    <Route path="/impersonate"             element={<ImpersonatePage />} />
                    {/* ── Access control center: early access / private invite ── */}
                    <Route path="/early-access/sectors" element={<SectorEarlyAccessPage />} />
                    <Route path="/early-access/sector/:sectorKey" element={<SectorEarlyAccessPage />} />
                    <Route path="/early-access/:featureKey" element={<EarlyAccessPage />} />
                    {/* Access: every account starts as a customer; other areas open here. */}
                    <Route path="/access" element={<Guarded><RouteErrorBoundary><AccessPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/access/welcome/:sectorKey" element={<Guarded><ProtectedRoute><RouteErrorBoundary><AccessWelcomePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* ── Public routes ────────────────────────────────────── */}
                    <Route path="/"                        element={<Guarded>{isStatusHost ? <StatusPage /> : <ModeHomeRoute DiscoveryPage={HomePage} StarterPage={StarterHome} DashboardPage={SmartDashboard} LoadingState={RouteLoadingFallback} />}</Guarded>} />
                    <Route path="/status"                  element={<Guarded><StatusPage /></Guarded>} />
                    <Route path="/login"                   element={<Guarded><Login /></Guarded>} />
                    <Route path="/investor/login"          element={<Navigate to="/login" replace />} />
                    <Route path="/investor/invite"         element={<Guarded><InvestorInvitePage /></Guarded>} />
                    <Route path="/lender/invite"            element={<Guarded><LenderInvitePage /></Guarded>} />
                    <Route path="/register/:mode"         element={<LegacyRegisterRedirect />} />
                    {/* ── Unified signup. /join is the single registration  */}
                    {/*    page; the static /register/customer and            */}
                    {/*    /register/helper redirects were removed with the  */}
                    {/*    WP-104 cutover and now resolve through the        */}
                    {/*    /register/:mode entry above (legacyDeepLinks).    */}
                    <Route path="/join"                    element={<Guarded><JoinPage /></Guarded>} />
                    <Route path="/forgot-password"         element={<Guarded><ForgotPasswordPage /></Guarded>} />
                    <Route path="/reset-password/:token"   element={<Guarded><ResetPasswordPage /></Guarded>} />
                    <Route path="/confirm-email-change"    element={<Guarded><ConfirmEmailChangePage /></Guarded>} /> {/* Dec 2 audit batch (A4/D-1100) */}
                    <Route path="/privacy/verify-erasure" element={<Guarded><PrivacyErasureVerifyPage /></Guarded>} />
                    <Route path="/privacy/data-download"   element={<Guarded><PrivacyDataDownloadPage /></Guarded>} /> {/* Dec 2 audit batch (A11/D-1104) */}
                    <Route path="/how-it-works"            element={<Guarded><FeatureGuidePage /></Guarded>} />
                    <Route path="/how-it-works/:area"      element={<Guarded><ExperienceGuidePage /></Guarded>} />
                    <Route path="/features"                element={<Navigate to="/how-it-works" replace />} />
                    {/* /hire is the Learn guides' "Find a helper" CTA target. */}
                    <Route path="/hire"                    element={<Navigate to="/helpers" replace />} />
                    {/* /direct/service-area was linked but never built; the Direct */}
                    {/* landing page already shows coverage areas. */}
                    <Route path="/direct/service-area"     element={<Navigate to="/direct" replace />} />
                    <Route path="/help/crew"               element={<Guarded><InventoryHelpCenterPage appKey="crew" /></Guarded>} />
                    <Route path="/help/display"            element={<Guarded><InventoryHelpCenterPage appKey="display" /></Guarded>} />
                    <Route path="/help/inventory"          element={<Guarded><InventoryHelpCenterPage appKey="inventory" /></Guarded>} />
                    <Route path="/help/kitchen"            element={<Guarded><InventoryHelpCenterPage appKey="kitchen" /></Guarded>} />
                    <Route path="/help/manager"            element={<Guarded><InventoryHelpCenterPage appKey="manager" /></Guarded>} />
                    <Route path="/help/pos"                element={<Guarded><InventoryHelpCenterPage appKey="pos" /></Guarded>} />
                    <Route path="/help/restaurant"         element={<Guarded><InventoryHelpCenterPage appKey="restaurant" /></Guarded>} />
                    <Route path="/help/runner"             element={<Guarded><InventoryHelpCenterPage appKey="runner" /></Guarded>} />
                    <Route path="/help/:restaurantAppHelpSlug" element={<Guarded><InventoryHelpCenterPage /></Guarded>} />
                    <Route path="/learn"                   element={<Guarded><LearnModePage /></Guarded>} />
                    <Route path="/about"                   element={<Guarded><AboutPage /></Guarded>} />
                    <Route path="/food-trucks"            element={<Guarded><FoodTrucksPage /></Guarded>} />
                    <Route path="/community"             element={<Guarded><CommunityPage /></Guarded>} />
                    <Route path="/blog"                  element={<Guarded><BlogPage /></Guarded>} />
                    <Route path="/press"                 element={<Guarded><PressPage /></Guarded>} />
                    <Route path="/pricing"                 element={<Guarded><PricingPage /></Guarded>} />
                    <Route path="/faqs"                  element={<Guarded><FaqsPage /></Guarded>} />
                    <Route path="/referrals"             element={<Guarded><ReferralsPage /></Guarded>} />
                    <Route path="/support/report"         element={<LegacySupportDoorRedirect area="safety" />} />
                    <Route path="/safety"                 element={<Guarded><SafetyPage /></Guarded>} />
                    <Route path="/trust"                  element={<Guarded><TrustPage /></Guarded>} />
                    <Route path="/pro"                    element={<Guarded><ProPage /></Guarded>} />
                    <Route path="/top-rated"              element={<Guarded><TopRatedPage /></Guarded>} />
                    <Route path="/careers"                 element={<Guarded><CareersPage /></Guarded>} />
                    <Route path="/careers/me"              element={<Guarded><ProtectedRoute><RouteErrorBoundary><MyCareerApplicationsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/careers/employers"       element={<Guarded><CareerEmployersPage /></Guarded>} />
                    <Route path="/careers/employers/:slug" element={<Guarded><CareerEmployerPage /></Guarded>} />
                    <Route path="/careers/salaries"        element={<Guarded><CareerSalariesPage /></Guarded>} />
                    <Route path="/careers/interview-tips"  element={<Guarded><CareerInterviewTipsPage /></Guarded>} />
                    <Route path="/careers/interview-room/:id" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CareerInterviewRoomPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/careers/:id"             element={<Guarded><CareerOpeningPage /></Guarded>} />
                    <Route path="/careers/:id/confirm"     element={<Guarded><CareerOpeningPage /></Guarded>} />
                    <Route path="/business/:businessId/careers" element={<Guarded><CareersPage /></Guarded>} />
                    <Route path="/jobs"                    element={<Guarded><JobListPage /></Guarded>} />
                    <Route path="/saved-searches"         element={<Guarded><ProtectedRoute><SavedSearchesPage /></ProtectedRoute></Guarded>} />
                    <Route path="/jobs/:id/edit"           element={<Guarded><ProtectedRoute><RouteErrorBoundary><JobEditPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/jobs/:id"                element={<Guarded><JobDetailPage /></Guarded>} />
                    <Route path="/bids/:bidId"             element={<Guarded><ProtectedRoute><RouteErrorBoundary><PageShell><BidDetailPage /></PageShell></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/jobs/public/:jobId"      element={<JobPublicPage />} />
                    <Route path="/profile/:id"             element={<Guarded><PublicProfile /></Guarded>} />
                    <Route path="/helpers"                 element={<Guarded><HelpersDirectoryPage /></Guarded>} />
                    <Route path="/direct/skills"            element={<Guarded><DirectCatalogDirectoryPage view="skills" /></Guarded>} />
                    <Route path="/helpers/public/:helperId" element={<LegacyHelperProfileRedirect />} />
                    <Route path="/h/:helperId"        element={<LegacyHelperProfileRedirect />} />
                    <Route path="/discover"                element={<Guarded><DiscoverPage /></Guarded>} />
                    <Route path="/consulting-intake"       element={<Guarded><ConsultingIntakePage /></Guarded>} />
                    <Route path="/direct"                  element={<Guarded><RouteErrorBoundary><DirectCatalogLanding /></RouteErrorBoundary></Guarded>} />
                    <Route path="/direct/services"         element={<Guarded><DirectCatalogDirectoryPage view="services" /></Guarded>} />
                    <Route path="/direct/tools"            element={<Guarded><DirectCatalogDirectoryPage view="tools" /></Guarded>} />
                    <Route path="/direct/request-quote"    element={<Guarded><DirectPortalPage view="request" /></Guarded>} />
                    <Route path="/direct/request-quote/thanks" element={<Guarded><DirectPortalPage view="thanks" /></Guarded>} />
                    {/* OxSteed Media */}
                    <Route path="/media"                   element={<Guarded><MediaLaunchGate><MediaShell><MediaFeedPage /></MediaShell></MediaLaunchGate></Guarded>} />
                    <Route path="/media/compose"           element={<Guarded><ProtectedRoute><MediaLaunchGate><MediaShell><MediaComposePage /></MediaShell></MediaLaunchGate></ProtectedRoute></Guarded>} />
                    <Route path="/media/bookmarks"         element={<Guarded><ProtectedRoute><MediaLaunchGate><MediaShell><MediaBookmarksPage /></MediaShell></MediaLaunchGate></ProtectedRoute></Guarded>} />
                    <Route path="/media/verification"      element={<Guarded><ProtectedRoute requireOnboarded={false}><MediaLaunchGate><MediaShell><MediaVerificationPage /></MediaShell></MediaLaunchGate></ProtectedRoute></Guarded>} />
                    <Route path="/media/verify-identity"   element={<Guarded><ProtectedRoute requireOnboarded={false}><MediaLaunchGate><MediaShell><VerifyIdentityPage embedded /></MediaShell></MediaLaunchGate></ProtectedRoute></Guarded>} />
                    <Route path="/media/creator"           element={<Guarded><MediaLaunchGate><CreatorMarketplaceLaunchGate><MediaShell><MediaCreatorPage /></MediaShell></CreatorMarketplaceLaunchGate></MediaLaunchGate></Guarded>} />
                    <Route path="/media/post/:id"          element={<Guarded><MediaLaunchGate><MediaShell><MediaPostDetailPage /></MediaShell></MediaLaunchGate></Guarded>} />
                    <Route path="/media/search"            element={<Guarded><MediaLaunchGate><MediaShell><MediaSearchPage /></MediaShell></MediaLaunchGate></Guarded>} />
                    <Route path="/media/communities"       element={<Guarded><MediaLaunchGate><MediaShell><MediaCommunitiesPage /></MediaShell></MediaLaunchGate></Guarded>} />
                    <Route path="/media/communities/:slug" element={<Guarded><MediaLaunchGate><MediaShell><MediaCommunityPage /></MediaShell></MediaLaunchGate></Guarded>} />
                    <Route path="/media/notifications"     element={<Guarded><ProtectedRoute><MediaLaunchGate><MediaShell><MediaNotificationsPage /></MediaShell></MediaLaunchGate></ProtectedRoute></Guarded>} />
                    <Route path="/media/messages"          element={<Guarded><ProtectedRoute><MediaLaunchGate><MediaShell><MediaMessagesPage /></MediaShell></MediaLaunchGate></ProtectedRoute></Guarded>} />
                    <Route path="/media/:handle"           element={<Guarded><MediaLaunchGate><MediaShell><MediaActorPage /></MediaShell></MediaLaunchGate></Guarded>} />
                    <Route path="/direct/view-quote"       element={<Guarded><DirectPortalPage view="lookup" /></Guarded>} />
                    <Route path="/quote/:token" element={<Guarded><PageShell><SharedBusinessQuotePage /></PageShell></Guarded>} />
                    <Route path="/direct/quotes/:id"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="quote" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/book-slot"       element={<Guarded><DirectBookSlotPage /></Guarded>} />
                    <Route path="/direct/book/:id"         element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="book" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/jobs/:id"         element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="job" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/payments/:id/proof" element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="proof" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/payments/:id"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="receipt" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/history"          element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="history" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/support"          element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="support" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/account"          element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="account" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/jobs/:id/change"  element={<Guarded><ProtectedRoute><RouteErrorBoundary><DirectPortalPage view="change" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin"           element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="dashboard" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/dashboard" element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="dashboard" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/inbox"     element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="inbox" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/quotes/:id" element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="quote" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/calendar"   element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="calendar" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/jobs/:id"   element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="job" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/payments/:id" element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="payment" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/customers/:userId" element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="customer" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/settings"   element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="settings" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/catalog"   element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectCatalog /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/reports"    element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="reports" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/team"       element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="team" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/direct/admin/email-test" element={<Guarded><ProtectedRoute><DirectAdminRouteGate><RouteErrorBoundary><DirectAdminPortalPage view="email-test" /></RouteErrorBoundary></DirectAdminRouteGate></ProtectedRoute></Guarded>} />
                    <Route path="/request-quote"          element={<Guarded><DirectPortalPage view="request" /></Guarded>} />
                    <Route path="/quote-request"          element={<Guarded><DirectPortalPage view="request" /></Guarded>} />
                    <Route path="/consulting/feedback/:sessionId/:token" element={<Guarded><ConsultingFeedbackPage /></Guarded>} />
                    <Route path="/business-launch-status"  element={<Guarded><PageShell><BusinessLaunchStatusPage /></PageShell></Guarded>} />
                    <Route path="/franchise/apply"         element={<Guarded><FranchiseIntakePage /></Guarded>} />
                    <Route path="/franchise/status"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><FranchiseApplicantDashboard /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/franchise/territory"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><FranchiseTerritoryOpsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/franchise/my-locations" element={<Guarded><ProtectedRoute><RouteErrorBoundary><FranchiseMyLocations /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/franchise/invitations/:token" element={<Guarded><RouteErrorBoundary><FranchiseTerritoryInvitationPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/helpers/:id"             element={<Guarded><HelperBusinessProfilePage /></Guarded>} />
                    <Route path="/businesses/public/:businessId" element={<Guarded><BusinessProfilePage /></Guarded>} />
                    <Route path="/b/:businessId"        element={<Guarded><BusinessProfilePage /></Guarded>} />
                    <Route path="/book/:id"                element={<Guarded><ProtectedRoute><RouteErrorBoundary><BookHelperPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/book/business/:id"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><BookBusinessPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Workspace URLs must be declared before the public /business/:id
                        profile so a just-created draft at /business/1/workspace cannot
                        be treated as a public profile load. */}
                    <Route path="/business/:businessId/onboarding" element={<Guarded><ProtectedRoute><RouteErrorBoundary><BusinessOnboardingPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/business/:businessId/workspace"          element={<Guarded><ProtectedRoute><RouteErrorBoundary><BusinessHubPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/business/:businessId/workspace/:tab"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><BusinessHubPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/business/:id"            element={<Guarded><BusinessProfilePage /></Guarded>} />
                    <Route path="/business/:businessId/maintenance-request" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MaintenanceRequestPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/business/:businessId/trades-request" element={<Guarded><RouteErrorBoundary><TradesDiagnosticRequestPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/business/:businessId/beauty-intake" element={<Guarded><RouteErrorBoundary><BeautyIntakeRequestPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/business/:businessId/creative-intake" element={<Guarded><RouteErrorBoundary><CreativeIntakeRequestPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/business/:businessId/professional-intake" element={<Guarded><RouteErrorBoundary><ProfessionalIntakeRequestPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/business/:businessId/continuity-intake" element={<Guarded><RouteErrorBoundary><ContinuityIntakeRequestPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/tool-rentals"            element={<Guarded><ToolRentalsBrowse /></Guarded>} />
                    <Route path="/tool-rentals/:toolId"    element={<Guarded><ToolRentalsBrowse /></Guarded>} />
                    <Route path="/my-bookings"             element={<Guarded><ProtectedRoute><MyBookingsPage /></ProtectedRoute></Guarded>} />
                    <Route path="/my-properties"           element={<Guarded><ProtectedRoute><RouteErrorBoundary><PageShell><PropertyOwnerHome /></PageShell></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/receipts"                element={<Guarded><ProtectedRoute><ReceiptsPage /></ProtectedRoute></Guarded>} />
                    <Route path="/my-quotes"               element={<Guarded><ProtectedRoute><MyQuotesPage /></ProtectedRoute></Guarded>} />
                    <Route path="/tool-rentals/analytics"  element={<Guarded><ProtectedRoute><ToolRentalsAnalytics /></ProtectedRoute></Guarded>} />
                    <Route path="/invoice/p/:token"        element={<Guarded><PublicInvoiceView /></Guarded>} />
                    <Route path="/bookings/status/:token"   element={<Guarded><PageShell><PublicBookingStatusPage /></PageShell></Guarded>} />
                    {/* Slice 8e (D-974): public expiring portfolio link, token-gated, no sign-in. */}
                    <Route path="/learn/portfolio/:token"   element={<Guarded><PublicPortfolioPage /></Guarded>} />
                    {/* Slice 8h (D-988): public application result link, token-gated, no sign-in. */}
                    <Route path="/learn/application-result/:token" element={<Guarded><PublicApplicationResultPage /></Guarded>} />

                    {/* ── Product Marketplace ──────────────────────────────── */}
                    <Route path="/products"                element={<Guarded><ProductMarketplacePage /></Guarded>} />
                    {/* Slice 6g (D-864): buyer-facing kit preview, public like
                        product browsing — no sign-in required. */}
                    <Route path="/kits/:kitId"             element={<Guarded><KitPreviewPage /></Guarded>} />
                    <Route path="/cart/:cartId"           element={<Guarded><ProtectedRoute><PageShell><ShoppingCartPage /></PageShell></ProtectedRoute></Guarded>} />
                    <Route path="/shared-cart/by-id/:sharedCartId" element={<Guarded><PageShell><SharedCartPage /></PageShell></Guarded>} />
                    <Route path="/shared-cart/:shareToken" element={<Guarded><PageShell><SharedCartPage /></PageShell></Guarded>} />
                    <Route path="/checkout/:cartId"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><PageShell hideFooter><CheckoutPage /></PageShell></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Marketplace order detail lives under /marketplace/orders, NOT
                        /checkout: the order page is buyer-scoped and read-only, and
                        keeping it out of the /checkout prefix avoids coupling it to
                        the checkout launch gate (which, since the 2026-11-04
                        marketplace flip, renders /checkout when
                        productMarketplace is on). */}
                    <Route path="/marketplace/orders/:orderId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MarketplaceOrderPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* G1-B6: the merchant return queue: returns on orders
                        checked out from the helper's own carts. */}
                    <Route path="/marketplace/returns" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MarketplaceReturnsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Life detail pages: private, reached from the Life dashboard
                        only. Deliberately not in the sitemap and noindex in seoMeta. */}
                    <Route path="/life-dashboard/expenses"   element={<Guarded><ProtectedRoute><RouteErrorBoundary><LifeExpensesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/life-dashboard/goals"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><LifeGoalsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/life-dashboard/home-tasks" element={<Guarded><ProtectedRoute><RouteErrorBoundary><LifeHomeTasksPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/vehicles"                  element={<Guarded><ProtectedRoute><RouteErrorBoundary><LifeVehiclesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/house"                     element={<Guarded><ProtectedRoute><RouteErrorBoundary><LifeHomesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/orders"                  element={<Guarded><ProtectedRoute><OrderHistoryPage /></ProtectedRoute></Guarded>} />
                    <Route path="/orders/:id"             element={<Guarded><ProtectedRoute><OrderIdRedirect /></ProtectedRoute></Guarded>} />
                    <Route path="/food/orders/:orderId"   element={<Guarded><ProtectedRoute><RouteErrorBoundary><OrderDetailsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/food/track/:token"     element={<FoodTrackPage />} />

                    {/* ── Support & Help ───────────────────────────────────── */}
                    <Route path="/support"                element={<Guarded><SupportHubPage /></Guarded>} />
                    {/* One Case (Phase 2): My Cases replaces My Tickets. */}
                    <Route path="/support/cases" element={<Guarded><ProtectedRoute><RouteErrorBoundary><SupportMyCasesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/support/cases/:caseId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><SupportCaseDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/support/guest/cases/:caseId" element={<Guarded><SupportGuestCasePage /></Guarded>} />
                    {/* Ticket-era doors redirect into the one door with
                        their area preset; the forms are deleted. */}
                    <Route path="/support/chat"           element={<LegacySupportDoorRedirect />} />
                    <Route path="/support/escalation"     element={<LegacySupportDoorRedirect area="general" />} />
                    <Route path="/support/my-tickets" element={<Navigate to="/support/cases" replace />} />
                    <Route path="/support/my-tickets/:ticketId" element={<Guarded><ProtectedRoute><LegacySupportTicketRedirect /></ProtectedRoute></Guarded>} />
                    {/* G18R-A6: my callback requests; the contacted notice links here. */}
                    <Route path="/support/callbacks" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MyCallbacksPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/support/agent" element={<Guarded><ProtectedRoute><SupportAgentPortalPage /></ProtectedRoute></Guarded>} />
                    <Route path="/support/agent/workspace" element={<Guarded><ProtectedRoute><RouteErrorBoundary><SupportAgentWorkspacePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurants/support/cases" element={<Guarded><ProtectedRoute><RouteErrorBoundary><RestaurantSupportCasesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurants/support/cases/:caseId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><RestaurantSupportCasePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurants/merchant/support" element={<Guarded><ProtectedRoute><RouteErrorBoundary><RestaurantMerchantSupportPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurants/merchant/support/cases/:caseId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><RestaurantMerchantSupportPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* ── Legal / policy pages ─────────────────────────────── */}
                    <Route path="/terms"          element={<Guarded><TermsPage /></Guarded>} />
                    <Route path="/privacy"        element={<Guarded><PrivacyPage /></Guarded>} />
                    <Route path="/privacy/upcoming" element={<Guarded><PrivacyPage upcoming /></Guarded>} />
                    <Route path="/settings/privacy" element={<Guarded><GrowthPrivacy /></Guarded>} />
                    <Route path="/offers/:id" element={<Guarded><GrowthOffer /></Guarded>} />
                    <Route path="/do-not-sell"    element={<Guarded><DoNotSellPage /></Guarded>} />
                    <Route path="/security"       element={<Guarded><SecurityPage /></Guarded>} />
                    <Route path="/cookie-policy"  element={<Guarded><CookiePolicyPage /></Guarded>} />
                    <Route path="/accessibility"  element={<Guarded><AccessibilityPage /></Guarded>} />
                    <Route path="/legal/background-check"      element={<Guarded><BackgroundCheckPage /></Guarded>} />
                    <Route path="/legal/arbitration"           element={<Guarded><ArbitrationPage /></Guarded>} />
                    <Route path="/legal/escrow-policy"         element={<Guarded><EscrowPolicyPage /></Guarded>} />
                    <Route path="/legal/credit-terms"          element={<Guarded><CreditTermsPage /></Guarded>} />
                    {/* D-2470: reserved aliases redirect to the canonical legal
                        path from the shared registry; aliases are never
                        indexable destinations of their own. */}
                    {RESERVED_ROUTE_ALIASES.map(({ alias, canonical }) => (
                      <Route key={alias} path={alias} element={<Navigate to={canonical} replace />} />
                    ))}
                    <Route path="/legal/account-termination"   element={<Guarded><AccountTerminationPage /></Guarded>} />
                    <Route path="/legal/dispute-resolution"    element={<Guarded><DisputeResolutionPage /></Guarded>} />
                    <Route path="/legal/independent-contractor" element={<Guarded><IndependentContractorPage /></Guarded>} />

                    {/* ── Authenticated routes ────────────────────────────── */}
                    {/* verify-email is exempt from email verification gate in ProtectedRoute (see EMAIL_VERIFICATION_EXEMPT_PATHS) */}
                    <Route path="/verify-email" element={<Guarded><ProtectedRoute><VerifyEmailPage /></ProtectedRoute></Guarded>} />
                    {/* verify-identity is exempt from the Didit gate in ProtectedRoute (see DIDIT_EXEMPT_PATHS) */}
                    <Route path="/verify-identity" element={<Guarded><ProtectedRoute><VerifyIdentityPage /></ProtectedRoute></Guarded>} />

                    {/* Critical routes: wrapped in RouteErrorBoundary to isolate crashes */}
                    <Route path="/dashboard"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><SmartDashboard /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/investments" element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestmentsWorkspacePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/investor/dashboard" element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestorDashboardPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* OxSteed Invest: investor-facing participation. Distinct from
                        /investor/* reporting routes; applying never blocks
                        ordinary customer activity (no global gate). */}
                    <Route path="/invest"                        element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestDirectoryPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/opportunities/:id"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestOpportunityPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/opportunities/:id/commit" element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestCommitPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/apply"                 element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestApplicationPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/my-investments"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestMyInvestmentsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/lender/dashboard"            element={<Guarded><ProtectedRoute><RouteErrorBoundary><LenderDashboardPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/lender/raises"               element={<Guarded><ProtectedRoute><RouteErrorBoundary><LenderRaisesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/lender/raises/:id"           element={<Guarded><ProtectedRoute><RouteErrorBoundary><LenderRaisePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* OxSteed Invest: entity fundraising. "Raise capital"
                        lives in the business workspace (BusinessHubPage
                        links here); these pages manage the entity's own
                        raises only. Submission never publishes. */}
                    <Route path="/invest/entity/raise"          element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestEntityRaisePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/entity/raises"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestEntityRaisesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/entity/raises/:id/edit" element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestEntityRaiseEditPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invest/entity/raises/:id"    element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvestEntityManagePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/affiliate" element={<Guarded><ProtectedRoute><RouteErrorBoundary><AffiliateDashboardPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper-dashboard" element={<Guarded><ProtectedRoute requireOnboarded><RouteErrorBoundary><HelperDashboard /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper/clients" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ClientManagementPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/notifications" element={<Navigate to="/activity?filter=notifications" replace />} />
                    <Route path="/activity"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><ActivityPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/upgrade"        element={<Guarded><ProtectedRoute><UpgradePage /></ProtectedRoute></Guarded>} />
                    <Route path="/templates"      element={<Guarded><ProtectedRoute><TemplatePicker /></ProtectedRoute></Guarded>} />
                    <Route path="/promote"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><PromotePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/dashboard/ai-preview" element={<Guarded><ProtectedRoute><RouteErrorBoundary><AIPreviewPage profileType="helper" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/business/:id/ai-preview" element={<Guarded><ProtectedRoute><RouteErrorBoundary><AIPreviewPage profileType="business" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Critical: Job posting form with media upload */}
                    <Route path="/post-job"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><PostJobPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/my-jobs"        element={<Guarded><ProtectedRoute><MyJobsPage /></ProtectedRoute></Guarded>} />
                    <Route path="/my-bids"        element={<Guarded><ProtectedRoute><MyBidsPage /></ProtectedRoute></Guarded>} />
                    <Route path="/helper/payouts" element={<Guarded><ProtectedRoute requireOnboarded><RouteErrorBoundary><HelperPayoutsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper/profile/edit" element={<Guarded><ProtectedRoute requireOnboarded><RouteErrorBoundary><HelperProfileEditPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/invoices"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><InvoicesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/consultant-availability" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ConsultantAvailabilityPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/consultants/:userId" element={<Guarded><RouteErrorBoundary><ConsultantPublicProfilePage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/consulting/contractor-dashboard" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ConsultantContractorDashboard /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Redirect tool-rentals listing CTA to the dashboard skills tab */}
                    <Route path="/profile/tool-rentals" element={<Navigate to="/dashboard?tab=skills" replace />} />
                    <Route path="/settings"       element={<Guarded><ProtectedRoute><SettingsPage /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/2fa"   element={<Guarded><ProtectedRoute><TwoFactorSetup /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/passkeys" element={<Guarded><ProtectedRoute><PasskeysSetup /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/sessions" element={<Guarded><ProtectedRoute><SessionsSetup /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/access" element={<Guarded><ProtectedRoute><SettingsAccessPage /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/applications" element={<Guarded><ProtectedRoute><LegacyApplicationsRedirect /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/your-data" element={<Guarded><ProtectedRoute><YourData /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/notifications" element={<Guarded><ProtectedRoute><NotificationSettings /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/locations" element={<Guarded><ProtectedRoute><SavedLocations /></ProtectedRoute></Guarded>} />
                    {/* Group 2: household delegates — invites, shared calendar, prep, tasks, approvals, documents. */}
                    <Route path="/household" element={<Guarded><ProtectedRoute><RouteErrorBoundary><HouseholdPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Weekly self-audit 2026-11-04 item 11: every sibling settings route wraps in ProtectedRoute; this one did not. */}
                    <Route path="/settings/country" element={<Guarded><ProtectedRoute><CountrySettings /></ProtectedRoute></Guarded>} />
                    <Route path="/settings/payment-policies" element={<Guarded><ProtectedRoute><HelperCancellationSettings /></ProtectedRoute></Guarded>} />
                    {/* Review P1-208: the stub editor is retired; the dashboard tab is the real editor. */}
                    <Route path="/dashboard/edit-profile" element={<Guarded><ProtectedRoute><Navigate to="/dashboard?tab=editprofile" replace /></ProtectedRoute></Guarded>} />
                    {/* Retired: the legacy business profile editor is superseded by the
                        Business Hub profile tab; keep the old URL working as a redirect. */}
                    <Route path="/business/edit-profile" element={<Guarded><ProtectedRoute><Navigate to="/business-hub?tab=profile" replace /></ProtectedRoute></Guarded>} />
                    <Route path="/enforcement-policy" element={<Guarded><EnforcementPolicyPage /></Guarded>} />

                    {/* Disputes: wrapped in RouteErrorBoundary to isolate crashes */}
                    <Route path="/disputes"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><DisputeCenter /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/disputes/:id"   element={<Guarded><ProtectedRoute><RouteErrorBoundary><DisputeDetail /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Messaging: wrapped in RouteErrorBoundary to isolate crashes */}
                    <Route path="/messages"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/messages/guest/:inquiryId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/messages/:conversationId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Back-compat for backend activity URLs that still emit /messages/conversations/:id */}
                    <Route path="/messages/conversations/:conversationId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper/messages" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper/messages/guest/:inquiryId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper/messages/:conversationId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MessagesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Financial planning: wrapped in RouteErrorBoundary to isolate crashes */}
                    <Route path="/planned-needs" element={<Guarded><ProtectedRoute><RouteErrorBoundary><PlannedNeedsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/car-care"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><CarCarePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* OxSteed Food (migration 305): discovery + ordering are public;
                        queue board + kiosk are public in-store screens; merchant
                        dashboard and kitchen display require sign-in. */}
                    <Route path="/food"                       element={<Guarded><RouteErrorBoundary><FoodHomePage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/food/restaurants/:restaurantId" element={<Guarded><RouteErrorBoundary><FoodRestaurantPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/food/queue/:restaurantId"   element={<RouteErrorBoundary><FoodQueueBoardPage /></RouteErrorBoundary>} />
                    <Route path="/food/kiosk/:restaurantId"   element={<RouteErrorBoundary><FoodKioskPage /></RouteErrorBoundary>} />
                    {/* Public kitchen-tablet setup entry: no auth, no token. */}
                    <Route path="/food/kitchen/:restaurantId/pair" element={<RouteErrorBoundary><KitchenPairingPage /></RouteErrorBoundary>} />
                    <Route path="/food/merchant"              element={<Guarded><ProtectedRoute><RouteErrorBoundary><FoodMerchantPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/food/kitchen/:restaurantId" element={<DeviceOrStaffRoute><RouteErrorBoundary><FoodKitchenPage /></RouteErrorBoundary></DeviceOrStaffRoute>} />

                    {/* Local Food Directory — new branch name for the same operating
                        surface. The /restaurants/* paths are the canonical routes going
                        forward; the /food/* paths above are preserved for back-compat
                        (existing links, QR codes, kiosk/queue displays already deployed). */}
                    <Route path="/restaurants"                       element={<Guarded><RouteErrorBoundary><FoodHomePage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/restaurants/r/:restaurantId"       element={<Guarded><RouteErrorBoundary><FoodRestaurantPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/restaurants/queue/:restaurantId"   element={<RouteErrorBoundary><FoodQueueBoardPage /></RouteErrorBoundary>} />
                    <Route path="/restaurants/kiosk/:restaurantId"   element={<RouteErrorBoundary><FoodKioskPage /></RouteErrorBoundary>} />
                    <Route path="/restaurants/merchant"              element={<Guarded><ProtectedRoute><RouteErrorBoundary><FoodMerchantPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Phase 3: restaurant-branded employee portal. Keyed by
                        restaurant id like every other /restaurants/:restaurantId
                        route; membership is enforced by the portal's data
                        source (GET /food/my/restaurants) and by the staff API. */}
                    <Route path="/restaurants/:restaurantId/portal"   element={<Guarded><ProtectedRoute><RouteErrorBoundary><RestaurantEmployeePortalPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Group 13 Slice 4h: the HQ/participant door of the
                        location reconciliation surface. The page reads only
                        the caller's own restaurant; the server enforces it. */}
                    <Route path="/restaurants/:restaurantId/credit-reconciliation" element={<Guarded><ProtectedRoute><RouteErrorBoundary><LocationReconciliationPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurants/screens/:restaurantId/:screenRole" element={<RouteErrorBoundary><ManagedRestaurantScreen /></RouteErrorBoundary>} />
                    <Route path="/restaurants/kitchen/:restaurantId"   element={<DeviceOrStaffRoute><RouteErrorBoundary><FoodKitchenPage /></RouteErrorBoundary></DeviceOrStaffRoute>} />
                    {/* Public kitchen-tablet setup entry: no auth, no token. */}
                    <Route path="/restaurants/kitchen/:restaurantId/pair" element={<RouteErrorBoundary><KitchenPairingPage /></RouteErrorBoundary>} />
                    <Route path="/restaurants/pos/:restaurantId"       element={<ProtectedRoute><RouteErrorBoundary><RestaurantPOSPage /></RouteErrorBoundary></ProtectedRoute>} />
                    <Route path="/restaurants/inventory/:restaurantId" element={<ProtectedRoute><RouteErrorBoundary><RestaurantInventoryPage /></RouteErrorBoundary></ProtectedRoute>} />
                    <Route path="/restaurants/runner/:restaurantId"    element={<ProtectedRoute><RouteErrorBoundary><RestaurantRunnerPage /></RouteErrorBoundary></ProtectedRoute>} />
                    <Route path="/restaurant-credit" element={<Guarded><ProtectedRoute><RouteErrorBoundary><RestaurantCreditPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/statements" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementCenterPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/tax-reports" element={<Guarded><ProtectedRoute><RouteErrorBoundary><TaxReportsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurant-credit/statements" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CreditStatementsPage product="restaurant" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurant-credit/statements/archive" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementArchivePage product="restaurant" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/restaurant-settlement/statements" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementArchivePage product="restaurant_settlement" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/helper-earnings/statements" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementArchivePage product="helper_earnings" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/business/statements" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementArchivePage product="business" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/oxsteed-credit/statements" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CreditStatementsPage product="oxsteed" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/oxsteed-credit/statements/archive" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementArchivePage product="oxsteed" /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/statements/:documentId/entries/:entryId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementTransactionView /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/statements/:documentId/accessible" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementAccessibleView /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/statements/exports/:jobId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><StatementExportPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/statements/audit-requests" element={<Guarded><ProtectedRoute><RouteErrorBoundary><AuditRequestsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/statements/audit-requests/invite" element={<Guarded><AcceptAuditInvitationPage /></Guarded>} />
                    <Route path="/oxsteed-credit/transactions/:transactionId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedCreditTransactionPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/verify" element={<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedVerifyPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/verify/products" element={<Guarded><RouteErrorBoundary><VerifyProductsPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/parcels" element={<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedParcelsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/parcels/mail" element={<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedParcelsPage mailEntry /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/oxsteed-credit/cashback-stations" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CreditCashbackStationsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/oxsteed-credit/station-confirm" element={<Guarded><RouteErrorBoundary><CreditCashbackStationsPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/oxsteed-credit" element={<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedCreditPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/wallet" element={<Guarded><ProtectedRoute><RouteErrorBoundary><WalletPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/oxsteed-credit/cards" element={<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedCreditCardsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* OxSteed Logistics branch (migration 247) */}
                    <Route path="/delivery"                  element={<Guarded><DeliveryRoute /></Guarded>} />
                    <Route path="/delivery/jobs/:id"           element={<Guarded><ProtectedRoute><RouteErrorBoundary><DeliveryDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Weekly self-audit 2026-11-04 item 9: driver payout history. Read-only; the endpoint scopes to the signed-in driver. */}
                    <Route path="/delivery/payouts"             element={<Guarded><ProtectedRoute><RouteErrorBoundary><PageShell><DriverPayoutHistoryPage /></PageShell></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Group 14 Slice 5j (747): payout detail. Read-only; the endpoint scopes to the payout's driver or the operations workspace. */}
                    <Route path="/delivery/payouts/:payoutId"   element={<Guarded><ProtectedRoute><RouteErrorBoundary><PageShell><DriverPayoutDetailPage /></PageShell></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Group 9 Slice F (item 495): the driver's weekly work report. Read-only; the endpoint scopes to the signed-in driver. */}
                    <Route path="/delivery/weekly-report"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><DriverWeeklyReportPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Group 9 Slice G (item 500): the driver's shifts and closeout. The endpoint scopes to the signed-in driver. */}
                    <Route path="/delivery/shifts"              element={<Guarded><ProtectedRoute><RouteErrorBoundary><DriverShiftPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Public delivery tracking: signed token, no login required */}
                    <Route path="/t/:token"                    element={<Guarded><RouteErrorBoundary><PublicTrackingPage /></RouteErrorBoundary></Guarded>} />
                    {/* Public scan-to-pay: payment QR link, no login required */}
                    <Route path="/pay/:code"                   element={<Guarded><RouteErrorBoundary><PayByQrPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/pay/:code/success"           element={<Guarded><RouteErrorBoundary><PayByQrPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/delivery/operations"          element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><DeliveryDispatchPage /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/delivery/operations/tracking/:id" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><DeliveryTrackingOpsPage /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics"                  element={<Guarded><RouteErrorBoundary><LogisticsHomePage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/local-economy"              element={<Guarded><ProtectedRoute><RouteErrorBoundary><LocalEconomyPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/login" element={<Guarded><LogisticsOperatorLoginPage /></Guarded>} />
                    <Route path="/logistics/internal/login" element={<Guarded><LegacyLogisticsLoginRedirect mode="operations" /></Guarded>} />
                    <Route path="/logistics/operations/login" element={<Guarded><LegacyLogisticsLoginRedirect mode="operations" /></Guarded>} />
                    <Route path="/logistics/compliance-workspace/login" element={<Guarded><LegacyLogisticsLoginRedirect mode="compliance" /></Guarded>} />
                    <Route path="/logistics/admin-control/login" element={<Guarded><LegacyLogisticsLoginRedirect mode="admin_control" /></Guarded>} />
                    <Route path="/internal/:workspace/login" element={<Guarded><InternalWorkspaceLoginPage /></Guarded>} />
                    <Route path="/internal/:workspace" element={<Guarded><InternalWorkspaceGuard><RouteErrorBoundary><InternalDepartmentWorkspacePage /></RouteErrorBoundary></InternalWorkspaceGuard></Guarded>} />
                    <Route path="/logistics/buyer"            element={<Guarded><ProtectedRoute><RouteErrorBoundary><BuyerDashboardPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/organizer"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><OrganizerDashboardPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/business-procurement" element={<Guarded><ProtectedRoute><RouteErrorBoundary><BusinessProcurementPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/distributor"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><DistributorResellerPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/operations/finance" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><LogisticsOperationsFinancePage /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/allocations/:id" element={<Guarded><ProtectedRoute><RouteErrorBoundary><AllocationDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/operations"       element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><OperationsWorkspacePage /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/operations/sourcing-ops" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><SourcingOpsAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/operations/organizer-approvals" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><OrganizerApprovalsAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/operations/shipment-ops" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><ShipmentOpsAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/operations/warehouse-ops" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><WarehouseOpsDashboard /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/operations/allocations" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><AllocationsAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/operations/disputes" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><DisputesAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/compliance-workspace" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><ComplianceWorkspacePage /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/compliance-workspace/review" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><ComplianceReviewAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/compliance-workspace/customs" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><CustomsAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/compliance-workspace/restrictions" element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><RestrictionsAdmin /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/admin-control"    element={<Guarded><LogisticsOperatorGuard><RouteErrorBoundary><AdminControlWorkspacePage /></RouteErrorBoundary></LogisticsOperatorGuard></Guarded>} />
                    <Route path="/logistics/campaigns"        element={<Guarded><RouteErrorBoundary><CampaignsPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/logistics/campaigns/new"    element={<Guarded><ProtectedRoute><RouteErrorBoundary><NewCampaignPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/campaigns/:id/edit" element={<Guarded><ProtectedRoute><RouteErrorBoundary><EditCampaignPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/campaigns/:id"    element={<Guarded><RouteErrorBoundary><CampaignDetailPage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/logistics/marketplace" element={<Guarded><ProtectedRoute><RouteErrorBoundary><MarketplaceReturnsRoutesPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/sourcing"         element={<Guarded><ProtectedRoute><RouteErrorBoundary><SourcingPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/requests/new"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><NewRequestPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/requests/:id"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><RequestDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/orders"           element={<Guarded><ProtectedRoute><RouteErrorBoundary><OrdersPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/orders/:id"       element={<Guarded><ProtectedRoute><RouteErrorBoundary><OrderDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/shipments"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><ShipmentsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/shipments/:id"    element={<Guarded><ProtectedRoute><RouteErrorBoundary><ShipmentDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/warehousing"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><WarehousingPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/distribution"     element={<Guarded><ProtectedRoute><RouteErrorBoundary><DistributionPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/compliance"       element={<Guarded><RouteErrorBoundary><CompliancePage /></RouteErrorBoundary></Guarded>} />
                    <Route path="/logistics/finance"          element={<Guarded><ProtectedRoute><RouteErrorBoundary><LogisticsFinancePage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Phase 3: buyer checkout (one installment per session) + payment status */}
                    <Route path="/logistics/checkout"         element={<Guarded><ProtectedRoute><RouteErrorBoundary><LogisticsCheckoutPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/logistics/payments"         element={<Guarded><ProtectedRoute><RouteErrorBoundary><LogisticsPaymentsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Vortex - unified workspace + access-code entry point (team-role spec) */}
                    <Route path="/vortex"        element={<Guarded><ProtectedRoute><RouteErrorBoundary><VortexPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* OxSteed Network — full-page branch launcher (the navbar switcher
                        is the quick version; this is the standalone page). */}
                    <Route path="/network"      element={<Guarded><ProtectedRoute><RouteErrorBoundary><NetworkAppsPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Access gate recovery link target (public — token-gated server-side) */}
                    <Route path="/access-gate/recovery" element={<RouteErrorBoundary><AccessGateRecoveryPage /></RouteErrorBoundary>} />
                    {/* Critical: Business analytics dashboard with multiple tabs */}
                    <Route path="/business-hub"  element={<Guarded><ProtectedRoute><RouteErrorBoundary><BusinessHubPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Credit Everywhere Phase 1: self-serve participant apply */}
                    <Route path="/credit/apply" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CreditApplyPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Role-aware appointment + availability calendar system */}
                    <Route path="/calendar" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CalendarPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/calendar/appointments/:appointmentId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><CalendarAppointmentDetailPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Pro feature: QR Code Generator */}
                    <Route path="/qr-generator"  element={<Guarded><QrGeneratorRoute /></Guarded>} />
                    {/* QR payments: helpers and businesses get paid by QR */}
                    <Route path="/qr-payments"   element={<Guarded><ProtectedRoute><RouteErrorBoundary><QrPaySetupPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    {/* Work agreement records room: bilateral agreements with drawn signatures */}
                    <Route path="/agreements/new" element={<Guarded><ProtectedRoute><RouteErrorBoundary><NewWorkAgreementPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/agreements/:id" element={<Guarded><ProtectedRoute><RouteErrorBoundary><WorkAgreementPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Clinic workspace (Haiti clinic module) */}
                    <Route path="/clinic" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ClinicLaunchGate><ClinicHomePage /></ClinicLaunchGate></RouteErrorBoundary></ProtectedRoute></Guarded>} />
                    <Route path="/clinic/:clinicId" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ClinicLaunchGate><ClinicWorkspacePage /></ClinicLaunchGate></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Consulting Portal (All Phases) */}
                    <Route path="/consulting/portal" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ConsultingFullPortal /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Client Consulting Portal - Track Progress */}
                    <Route path="/consulting" element={<Guarded><ProtectedRoute><RouteErrorBoundary><ConsultingPortalPage /></RouteErrorBoundary></ProtectedRoute></Guarded>} />

                    {/* Canonical root slug profile (D-2361): declared last so
                        every static app route wins; reserved words can never
                        be claimed, so this only captures profile slugs and
                        unknown single segments (honest not-found). */}
                    <Route path="/:slug" element={<Guarded><RouteErrorBoundary><RootSlugPage /></RouteErrorBoundary></Guarded>} />
                  <Route path="*" element={<NotFoundPage />} />
                  </Routes>
                  </Suspense>
                  </LaunchScopeRouteGate>
                  </FeatureAccessRouteGate>
                  </HiddenPageRouteGate>
                  </Suspense>
                  </FeatureAccessProvider>
                  </SessionRecoveryBoundary>
                </TermsGate>
                {!isStatusHost && <CookieConsent />}
                {!isStatusHost && <SupportWidgetGate />}
                </ActivityTracker>
                </LocaleGate>
                </Suspense>
                </AuthProvider>
              </RouterAwareErrorBoundary>
            </CookieConsentProvider>
          </Router>
        </QueryClientProvider>
      </ThemeProvider>
      </LanguageProvider>
    </HelmetProvider>
  );
}

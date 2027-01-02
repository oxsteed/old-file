import { copyOrSelect } from '../utils/copyOrSelect.mjs';
import MarketplaceCourierSources from '../components/delivery/MarketplaceCourierSources';
import { Fragment, lazy, Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { MoreHorizontal, X } from 'lucide-react';
import { Link, useSearchParams, useParams, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import SectionLoadError from '../components/SectionLoadError';
import { WorkspaceDialogLoading } from '../components/businessHub/BusinessWorkspaceDialog';
import WorkspaceRoomState from '../components/businessHub/WorkspaceRoomState';
import BusinessCreditWorkspace from '../components/businessHub/finance/BusinessCreditWorkspace';
import BusinessInvoicesWorkspace from '../components/businessHub/finance/BusinessInvoicesWorkspace';
import BusinessInvoiceDeepLink from '../components/businessHub/finance/BusinessInvoiceDeepLink';
import BusinessInvoiceDialogs from '../components/businessHub/finance/BusinessInvoiceDialogs';
import InvoicePaymentDialog from '../components/businessHub/finance/InvoicePaymentDialog';
import api from '../api/axios';
import { createMessageRequestId } from '../lib/messageRequestId';
import { buildInvoiceDraftAmounts } from '../components/businessHub/finance/invoiceDraftTerms';
import { validFinancialRows } from '../components/businessHub/finance/financePresentation';
import { TaxTab, GoalsTab } from '../components/businessHub/finance/BusinessTaxGoalsWorkspaces';
import { ServicesTab, GalleryTab, PoliciesTab, FAQsTab, HoursTab } from '../components/businessHub/content/BusinessContentWorkspaces';
import { BusinessServiceDialog, BusinessHoursDialog } from '../components/businessHub/content/BusinessContentDialogs';
import useWorkspaceResource from '../hooks/useWorkspaceResource';
import useBusinessWorkspaceSelection from '../hooks/useBusinessWorkspaceSelection';
import useBusinessTeamController from '../hooks/useBusinessTeamController';
import useBusinessProfileWorkspace from '../hooks/useBusinessProfileWorkspace';
import { businessHubFinanceAccess, invoiceActions } from '../utils/businessHubFinanceAccess';
import LanguageSelector from '../components/LanguageSelector';
import ThemeToggle from '../components/ThemeToggle';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import {currentAuthEpoch} from '../api/authSessionEpoch';
import '../styles/BusinessOperatorAcceptance.css';
import { ACCESS_CHANGED_EVENT } from '../hooks/useAccessProjection';
import { useCapabilities } from '../hooks/useCapabilities';
const ROLE_LABEL_KEYS = {
  manager: 'businessHub.roleManager',
  representative: 'businessHub.roleRepresentative',
  employee: 'businessHub.roleEmployee',
  support_agent: 'businessHub.roleSupportAgent',
};

const lazyDefault = (loader) => lazy(loader);
const lazyNamed = (loader, exportName) => lazy(() => loader().then((module) => ({ default: module[exportName] })));

const BusinessSkillsSelector = lazyDefault(() => import('../components/BusinessSkillsSelector'));
const AIKnowledgeTab = lazyDefault(() => import('../components/AIKnowledgeTab'));
import BusinessWorkspaceNavigation from '../components/businessHub/BusinessWorkspaceNavigation';
import BusinessSectorOperationsWorkspace, { isSectorOperationsRoom } from '../components/businessHub/operations/BusinessSectorOperationsWorkspace';
import { workspaceTabLabel } from '../utils/businessWorkspaceNavigation';
const BusinessCalendarView = lazyDefault(() => import('../components/calendar/BusinessCalendarView'));
// G5-10 (256): the assignment queue lives in the Hub calendar tab for
// members holding bookings.manage (not only on the helper calendar).
const BookingRequestsPanel = lazyDefault(() => import('../components/calendar/BookingRequestsPanel'));
const BusinessClientsTab = lazyDefault(() => import('../components/businessHub/BusinessClientsTab'));
const BusinessOperationsOverview = lazyDefault(() => import('../components/businessHub/BusinessOperationsOverview'));
const BusinessAnalyticsTab = lazyNamed(() => import('../components/businessHub/BusinessAnalyticsTab'), 'BusinessAnalyticsTab');
const BusinessMediaTab = lazyDefault(() => import('../components/businessHub/BusinessMediaTab'));
const MessagingWorkspace = lazyDefault(() => import('../components/messaging/MessagingWorkspace'));
const AppointmentCalendarView = lazyNamed(() => import('../components/businessHub/AppointmentCalendarView'), 'AppointmentCalendarView');
const BusinessServicesTab = lazyNamed(() => import('../components/businessHub/BusinessServicesTab'), 'BusinessServicesTab');
const PricingRulesManager = lazyNamed(() => import('../components/businessHub/PricingRulesManager'), 'PricingRulesManager');
const MemberPermissionsEditor = lazyDefault(() => import('../components/businessHub/MemberPermissionsEditor'));
const ProductManagement = lazyNamed(() => import('../components/businessHub/ProductManagement'), 'ProductManagement');
const ProductPricingManager = lazyNamed(() => import('../components/businessHub/ProductPricingManager'), 'ProductPricingManager');
const CustomerLoyaltyManager = lazyNamed(() => import('../components/businessHub/CustomerLoyaltyManager'), 'CustomerLoyaltyManager');
const BusinessIntegrations = lazyNamed(() => import('../components/businessHub/BusinessIntegrations'), 'BusinessIntegrations');
const ExpenseTracker = lazyNamed(() => import('../components/businessHub/ExpenseTracker'), 'ExpenseTracker');
const QuoteBuilder = lazyNamed(() => import('../components/businessHub/QuoteBuilder'), 'QuoteBuilder');
import BusinessTeamWorkspace from '../components/businessHub/operations/BusinessTeamWorkspace';
import { TeamInviteDialog, TeamRoleChangeDialog } from '../components/businessHub/operations/BusinessTeamDialogs';
import BusinessMaintenanceWorkspace from '../components/businessHub/operations/BusinessMaintenanceWorkspace';
const TeamReadiness = lazyDefault(() => import('../components/businessHub/TeamReadiness'));
const BusinessOwnerConsole = lazyDefault(() => import('../components/businessHub/g56/BusinessOwnerConsole'));
const TeamMemberWork = lazyDefault(() => import('../components/businessHub/g56/TeamMemberWork'));
const RecurringBillingManager = lazyNamed(() => import('../components/businessHub/RecurringBillingManager'), 'RecurringBillingManager');
const StaffScheduler = lazyNamed(() => import('../components/businessHub/StaffScheduler'), 'StaffScheduler');
const ReviewManager = lazyNamed(() => import('../components/businessHub/ReviewManager'), 'ReviewManager');
const MarketingTools = lazyNamed(() => import('../components/businessHub/MarketingTools'), 'MarketingTools');
const WaitlistManager = lazyNamed(() => import('../components/businessHub/WaitlistManager'), 'WaitlistManager');
const ServicePackagesManager = lazyNamed(() => import('../components/businessHub/ServicePackagesManager'), 'ServicePackagesManager');
const HealthAlertsDashboard = lazyNamed(() => import('../components/businessHub/HealthAlertsDashboard'), 'HealthAlertsDashboard');
const LeadPipeline = lazyNamed(() => import('../components/businessHub/LeadPipeline'), 'LeadPipeline');
const MessageTemplatesManager = lazyNamed(() => import('../components/businessHub/MessageTemplatesManager'), 'MessageTemplatesManager');
const BusinessWorkspaceIntro = lazyDefault(() => import('../components/BusinessWorkspaceIntro'));
const BusinessCreationWizard = lazyDefault(() => import('../components/businessHub/BusinessCreationWizard'));
const TemplateWorkflowSystemTab = lazyDefault(() => import('../components/businessHub/TemplateWorkflowSystemTab'));
const BusinessProfileEditor = lazyDefault(() => import('../components/businessHub/BusinessProfileEditor'));
import {
  completeBusinessOnboarding,
  getAnalytics,
  listInvoices, getInvoice, createInvoice, updateInvoice, deleteInvoice, sendInvoice,
  getTax, refreshTax, markTaxPaid,
  listGoals, createGoal, updateGoal, deleteGoal,
  // Business content (services, gallery, policies, faqs, hours)
  listBusinessServices, createBusinessService, updateBusinessService, deleteBusinessService,
  listBusinessGallery, addBusinessPhoto, updateBusinessPhoto, deleteBusinessPhoto,
  listBusinessPolicies, createBusinessPolicy, updateBusinessPolicy, deleteBusinessPolicy,
  listBusinessFAQs, createBusinessFAQ, updateBusinessFAQ, deleteBusinessFAQ,
  listBusinessHours, updateBusinessHours,
  listBusinessSkills,
} from '../api/businesses';
import {
  convertMaintenanceRequestToJob,
  updateMaintenanceRequest,
} from '../api/maintenanceRequests';
import { formatMoney } from '../lib/format';
import { getDefaultCurrency } from '../lib/countries';
import { isBusinessHubTabLaunched, LAUNCH_VISIBILITY } from '../utils/launchScope';
import { hasBusinessHubAccess } from '../utils/modeAccess';
import useAccessProjection from '../hooks/useAccessProjection';
import { investAccessFromProjection } from '../utils/invest';
import TabErrorBoundary from '../components/TabErrorBoundary';
const HiringPipelineBoard = lazyDefault(() => import('../components/careers/HiringPipelineBoard'));
import {
  tagOwnedBusiness,
  mergeBusinessList,
  isBusinessPubliclyListed,
  businessWorkspacePath,
} from '../utils/businessProfileForm';
import '../styles/BusinessHubPage.css';
import '../styles/BusinessHubOperational.css';
import '../styles/FoodExperience.css';
import '../styles/FoodOperatorExperience.css';
import './food/OxsteedCreditPage.css';

// ── formatters ────────────────────────────────────────────────────────────────
function fmt$(n, currency = 'USD') {
  return formatMoney(n, { currency });
}
// ── default forms ─────────────────────────────────────────────────────────────
const DEFAULT_INV_FORM   = {
  client_name: '', client_email: '', client_company: '',
  due_date: '', invoice_tax_rate: '', notes: '', status: 'draft',
  line_items: [{ description: '', quantity: 1, unit_price: '', type: 'item' }],
};
const DEFAULT_GOAL_FORM  = { title: '', goal_type: 'revenue', period: 'monthly', target_value: '', current_value: '' };

// ── main component ────────────────────────────────────────────────────────────
export default function BusinessHubPage({ merchantRoom = null } = {}) {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { businessId: workspaceBusinessId } = useParams();
  const [workspaceQuery]=useSearchParams();
  const projection = useAccessProjection(user);

  // WP-104: the hub opens from the access projection only. While the
  // projection is still loading (null) the denied state below renders;
  // the projection is on by default and cached, so this is a first-load
  // flash, not a steady state.
  if (merchantRoom && !hasBusinessHubAccess(projection)) {
    const loading = !projection || ['loading', 'refreshing'].includes(projection.status);
    if (loading) return <p role="status">{t('businessHub.loadingBusinesses')}</p>;
    if (projection.status === 'temporary_failure') {
      return <div className="ros-hub-room"><div className="bh-page"><div role="alert" className="bh-empty">
        <p>{t('businessHub.toastLoadBizFail')}</p>
        <button type="button" className="bh-btn" onClick={() => window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT))} data-track="ui.83b215c0c9.126">
          {t('businessHub.tryAgain')}
        </button>
      </div></div></div>;
    }
    return <p role="alert">{t('businessHub.workspaceUnavailableTitle')}</p>;
  }
  if (!hasBusinessHubAccess(projection)) {
    if(!projection||['loading','refreshing'].includes(projection.status))return <PageShell hideNav hideFooter><div className="bh-page"><p className="bh-loading" role="status">{t('businessHub.loadingBusinesses')}</p></div></PageShell>;
    if(projection.status==='temporary_failure')return <PageShell hideNav hideFooter><div className="bh-page"><div role="alert" className="bh-empty"><p>{t('businessHub.toastLoadBizFail')}</p><button className="bh-btn" onClick={()=>window.dispatchEvent(new Event(ACCESS_CHANGED_EVENT))} data-track="ui.83b215c0c9.124">{t('businessHub.tryAgain')}</button></div></div></PageShell>;
    return (
      <PageShell hideNav hideFooter>
        <PageMeta title={t('businessHub.metaTitle')} description={t('businessHub.metaDesc')} />
        <div className="bh-page">
          <div className="bh-empty" style={{ marginTop: '3rem' }}>
            <p style={{ fontWeight: 700 }}>{t('businessHub.helpersOnly')}</p>
            <p>{t('businessHub.helpersOnlyDesc')}</p>
          </div>
        </div>
      </PageShell>
    );
  }

  if (merchantRoom) {
    return <BusinessHubInner key={JSON.stringify([user.id, currentAuthEpoch(), merchantRoom.businessId, merchantRoom.tab])}
      merchantRoom={merchantRoom} />;
  }
  return <BusinessHubInner key={JSON.stringify([user.id,currentAuthEpoch(),workspaceBusinessId||workspaceQuery.get('biz')||''])} />;
}

function MerchantRoomFrame({ children }) {
  return <div className="ros-hub-room">{children}</div>;
}

function BusinessHubInner({ merchantRoom = null } = {}) {
  const { t } = useTranslation();
  // Item 13: the AI knowledge tab exists only while AI is verified available.
  const { isAvailable: capabilityAvailable } = useCapabilities();
  const aiAvailable = capabilityAvailable('aiSupport');
  const { t: accessT } = useTranslation('common');
  const { user } = useAuth();
  // OxSteed Invest (Track 4): "Raise capital" entry for the entity
  // workspace. Projection-only: the link appears only when the invest
  // master flag is on; the raise pages recheck the projection too.
  const innerProjection = useAccessProjection(user);
  const investAccess = investAccessFromProjection(innerProjection);
  const currency = user?.preferred_currency
    || (user?.country ? getDefaultCurrency(user.country) : null)
    || 'USD';
  const [searchParams, setSearchParams] = useSearchParams();
  // URL params take precedence over localStorage when the page is opened at
  // /business/:businessId/workspace or /business/:businessId/workspace/:tab
  const routeParams = useParams();
  const location = useLocation();
  const routeBusinessId = merchantRoom ? String(merchantRoom.businessId)
    : routeParams.businessId ? String(routeParams.businessId) : null;
  const epoch=currentAuthEpoch();
  const routeTab = merchantRoom?.tab || (routeParams.tab ? String(routeParams.tab) : null);
  const navigate = useNavigate();
  const [calendarFocus, setCalendarFocus] = useState('all');
  const [headerActionsOpen, setHeaderActionsOpen] = useState(false);
  const headerActionsToggle = useRef(null);
  const [requestedTab, setRequestedTab] = useState(() => routeTab || searchParams.get('tab') || 'overview');
  const {
    businesses, setBusinesses, bizId, setBizId, currentBiz, workspaceMissing,
    loadingBiz, ownedListError, managedListError, storageKey, loadBusinesses,
  } = useBusinessWorkspaceSelection({
    userId: user.id, epoch, routeBusinessId, searchParams,
    createdBusiness: merchantRoom ? null : location.state?.createdBusiness, reloadKey: t,
    onEmpty: clearEmptyWorkspace,
  });
  function clearEmptyWorkspace() {
    setAnalytics(null); setAnalyticsError(false); setInvoiceOffset(0); setTaxData(null);
    setGoals([]); clearEmptyRoster();
  }
  const currentRole = currentBiz?._role || null;
  const hasPermission = code => currentRole === 'owner' || currentBiz?.permissions?.includes(code) === true;
  const canEditBizProfile = ['owner', 'manager'].includes(currentRole) && hasPermission('business.edit_profile');
  // D-2171 (BO-A4): customers.edit_notes holders (representative/support by
  // default) reach the clients tab scoped to what they can see; status,
  // customer linking and archive stay owner/manager in the tab itself.
  const canAccessClients = hasPermission('customers.view_all') || hasPermission('customers.view_assigned');
  const canAccessProducts = hasPermission('products.view');
  const canManageProducts = ['owner','manager'].includes(currentRole) && hasPermission('products.manage') && !loadingBiz;
  const canAccessTeam = ['owner','manager'].includes(currentRole) && hasPermission('team.view');
  const canAccessStaff = hasPermission('calendar.view_self') || hasPermission('calendar.view_all');
  // Dec 1 audit batch (A12, D-1128): the hiring tab follows hiring access
  // (owner, or the careers.manage_hiring permission), not the
  // business-profile edit permission. A hiring manager without
  // edit_profile still hires; an editor without hiring rights does not.
  const canHire = hasPermission('careers.manage_hiring');
  const canAccessMessages = hasPermission('business.view') && (hasPermission('messages.view_all') || hasPermission('messages.view_assigned'));
  const canAccessCalendar = hasPermission('business.view') && (hasPermission('calendar.view_all') || hasPermission('calendar.view_self'));
  // G-8: the server finance gate is code-based now (invoices.view /
  // payments.view / payouts.view), so the tabs follow the same codes.
  // A representative with a finance-read override sees the tabs; a
  // manager with every read code denied does not. Owners hold all codes.
  const financeAccess = businessHubFinanceAccess(currentRole, currentBiz?.permissions, Boolean(currentBiz && currentBiz.is_active !== false));
  const canViewFinanceHub = financeAccess.invoiceRead;
  const canWriteInvoice = financeAccess.invoiceWrite && !loadingBiz;
  const liveQuoteAccess = Boolean(currentBiz && currentBiz.is_active !== false && !loadingBiz);
  const canSendQuote = liveQuoteAccess && hasPermission('quotes.send');
  const canWriteQuote = liveQuoteAccess && hasPermission('invoices.create');
  const canReadQuotes = liveQuoteAccess && (financeAccess.invoiceRead || canSendQuote || canWriteQuote);
  const workspaceScopeKey = JSON.stringify([user?.id, epoch, bizId, currentRole, [...(Array.isArray(currentBiz?.permissions) ? currentBiz.permissions : [])].sort(), currentBiz?.is_active !== false]);
  const isRestaurantBusiness = currentBiz?.business_kind === 'restaurant'
    || (!currentBiz?.business_kind && currentBiz?.business_mode === 'food');

  const financeTabIds = ['analytics', 'invoices', 'tax', 'goals'];
  const contentTabIds = ['services', 'gallery', 'policies', 'faqs', 'skills', ...(aiAvailable ? ['ai'] : [])];
  const tabAliases = {
    hours: 'calendar',
    appointments: 'calendar',
    waitlist: 'calendar',
    'booking-services': 'services',
    // Dec 2 audit batch (B1, S9): 'properties' was the old name for the
    // property-manager maintenance tab; notification links used
    // ?tab=properties for years. The tab is 'maintenance' now, so alias
    // the old name (old emailed links and bookmarks keep resolving).
    properties: 'maintenance',
  };
  // Maintenance is only part of the default tab set when this business has
  // selected the Property Manager template. For every other template the tab
  // would be confusing dead UI - it lives there only because of that template.
  const activeTemplate = currentBiz?.active_template || 'default';
  const isPropertyManagerTpl = activeTemplate === 'property_manager';
  const isTradesOpsTemplate = ['trades_pro', 'electrician', 'auto_mechanic'].includes(activeTemplate);
  const isBeautyOpsTemplate = ['beauty_style', 'barbershop', 'hair_stylist', 'spa_skincare'].includes(activeTemplate);
  const isCreativeOpsTemplate = ['photographer', 'creative_studio', 'graphic_design'].includes(activeTemplate);
  const isProfessionalOpsTemplate = ['accountant', 'consulting_coaching', 'legal_admin'].includes(activeTemplate);
  const isContinuityOpsTemplate = ['fitness_pro', 'wellness_therapy', 'nutrition_diet', 'mental_health', 'massage_therapist', 'care_trust', 'pet_services', 'tutoring_education', 'child_development', 'dog_walker', 'math_tutor'].includes(activeTemplate);
  // Put daily operations before configuration and detailed reporting.
  const serviceBusinessTabs = [
    'overview',
    'my-work',
    'owner-console',
    'calendar',
    'messages',
    'clients',
    'invoices',
    'credit',
    'workflow',
    'profile',
    'media',
    ...contentTabIds,
    'products',
    ...(isPropertyManagerTpl ? ['property-ops'] : []),
    ...(isTradesOpsTemplate ? ['trades-ops'] : []),
    ...(isBeautyOpsTemplate ? ['beauty-ops'] : []),
    ...(isCreativeOpsTemplate ? ['creative-ops'] : []),
    ...(isProfessionalOpsTemplate ? ['professional-ops'] : []),
    ...(isContinuityOpsTemplate ? ['continuity-ops'] : []),
    ...(isPropertyManagerTpl ? ['maintenance'] : []),
    'analytics', 'tax', 'goals',
    'service-pricing',
    'product-pricing',
    'loyalty',
    'team',
    'hiring',
    'integrations',
    'expenses',
    'quotes',
    'recurring',
    'staff',
    'reviews-mgmt',
    'marketing',
    'packages',
    'health',
    'leads',
    'msg-templates',
  ];
  // Restaurants have a purpose-built operational workspace for orders, menu,
  // credit, store settings, and displays. Business Hub retains only the shared
  // business capabilities so restaurant owners do not have to decipher service
  // concepts such as appointments, service packages, or client invoicing.
  // S-04: restaurants get the Staff tab (schedules, time clock, time off)
  // without launching it for every service business.
  const candidateTabs = isRestaurantBusiness
    ? ['messages', 'my-work', 'team', 'staff', 'hiring']
    : serviceBusinessTabs;
  const visibleTabs = candidateTabs
    .filter((tb) => isBusinessHubTabLaunched(tb) || (isRestaurantBusiness && tb === 'staff'))
    .filter((tb) => {
      if (tb === 'workflow' && !canEditBizProfile) return false;
      if (['profile', 'media'].includes(tb) && !canEditBizProfile) return false;
      if (tb === 'clients' && !canAccessClients) return false;
      if (contentTabIds.includes(tb) && !canEditBizProfile) return false;
      if (['booking-services','appointments','service-pricing','product-pricing'].includes(tb) && !canEditBizProfile) return false;
      if (tb === 'products' && !canAccessProducts) return false;
      if (tb === 'team' && !canAccessTeam) return false;
      if (tb === 'staff' && !canAccessStaff) return false;
      if (tb === 'my-work' && !hasPermission('business.view')) return false;
      if (tb === 'messages' && !canAccessMessages) return false;
      if (tb === 'calendar' && !canAccessCalendar) return false;
      if (tb === 'analytics' && !hasPermission('analytics.view_financial')) return false;
      if (tb === 'invoices' && !financeAccess.invoiceRead) return false;
      // G-22: funding member Credit is owner/manager only.
      if (tb === 'credit' && !financeAccess.creditRevenueRead && !financeAccess.creditFundingRead) return false;
      if (financeTabIds.includes(tb) && !canViewFinanceHub) return false;
      if (tb === 'loyalty' && !canEditBizProfile) return false;
      if (tb === 'hiring' && !canHire) return false;
      if (tb === 'integrations' && currentRole !== 'owner') return false;
      // Groups 5-6: owner console is owner/manager; the server re-checks every call.
      if (tb === 'owner-console' && !['owner', 'manager'].includes(currentRole)) return false;
      if (tb === 'quotes' && !canReadQuotes) return false;
      if (['property-ops','trades-ops','beauty-ops','creative-ops','professional-ops','continuity-ops','expenses','recurring','reviews-mgmt','marketing','waitlist','packages','health','leads','msg-templates'].includes(tb) && !canEditBizProfile) return false;
      return true;
    });

  // G5-35/G5-38 (255): tabs the member cannot open. Launch-hidden tabs
  // are not denials, so only tabs that pass the launch filter but fail
  // the permission filter count as denied sections.
  const launchedTabs = candidateTabs
    .filter((tb) => isBusinessHubTabLaunched(tb) || (isRestaurantBusiness && tb === 'staff'));
  const deniedTabs = launchedTabs.filter((tb) => !visibleTabs.includes(tb));
  // Least-privilege code to ask for per denied section; tabs without a
  // mapping link to the request form with no code prefilled.
  const deniedTabRequestCode = {
    calendar: 'calendar.view_self',
    messages: 'messages.view_assigned',
    invoices: 'invoices.view',
    analytics: 'analytics.view_financial',
  };

  const aliasedTab = tabAliases[requestedTab] ?? requestedTab;
  const tab = !currentBiz || loadingBiz
    ? requestedTab
    : (visibleTabs.includes(aliasedTab) ? aliasedTab : visibleTabs[0] ?? 'team');
  // D-2484: an unknown or impermissible tab is not a silent fallback.
  // The derived tab above keeps child panels on a permitted section
  // without setState during render, and the notice below names the
  // section that could not open. Denied sections keep their existing
  // request-access surface; this covers names that do not exist here.
  const explicitTab = Boolean(routeTab || searchParams.has('tab'));
  const deniedRequestedTab = currentBiz && !loadingBiz && explicitTab && deniedTabs.includes(aliasedTab) ? aliasedTab : null;
  const invalidRequestedTab = Boolean(
    explicitTab && currentBiz && !loadingBiz
    && !visibleTabs.includes(aliasedTab)
    && !deniedTabs.includes(aliasedTab)
  ) ? requestedTab : null;

  // User navigation pushes history; route synchronization only normalizes
  // actual aliases. Never carry a conversation/invoice/query to another room.
  function setTab(nextTab, options = {}) {
    if (!visibleTabs.includes(nextTab)) return;
    if (merchantRoom) return merchantRoom.onSelect(nextTab);
    setRequestedTab(nextTab);
    if (bizId && !loadingBiz) {
      const search = options.search || '';
      navigate({ pathname: businessWorkspacePath(bizId, nextTab), search }, { state: location.state });
    }
  }

  const requestRoomAccess = tb => {
    if (!bizId || !visibleTabs.includes('my-work')) return;
    setTab('my-work', { search: deniedTabRequestCode[tb] ? `?code=${encodeURIComponent(deniedTabRequestCode[tb])}` : '' });
  };

  // modal state
  const [modal, setModal]     = useState(null); // 'add-biz' | 'add-inv' | 'edit-inv' | 'pay-inv' | 'add-goal' | 'edit-goal' | 'pay-tax'
  const [selected, setSelected] = useState(null);
  const [form, setForm]       = useState({});
  const [saving, setSaving]   = useState(false);
  const [formErr, setFormErr] = useState('');
  const requestedCreateKind = !merchantRoom && ['restaurant', 'service'].includes(searchParams.get('create'))
    ? searchParams.get('create')
    : '';

  useEffect(() => {
    if (requestedCreateKind) setModal('add-biz');
  }, [requestedCreateKind]);

  // tab data
  const [analytics, setAnalytics]   = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  /** True only after GET /analytics fails - avoids flashing error while bizId is set but fetch has not started yet */
  const [analyticsError, setAnalyticsError] = useState(false);
  const [invoiceOffset, setInvoiceOffset] = useState(0);
  const [invoiceStatus, setInvoiceStatus] = useState('');
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const invoiceCreateAttempt = useRef(null);
  const invoiceFilter = ({status,search}) => { setInvoiceStatus(status||''); setInvoiceSearch(search||''); setInvoiceOffset(0); };
  const readInvoices = useCallback(async () => {
    const data = await listInvoices(bizId, { offset: invoiceOffset, status: invoiceStatus || undefined, search: invoiceSearch || undefined });
    if (!validFinancialRows(data?.invoices) || !data?.summary || typeof data.summary !== 'object' || !['draft','sent','paid','overdue'].every(key => { const value = data.summary[key]; return (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 0; })) throw new Error('Invalid invoice response');
    return data;
  }, [bizId, invoiceOffset, invoiceStatus, invoiceSearch]);
  const invoiceResource = useWorkspaceResource({
    scopeKey: JSON.stringify([workspaceScopeKey, invoiceOffset, invoiceStatus, invoiceSearch]),
    enabled: Boolean(bizId && tab === 'invoices' && !loadingBiz && financeAccess.invoiceRead && !searchParams.get('invoiceId')),
    read: readInvoices,
  });
  const loadInvoices = invoiceResource.reload;
  const invoiceEditRequest = useRef(0);
  const invoiceFormSubmitting = useRef(false);
  const invoiceMutation = useRef(null);
  const [pendingInvoiceAction, setPendingInvoiceAction] = useState(null);
  const invoiceEditBaseline = useRef(null);
  const invoiceEditScope = useRef(null);
  const mountedInvoiceScope = useRef({ workspaceScopeKey, allowed: financeAccess.invoiceWrite, tab });
  mountedInvoiceScope.current = { workspaceScopeKey, allowed: financeAccess.invoiceWrite, tab };
  useEffect(() => () => { invoiceEditRequest.current += 1; }, []);
  useEffect(() => {
    if (['add-inv','edit-inv','edit-inv-loading','edit-inv-error','pay-inv'].includes(modal) && !loadingBiz && (!financeAccess.invoiceWrite || tab !== 'invoices' || invoiceEditScope.current !== workspaceScopeKey)) {
      invoiceEditRequest.current += 1;
      setModal(null); setSelected(null); setFormErr('');
    }
  }, [workspaceScopeKey, tab, loadingBiz, financeAccess.invoiceWrite, modal]);
  const [taxData, setTaxData]       = useState(null);
  const [taxLoading, setTaxLoading] = useState(false);
  const [goals, setGoals]           = useState([]);
  const [goalsLoading, setGoalsLoading] = useState(false);

  const {
    teamReady, rosterScope, scopedMembers, membersLoading, membersRead, teamReadScope,
    jobRoles, roleChange, setRoleChange, permissionsMember, setPermissionsMember,
    invitations, managedBiz, offboardingRecords, lastOffboarding,
    vortexTokens, tokenForm, setTokenForm, generatingToken,
    accessCodes, accessCodeForm, setAccessCodeForm, generatingAccessCode,
    showOnceCode, setShowOnceCode, teamSectionErrors,
    loadTeam, clearEmptyRoster, beginBusinessSwitch,
    handleInviteMember, handleRevokeMember, handleResendInvite, handleExpireInvite,
    handleRehire, handleApproveRehire, handleApproveMember, handleDenyMember,
    handleChangeMemberRole, confirmChangeMemberRole, handleAcceptInvitation, handleDeclineInvitation,
    handleGenerateToken, handleRevokeToken, handleCreateAccessCode, handleRevokeAccessCode, handleRotateAccessCode,
  } = useBusinessTeamController({ bizId, workspaceScopeKey, t, form, setSaving, setFormErr, closeModal });
  const inviteDialogScope = useRef(null);
  useEffect(() => {
    if (modal === 'invite-member' && !loadingBiz && (inviteDialogScope.current !== workspaceScopeKey || tab !== 'team')) {
      setModal(null); setFormErr('');
    }
  }, [modal, loadingBiz, workspaceScopeKey, tab]);


  const {
    profileForm, setProfileForm, profileLoading, profileSaving, profileErr, profileScopeCurrent,
    snapshotVersion, logoPreview, coverPreview, committedPhotos,
    handleLogoFile, handleCoverFile, loadProfile, handleSaveProfile,
  } = useBusinessProfileWorkspace({ bizId, workspaceScopeKey, allowed: canEditBizProfile, t });

  // content tabs (services, gallery, policies, faqs, hours, skills)
  const readServices = useCallback(async () => {
    const data = await listBusinessServices(bizId, { strict: true });
    if (!validFinancialRows(data)) throw new Error('Invalid service catalog');
    return data;
  }, [bizId]);
  const servicesResource = useWorkspaceResource({
    scopeKey: JSON.stringify([workspaceScopeKey, 'services']),
    enabled: Boolean(bizId && !loadingBiz && tab === 'workflow'),
    read: readServices,
  });
  const services = servicesResource.data || [];
  const loadServices = servicesResource.reload;
  const [gallery, setGallery]               = useState([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [policies, setPolicies]             = useState([]);
  const [policiesLoading, setPoliciesLoading] = useState(false);
  const [faqs, setFAQs]                     = useState([]);
  const [faqsLoading, setFAQsLoading]       = useState(false);
  const readHours = useCallback(async () => {
    const rows = await listBusinessHours(bizId, { strict: true });
    if (!validFinancialRows(rows) || rows.some(row => !Number.isInteger(row.day_of_week) || row.day_of_week < 0 || row.day_of_week > 6 || typeof row.is_closed !== 'boolean')) throw new Error('Invalid business hours');
    return rows;
  }, [bizId]);
  const hoursResource = useWorkspaceResource({
    scopeKey: JSON.stringify([workspaceScopeKey, 'hours']),
    enabled: Boolean(bizId && !loadingBiz && (tab === 'calendar' || tab === 'workflow')),
    read: readHours,
  });
  const hours = hoursResource.data || [];
  const loadHours = hoursResource.reload;
  const [skills, setSkills]                 = useState([]);
  const [skillsLoading, setSkillsLoading]   = useState(false);
  useEffect(() => {
    // D-1288 (#888-4): on the legacy /business-hub route the ?tab= param
    // is a deep link, not a one-time default: follow it when it changes
    // while mounted (back/forward, or a link opened in the same tab).
    // The workspace route keeps its tab in the path and is handled by the
    // route effect below. The settle logic validates the request against
    // visible tabs, so an unknown or impermissible tab falls back.
    if (routeBusinessId) return;
    const urlTab = searchParams.get('tab');
    if (!urlTab || urlTab === requestedTab) return;
    setRequestedTab(urlTab);
  }, [searchParams, requestedTab, routeBusinessId]);

  // When on the per-business workspace URL, keep state and URL in sync.
  useEffect(() => {
    if (!routeBusinessId) return;
    if (loadingBiz) return;
    const known = businesses.some((b) => String(b.id) === routeBusinessId);
    // D-2484: the routed business is gone from the member's list
    // (removed while the tab was open, a stale link, or a mistyped id).
    // Stay on the route and show the workspace-unavailable panel with
    // recovery links instead of silently redirecting home, which hid
    // whether the link was wrong or access was removed.
    if (!known) return;
    if (String(bizId) !== routeBusinessId) setBizId(routeBusinessId);
    if ((routeTab || 'overview') !== requestedTab) setRequestedTab(routeTab || 'overview');
  }, [routeBusinessId, routeTab, loadingBiz, businesses, navigate]); // intentionally ignore bizId/tab to avoid feedback loop

  // When the user switches tab via in-page controls AND we're already on this
  // business's workspace URL, push the new path so refresh/back/share works.
  // Do not rewrite the path while bizId is ahead of the URL (create/switch) —
  // that race used to clobber /workspace/profile down to /workspace.
  useEffect(() => {
    if (merchantRoom) return;
    if (!routeBusinessId || invalidRequestedTab || deniedRequestedTab || requestedTab !== (routeTab || 'overview')) return;
    if (!bizId) return;
    if (String(bizId) !== String(routeBusinessId)) return;
    const desiredPath = businessWorkspacePath(bizId, tab);
    if (window.location.pathname !== desiredPath) {
      navigate({ pathname: desiredPath, search: location.search }, { replace: true, state: location.state });
    }
  }, [bizId, tab, routeBusinessId, routeTab, requestedTab, navigate, location.state, location.search, invalidRequestedTab, deniedRequestedTab]);

  // Legacy /business-hub alias → canonical /business/:id/workspace once we
  // have a resolved bizId (from list, LS seed, or create). Keep hub URL while
  // ?create= is open so the wizard still mounts on the alias route.
  useEffect(() => {
    if (routeBusinessId || invalidRequestedTab || deniedRequestedTab) return;
    if (loadingBiz) return;
    if (!bizId) return;
    if (searchParams.get('create')) return;
    const desiredPath = businessWorkspacePath(bizId, tab);
    if (window.location.pathname !== desiredPath) {
      const query = new URLSearchParams(searchParams);
      query.delete('biz'); query.delete('tab');
      navigate({ pathname: desiredPath, search: query.toString() ? '?' + query.toString() : '' }, { replace: true, state: location.state });
    }
  }, [routeBusinessId, loadingBiz, bizId, tab, searchParams, navigate, location.state, invalidRequestedTab, deniedRequestedTab]);

  useEffect(()=>{
    if(tab!=='calendar'||searchParams.get('focus')!=='booking-requests')return undefined;
    const focus=()=>{const el=document.getElementById('business-booking-requests');if(!el)return false;el.focus({preventScroll:true});el.scrollIntoView({block:'start'});return true;};
    if(focus())return undefined;
    const observer=new MutationObserver(()=>{if(focus())observer.disconnect()});
    observer.observe(document.body,{childList:true,subtree:true});
    return ()=>observer.disconnect();
  },[tab,workspaceScopeKey,searchParams]);

  // ── load tab data when bizId or tab changes ──────────────────────────────
  const loadAnalytics = useCallback(async () => {
    if (!bizId) return;
    setAnalyticsLoading(true);
    setAnalyticsError(false);
    try {
      setAnalytics(await getAnalytics(bizId));
    } catch {
      setAnalytics(null);
      setAnalyticsError(true);
    } finally {
      setAnalyticsLoading(false);
    }
  }, [bizId]);


  const loadTax = useCallback(async () => {
    if (!bizId) return;
    setTaxLoading(true);
    try { setTaxData(await getTax(bizId)); }
    catch { toast.error(t('businessHub.toastLoadTaxFail')); }
    finally { setTaxLoading(false); }
  }, [bizId, t]);

  const loadGoals = useCallback(async () => {
    if (!bizId) return;
    setGoalsLoading(true);
    try { setGoals(await listGoals(bizId)); }
    catch { toast.error(t('businessHub.toastLoadGoalsFail')); }
    finally { setGoalsLoading(false); }
  }, [bizId, t]);

  // Content tab loading functions

  const loadGallery = useCallback(async () => {
    if (!bizId) return;
    setGalleryLoading(true);
    try { setGallery(await listBusinessGallery(bizId)); }
    catch { toast.error(t('businessHub.errorLoadGallery')); }
    finally { setGalleryLoading(false); }
  }, [bizId, t]);

  const loadPolicies = useCallback(async () => {
    if (!bizId) return;
    setPoliciesLoading(true);
    try { setPolicies(await listBusinessPolicies(bizId)); }
    catch { toast.error(t('businessHub.errorLoadPolicies')); }
    finally { setPoliciesLoading(false); }
  }, [bizId, t]);

  const loadFAQs = useCallback(async () => {
    if (!bizId) return;
    setFAQsLoading(true);
    try { setFAQs(await listBusinessFAQs(bizId)); }
    catch { toast.error(t('businessHub.errorLoadFAQs')); }
    finally { setFAQsLoading(false); }
  }, [bizId, t]);

  const loadSkills = useCallback(async () => {
    if (!bizId) return;
    setSkillsLoading(true);
    try { setSkills(await listBusinessSkills(bizId)); }
    catch { toast.error(t('businessHub.errorLoadSkills')); }
    finally { setSkillsLoading(false); }
  }, [bizId, t]);

  useEffect(() => {
    if (loadingBiz) return;
    if (!bizId) return;
    if (!businesses.some((b) => String(b.id) === String(bizId))) return;
    if (tab === 'profile') loadProfile();
    else if (tab === 'workflow') {
      loadAnalytics();
      loadGallery();
      loadFAQs();
      loadTeam();
    }
    else if (tab === 'gallery') loadGallery();
    else if (tab === 'policies') loadPolicies();
    else if (tab === 'faqs') loadFAQs();
    else if (tab === 'skills') loadSkills();
    else if (tab === 'ai') { /* AI tab loads its own data */ }
    // Invoice room has its own scoped lifecycle.
    else if (tab === 'tax') loadTax();
    else if (tab === 'goals') {
      loadGoals();
      loadAnalytics();
    }
    else if (tab === 'team' && canAccessTeam) loadTeam();
    // Slice C item 16 (BO-14): the Credit tab needs the same team roster
    // the Team tab loads — without this, opening /workspace/credit by
    // direct link passes members=[] to the funding panel and history rows
    // show raw recipient UUIDs. The revenue section above loads its own
    // data; members are the only shared dependency.
    else if (tab === 'credit' && canAccessTeam) loadTeam();
  }, [loadingBiz, businesses, bizId, tab, loadProfile, loadGallery, loadPolicies, loadFAQs, loadSkills, loadAnalytics, loadTax, loadGoals, loadTeam, canAccessTeam]);

  // ── switcher ──────────────────────────────────────────────────────────────
  function handleSwitchBiz(id) {
    const target = businesses.find(row=>String(row.id)===String(id));
    if (!target) return;
    const role = target._role || target.role;
    const has = code => role === 'owner' || target.permissions?.includes(code) === true;
    const restaurant = target.business_kind === 'restaurant' || (!target.business_kind && target.business_mode === 'food');
    const shared = [
      ...(has('business.view') && (has('messages.view_all') || has('messages.view_assigned')) ? ['messages'] : []),
      ...(has('business.view') ? ['my-work'] : []),
      ...(['owner','manager'].includes(role) && has('team.view') ? ['team'] : []),
      ...(has('calendar.view_all') || has('calendar.view_self') ? ['staff'] : []),
      ...(has('careers.manage_hiring') ? ['hiring'] : []),
    ];
    const commonServiceRooms=new Set(['overview','calendar','clients','messages','products','invoices','team','hiring','integrations','my-work','owner-console','credit','profile','media','services','analytics','quotes']);
    const destination = restaurant ? (shared.includes(tab) ? tab : shared[0] || 'my-work') : role==='owner'&&commonServiceRooms.has(tab)?tab:'overview';
    localStorage.setItem(storageKey, id);
    setAnalyticsLoading(true);
    setAnalytics(null); setAnalyticsError(false); setInvoiceOffset(0); setInvoiceStatus(''); setInvoiceSearch(''); setTaxData(null); setGoals([]);
    beginBusinessSwitch();
    navigate(businessWorkspacePath(id, destination), { state: location.state });
  }

  // ── modal helpers ─────────────────────────────────────────────────────────
  function closeModal() {
    invoiceEditRequest.current += 1;
    setModal(null);
    setSelected(null);
    setFormErr('');
    if (searchParams.has('create')) {
      const next = new URLSearchParams(searchParams);
      next.delete('create');
      setSearchParams(next, { replace: true });
    }
  }
  function fc(e) {
    const { name, value } = e.target;
    setForm(f => ({ ...f, [name]: value }));
  }

  // ── add business ──────────────────────────────────────────────────────────
  async function handleBusinessCreated(result) {
    const business = tagOwnedBusiness(result?.business);
    if (!business?.id) return;
    const nextTab = business.business_kind === 'restaurant' ? 'overview' : 'profile';
    const nextPath = business.business_kind === 'restaurant'
      ? `/restaurants/merchant?business=${encodeURIComponent(business.id)}&setup=1`
      : businessWorkspacePath(business.id, nextTab);
    localStorage.setItem(storageKey, String(business.id));
    setRequestedTab(nextTab);
    setBusinesses((prev) => mergeBusinessList(prev, [business]));
    setBizId(String(business.id));
    closeModal();
    toast.success(t('businessHub.toastBizAdded'));
    navigate(nextPath, { state: { createdBusiness: business }, replace: true });
    loadBusinesses();
  }

  // ── invoice CRUD ──────────────────────────────────────────────────────────
  function openInvoiceForm(kind, row, fields) {
    if (!canWriteInvoice || tab !== 'invoices') return;
    if (kind==='add-inv' && invoiceCreateAttempt.current?.scope===workspaceScopeKey && invoiceCreateAttempt.current.uncertain) {
      fields=invoiceCreateAttempt.current.form;
    }
    invoiceEditScope.current = workspaceScopeKey;
    invoiceEditBaseline.current = fields;
    setSelected(row || null); setForm(fields); setFormErr(''); setModal(kind);
  }
  async function openInvoiceEdit(row) {
    if (!canWriteInvoice || !invoiceActions(row, true).edit) return;
    const request = ++invoiceEditRequest.current;
    const key = workspaceScopeKey;
    invoiceEditScope.current = key;
    setFormErr(''); setSelected(null); setModal('edit-inv-loading');
    const current = () => request === invoiceEditRequest.current && mountedInvoiceScope.current.workspaceScopeKey === key && mountedInvoiceScope.current.allowed && mountedInvoiceScope.current.tab === 'invoices';
    try {
      const inv = await getInvoice(bizId, row.id);
      if (!current()) return;
      if (!inv || String(inv.id) !== String(row.id) || String(inv.business_id) !== String(bizId) || !invoiceActions(inv, true).edit || (inv.status === 'draft' && !validFinancialRows(inv.line_items))) throw new Error('Invalid scoped invoice detail');
      openInvoiceForm('edit-inv', inv, {
        client_name: inv.client_name || '', client_email: inv.client_email || '', client_company: inv.client_company || '',
        due_date: inv.due_date ? String(inv.due_date).split('T')[0] : '',
        invoice_tax_rate: inv.invoice_tax_rate ?? '', notes: inv.notes || '', status: inv.status,
        line_items: inv.line_items || [],
      });
    } catch {
      if (current()) { setSelected(row); setFormErr(t('businessHub.toastLoadInvoicesFail')); setModal('edit-inv-error'); }
    }
  }
  const invoiceFormDirty = Boolean(invoiceEditBaseline.current && JSON.stringify(form) !== JSON.stringify(invoiceEditBaseline.current));

  async function handleSaveInvoice() {
    if (!canWriteInvoice || saving || invoiceFormSubmitting.current || invoiceEditScope.current !== workspaceScopeKey) return;
    if (!form.client_name?.trim()) { setFormErr(t('businessHub.errClientNameRequired')); return; }
    if (!form.due_date) { setFormErr(t('businessHub.errDueDateRequired')); return; }
    const key = workspaceScopeKey;
    const current = () => mountedInvoiceScope.current.workspaceScopeKey===key && mountedInvoiceScope.current.allowed && mountedInvoiceScope.current.tab==='invoices' && invoiceEditScope.current===key;
    const isNew = modal==='add-inv';
    const draft = isNew || selected?.status === 'draft';
    const baseline = invoiceEditBaseline.current;
    const moneyChanged = isNew || (draft && (
      JSON.stringify(form.line_items) !== JSON.stringify(baseline?.line_items) ||
      String(form.invoice_tax_rate ?? '') !== String(baseline?.invoice_tax_rate ?? '')
    ));
    let exact;
    if (moneyChanged) {
      try { exact=buildInvoiceDraftAmounts(form.line_items,form.invoice_tax_rate,isNew?currentBiz?.currency_code:selected?.currency_code); }
      catch { setFormErr(t('businessHub.invoiceTermsInvalid')); return; }
    }
    const payload = {client_name:form.client_name,client_email:form.client_email,client_company:form.client_company,due_date:form.due_date,notes:form.notes};
    if(isNew){payload.status='draft';payload.expected_currency_code=currentBiz?.currency_code;}
    else {
      if(!selected?.payment_review_version){setFormErr(t('businessHub.toastLoadInvoicesFail'));return;}
      payload.expected_edit_version=selected.payment_review_version;
      payload.expected_updated_at=selected.updated_at;
    }
    if(exact){payload.invoice_tax_rate=exact.invoice_tax_rate;payload.line_items=exact.line_items;}
    let attempt=null;
    if(isNew){
      const fingerprint=JSON.stringify([key,payload]);
      const previous=invoiceCreateAttempt.current;
      if(previous?.scope===key&&previous.uncertain&&previous.fingerprint!==fingerprint){
        setFormErr(t('businessHub.invoiceRetryOriginal'));return;
      }
      attempt=previous?.fingerprint===fingerprint?previous:{scope:key,fingerprint,id:createMessageRequestId(),form:{...form,line_items:form.line_items.map(row=>({...row}))},uncertain:false};
      invoiceCreateAttempt.current=attempt;
    }
    invoiceFormSubmitting.current=true;setSaving(true);
    try{
      if(isNew){
        attempt.uncertain=true;
        const saved=await createInvoice(bizId,payload,attempt.id);
        if(!saved?.id)throw Error('Unconfirmed invoice');
        if(invoiceCreateAttempt.current===attempt)invoiceCreateAttempt.current=null;
        if(!current())return;
        toast.success(t('businessHub.toastInvoiceCreated'));
      }else{
        await updateInvoice(bizId,selected.id,payload);
        if(!current())return;
        toast.success(t('businessHub.toastInvoiceUpdated'));
      }
      closeModal();await loadInvoices();
    }catch(e){
      if(attempt&&e?.response?.status>=400&&e.response.status<500&&e.response.status!==408&&e.response.status!==429&&invoiceCreateAttempt.current===attempt)attempt.uncertain=false;
      if(current())setFormErr(e?.response?.data?.error||t(attempt?.uncertain?'businessHub.invoiceRetryOriginal':'businessHub.toastInvoiceSaveFail'));
    }finally{invoiceFormSubmitting.current=false;setSaving(false);}
  }


  async function handleDeleteInvoice(inv) {
    if (!canWriteInvoice || invoiceMutation.current || !invoiceActions(inv, true).remove) return;
    if (!window.confirm(t('businessHub.confirmDeleteInvoice', { num: inv.invoice_number }))) return;
    invoiceMutation.current = inv.id; setPendingInvoiceAction(inv.id);
    try {
      await deleteInvoice(bizId, inv.id);
      toast.success(t('businessHub.toastInvoiceDeleted'));
      await loadInvoices();
    } catch (e) {
      toast.error(t(e?.response?.data?.code === 'invoice_retained'
        ? 'businessHub.toastInvoiceRetained'
        : 'businessHub.toastInvoiceDeleteFail'));
    } finally { invoiceMutation.current = null; setPendingInvoiceAction(null); }
  }

  async function handleVoidInvoice(inv) {
    if(!canWriteInvoice || invoiceMutation.current || !['draft','sent','overdue'].includes(inv.status) || Number(inv.amount_paid)!==0)return;
    const key=workspaceScopeKey;
    const reason=window.prompt(t('businessHub.invoiceVoidReason'));
    if(!reason?.trim() || mountedInvoiceScope.current.workspaceScopeKey!==key || mountedInvoiceScope.current.tab!=='invoices' || !mountedInvoiceScope.current.allowed)return;
    invoiceMutation.current=inv.id;setPendingInvoiceAction(inv.id);
    try {
      await api.post(`/businesses/${bizId}/invoices/${inv.id}/void`,{reason:reason.trim()});
      if(mountedInvoiceScope.current.workspaceScopeKey===key){await loadInvoices();}
    } catch(e){if(mountedInvoiceScope.current.workspaceScopeKey===key)toast.error(e?.response?.data?.error || t('businessHub.toastInvoiceSaveFail'));}
    finally{invoiceMutation.current=null;setPendingInvoiceAction(null);}
  }

  async function handleSendInvoice(inv) {
    if (!canWriteInvoice || invoiceMutation.current || !(invoiceActions(inv, true).send || ['sent','partial','overdue'].includes(inv.status))) return;
    invoiceMutation.current = inv.id; setPendingInvoiceAction(inv.id);
    try {
      const result = await sendInvoice(bizId, inv.id);
      const { isInternalUser, publicToken } = result;

      if (isInternalUser) {
        toast.success(t('businessHub.toastInvoiceSentInternal'));
      } else if (publicToken) {
        const publicUrl = `${window.location.origin}/invoice/p/${publicToken}`;
        const copied = await copyOrSelect(publicUrl, {fallback:url=>window.prompt(t('delivery.tracking.customer.copyFailed'),url)});
        if (copied) toast.success(t('common.copiedToClipboard'));
      }
      await loadInvoices();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('businessHub.toastInvoiceSendFail'));
    } finally { invoiceMutation.current = null; setPendingInvoiceAction(null); }
  }

  // ── tax ───────────────────────────────────────────────────────────────────
  async function handleRefreshTax() {
    try {
      await refreshTax(bizId);
      toast.success(t('businessHub.toastTaxRefreshed'));
      await loadTax();
    } catch { toast.error(t('businessHub.toastTaxRefreshFail')); }
  }

  async function handleMarkTaxPaid() {
    setSaving(true);
    try {
      await markTaxPaid(bizId, selected.id, form.amount ? parseFloat(form.amount) : undefined);
      toast.success(t('businessHub.toastTaxPaid'));
      closeModal();
      await loadTax();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastGenericFail')); }
    finally { setSaving(false); }
  }

  // ── goals ─────────────────────────────────────────────────────────────────
  async function handleSaveGoal() {
    if (!form.title?.trim()) { setFormErr(t('businessHub.errTitleRequired')); return; }
    if (!form.target_value) { setFormErr(t('businessHub.errTargetRequired')); return; }
    setSaving(true);
    try {
      const payload = {
        ...form,
        target_value: parseFloat(form.target_value),
        current_value: form.current_value !== '' && form.current_value != null ? parseFloat(form.current_value) : undefined,
      };
      if (modal === 'add-goal') {
        await createGoal(bizId, payload);
        toast.success(t('businessHub.toastGoalAdded'));
      } else {
        await updateGoal(bizId, selected.id, payload);
        toast.success(t('businessHub.toastGoalUpdated'));
      }
      closeModal();
      await loadGoals();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastGoalSaveFail')); }
    finally { setSaving(false); }
  }

  async function handleDeleteGoal(g) {
    if (!window.confirm(t('businessHub.confirmDeleteGoal', { title: g.title }))) return;
    try {
      await deleteGoal(bizId, g.id);
      toast.success(t('businessHub.toastGoalDeleted'));
      await loadGoals();
    } catch { toast.error(t('businessHub.toastGoalDeleteFail')); }
  }

  // ── invoice line items helpers ────────────────────────────────────────────
  function addLineItem() {
    setForm(f => ({ ...f, line_items: [...(f.line_items || []), { description: '', quantity: 1, unit_price: '', type: 'item' }] }));
  }
  function removeLineItem(i) {
    setForm(f => ({ ...f, line_items: f.line_items.filter((_, idx) => idx !== i) }));
  }
  function updateLineItem(i, field, value) {
    setForm(f => {
      const items = [...f.line_items];
      items[i] = { ...items[i], [field]: value };
      return { ...f, line_items: items };
    });
  }
  function calcTotals(lineItems, taxRate, currencyCode) {
    try { return buildInvoiceDraftAmounts(lineItems,taxRate,currencyCode); } catch { return null; }
  }


  // Active content dialogs are tied to the exact read scope and opening room.
  const contentDialog = useRef(null);
  const currentContentScope = useRef(null);
  currentContentScope.current = { workspaceScopeKey, tab };
  useEffect(() => () => { contentDialog.current = null; }, []);
  const contentModalCurrent = () => contentDialog.current?.scopeKey === workspaceScopeKey && contentDialog.current?.tab === tab;
  function openContentDialog(kind, initialForm, row = null) {
    contentDialog.current = { scopeKey: workspaceScopeKey, tab, baseline: JSON.stringify(initialForm) };
    setSelected(row); setForm(initialForm); setFormErr(''); setModal(kind);
  }
  useEffect(() => {
    if (['add-service', 'edit-service', 'edit-hours'].includes(modal) && !loadingBiz && !contentModalCurrent()) {
      contentDialog.current = null;
      setModal(null); setFormErr(''); setSelected(null);
    }
  }, [modal, workspaceScopeKey, tab, loadingBiz]);
  const contentDirty = contentModalCurrent() && JSON.stringify(form) !== contentDialog.current?.baseline;

  // ── services CRUD ─────────────────────────────────────────────────────────
  async function handleSaveService() {
    if (!contentModalCurrent() || saving) return;
    if (!form.name?.trim()) { setFormErr(t('businessHub.errServiceNameRequired')); return; }
    if (!form.price && form.price !== 0) { setFormErr(t('businessHub.errPriceRequired')); return; }
    const price = Math.round(parseFloat(form.price) * 100) / 100;
    if (isNaN(price)) { setFormErr(t('businessHub.errPriceNumeric')); return; }
    if (price < 0 || price > 999999.99) { setFormErr(t('businessHub.errPriceRange')); return; }
    const opening = contentDialog.current;
    const current = () => contentDialog.current === opening && currentContentScope.current.workspaceScopeKey === opening.scopeKey && currentContentScope.current.tab === opening.tab;
    setSaving(true);
    try {
      const payload = { ...form, price };
      if (modal === 'add-service') {
        await createBusinessService(bizId, payload);
        if (current()) toast.success(t('businessHub.toastServiceCreated'));
      } else {
        await updateBusinessService(bizId, selected.id, payload);
        if (current()) toast.success(t('businessHub.toastServiceUpdated'));
      }
      if (!current()) return;
      closeModal();
      await loadServices();
    } catch (e) { if (current()) setFormErr(e?.response?.data?.error || t('businessHub.toastServiceCreateFail')); }
    finally { setSaving(false); }
  }

  async function handleDeleteService(svc) {
    if (!window.confirm(t('businessHub.confirmDeleteService', { name: svc.name }))) return;
    try {
      await deleteBusinessService(bizId, svc.id);
      toast.success(t('businessHub.toastServiceDeleted'));
      await loadServices();
    } catch { toast.error(t('businessHub.toastServiceDeleteFail')); }
  }

  // ── gallery CRUD ──────────────────────────────────────────────────────────
  async function handleSavePhoto() {
    if (!form.url?.trim()) { setFormErr(t('businessHub.errPhotoURLRequired')); return; }
    try {
      new URL(form.url);
    } catch {
      setFormErr(t('businessHub.errPhotoURLInvalid'));
      return;
    }
    setSaving(true);
    try {
      if (modal === 'add-photo') {
        await addBusinessPhoto(bizId, form);
        toast.success(t('businessHub.toastPhotoUploaded'));
      } else {
        await updateBusinessPhoto(bizId, selected.id, form);
        toast.success(t('businessHub.toastPhotoUpdated'));
      }
      closeModal();
      await loadGallery();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastPhotoCreateFail')); }
    finally { setSaving(false); }
  }

  async function handleDeletePhoto(photo) {
    if (!window.confirm(t('businessHub.confirmDeletePhoto'))) return;
    try {
      await deleteBusinessPhoto(bizId, photo.id);
      toast.success(t('businessHub.toastPhotoDeleted'));
      await loadGallery();
    } catch { toast.error(t('businessHub.toastPhotoDeleteFail')); }
  }

  // ── policies CRUD ─────────────────────────────────────────────────────────
  async function handleSavePolicy() {
    if (!form.title?.trim()) { setFormErr(t('businessHub.errPolicyTitleRequired')); return; }
    if (!form.content?.trim()) { setFormErr(t('businessHub.errPolicyContentRequired')); return; }
    setSaving(true);
    try {
      if (modal === 'add-policy') {
        await createBusinessPolicy(bizId, form);
        toast.success(t('businessHub.toastPolicyCreated'));
      } else {
        await updateBusinessPolicy(bizId, selected.id, form);
        toast.success(t('businessHub.toastPolicyUpdated'));
      }
      closeModal();
      await loadPolicies();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastPolicyCreateFail')); }
    finally { setSaving(false); }
  }

  async function handleDeletePolicy(policy) {
    if (!window.confirm(t('businessHub.confirmDeletePolicy', { title: policy.title }))) return;
    try {
      await deleteBusinessPolicy(bizId, policy.id);
      toast.success(t('businessHub.toastPolicyDeleted'));
      await loadPolicies();
    } catch { toast.error(t('businessHub.toastPolicyDeleteFail')); }
  }

  // ── faqs CRUD ─────────────────────────────────────────────────────────────
  async function handleSaveFAQ() {
    if (!form.question?.trim()) { setFormErr(t('businessHub.errQuestionRequired')); return; }
    if (!form.answer?.trim()) { setFormErr(t('businessHub.errAnswerRequired')); return; }
    setSaving(true);
    try {
      if (modal === 'add-faq') {
        await createBusinessFAQ(bizId, form);
        toast.success(t('businessHub.toastFAQCreated'));
      } else {
        await updateBusinessFAQ(bizId, selected.id, form);
        toast.success(t('businessHub.toastFAQUpdated'));
      }
      closeModal();
      await loadFAQs();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastFAQCreateFail')); }
    finally { setSaving(false); }
  }

  async function handleDeleteFAQ(faq) {
    if (!window.confirm(t('businessHub.confirmDeleteFAQ'))) return;
    try {
      await deleteBusinessFAQ(bizId, faq.id);
      toast.success(t('businessHub.toastFAQDeleted'));
      await loadFAQs();
    } catch { toast.error(t('businessHub.toastFAQDeleteFail')); }
  }

  // ── hours CRUD ────────────────────────────────────────────────────────────
  async function handleSaveHours() {
    if (!contentModalCurrent() || saving) return;
    const opening = contentDialog.current;
    const current = () => contentDialog.current === opening && currentContentScope.current.workspaceScopeKey === opening.scopeKey && currentContentScope.current.tab === opening.tab;
    setSaving(true);
    try {
      const hoursData = [0, 1, 2, 3, 4, 5, 6].map(dayNum => ({
        day_of_week: dayNum,
        is_closed: form[`closed_${dayNum}`],
        start_time: form[`closed_${dayNum}`] ? null : (form[`start_${dayNum}`] || null),
        end_time: form[`closed_${dayNum}`] ? null : (form[`end_${dayNum}`] || null),
      }));
      await updateBusinessHours(bizId, { hours: hoursData });
      if (!current()) return;
      toast.success(t('businessHub.toastHoursUpdated'));
      closeModal();
      await loadHours();
    } catch (e) { if (current()) setFormErr(e?.response?.data?.error || t('businessHub.toastHoursUpdateFail')); }
    finally { setSaving(false); }
  }

  // ── current biz object + caller's role ───────────────────────────────────
  async function handleUpdateMaintenanceRequest(requestId, payload) {
    try {
      await updateMaintenanceRequest(requestId, payload);
      toast.success(t('businessHub.maintenance.toastUpdated'));
      return true;
    } catch (e) {
      toast.error(e?.response?.data?.error || t('businessHub.maintenance.toastUpdateFail'));
      return false;
    }
  }

  async function handleConvertMaintenanceRequest(requestId) {
    try {
      const { job } = await convertMaintenanceRequestToJob(requestId);
      toast.success(t('businessHub.maintenance.toastConverted'));
      if (job?.id && window.confirm(t('businessHub.maintenance.confirmOpenNewJob'))) {
        window.open(`/jobs/${job.id}`, '_blank', 'noopener,noreferrer');
      }
      return true;
    } catch (e) {
      toast.error(e?.response?.data?.error || t('businessHub.maintenance.toastConvertFail'));
      return false;
    }
  }

  const publishScope = useRef(workspaceScopeKey);
  publishScope.current = workspaceScopeKey;
  async function handlePublishCurrentBusiness() {
    if (!currentBiz?.id || saving) return;
    const key=workspaceScopeKey;
    const current=()=>publishScope.current===key;
    setSaving(true);
    try {
      await completeBusinessOnboarding(currentBiz.id);
      if(!current())return;
      toast.success(t('businessCreation.published', 'Your business is now live.'));
      await loadBusinesses();
    } catch (error) {
      if(!current())return;
      if (error?.response?.data?.code === 'access_required') {
        // WP-046: publishing needs an approved application; keep the draft.
        toast.error(accessT('progressiveAccess.accessRequired'));
        navigate('/settings/applications');
        return;
      }
      const missing = error?.response?.data?.fields?.missing;
      const message = Array.isArray(missing) && missing.length
        ? t('businessCreation.missingSetup', 'Complete the missing setup: {{items}}', { items: missing.join(', ') })
        : error?.response?.data?.error || t('businessCreation.publishError', 'The business is not ready to publish yet.');
      toast.error(message);
      setTab(currentBiz.business_kind === 'restaurant' ? 'overview' : (missing?.includes('service') ? 'services' : 'profile'));
    } finally {
      setSaving(false);
    }
  }

  const tabLabel = (tabId) => workspaceTabLabel(tabId, t);

  // The restaurant owns the URL and navigation. Keep the Hub's permissions,
  // controllers and dialogs with the room, and never fall back to another tab.
  const Frame = merchantRoom ? MerchantRoomFrame : PageShell;
  if (merchantRoom && !loadingBiz && (!isRestaurantBusiness || String(bizId) !== routeBusinessId ||
      !['messages', 'team', 'hiring'].includes(routeTab) || tab !== routeTab || !visibleTabs.includes(tab))) {
    return <p role="alert">{t('businessHub.workspaceUnavailableTitle')}</p>;
  }
  return (
    <Frame hideNav hideFooter>
      {!merchantRoom && <PageMeta title={t('businessHub.metaTitle')} description={t('businessHub.metaDesc')} />}
      <div className="bh-page bh-page--v2">

        {/* Header: tenant identity leads, workspace label second. */}
        {!merchantRoom && <div className="bh-header" tabIndex={-1} data-workspace-dialog-fallback onKeyDown={event => {
          if (headerActionsOpen && event.key === 'Escape' && headerActionsToggle.current?.checkVisibility()) {
            event.stopPropagation(); setHeaderActionsOpen(false); headerActionsToggle.current.focus();
          }
        }}>
          {loadingBiz||workspaceMissing?<TenantIdentity workspaceLabel={t("tenantIdentity.businessHub")} size="sm"/>:(
          <TenantIdentity
            name={currentBiz?.business_name}
            logoUrl={currentBiz?.logo_url}
            workspaceLabel={isRestaurantBusiness
              ? t('tenantIdentity.restaurantOperations')
              : t('tenantIdentity.businessHub')}
            size="sm"
          />)}
          <button className="bh-header-actions-toggle bh-btn" type="button" ref={headerActionsToggle}
            aria-label={t('common.moreActions')} aria-controls="bh-header-action-controls" aria-expanded={headerActionsOpen}
            onClick={() => setHeaderActionsOpen(value => !value)} data-track-private>
            {headerActionsOpen ? <X size={20} aria-hidden="true" /> : <MoreHorizontal size={20} aria-hidden="true" />}
          </button>
          <div className="bh-header-actions" id="bh-header-action-controls" data-mobile-open={headerActionsOpen}>
            <Link className="bh-btn" to="/">{t('tenantIdentity.exitHome')}</Link>
            <LanguageSelector />
            <ThemeToggle />
            <button className="bh-btn primary" onClick={() => { setFormErr(''); setModal('add-biz'); }} data-track="ui.83b215c0c9.1">
              + {t('businessHub.addBusiness')}
            </button>
          </div>
        </div>}

        {/* Business switcher */}
        {loadingBiz ? (
          <p className="bh-loading" role="status">{t('businessHub.loadingBusinesses')}</p>
        ) : workspaceMissing ? (
          <div className="bh-empty" role="alert">
            <p style={{ fontWeight: 700 }}>{t('businessHub.workspaceUnavailableTitle')}</p>
            <p>{t('businessHub.workspaceUnavailableBody')}</p>
            <button className="bh-btn" onClick={() => loadBusinesses()} data-track="ui.83b215c0c9.2">
              {t('businessHub.tryAgain')}
            </button>
            <Link className="bh-btn primary" to="/business-hub">{t('businessHub.openBusinessHub')}</Link>
            <Link className="bh-btn" to="/">{t('tenantIdentity.exitHome')}</Link>
          </div>
        ) : (ownedListError||managedListError)&&businesses.length===0 ? (
          <div role="alert" className="bh-empty"><p>{t("businessHub.toastLoadBizFail")}</p><button className="bh-btn" onClick={loadBusinesses} data-track="ui.83b215c0c9.125">{t("businessHub.tryAgain")}</button></div>
        ) : businesses.length === 0 ? (
          <div className="bh-empty">
            <p style={{ fontWeight: 700 }}>{t('businessHub.noBiz')}</p>
            <p>{t('businessHub.noBizDesc')}</p>
            <button className="bh-btn primary" onClick={() => { setFormErr(''); setModal('add-biz'); }} data-track="ui.83b215c0c9.4">
              {t('businessHub.addABusiness')}
            </button>
          </div>
        ) : (
          <>
            {(managedListError||ownedListError) && <SectionLoadError compact onRetry={() => loadBusinesses()} />}
            <div className="bh-workspace-layout">
            {!merchantRoom && <aside className="bh-workspace-sidebar" aria-label={t('businessHub.menu.aria')}>
            <div className="bh-switcher">
              <label className="bh-switcher-label" htmlFor="bh-workspace-scope">{t('businessHub.switcherLabel')}</label>
              <select id="bh-workspace-scope" value={bizId} onChange={e => handleSwitchBiz(e.target.value)}>
                {businesses.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.business_name}
                    {b._role !== 'owner' && ROLE_LABEL_KEYS[b._role] ? ` (${t(ROLE_LABEL_KEYS[b._role])})` : ''}
                  </option>
                ))}
              </select>
              {currentBiz?.is_primary && currentRole === 'owner' && <span className="bh-primary-tag">{t('businessHub.tagPrimary')}</span>}
              {currentRole && currentRole !== 'owner' && ROLE_LABEL_KEYS[currentRole] && (
                <span className="bh-primary-tag" style={{ background: 'rgba(99,102,241,0.15)', color: '#818cf8', borderColor: 'rgba(99,102,241,0.3)' }}>
                  {t(ROLE_LABEL_KEYS[currentRole])}
                </span>
              )}
              <details className="bh-context-actions">
                <summary><MoreHorizontal size={17} aria-hidden="true" /><span className="bh-context-action-text">{t('common.moreActions')}</span></summary>
                <div className="bh-context-action-list">
              {bizId && isBusinessPubliclyListed(currentBiz) && (
                <Link
                  to={isRestaurantBusiness && currentBiz?.restaurant_id
                    ? `/restaurants/r/${currentBiz.restaurant_id}`
                    : isRestaurantBusiness
                      ? `/restaurants/merchant?business=${encodeURIComponent(bizId)}`
                      : `/business/${bizId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bh-view-profile-link"
                  title={t('businessHub.viewPublicProfile')}
                >
                  {t('businessHub.viewProfile')} ↗
                </Link>
              )}
              {bizId && ['owner', 'manager'].includes(currentRole) && <Link className="bh-view-profile-link"
                to={isRestaurantBusiness
                  ? `/statements?statementRecord=restaurantSettlement&businessId=${encodeURIComponent(bizId)}${currentBiz?.restaurant_id ? `&accountId=${encodeURIComponent(currentBiz.restaurant_id)}` : ''}`
                  : `/statements?statementRecord=business&accountId=${encodeURIComponent(bizId)}`}>
                {t(isRestaurantBusiness ? 'statementCenter.restaurantSettlement' : 'statementCenter.business')}
              </Link>}
              {bizId && canEditBizProfile && investAccess.investEnabled && <Link className="bh-view-profile-link"
                to={`/invest/entity/raises?businessId=${encodeURIComponent(bizId)}`}
                title={t('businessHub.raiseCapitalTitle')}>
                {t('businessHub.raiseCapital')}
              </Link>}
              {bizId && canEditBizProfile && LAUNCH_VISIBILITY.templates && (
                <Link
                  to={`/templates?type=business&bizId=${encodeURIComponent(bizId)}`}
                  className="bh-view-profile-link"
                  title={t('businessHub.switchTemplateTitle')}
                  style={{ color: '#a855f7' }}
                >
                  {t('businessHub.switchTemplate')} ✨
                </Link>
              )}

                </div>
              </details>
            </div>

            {currentBiz?.id && currentRole === 'owner' && !isRestaurantBusiness && tab === 'overview' && <MarketplaceCourierSources key={String(currentBiz.id)} businessId={currentBiz.id}/> }
            {currentBiz && currentRole === 'owner' && currentBiz.setup_status !== 'active' && (
              <div className="bh-setup-compact" aria-label={t('businessCreation.setupStatus', 'Business setup status')}>
                <span className="bh-setup-status">{t('businessCreation.privateDraft', 'Private setup')}</span>
                {isRestaurantBusiness ? <Link className="bh-btn" to={`/restaurants/merchant?business=${encodeURIComponent(bizId)}&setup=1`}>{t('businessCreation.continueRestaurant', 'Continue restaurant setup')}</Link>
                  : visibleTabs.includes('profile') && <button type="button" className="bh-btn" onClick={() => setTab('profile')} data-track="ui.83b215c0c9.5">{t('businessCreation.editProfile', 'Edit profile')}</button>}
              </div>
            )}
            {currentBiz && isRestaurantBusiness && (
              <Link className="bh-btn" to={`/restaurants/merchant?business=${encodeURIComponent(bizId)}&tab=home`}>
                {t('tenantIdentity.restaurantOperations')}
              </Link>
            )}
            {currentBiz && canEditBizProfile && isRestaurantBusiness && (
              <nav className="bh-restaurant-quick-links" aria-label={t('tenantIdentity.restaurantOperations')}>
                <Link className="bh-btn" to={`/restaurants/merchant?business=${encodeURIComponent(bizId)}&tab=orders`}>{t('businessHub.restaurantOrders')}</Link>
                <Link className="bh-btn" to={`/restaurants/merchant?business=${encodeURIComponent(bizId)}&tab=menu`}>{t('businessHub.restaurantMenu')}</Link>
                <Link className="bh-btn" to={`/restaurants/merchant?business=${encodeURIComponent(bizId)}&tab=store`}>{t('businessHub.restaurantStore')}</Link>
                {currentBiz.restaurant_id && <Link className="bh-btn" to={`/restaurants/merchant?business=${encodeURIComponent(bizId)}&tab=home#in-store-screens`}>{t('businessHub.restaurantDisplays')}</Link>}
              </nav>
            )}

            <BusinessWorkspaceNavigation
              role={currentRole} roleMenuEnabled={Boolean(bizId && LAUNCH_VISIBILITY.businessHubRoleMenu)}
              activeTab={tab} availableTabs={visibleTabs} invalidRequestedTab={invalidRequestedTab} deniedRequestedTab={deniedRequestedTab}
              onRequestAccess={requestRoomAccess} onSelectTab={setTab} tabLabel={tabLabel}
            />
            </aside>}
            <section className="bh-room-content" aria-label={tabLabel(tab)} data-bh-active-room={tab}>
              <div className="bh-room-heading"><span>{t('tenantIdentity.businessHub')}</span><span aria-hidden="true">/</span><strong>{tabLabel(tab)}</strong></div>

            <Suspense fallback={<p className="bh-loading" role="status">{t('businessHub.rooms.loadingWorkspace')}</p>}>

            {/* ── Profile tab ──────────────────────────────────────── */}
            {canEditBizProfile && (tab === 'profile' || (profileForm && profileScopeCurrent)) && (
              <div hidden={tab !== 'profile'}>
              <Suspense fallback={<p className="bh-loading" role="status">{t('businessHub.rooms.loadingWorkspace')}</p>}>
              <TabErrorBoundary label={t('businessHub.tabProfileLabel')} resetKey="profile">
              {(profileLoading || !profileScopeCurrent || (!profileForm && !profileErr)) ? <p className="bh-loading" role="status">{t('businessHub.loadingProfile')}</p> :
              !profileForm && profileErr ? (
                <div className="bh-empty" style={{ marginTop: '1rem' }}>
                  <p className="bh-error" style={{ marginBottom: '1rem' }}>
                    {typeof profileErr === 'string' ? profileErr : (profileErr?.message || t('businessHub.errorProfileLoad'))}
                  </p>
                  <button type="button" className="bh-btn primary" onClick={() => loadProfile()} data-track="ui.83b215c0c9.13">
                    {t('businessHub.tryAgain')}
                  </button>
                </div>
              ) :
              <BusinessProfileEditor key={workspaceScopeKey}
                snapshotVersion={snapshotVersion}
                committedPhotos={committedPhotos} onReload={() => loadProfile({force:true})}
                active={tab === 'profile'}
                form={profileForm}
                logoPreview={logoPreview}
                coverPreview={coverPreview}
                saving={profileSaving}
                err={profileErr}
                currentRole={currentRole}
                currentBiz={currentBiz}
                onChange={(patch) => setProfileForm(f => ({ ...f, ...patch }))}
                onLogoChange={handleLogoFile}
                onCoverChange={handleCoverFile}
                publicHref={isBusinessPubliclyListed(currentBiz) ? (isRestaurantBusiness && currentBiz?.restaurant_id ? `/restaurants/r/${currentBiz.restaurant_id}` : !isRestaurantBusiness ? `/business/${bizId}` : null) : null}
                onSave={handleSaveProfile}
                onPublish={handlePublishCurrentBusiness}
                publishing={saving}
                onJumpTab={setTab}
                bizId={bizId}
                restaurantSetupHref={bizId
                  ? `/restaurants/merchant?business=${encodeURIComponent(bizId)}&setup=1`
                  : ''}
              />}
              </TabErrorBoundary>
              </Suspense>
              </div>
            )}

            {/* ── Services tab ─────────────────────────────────────── */}
            {tab === 'services' && bizId && canEditBizProfile && (
              <TabErrorBoundary label={t('businessHub.tabServicesLabel')} resetKey="services">
                <BusinessServicesTab key={workspaceScopeKey} businessId={bizId} scopeKey={workspaceScopeKey}
                  currency={currentBiz?.currency_code} timezone={currentBiz?.timezone}
                  canManageCalendar={hasPermission('calendar.manage_all')} canAssignStaff={hasPermission('jobs.assign')} />
              </TabErrorBoundary>
            )}

            {tab === 'gallery' && (
              galleryLoading ? <p className="bh-loading">{t('businessHub.loadingGallery')}</p> :
              <GalleryTab gallery={gallery} businessId={bizId}
                onNew={() => { setForm({}); setFormErr(''); setModal('add-photo'); }}
                onEdit={photo => { setSelected(photo); setForm(photo); setFormErr(''); setModal('edit-photo'); }}
                onDelete={handleDeletePhoto}
              />
            )}

            {/* ── Policies tab ─────────────────────────────────────── */}
            {tab === 'policies' && (
              policiesLoading ? <p className="bh-loading">{t('businessHub.loadingPolicies')}</p> :
              <PoliciesTab policies={policies} businessId={bizId}
                onNew={() => { setForm({}); setFormErr(''); setModal('add-policy'); }}
                onEdit={policy => { setSelected(policy); setForm(policy); setFormErr(''); setModal('edit-policy'); }}
                onDelete={handleDeletePolicy}
              />
            )}

            {/* ── FAQs tab ─────────────────────────────────────────── */}
            {tab === 'faqs' && (
              faqsLoading ? <p className="bh-loading">{t('businessHub.loadingFAQs')}</p> :
              <FAQsTab faqs={faqs} businessId={bizId}
                onNew={() => { setForm({}); setFormErr(''); setModal('add-faq'); }}
                onEdit={faq => { setSelected(faq); setForm(faq); setFormErr(''); setModal('edit-faq'); }}
                onDelete={handleDeleteFAQ}
              />
            )}

            {/* ── Hours tab ────────────────────────────────────────── */}


            {/* ── Skills tab ───────────────────────────────────────── */}
            {tab === 'skills' && (
              skillsLoading ? <p className="bh-loading">{t('businessHub.loadingSkills')}</p> :
              <BusinessSkillsSelector
                businessId={bizId}
                onSkillsChange={(updatedSkills) => setSkills(updatedSkills)}
              />
            )}

            {tab === 'ai' && aiAvailable && canEditBizProfile && bizId && (
              <AIKnowledgeTab profileType="business" profileId={bizId} />
            )}

            {tab === 'maintenance' && (
              <BusinessMaintenanceWorkspace key={workspaceScopeKey}
                businessId={bizId}
                scopeKey={workspaceScopeKey}
                currency={currency}
                onUpdate={handleUpdateMaintenanceRequest}
                onConvert={handleConvertMaintenanceRequest}
              />
            )}

            {isSectorOperationsRoom(tab) && (
              <BusinessSectorOperationsWorkspace key={tab} room={tab} businessId={bizId} scopeKey={workspaceScopeKey}
                currency={currency} onJumpTab={setTab} />
            )}

            {tab === 'calendar' && bizId && (
              <TabErrorBoundary label={t('businessHub.tabCalendarLabel')} resetKey="calendar">
              <div className="space-y-6">
                {canAccessCalendar && (
                  <div className="bh-calendar-panel">
                    <AppointmentCalendarView key={workspaceScopeKey} businessId={bizId} initialFilter={calendarFocus} timezone={currentBiz?.timezone||'UTC'} currency={currentBiz?.currency_code||null} />
                  </div>
                )}

                {/* G5-10 (256): the assignment queue. Members holding
                    bookings.manage see pending business requests here
                    instead of only on the helper-only calendar; without
                    the code the panel (and the requests) stay hidden. */}
                {/* G6R-N3: the panel is own-scoped server-side, so a
                    dispatched member without bookings.manage still
                    reaches their accept/decline leg; it hides itself
                    when they have no requests of their own. */}
                <div className="bh-calendar-panel" id="business-booking-requests" tabIndex={-1}>
                  <div className="mb-4">
                    <h3 className="text-lg font-semibold">{t('businessHub.rooms.bookingRequestsTitle')}</h3>
                  </div>
                  <BookingRequestsPanel key={workspaceScopeKey} businessId={bizId} compact={false} hideWhenEmpty={!hasPermission('bookings.manage')} />
                </div>

                <details className="bh-calendar-panel">
                  <summary className="bh-details-summary">{t('businessHub.rooms.businessCalendarTitle')}</summary>
                  <BusinessCalendarView key={workspaceScopeKey} bizId={bizId} timezone={currentBiz?.timezone||'UTC'} includeAppointments={false} canManage={hasPermission('calendar.view_all') && hasPermission('calendar.manage_all')} />
                </details>

                <details className="bh-calendar-panel">
                  <summary className="bh-details-summary">{t('businessHub.rooms.businessHoursTitle')}</summary>
                  <WorkspaceRoomState resource={hoursResource} loadingLabel={t('businessHub.loadingHours')}>
                    <HoursTab hours={hours} businessId={bizId} canEdit={hasPermission('business.manage_hours')}
                      onEdit={() => {
                        setFormErr('');
                        const formData = {};
                        (Array.isArray(hours) ? hours : []).forEach(h => {
                          formData[`closed_${h.day_of_week}`] = h.is_closed;
                          formData[`start_${h.day_of_week}`] = h.start_time || '';
                          formData[`end_${h.day_of_week}`] = h.end_time || '';
                        });
                        [0, 1, 2, 3, 4, 5, 6].forEach(d => {
                          if (!formData[`closed_${d}`] && !formData[`start_${d}`]) {
                            formData[`closed_${d}`] = false;
                            formData[`start_${d}`] = '';
                            formData[`end_${d}`] = '';
                          }
                        });
                        openContentDialog('edit-hours', formData);
                      }}
                    />
                  </WorkspaceRoomState>
                </details>

                {hasPermission('calendar.manage_all') && (
                  <details className="bh-calendar-panel">
                    <summary className="bh-details-summary">{t('businessHub.rooms.waitlistTitle')}</summary>
                    <WaitlistManager businessId={bizId} />
                  </details>
                )}
              </div>
              </TabErrorBoundary>
            )}

            {tab === 'clients' && bizId && canAccessClients && (
              <BusinessClientsTab key={workspaceScopeKey}
                canEditClients={hasPermission('customers.edit_notes')}
                canManageClients={['owner','manager'].includes(currentRole)&&hasPermission('customers.edit_notes')}
                canArchiveClients={['owner','manager'].includes(currentRole)&&hasPermission('customers.view_all')&&hasPermission('customers.edit_notes')}
                scopeKey={workspaceScopeKey}
                bizId={bizId}
                businessName={currentBiz?.business_name}
                currency={currentBiz?.currency_code||null}
              />
            )}

            {tab === 'media' && bizId && canEditBizProfile && (
              <BusinessMediaTab key={workspaceScopeKey} businessId={bizId} businessName={currentBiz?.business_name} canPublish={currentBiz?.is_business_verified === true} />
            )}

            {/* Group 4 items 199-200: new workspace intro + founder's read-only helper record (owner only; renders nothing otherwise). */}
            {/* Groups 5-6 (items 201-300): owner console and team member work. */}
            {tab === 'owner-console' && bizId && <Suspense fallback={null}><BusinessOwnerConsole key={workspaceScopeKey} businessId={bizId} role={currentRole} template={activeTemplate} permissions={currentBiz?.permissions} /></Suspense>}
            {tab === 'my-work' && bizId && <Suspense fallback={null}><TeamMemberWork key={workspaceScopeKey} businessId={bizId} role={currentRole} template={activeTemplate} /></Suspense>}
            {/* ── Overview tab ────────────────────────────────────── */}
            {tab === 'overview' && bizId && (<>
              <BusinessOperationsOverview key={workspaceScopeKey} scopeKey={workspaceScopeKey} businessId={bizId} viewerId={user?.id} role={currentRole}
                onOpen={(panel, task) => { setCalendarFocus(task?.type === 'confirmBookings' ? 'pending' : 'all'); setTab(panel, task?.type==='reviewBookingRequests'?{search:'?focus=booking-requests'}:{}); }} availablePanels={visibleTabs} />
              {/* G5-35/G5-38 (255): denied sections link to the access-request
                  flow (My Work) instead of silently hiding. The code for the
                  section is prefilled; the owner/manager is notified by the
                  existing permission-request flow. */}
              {currentRole !== 'owner' && deniedTabs.length > 0 && (
                <details className="bh-calendar-panel">
                  <summary>{t('businessHub.deniedSectionsTitle')}</summary>
                  <div className="mb-4">
                    <p className="bh-calendar-panel-description">
                      {t('businessHub.deniedSectionsDescription')}
                    </p>
                  </div>
                  <ul className="grid gap-2">
                    {deniedTabs.map((tb) => (
                      <li key={tb} className="flex items-center justify-between gap-3 flex-wrap">
                        <span className="text-sm">{tabLabel(tb)}</span>
                        <button
                          type="button"
                          className="min-h-11 px-4 rounded-full border border-[var(--color-border)] text-sm font-semibold text-[var(--color-primary)]"
                          onClick={() => navigate(`/business/${bizId}/workspace/my-work${deniedTabRequestCode[tb] ? `?code=${deniedTabRequestCode[tb]}` : ''}`)}
                          data-track="business.hub.request_access"
                        >
                          {t('businessHub.requestAccess')}
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>)}

            {tab === 'overview' && bizId && currentRole === 'owner' && <Suspense fallback={null}><BusinessWorkspaceIntro businessId={bizId} /></Suspense>}

            {tab === 'analytics' && bizId && canViewFinanceHub && (
              <BusinessAnalyticsTab key={workspaceScopeKey} businessId={bizId} viewerId={user?.id} onInvoices={(id) => setTab('invoices', id ? {search:'?invoiceId='+encodeURIComponent(id)} : {})} />
            )}

            {tab === 'workflow' && bizId && canEditBizProfile && (
              <TemplateWorkflowSystemTab
                activeTemplate={activeTemplate}
                currentBiz={currentBiz}
                currentRole={currentRole}
                services={services}
                gallery={gallery}
                reviews={[]}
                faqs={faqs}
                hours={hours}
                members={scopedMembers}
                analytics={analytics}
                onJumpTab={setTab}
              />
            )}

            {/* ── Invoices tab ─────────────────────────────────────── */}
            {tab === 'invoices' && bizId && financeAccess.invoiceRead && (searchParams.get('invoiceId') ? (
              <BusinessInvoiceDeepLink key={workspaceScopeKey} businessId={bizId} scopeKey={workspaceScopeKey} invoiceId={searchParams.get('invoiceId')}
                canWrite={canWriteInvoice} onBack={()=>setTab('invoices')} onEdit={openInvoiceEdit} onPay={inv=>openInvoiceForm('pay-inv',inv,{})} />
            ) : (
              <BusinessInvoicesWorkspace key={workspaceScopeKey}
                resource={invoiceResource} businessId={bizId} canWrite={canWriteInvoice} mutationBusy={pendingInvoiceAction !== null}
                onPage={setInvoiceOffset} scopeKey={workspaceScopeKey}
                statusFilter={invoiceStatus} search={invoiceSearch} onFilter={invoiceFilter} onVoid={handleVoidInvoice}
                canCreate={Boolean(currentBiz?.currency_code)} onNew={() => openInvoiceForm('add-inv', null, DEFAULT_INV_FORM)}
                onEdit={openInvoiceEdit} onSend={handleSendInvoice}
                onPay={inv => openInvoiceForm('pay-inv', inv, {})}
                onDelete={handleDeleteInvoice} onAccessRefresh={loadBusinesses}
              />
            ))}

            {/* ── Member Credit tab (G-22) ───────────────────────────── */}
            {tab === 'credit' && bizId && (financeAccess.creditRevenueRead || financeAccess.creditFundingRead) && (
              <BusinessCreditWorkspace key={workspaceScopeKey} businessId={bizId} members={scopedMembers} currency={currentBiz?.currency_code||null} scopeKey={workspaceScopeKey}
                canReadRevenue={financeAccess.creditRevenueRead} canReadFunding={financeAccess.creditFundingRead}
                canFund={financeAccess.creditFundingWrite && !loadingBiz} />
            )}

            {/* ── Tax tab ──────────────────────────────────────────── */}
            {tab === 'tax' && (
              taxLoading ? <p className="bh-loading">{t('businessHub.loadingTax')}</p> :
              <TaxTab
                data={taxData}
                currency={currency}
                onRefresh={handleRefreshTax}
                onPay={est => { setSelected(est); setForm({ amount: est.estimated_tax || '' }); setFormErr(''); setModal('pay-tax'); }}
              />
            )}

            {/* ── Goals tab ────────────────────────────────────────── */}
            {tab === 'goals' && (
              goalsLoading ? <p className="bh-loading">{t('businessHub.loadingGoals')}</p> :
              <GoalsTab
                goals={goals}
                analytics={analytics}
                currency={currency}
                onNew={() => { setForm(DEFAULT_GOAL_FORM); setFormErr(''); setModal('add-goal'); }}
                onEdit={g => {
                  setSelected(g);
                  setForm({
                    title: g.title || '',
                    goal_type: g.goal_type || 'revenue',
                    period: g.period || 'monthly',
                    target_value: g.target_value ?? '',
                    current_value: g.current_value ?? '',
                  });
                  setFormErr('');
                  setModal('edit-goal');
                }}
                onDelete={handleDeleteGoal}
              />
            )}

            {/* ── Team tab ─────────────────────────────────────────── */}
            {tab === 'team' && canAccessTeam && (
              teamReadScope !== workspaceScopeKey || membersLoading||membersRead==="idle"||membersRead==="loading" ? <p className="bh-loading" role="status">{t('businessHub.loadingTeam')}</p> : membersRead==="error"?<SectionLoadError onRetry={loadTeam}/>:
              <BusinessTeamWorkspace key={workspaceScopeKey}
                rosterScope={rosterScope} currentRole={currentRole}
                canInvite={hasPermission('team.invite')} canRemove={hasPermission('team.remove_member')} canAssignRoles={hasPermission('team.assign_roles')}
                members={scopedMembers}
                invitations={invitations}
                managedBiz={managedBiz}
                vortexTokens={vortexTokens}
                tokenForm={tokenForm}
                accessCodes={accessCodes}
                accessCodeForm={accessCodeForm}
                onTokenFormChange={(patch) => setTokenForm(f => ({ ...f, ...patch }))}
                onAccessCodeFormChange={(patch) => setAccessCodeForm(f => ({ ...f, ...patch }))}
                onGenerateToken={handleGenerateToken}
                generatingToken={generatingToken}
                onCreateAccessCode={handleCreateAccessCode}
                generatingAccessCode={generatingAccessCode}
                onRevokeToken={handleRevokeToken}
                onRevokeAccessCode={handleRevokeAccessCode}
                onRotateAccessCode={handleRotateAccessCode}
                showVortexAccess={LAUNCH_VISIBILITY.businessHubVortexAccess}
                onInvite={() => { inviteDialogScope.current = workspaceScopeKey; setForm({ invite_email: '', invite_role: 'representative', invite_member_type: 'staff', invite_company_name: '' }); setFormErr(''); setModal('invite-member'); }}
                onOpenHiring={canHire ? () => setTab('hiring') : null}
                businessId={bizId}
                onRevoke={handleRevokeMember}
                onResend={handleResendInvite}
                onExpireInvite={handleExpireInvite}
                offboardingRecords={offboardingRecords}
                teamSectionErrors={teamSectionErrors}
                onRetryTeam={loadTeam}
                lastOffboarding={lastOffboarding}
                onRehire={handleRehire}
                onApproveRehire={handleApproveRehire}
                onApprove={handleApproveMember}
                onDeny={handleDenyMember}
                onChangeRole={handleChangeMemberRole}
                isOwner={currentRole === 'owner'}
                canEditPermissions={hasPermission('team.assign_roles')&&hasPermission('team.assign_permissions')}
                onEditPermissions={(m) => setPermissionsMember(m)}
                onAccept={handleAcceptInvitation}
                onDecline={handleDeclineInvitation}
                showOnceCode={showOnceCode}
                onDismissShowOnceCode={() => setShowOnceCode(null)}
              />
            )}

            {/* ── Hiring tab ───────────────────────────────────────── */}
            {tab === 'hiring' && bizId && canHire && (
              <HiringPipelineBoard key={workspaceScopeKey} employerType="business" businessId={bizId} />
            )}

            {/* ── Messages tab ─────────────────────────────────────── */}
            {tab === 'messages' && bizId && canAccessMessages && (
              <TabErrorBoundary key={workspaceScopeKey} label={t('businessHub.tabMessagesLabel')} resetKey="messages">
                {/* 289 (D-929): the support-conversation workspace, where the
                    escalation status for each conversation is shown. */}
                <div className="bh-support-link-block">
                  <Link className="bh-btn" to={`/support/agent/workspace?business=${bizId}`}>{t('businessHub.openSupportConversations')}</Link>
                </div>
                <MessagingWorkspace key={workspaceScopeKey} role="helper" businessId={bizId} embedded />
              </TabErrorBoundary>
            )}

            {/* ── Products tab ─────────────────────────────────────── */}
            {tab === 'products' && bizId && canAccessProducts && LAUNCH_VISIBILITY.businessHubProductCommerce && (
              <ProductManagement key={workspaceScopeKey} businessId={bizId} scopeKey={workspaceScopeKey} canManage={canManageProducts} canManageMarketplace={canManageProducts} canViewRetailEvidence={!loadingBiz&&currentRole==='owner'&&hasPermission('payouts.view')} />
            )}

            {/* ── Service Pricing tab ──────────────────────────────── */}
            {tab === 'service-pricing' && bizId && canEditBizProfile && (
              <PricingRulesManager businessId={bizId} />
            )}

            {/* ── Product Pricing tab ──────────────────────────────── */}
            {tab === 'product-pricing' && bizId && canEditBizProfile && (
              <ProductPricingManager businessId={bizId} />
            )}

            {/* ── Loyalty tab ──────────────────────────────────────── */}
            {tab === 'loyalty' && bizId && canEditBizProfile && (
              <CustomerLoyaltyManager businessId={bizId} />
            )}

            {/* ── Integrations tab ─────────────────────────────────── */}
            {tab === 'integrations' && bizId && currentRole === 'owner' && (
              <BusinessIntegrations key={workspaceScopeKey} businessId={bizId} />
            )}

            {/* ── Expense Tracker ──────────────────────────────────── */}
            {tab === 'expenses' && bizId && canEditBizProfile && (
              <ExpenseTracker businessId={bizId} />
            )}

            {/* ── Quote Builder ────────────────────────────────────── */}
            {tab === 'quotes' && bizId && canReadQuotes && (
              <QuoteBuilder key={workspaceScopeKey} businessId={bizId} scopeKey={workspaceScopeKey} canWrite={canWriteQuote} canSend={canSendQuote} canReadInvoice={financeAccess.invoiceRead} />
            )}

            {/* ── Recurring Billing ────────────────────────────────── */}
            {tab === 'recurring' && bizId && canEditBizProfile && (
              <RecurringBillingManager businessId={bizId} />
            )}

            {/* ── Staff Scheduler ──────────────────────────────────── */}
            {tab === 'staff' && bizId && canAccessStaff && (
              <StaffScheduler key={workspaceScopeKey} businessId={bizId} isManager={['owner','manager'].includes(currentRole)&&hasPermission('calendar.manage_all')} canViewAll={hasPermission('calendar.view_all')} canManageSelf={hasPermission('calendar.manage_self')} canViewPayroll={hasPermission('payroll.view')} restaurantExperience={isRestaurantBusiness} />
            )}

            {/* ── Review Manager ───────────────────────────────────── */}
            {tab === 'reviews-mgmt' && bizId && canEditBizProfile && (
              <ReviewManager businessId={bizId} />
            )}

            {/* ── Marketing Tools ──────────────────────────────────── */}
            {tab === 'marketing' && bizId && canEditBizProfile && (
              <MarketingTools businessId={bizId} />
            )}

            {/* ── Service Packages ─────────────────────────────────── */}
            {tab === 'packages' && bizId && canEditBizProfile && (
              <ServicePackagesManager businessId={bizId} />
            )}

            {/* ── Health Alerts ────────────────────────────────────── */}
            {tab === 'health' && bizId && canEditBizProfile && (
              <HealthAlertsDashboard businessId={bizId} />
            )}

            {/* ── Lead Pipeline ────────────────────────────────────── */}
            {tab === 'leads' && bizId && canEditBizProfile && (
              <LeadPipeline businessId={bizId} />
            )}

            {/* ── Message Templates ────────────────────────────────── */}
            {tab === 'msg-templates' && bizId && canEditBizProfile && (
              <MessageTemplatesManager businessId={bizId} />
            )}
            </Suspense>
            {!loadingBiz&&!workspaceMissing&&currentBiz?.id && (tab === 'team' || tab === 'my-work') && <Suspense fallback={null}><TeamReadiness key={String(currentBiz.id)} businessId={currentBiz.id}/></Suspense>}
            </section>
            </div>
          </>
        )}

        {/* ── Modal: Add Business ───────────────────────────────────── */}
        {modal === 'add-biz' && (
          <Suspense fallback={<WorkspaceDialogLoading onClose={closeModal} />}>
          <BusinessCreationWizard
            ownerId={user?.id}
            initialCountry={user?.country || 'US'}
            initialKind={requestedCreateKind}
            helperHandoff={searchParams.get('from') === 'helper'}
            onCancel={closeModal}
            onCreated={handleBusinessCreated}
          />
          </Suspense>
        )}

        <BusinessInvoiceDialogs
          modal={modal} canOpen={financeAccess.invoiceWrite} canWriteInvoice={canWriteInvoice}
          loadingBiz={loadingBiz} saving={saving} invoiceFormDirty={invoiceFormDirty}
          form={form} selected={selected} formErr={formErr} businessCurrency={currentBiz?.currency_code}
          closeModal={closeModal} openInvoiceEdit={openInvoiceEdit} fc={fc}
          updateLineItem={updateLineItem} removeLineItem={removeLineItem} addLineItem={addLineItem}
          calcTotals={calcTotals} handleSaveInvoice={handleSaveInvoice}
        />
        {modal === 'pay-inv' && tab === 'invoices' && canWriteInvoice && selected?.id &&
          workspaceScopeKey === invoiceEditScope.current && (
            <InvoicePaymentDialog key={JSON.stringify([workspaceScopeKey, selected.id])}
              businessId={bizId} invoiceId={selected.id} userId={user.id} onClose={() => { closeModal(); loadInvoices(); }}
              onComplete={message => { closeModal(); toast.success(message); loadInvoices(); }} />
          )}

        {/* ── Modal: Add / Edit Goal ────────────────────────────────── */}
        {(modal === 'add-goal' || modal === 'edit-goal') && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{modal === 'add-goal' ? t('businessHub.modalAddGoal') : t('businessHub.modalEditGoal')}</h2>
              <div className="bh-field"><label>{t('businessHub.fieldTitleRequired')}</label><input name="title" value={form.title || ''} onChange={fc} placeholder={t('businessHub.placeholderGoalTitle')} /></div>
              <div className="bh-field-row">
                <div className="bh-field">
                  <label>{t('businessHub.fieldType')}</label>
                  <select name="goal_type" value={form.goal_type || 'revenue'} onChange={fc}>
                    <option value="revenue">{t('businessHub.goalTypeRevenue')}</option>
                    <option value="profit">{t('businessHub.goalTypeProfit')}</option>
                    <option value="jobs">{t('businessHub.goalTypeJobs')}</option>
                    <option value="clients">{t('businessHub.goalTypeClients')}</option>
                    <option value="invoiced">{t('businessHub.goalTypeInvoiced')}</option>
                  </select>
                </div>
                <div className="bh-field">
                  <label>{t('businessHub.fieldPeriod')}</label>
                  <select name="period" value={form.period || 'monthly'} onChange={fc}>
                    <option value="weekly">{t('businessHub.periodWeekly')}</option>
                    <option value="monthly">{t('businessHub.periodMonthly')}</option>
                    <option value="quarterly">{t('businessHub.periodQuarterly')}</option>
                    <option value="yearly">{t('businessHub.periodYearly')}</option>
                  </select>
                </div>
              </div>
              <div className="bh-field-row">
                <div className="bh-field"><label>{t('businessHub.fieldTargetValueRequired')}</label><input type="number" name="target_value" value={form.target_value || ''} onChange={fc} min="0" step="0.01" /></div>
                <div className="bh-field"><label>{t('businessHub.fieldCurrentValue')}</label><input type="number" name="current_value" value={form.current_value ?? ''} onChange={fc} min="0" step="0.01" /></div>
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.20">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSaveGoal} disabled={saving} data-track="ui.83b215c0c9.21">{saving ? t('businessHub.btnSaving') : modal === 'add-goal' ? t('businessHub.btnAddGoal') : t('businessHub.btnSaveChanges')}</button>
              </div>
            </div>
          </div>
        )}

        {/* ── Modal: Mark Tax Paid ──────────────────────────────────── */}
        {modal === 'pay-tax' && selected && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{t('businessHub.modalRecordTaxPayment')}</h2>
              <p style={{ fontSize: '0.88rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>
                {t('businessHub.taxQuarterLabel', { quarter: selected.quarter, year: selected.tax_year, amount: fmt$(selected.estimated_tax, currency) })}
              </p>
              <div className="bh-field"><label>{t('businessHub.fieldAmountPaid')}</label><input type="number" name="amount" value={form.amount || ''} onChange={fc} min="0" step="0.01" /></div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.22">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleMarkTaxPaid} disabled={saving} data-track="ui.83b215c0c9.23">{saving ? t('businessHub.btnSaving') : t('businessHub.btnRecordPayment')}</button>
              </div>
            </div>
          </div>
        )}

        {modal === 'invite-member' && inviteDialogScope.current === workspaceScopeKey && tab === 'team' && teamReady && rosterScope === 'all' && hasPermission('team.invite') && (
          <TeamInviteDialog form={form} fc={fc} currentRole={currentRole} canViewPayroll={hasPermission('payroll.view')}
            jobRoles={teamReady ? jobRoles : []} formErr={formErr} saving={saving} closeModal={closeModal} handleInviteMember={handleInviteMember} />
        )}
        {roleChange && teamReady && rosterScope==='all' && hasPermission('team.assign_roles') && currentRole === 'owner' && (
          <TeamRoleChangeDialog roleChange={roleChange} onReasonChange={reason => setRoleChange({ ...roleChange, reason })}
            formErr={formErr} saving={saving} onClose={() => { setRoleChange(null); setFormErr(''); }} confirmChangeMemberRole={confirmChangeMemberRole} />
        )}
        {/* ── S-08: per-member permission overrides editor ──────────── */}
        {permissionsMember && teamReady && rosterScope==='all' && hasPermission('team.assign_roles') && hasPermission('team.assign_permissions') && tab === 'team' && (currentRole === 'owner' || currentRole === 'manager') && scopedMembers.some(m => m.id === permissionsMember.id && m.status === 'active') && (
          <Suspense fallback={<WorkspaceDialogLoading onClose={() => setPermissionsMember(null)} />}>
          <MemberPermissionsEditor
            businessId={bizId}
            key={`${workspaceScopeKey}:${permissionsMember.id}`}
            member={scopedMembers.find(m => m.id === permissionsMember.id)}
            onClose={() => setPermissionsMember(null)}
            onSaved={() => { setPermissionsMember(null); loadTeam(); }}
          />
          </Suspense>
        )}

        {(modal === 'add-service' || modal === 'edit-service') && contentModalCurrent() && (
          <BusinessServiceDialog modal={modal} form={form} fc={fc} setForm={setForm} saving={saving}
            dirty={contentDirty} formErr={formErr} onClose={closeModal} onSave={handleSaveService} />
        )}

        {/* ── Photo Modal ──────────────────────────────────────────────── */}
        {(modal === 'add-photo' || modal === 'edit-photo') && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{modal === 'add-photo' ? t('businessHub.modalAddPhoto') : t('businessHub.modalEditPhoto')}</h2>
              <div className="bh-field">
                <label>{t('businessHub.fieldPhotoURLRequired')}</label>
                <input type="url" name="url" value={form.url || ''} onChange={fc} placeholder={t('businessHub.placeholderPhotoURL')} />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldCaption')}</label>
                <input type="text" name="caption" value={form.caption || ''} onChange={fc} placeholder={t('businessHub.placeholderCaption')} />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldAltText')}</label>
                <input type="text" name="alt" value={form.alt || ''} onChange={fc} placeholder={t('businessHub.placeholderAltText')} />
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.30">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSavePhoto} disabled={saving} data-track="ui.83b215c0c9.31">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSavePhoto')}</button>
              </div>
            </div>
          </div>
        )}

        {/* ── Policy Modal ──────────────────────────────────────────────── */}
        {(modal === 'add-policy' || modal === 'edit-policy') && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{modal === 'add-policy' ? t('businessHub.modalAddPolicy') : t('businessHub.modalEditPolicy')}</h2>
              <div className="bh-field">
                <label>{t('businessHub.fieldPolicyTitleRequired')}</label>
                <input type="text" name="title" value={form.title || ''} onChange={fc} placeholder={t('businessHub.placeholderPolicyTitle')} />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldPolicyContentRequired')}</label>
                <textarea name="content" rows="5" value={form.content || ''} onChange={fc} placeholder={t('businessHub.placeholderPolicyContent')} />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldPolicyIcon')}</label>
                <input type="text" name="icon" value={form.icon || ''} onChange={fc} placeholder={t('businessHub.placeholderPolicyIcon')} />
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.32">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSavePolicy} disabled={saving} data-track="ui.83b215c0c9.33">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSavePolicy')}</button>
              </div>
            </div>
          </div>
        )}

        {/* ── FAQ Modal ────────────────────────────────────────────────── */}
        {(modal === 'add-faq' || modal === 'edit-faq') && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{modal === 'add-faq' ? t('businessHub.modalAddFAQ') : t('businessHub.modalEditFAQ')}</h2>
              <div className="bh-field">
                <label>{t('businessHub.fieldQuestionRequired')}</label>
                <input type="text" name="question" value={form.question || ''} onChange={fc} placeholder={t('businessHub.placeholderQuestion')} />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldAnswerRequired')}</label>
                <textarea name="answer" rows="5" value={form.answer || ''} onChange={fc} placeholder={t('businessHub.placeholderAnswer')} />
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.34">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSaveFAQ} disabled={saving} data-track="ui.83b215c0c9.35">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSaveFAQ')}</button>
              </div>
            </div>
          </div>
        )}

        {modal === 'edit-hours' && contentModalCurrent() && (
          <BusinessHoursDialog form={form} setForm={setForm} saving={saving} dirty={contentDirty}
            formErr={formErr} onClose={closeModal} onSave={handleSaveHours} />
        )}

        <PoweredByOxSteed />
      </div>
    </Frame>
  );
}

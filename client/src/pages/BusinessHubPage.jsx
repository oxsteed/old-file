import { Fragment, lazy, Suspense, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Link, useSearchParams, useParams, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import SectionLoadError from '../components/SectionLoadError';
import BusinessWorkspaceDialog from '../components/businessHub/BusinessWorkspaceDialog';
import useWorkspaceResource from '../hooks/useWorkspaceResource';
import { businessHubFinanceAccess, invoiceActions } from '../utils/businessHubFinanceAccess';
import LanguageSelector from '../components/LanguageSelector';
import ThemeToggle from '../components/ThemeToggle';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../api/authSessionEpoch';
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
import RoleMenu from '../components/businessHub/RoleMenu';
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
const RoleTemplates = lazyDefault(() => import('../components/businessHub/RoleTemplates'));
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
const PropertyOperationsTab = lazyDefault(() => import('../components/businessHub/PropertyOperationsTab'));
const TradesOperationsTab = lazyDefault(() => import('../components/businessHub/TradesOperationsTab'));
const BeautyOperationsTab = lazyDefault(() => import('../components/businessHub/BeautyOperationsTab'));
const CreativeOperationsTab = lazyDefault(() => import('../components/businessHub/CreativeOperationsTab'));
const ProfessionalOperationsTab = lazyDefault(() => import('../components/businessHub/ProfessionalOperationsTab'));
const ContinuityOperationsTab = lazyDefault(() => import('../components/businessHub/ContinuityOperationsTab'));
const TemplateWorkflowSystemTab = lazyDefault(() => import('../components/businessHub/TemplateWorkflowSystemTab'));
const BusinessProfileEditor = lazyDefault(() => import('../components/businessHub/BusinessProfileEditor'));
import {
  listBusinesses, updateBusiness, uploadBusinessPhotos,
  completeBusinessOnboarding,
  getAnalytics,
  listInvoices, getInvoice, createInvoice, updateInvoice, markInvoicePaid, deleteInvoice, sendInvoice,
  linkInvoicePayment, getInvoicePayments, unlinkInvoicePayment,
  getTax, refreshTax, markTaxPaid,
  listGoals, createGoal, updateGoal, deleteGoal,
  inviteMember, revokeMember, resendMemberInvite, expireMemberInvite, listJobRoles,
  listOffboardingRecords, rehireMember, approveRehire,
  listMyInvitations, acceptInvitation, declineInvitation,
  listManagedBusinesses,
  listVortexTokens, generateVortexToken, revokeVortexToken,
  getBusiness,
  getBusinessProfileForEditor,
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
  createBusinessProperty,
  listBusinessMaintenanceRequests,
  listBusinessProperties,
  updateMaintenanceRequest,
} from '../api/maintenanceRequests';
import {
  createAccessCode,
  listAccessCodes,
  revokeAccessCode,
  rotateAccessCode,
  approveMembership,
  denyMembership,
  removeMembership,
  getOffboardingPreview,
  changeMembershipRole,
  listMemberships,
} from '../api/vortex';
import { getPropertyOperationsWorkspace } from '../api/propertyOperations';
import { getTradesOperationsWorkspace } from '../api/tradesOperations';
import { getBeautyOperationsWorkspace } from '../api/beautyOperations';
import { getCreativeOperationsWorkspace } from '../api/creativeOperations';
import { getProfessionalOperationsWorkspace } from '../api/professionalOperations';
import { getContinuityOperationsWorkspace } from '../api/continuityOperations';
import { formatDate, formatMoney, detectLocale } from '../lib/format';
import { formatHubMinor, formatHubMajor } from '../utils/businessHubMoney';
import { normalizeCurrency } from '../shared/money';
import { getDefaultCurrency } from '../lib/countries';
import { isBusinessHubTabLaunched, LAUNCH_VISIBILITY } from '../utils/launchScope';
import { hasBusinessHubAccess } from '../utils/modeAccess';
import useAccessProjection from '../hooks/useAccessProjection';
import { investAccessFromProjection } from '../utils/invest';
import TabErrorBoundary from '../components/TabErrorBoundary';
const HiringPipelineBoard = lazyDefault(() => import('../components/careers/HiringPipelineBoard'));
import {
  profileFormFromBusiness,
  tagOwnedBusiness,
  mergeBusinessList,
  isBusinessPubliclyListed,
  businessFromEditorResponse,
  businessWorkspacePath,
  accountWorkspaceStorageKey,
  resolveBusinessHubSeedId,
} from '../utils/businessProfileForm';
import { normalizeWebsite, DESCRIPTION_MAX } from '../utils/businessProfileEditor';
import '../styles/BusinessHubPage.css';
import '../styles/FoodExperience.css';
import '../styles/FoodOperatorExperience.css';
import './food/OxsteedCreditPage.css';
import OxsteedCreditTopupPanel from '../components/credit/OxsteedCreditTopupPanel';
import { getBusinessCreditRevenue, listBusinessCreditTopupPage } from '../api/businesses';

// G-22: business-funded Credit tab content. The owner/manager names a
// member, records why the business is funding them, and pays with their own
// card; the member is credited once the payment clears. History below shows
// every funded top-up with its reason (the audit record).
function BusinessCreditFundingTab({ businessId, members, currency, canFund, scopeKey }) {
  const { t } = useTranslation();
  const { t: ct } = useTranslation('credit');
  const [historyOffset, setHistoryOffset] = useState(0);
  const read = useCallback(() => listBusinessCreditTopupPage(businessId, { offset: historyOffset }), [businessId, historyOffset]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, historyOffset]), enabled: true, read });
  const history = resource.data?.topups || [];
  const historyPage = resource.data?.pagination || null;
  const historyLoading = resource.status === 'loading';
  const historyError = resource.status !== 'ready' && !historyLoading;
  const loadHistory = resource.reload;
  const memberName = (topup) => {
    const m = (members || []).find((row) => String(row.user_id) === String(topup.recipientCustomerId));
    return m ? [m.first_name, m.last_name].filter(Boolean).join(' ') || m.member_email : topup.recipientCustomerId;
  };
  return (
    <div>
      {canFund && <OxsteedCreditTopupPanel
        currency={currency || 'USD'}
        businessFunding={{ businessId, members }}
        onCredited={loadHistory}
      />}
      <section className="bh-card" aria-labelledby="bh-credit-history">
        <h2 id="bh-credit-history">{t('businessHub.creditHistoryTitle')}</h2>
        {historyLoading ? <p className="bh-loading" role="status">{t('businessHub.loading')}</p> : historyError ? (
          <div role="alert">
            <p>{t('businessHub.creditHistoryLoadFailed')}</p>
            <button type="button" className="bh-btn" onClick={loadHistory} data-track="ui.83b215c0c9.119">{t('businessHub.creditRevenueRetry')}</button>
          </div>
        ) : history.length === 0 ? (
          <p>{t('businessHub.creditHistoryEmpty')}</p>
        ) : (
          <table className="bh-table">
            <thead><tr><th>{t('businessHub.creditHistoryMember')}</th><th>{t('businessHub.creditHistoryAmount')}</th><th>{t('businessHub.creditHistoryStatus')}</th><th>{t('businessHub.creditHistoryApproval')}</th><th>{t('businessHub.creditHistoryReason')}</th></tr></thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.id}>
                  <td>{memberName(row)}</td>
                  <td>{hubMinor(row.amountCents, row.currencyCode, t, row.currencyMinorUnits)}</td>
                  <td>{ct(`walletTopup.status.${row.status}`, { defaultValue: row.status })}</td>
                  <td>{row.fundingState ? ct(`walletTopup.fundingState_${row.fundingState}`, { defaultValue: row.fundingState }) : '-'}</td>
                  <td>{row.fundingReason || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!historyLoading && !historyError && historyPage?.offset > 0 && <button type="button" className="bh-btn" onClick={() => setHistoryOffset(Math.max(0, historyOffset - historyPage.limit))}>{t('reviewW11Learn.previousPage')}</button>}
        {!historyLoading && !historyError && historyPage?.hasMore && <button type="button" className="bh-btn" onClick={() => setHistoryOffset(historyPage.nextOffset)}>{t('reviewW11Learn.nextPage')}</button>}
      </section>
    </div>
  );
}

// Slice C item 15 (BO-15): the business owner's Credit revenue view —
// Credit received, settlements, payouts and participant status for this
// business, from GET /businesses/:id/credit-revenue. A failed load shows
// an error with a retry, never an empty state. Settlement and payout
// statuses use the credit namespace's localized status keys; participant
// types use the localized admin participant-type keys.
const CREDIT_REVENUE_SETTLEMENT_STATUS_KEY = {
  pending: 'statusPending',
  approved: 'statusApproved',
  paid: 'statusPaid',
  reversed: 'statusReversed',
  disputed: 'statusDisputed',
  voided: 'statusVoided',
};
const CREDIT_REVENUE_PAYOUT_STATUS_KEY = {
  none: 'statusNone',
  initiated: 'statusInitiated',
  paid: 'statusPaid',
  failed: 'statusFailed',
};
const CREDIT_REVENUE_PARTICIPANT_TYPE_KEY = {
  restaurant: 'adminParticipantTypeRestaurant',
  business: 'adminParticipantTypeBusiness',
  helper: 'adminParticipantTypeHelper',
  subscription_merchant: 'adminParticipantTypeSubscriptionMerchant',
  qr_merchant: 'adminParticipantTypeQrMerchant',
  delivery_merchant: 'adminParticipantTypeDeliveryMerchant',
  consulting_seller: 'adminParticipantTypeConsultingSeller',
  invoice_seller: 'adminParticipantTypeInvoiceSeller',
  product_seller: 'adminParticipantTypeProductSeller',
  rental_seller: 'adminParticipantTypeRentalSeller',
  logistics: 'adminParticipantTypeLogistics',
};
const CREDIT_REVENUE_PARTICIPANT_STATUS_KEY = {
  pending: 'creditApplyStatusPending',
  active: 'creditApplyStatusActive',
  suspended: 'creditApplyStatusSuspended',
  revoked: 'creditApplyStatusRevoked',
};

function BusinessCreditRevenueSection({ businessId, scopeKey }) {
  const { t } = useTranslation();
  const { t: ct } = useTranslation('credit');
  const [offset, setOffset] = useState(0);
  const read = useCallback(async () => {
    const data = await getBusinessCreditRevenue(businessId, { offset });
    if (String(data?.businessId) !== String(businessId) || !validFinancialRows(data.participants) || !validFinancialRows(data.settlements) || !validFinancialRows(data.totalsByCurrency) || !data.pagination || data.totalsScope !== 'all_business_settlements') throw new Error('Invalid Credit revenue response');
    return data;
  }, [businessId, offset]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, offset]), enabled: true, read });
  const revenue = resource.data;
  const loading = resource.status === 'loading';
  const error = resource.status !== 'ready' && !loading;
  const load = resource.reload;
  return (
    <section className="bh-card" aria-labelledby="bh-credit-revenue">
      <h2 id="bh-credit-revenue">{t('businessHub.creditRevenueTitle')}</h2>
      <p>{t('businessHub.creditRevenueIntro')}</p>
      {loading ? <p className="bh-loading" role="status">{t('businessHub.loading')}</p> : error ? (
        <div role="alert">
          <p>{t('businessHub.creditRevenueLoadFailed')}</p>
          <button type="button" className="bh-btn" onClick={load} data-track="ui.83b215c0c9.120">{t('businessHub.creditRevenueRetry')}</button>
        </div>
      ) : !revenue?.participants?.length && !revenue.totalsByCurrency.length && !revenue.settlements.length ? (
        <div>
          <p>{t('businessHub.creditRevenueApplyLead')}</p>
          <Link to="/credit/apply" className="bh-btn primary">{t('businessHub.creditRevenueApplyLink')}</Link>
        </div>
      ) : (
        <div>
          <ul>
            {revenue.participants.map((participant) => (
              <li key={participant.participantId}>
                {ct(CREDIT_REVENUE_PARTICIPANT_TYPE_KEY[participant.participantType] || 'adminParticipantTypeBusiness')}
                {' · '}
                {ct(CREDIT_REVENUE_PARTICIPANT_STATUS_KEY[participant.status] || 'creditApplyStatusPending')}
                {(participant.partnerStatus === 'suspended' || participant.partnerStatus === 'terminated') && (
                  <>
                    {' · '}
                    {ct(participant.partnerStatus === 'suspended' ? 'creditApplyPartnerSuspended' : 'creditApplyPartnerTerminated')}
                  </>
                )}
              </li>
            ))}
          </ul>
          <p>
            <Link to="/credit/apply">{t('businessHub.creditRevenueViewApplication')}</Link>
          </p>
          {revenue.totalsByCurrency.map((total) => (
            <div key={total.currencyCode ?? 'unknown'}>
              <h3>{total.currencyCode || t('businessHub.financialAmountUnavailable')}</h3>
              <dl>
                <div><dt>{t('businessHub.creditRevenueReceived')}</dt><dd>{hubMinor(total.receivedGrossCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
                <div><dt>{t('businessHub.creditRevenuePending')}</dt><dd>{hubMinor(total.pendingNetCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
                <div><dt>{t('businessHub.creditRevenuePaid')}</dt><dd>{hubMinor(total.paidNetCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
                <div><dt>{t('businessHub.creditRevenueReversed')}</dt><dd>{hubMinor(total.reversedNetCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
              </dl>
            </div>
          ))}
          <h3>{t('businessHub.creditRevenueSettlements')}</h3>
          {revenue.settlements?.length === 0 ? (
            <p>{t('businessHub.creditRevenueNoSettlements')}</p>
          ) : (
            <table className="bh-table">
              <thead><tr><th>{t('businessHub.creditRevenuePeriod')}</th><th>{t('businessHub.creditHistoryAmount')}</th><th>{t('businessHub.creditRevenueNet')}</th><th>{t('businessHub.creditHistoryStatus')}</th><th>{t('businessHub.creditRevenuePayout')}</th><th>{t('businessHub.creditRevenuePaidAt')}</th></tr></thead>
              <tbody>
                {revenue.settlements.map((settlement) => (
                  <tr key={settlement.id}>
                    <td>{fmtDate(settlement.periodStart)} – {fmtDate(settlement.periodEnd)}</td>
                    <td>{hubMinor(settlement.grossCents, settlement.currencyCode, t, settlement.currencyMinorUnits)}</td>
                    <td>{hubMinor(settlement.netCents, settlement.currencyCode, t, settlement.currencyMinorUnits)}</td>
                    <td>{ct(CREDIT_REVENUE_SETTLEMENT_STATUS_KEY[settlement.status] || 'statusPending')}</td>
                    <td>{ct(CREDIT_REVENUE_PAYOUT_STATUS_KEY[settlement.payoutStatus || 'none'] || 'statusNone')}</td>
                    <td>{settlement.paidAt ? fmtDate(settlement.paidAt) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {revenue.pagination?.offset > 0 && <button type="button" className="bh-btn" onClick={() => setOffset(Math.max(0, offset - revenue.pagination.limit))}>{t('reviewW11Learn.previousPage')}</button>}
          {revenue.pagination?.hasMore && <button type="button" className="bh-btn" onClick={() => setOffset(revenue.pagination.nextOffset)}>{t('reviewW11Learn.nextPage')}</button>}
        </div>
      )}
    </section>
  );
}

// ── formatters ────────────────────────────────────────────────────────────────
function validFinancialRows(rows) {
  return Array.isArray(rows) && rows.every(row => row && typeof row === 'object' && !Array.isArray(row));
}
function hubMinor(amount, currency, t, minorUnits) {
  return formatHubMinor(amount, currency, detectLocale(), minorUnits) ?? t('businessHub.financialAmountUnavailable');
}
function hubMajor(amount, currency, t, minorUnits) {
  return formatHubMajor(amount, currency, detectLocale(), minorUnits) ?? t('businessHub.financialAmountUnavailable');
}
function hubInvoicePreview(amount, currency, t) {
  const code = normalizeCurrency(currency);
  return code && Number.isFinite(amount) ? formatMoney(amount, { currency: code }) : t('businessHub.financialAmountUnavailable');
}
function fmt$(n, currency = 'USD') {
  return formatMoney(n, { currency });
}
function fmtDate(d) {
  if (!d) return '-';
  const dateOnly = String(d).split('T')[0];
  return formatDate(`${dateOnly}T00:00:00`, { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtMonth(m) {
  // m = "2025-03"
  if (!m) return '';
  const [y, mo] = m.split('-');
  return formatDate(new Date(+y, +mo - 1), { month: 'short', day: undefined, year: undefined });
}

// ── default forms ─────────────────────────────────────────────────────────────
const DEFAULT_INV_FORM   = {
  client_name: '', client_email: '', client_company: '',
  due_date: '', invoice_tax_rate: '', notes: '', status: 'draft',
  line_items: [{ description: '', quantity: 1, unit_price: '', type: 'item' }],
};
const DEFAULT_GOAL_FORM  = { title: '', goal_type: 'revenue', period: 'monthly', target_value: '', current_value: '' };

function WorkspaceDialogLoading({ onClose }) {
  const { t } = useTranslation();
  return <BusinessWorkspaceDialog title={t('businessHub.rooms.loadingWorkspace')} onClose={onClose}>
    <p role="status">{t('businessHub.rooms.loadingWorkspace')}</p>
    <div className="bh-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('businessHub.btnCancel')}</button></div>
  </BusinessWorkspaceDialog>;
}

// ── main component ────────────────────────────────────────────────────────────
export default function BusinessHubPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const { businessId: workspaceBusinessId } = useParams();
  const [workspaceQuery]=useSearchParams();
  const projection = useAccessProjection(user);

  // WP-104: the hub opens from the access projection only. While the
  // projection is still loading (null) the denied state below renders;
  // the projection is on by default and cached, so this is a first-load
  // flash, not a steady state.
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

  return <BusinessHubInner key={JSON.stringify([user.id,currentAuthEpoch(),workspaceBusinessId||workspaceQuery.get('biz')||''])} />;
}

function BusinessHubInner() {
  const { t } = useTranslation();
  // Item 13: the AI knowledge tab exists only while AI is verified available.
  const { isAvailable: capabilityAvailable } = useCapabilities();
  const aiAvailable = capabilityAvailable('aiSupport');
  const { t: accessT } = useTranslation('common');
  const { user } = useAuth();
  const storageKey = accountWorkspaceStorageKey(user?.id);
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
  const createdFromNav = useMemo(()=>{const row=location.state?.createdBusiness;return row?.user_id!=null&&String(row.user_id)===String(user.id)?tagOwnedBusiness(row):null;},[location.state?.createdBusiness,user.id]);
  const routeBusinessId = routeParams.businessId ? String(routeParams.businessId) : null;
  const requestedWorkspaceId=routeBusinessId||searchParams.get('biz')||null;
  const epoch=currentAuthEpoch();const listGeneration=useRef(0);
  const routeTab = routeParams.tab ? String(routeParams.tab) : null;
  const navigate = useNavigate();
  const [businesses, setBusinesses]   = useState([]);
  const [bizId, setBizId]             = useState(() => requestedWorkspaceId || (createdFromNav ? String(createdFromNav.id) : '') || localStorage.getItem(storageKey) || '');
  const [calendarFocus, setCalendarFocus] = useState('all');
  const [requestedTab, setTab]                 = useState(() => routeTab || searchParams.get('tab') || 'overview');
  const [loadingBiz, setLoadingBiz]   = useState(true);
  const [ownedListError,setOwnedListError]=useState(false);

  const currentBiz  = businesses.find(b => String(b.id) === String(bizId));
  const workspaceMissing = Boolean(
    requestedWorkspaceId
    && !loadingBiz
    && !businesses.some((b) => String(b.id) === requestedWorkspaceId)
  );
  const currentRole = currentBiz?._role || null;
  const hasPermission = code => currentRole === 'owner' || currentBiz?.permissions?.includes(code) === true;
  const canEditBizProfile = ['owner', 'manager'].includes(currentRole) && hasPermission('business.edit_profile');
  // D-2171 (BO-A4): customers.edit_notes holders (representative/support by
  // default) reach the clients tab scoped to what they can see; status,
  // customer linking and archive stay owner/manager in the tab itself.
  const canAccessClients = canEditBizProfile
    || (hasPermission('customers.edit_notes')
      && (hasPermission('customers.view_all') || hasPermission('customers.view_assigned')));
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
  const financeScope = JSON.stringify([user?.id, epoch, bizId, currentRole, [...(Array.isArray(currentBiz?.permissions) ? currentBiz.permissions : [])].sort(), currentBiz?.is_active !== false]);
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
    ? ['messages', 'team', 'staff', 'hiring']
    : serviceBusinessTabs;
  const visibleTabs = candidateTabs
    .filter((tb) => isBusinessHubTabLaunched(tb) || (isRestaurantBusiness && tb === 'staff'))
    .filter((tb) => {
      if (tb === 'workflow' && !canEditBizProfile) return false;
      if (['profile', 'media'].includes(tb) && !canEditBizProfile) return false;
      if (tb === 'clients' && !canAccessClients) return false;
      if (contentTabIds.includes(tb) && !canEditBizProfile) return false;
      if (['booking-services','appointments','products','service-pricing','product-pricing'].includes(tb) && !canEditBizProfile) return false;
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
      if (['property-ops','trades-ops','beauty-ops','creative-ops','professional-ops','continuity-ops','expenses','quotes','recurring','staff','reviews-mgmt','marketing','waitlist','packages','health','leads','msg-templates'].includes(tb) && !canEditBizProfile) return false;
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
  const invalidRequestedTab = Boolean(
    currentBiz && !loadingBiz
    && !visibleTabs.includes(aliasedTab)
    && !deniedTabs.includes(aliasedTab)
  ) ? requestedTab : null;

  // modal state
  const [modal, setModal]     = useState(null); // 'add-biz' | 'add-inv' | 'edit-inv' | 'pay-inv' | 'add-goal' | 'edit-goal' | 'pay-tax'
  const [jobRoles, setJobRoles] = useState([]);
  const [roleChange, setRoleChange] = useState(null); // { member, newRole, reason } — S-09 confirmation
  const [selected, setSelected] = useState(null);
  const [form, setForm]       = useState({});
  const [saving, setSaving]   = useState(false);
  const [formErr, setFormErr] = useState('');
  const requestedCreateKind = ['restaurant', 'service'].includes(searchParams.get('create'))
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
  const readInvoices = useCallback(async () => {
    const data = await listInvoices(bizId, { offset: invoiceOffset });
    if (!validFinancialRows(data?.invoices) || !data?.summary || typeof data.summary !== 'object' || !['draft','sent','paid','overdue'].every(key => { const value = data.summary[key]; return (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 0; })) throw new Error('Invalid invoice response');
    return data;
  }, [bizId, invoiceOffset]);
  const invoiceResource = useWorkspaceResource({
    scopeKey: JSON.stringify([financeScope, invoiceOffset]),
    enabled: Boolean(bizId && tab === 'invoices' && !loadingBiz && financeAccess.invoiceRead),
    read: readInvoices,
  });
  const loadInvoices = invoiceResource.reload;
  const invoiceEditRequest = useRef(0);
  const invoiceFormSubmitting = useRef(false);
  const invoiceMutation = useRef(null);
  const [pendingInvoiceAction, setPendingInvoiceAction] = useState(null);
  const invoiceEditBaseline = useRef(null);
  const invoiceEditScope = useRef(null);
  const mountedInvoiceScope = useRef({ financeScope, allowed: financeAccess.invoiceWrite, tab });
  mountedInvoiceScope.current = { financeScope, allowed: financeAccess.invoiceWrite, tab };
  useEffect(() => () => { invoiceEditRequest.current += 1; }, []);
  useEffect(() => {
    if (['add-inv','edit-inv','edit-inv-loading','edit-inv-error','pay-inv'].includes(modal) && !loadingBiz && (!financeAccess.invoiceWrite || tab !== 'invoices' || invoiceEditScope.current !== financeScope)) {
      invoiceEditRequest.current += 1;
      setModal(null); setSelected(null); setFormErr('');
    }
  }, [financeScope, tab, loadingBiz, financeAccess.invoiceWrite, modal]);
  const [taxData, setTaxData]       = useState(null);
  const [taxLoading, setTaxLoading] = useState(false);
  const [goals, setGoals]           = useState([]);
  const [goalsLoading, setGoalsLoading] = useState(false);
  const [maintenanceData, setMaintenanceData] = useState({ requests: [], stats: null });
  const [maintenanceLoading, setMaintenanceLoading] = useState(false);
  const [propertyOpsData, setPropertyOpsData] = useState(null);
  const [propertyOpsLoading, setPropertyOpsLoading] = useState(false);
  const [tradesOpsData, setTradesOpsData] = useState(null);
  const [tradesOpsLoading, setTradesOpsLoading] = useState(false);
  const [beautyOpsData, setBeautyOpsData] = useState(null);
  const [beautyOpsLoading, setBeautyOpsLoading] = useState(false);
  const [creativeOpsData, setCreativeOpsData] = useState(null);
  const [creativeOpsLoading, setCreativeOpsLoading] = useState(false);
  const [professionalOpsData, setProfessionalOpsData] = useState(null);
  const [professionalOpsLoading, setProfessionalOpsLoading] = useState(false);
  const [continuityOpsData, setContinuityOpsData] = useState(null);
  const [continuityOpsLoading, setContinuityOpsLoading] = useState(false);

  // team tab
  const [members, setMembers]             = useState([]);
  const [permissionsMember, setPermissionsMember] = useState(null); // S-08 overrides editor
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersRead,setMembersRead]=useState("idle");
  const [invitations, setInvitations]     = useState([]);
  const [managedBiz, setManagedBiz]       = useState([]);
  // S-11: offboarding history + rehire.
  const [offboardingRecords, setOffboardingRecords] = useState([]);
  // 297 (G5-34): the summary of the removal just performed, shown
  // until the next team reload replaces it.
  const [lastOffboarding, setLastOffboarding] = useState(null);

  // vortex tokens
  const [vortexTokens, setVortexTokens]   = useState([]);
  const [tokenForm, setTokenForm]         = useState({ role: 'representative', expires_in: '7d' });
  const [generatingToken, setGeneratingToken] = useState(false);
  const [accessCodes, setAccessCodes]     = useState([]);
  // D-3000: secondary team reads fail named, never as empty lists.
  const [teamSectionErrors, setTeamSectionErrors] = useState({});
  const [managedListError, setManagedListError] = useState(false);
  const [accessCodeForm, setAccessCodeForm] = useState({ role: 'employee', label: '', requires_approval: true, max_uses: '', expires_in_days: '' });
  const [generatingAccessCode, setGeneratingAccessCode] = useState(false);
  const [showOnceCode, setShowOnceCode] = useState(null); // { code, label, role } — shown once after create/rotate

  // profile tab
  const [profileForm, setProfileForm] = useState(null);   // null = not loaded
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving]   = useState(false);
  const [profileErr, setProfileErr]         = useState('');
  const profileLifecycle = useRef({ mounted: true, request: null });
  useEffect(() => {
    const lifecycle = profileLifecycle.current;
    lifecycle.mounted = true;
    return () => { lifecycle.mounted = false; lifecycle.request = null; };
  }, []);

  // content tabs (services, gallery, policies, faqs, hours, skills)
  const [services, setServices]             = useState([]);
  const [servicesLoading, setServicesLoading] = useState(false);
  const [gallery, setGallery]               = useState([]);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [policies, setPolicies]             = useState([]);
  const [policiesLoading, setPoliciesLoading] = useState(false);
  const [faqs, setFAQs]                     = useState([]);
  const [faqsLoading, setFAQsLoading]       = useState(false);
  const [hours, setHours]                   = useState([]);
  const [hoursLoading, setHoursLoading]     = useState(false);
  const [skills, setSkills]                 = useState([]);
  const [skillsLoading, setSkillsLoading]   = useState(false);
  const [logoPreview, setLogoPreview]     = useState(null);
  const [coverPreview, setCoverPreview]   = useState(null);
  const [logoFile, setLogoFile]           = useState(null);
  const [coverFile, setCoverFile]         = useState(null);
  // Snapshot of helper-linked fields from last loadProfile - omit from PUT when unchanged
  // so the server skips helper_profiles UPSERT (see businessController updateBusiness).
  const profileFieldsBaselineRef = useRef(null);

  const seedBusinessFromId = useCallback(async (id) => {
    if (!id) return null;
    try {
      const result=await getBusiness(id);
      const row=result?.business||result;
      if(String(row?.id)!==String(id)||row?.user_id==null||String(row.user_id)!==String(user.id))return null;
      return businessFromEditorResponse(result);
    } catch {
      return null;
    }
  }, [user.id]);

  // ── load businesses (owned + managed) ───────────────────────────────────
  // /business-hub has no route id — seed from oxs:bh:lastBusinessId the same
  // way /business/:id/workspace seeds from routeBusinessId, so a list 500
  // (e.g. food_restaurants join lag) does not dead-end the hub.
  const loadBusinesses = useCallback(async () => {
    const request=++listGeneration.current;
    const current=()=>request===listGeneration.current&&isCurrentAuthEpoch(epoch);
    setLoadingBiz(true);setOwnedListError(false);setManagedListError(false);
    try {
      const [ownedResult,managedResult]=await Promise.allSettled([listBusinesses(),listManagedBusinesses()]);
      if(!current())return;
      const listFailed=ownedResult.status!=='fulfilled'||!Array.isArray(ownedResult.value);
      const managedFailed=managedResult.status!=='fulfilled'||!Array.isArray(managedResult.value);
      const owned=listFailed?[]:ownedResult.value,managed=managedFailed?[]:managedResult.value;
      setOwnedListError(listFailed);setManagedListError(managedFailed);
      const ownedTagged=owned.map(row=>({...row,_role:'owner'}));
      const seen=new Set(ownedTagged.map(row=>String(row.id)));
      let merged=mergeBusinessList([], [...ownedTagged,...managed.filter(row=>!seen.has(String(row.id))).map(row=>({...row,_role:row.role}))]);
      const savedLs=localStorage.getItem(storageKey);
      const seedId=resolveBusinessHubSeedId({routeBusinessId:requestedWorkspaceId,lastBusinessId:savedLs});
      if(seedId&&!merged.some(row=>String(row.id)===String(seedId))){
        const fetched=await seedBusinessFromId(seedId);
        if(!current())return;
        if(fetched)merged=mergeBusinessList(merged,[fetched]);
      }
      if(!current())return;
      setBusinesses(merged);
      if(requestedWorkspaceId&&!merged.some(row=>String(row.id)===String(requestedWorkspaceId))){
        setBizId(''); // explicit URL never silently switches to a different tenant
      }else if(!merged.length){
        setBizId('');if(!listFailed&&!managedFailed)localStorage.removeItem(storageKey);
        setAnalytics(null);setAnalyticsError(false);setInvoiceOffset(0);setTaxData(null);
        setGoals([]);setMaintenanceData({requests:[],stats:null});setMembers([]);setVortexTokens([]);setAccessCodes([]);
      }else{
        const fromLs=savedLs&&merged.some(row=>String(row.id)===String(savedLs))?String(savedLs):null;
        const chosen=requestedWorkspaceId||fromLs||String(merged[0].id);
        setBizId(chosen);localStorage.setItem(storageKey,chosen);
      }
    }catch{
      if(current()){setOwnedListError(true);setBusinesses([]);setBizId('');}
    }finally{if(current())setLoadingBiz(false);}
  }, [t,requestedWorkspaceId,seedBusinessFromId,storageKey,epoch]);

  useEffect(() => {loadBusinesses();return()=>{listGeneration.current++;};},[loadBusinesses]);

  // G5-31 (299): the member's access can change while the hub is open
  // (removed elsewhere, role changed, re-added). Refetch on focus and
  // on the access-changed event so the list never keeps showing a
  // business the member can no longer open.
  useEffect(() => {
    const refetch = () => { loadBusinesses(); };
    window.addEventListener('focus', refetch);
    window.addEventListener(ACCESS_CHANGED_EVENT, refetch);
    return () => {
      window.removeEventListener('focus', refetch);
      window.removeEventListener(ACCESS_CHANGED_EVENT, refetch);
    };
  }, [loadBusinesses]);

  useEffect(() => {
    const b = searchParams.get('biz');
    if (routeBusinessId||!b||!businesses.length||loadingBiz) return;
    if (!businesses.some(x => String(x.id) === String(b))) return;
    if (String(bizId) === String(b)) return;
    setBizId(String(b));
    localStorage.setItem(storageKey, String(b));
  }, [searchParams,businesses,bizId,storageKey,routeBusinessId,loadingBiz]);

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
    setTab(urlTab);
  }, [searchParams, requestedTab, routeBusinessId]);

  useEffect(() => {
    // Only mirror tab into ?tab= when we're on /business-hub (legacy URL).
    // When on /business/:id/workspace, the tab lives in the path itself.
    if (routeBusinessId) return;
    const urlTab = searchParams.get('tab') || 'overview';
    if (urlTab === tab) return;
    const n = new URLSearchParams(searchParams);
    if (tab === 'overview') n.delete('tab');
    else n.set('tab', tab);
    setSearchParams(n, { replace: true });
  }, [tab, searchParams, setSearchParams, routeBusinessId]);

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
    if (routeTab && routeTab !== tab) setTab(routeTab);
  }, [routeBusinessId, routeTab, loadingBiz, businesses, navigate]); // intentionally ignore bizId/tab to avoid feedback loop

  // When the user switches tab via in-page controls AND we're already on this
  // business's workspace URL, push the new path so refresh/back/share works.
  // Do not rewrite the path while bizId is ahead of the URL (create/switch) —
  // that race used to clobber /workspace/profile down to /workspace.
  useEffect(() => {
    if (!routeBusinessId) return;
    if (!bizId) return;
    if (String(bizId) !== String(routeBusinessId)) return;
    const desiredPath = businessWorkspacePath(bizId, tab);
    if (window.location.pathname !== desiredPath) {
      navigate(desiredPath, { replace: true, state: location.state });
    }
  }, [bizId, tab, routeBusinessId, navigate, location.state]);

  // Legacy /business-hub alias → canonical /business/:id/workspace once we
  // have a resolved bizId (from list, LS seed, or create). Keep hub URL while
  // ?create= is open so the wizard still mounts on the alias route.
  useEffect(() => {
    if (routeBusinessId) return;
    if (loadingBiz) return;
    if (!bizId) return;
    if (searchParams.get('create')) return;
    const desiredPath = businessWorkspacePath(bizId, tab);
    if (window.location.pathname !== desiredPath) {
      navigate(desiredPath, { replace: true, state: location.state });
    }
  }, [routeBusinessId, loadingBiz, bizId, tab, searchParams, navigate, location.state]);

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

  const loadMaintenance = useCallback(async () => {
    if (!bizId) return;
    setMaintenanceLoading(true);
    try {
      setMaintenanceData(await listBusinessMaintenanceRequests(bizId));
    } catch {
      toast.error('Could not load maintenance requests');
    } finally {
      setMaintenanceLoading(false);
    }
  }, [bizId]);

  const loadPropertyOperations = useCallback(async () => {
    if (!bizId) return;
    setPropertyOpsLoading(true);
    try {
      setPropertyOpsData(await getPropertyOperationsWorkspace(bizId));
    } catch {
      toast.error('Could not load property operations');
    } finally {
      setPropertyOpsLoading(false);
    }
  }, [bizId]);

  const loadTradesOperations = useCallback(async () => {
    if (!bizId) return;
    setTradesOpsLoading(true);
    try {
      setTradesOpsData(await getTradesOperationsWorkspace(bizId));
    } catch {
      toast.error('Could not load trades operations');
    } finally {
      setTradesOpsLoading(false);
    }
  }, [bizId]);

  const loadBeautyOperations = useCallback(async () => {
    if (!bizId) return;
    setBeautyOpsLoading(true);
    try {
      setBeautyOpsData(await getBeautyOperationsWorkspace(bizId));
    } catch {
      toast.error('Could not load beauty operations');
    } finally {
      setBeautyOpsLoading(false);
    }
  }, [bizId]);

  const loadCreativeOperations = useCallback(async () => {
    if (!bizId) return;
    setCreativeOpsLoading(true);
    try {
      setCreativeOpsData(await getCreativeOperationsWorkspace(bizId));
    } catch {
      toast.error('Could not load creative operations');
    } finally {
      setCreativeOpsLoading(false);
    }
  }, [bizId]);

  const loadProfessionalOperations = useCallback(async () => {
    if (!bizId) return;
    setProfessionalOpsLoading(true);
    try {
      setProfessionalOpsData(await getProfessionalOperationsWorkspace(bizId));
    } catch {
      toast.error('Could not load professional operations');
    } finally {
      setProfessionalOpsLoading(false);
    }
  }, [bizId]);

  const loadContinuityOperations = useCallback(async () => {
    if (!bizId) return;
    setContinuityOpsLoading(true);
    try {
      setContinuityOpsData(await getContinuityOperationsWorkspace(bizId));
    } catch {
      toast.error('Could not load continuity operations');
    } finally {
      setContinuityOpsLoading(false);
    }
  }, [bizId]);

  const loadTeam = useCallback(async () => {
    if (!bizId) return;
    setMembersLoading(true);setMembersRead("loading");
    try {
      // D-3000: each secondary read settles on its own. A failure keeps
      // the stale rows and raises a named section error with retry; it
      // never replaces tokens, codes, roles, or history with empty.
      const errors = {};
      const settle = (key, promise) => promise.catch(() => { errors[key] = true; return null; });
      const [m, inv, managed, tokens, codes, roles, offboarding] = await Promise.all([
        listMemberships(bizId),
        listMyInvitations(),
        settle('managed', listManagedBusinesses()),
        LAUNCH_VISIBILITY.businessHubVortexAccess ? settle('tokens', listVortexTokens(bizId)) : Promise.resolve([]),
        LAUNCH_VISIBILITY.businessHubVortexAccess ? settle('codes', listAccessCodes(bizId)) : Promise.resolve([]),
        settle('roles', listJobRoles(bizId)),
        settle('offboarding', listOffboardingRecords(bizId)),
      ]);
      setTeamSectionErrors(errors);
      if (roles) setJobRoles(roles);
      if (offboarding) setOffboardingRecords(offboarding);
      // listMemberships returns user_email; the team table expects member_email.
      setMembers(m.map((row) => ({ ...row, member_email: row.member_email || row.user_email })));
      setInvitations(inv);
      if (managed) setManagedBiz(managed);
      if (tokens) setVortexTokens(tokens);
      if (codes) setAccessCodes(codes);
      setMembersRead("ready");
    } catch { setMembers([]);setMembersRead("error");toast.error(t('businessHub.toastLoadTeamFail')); }
    finally { setMembersLoading(false); }
  }, [bizId, t]);

  const loadProfile = useCallback(async ({ force = false } = {}) => {
    const lifecycle = profileLifecycle.current;
    if (!bizId || !lifecycle.mounted) return;
    const previous = lifecycle.request;
    if (previous?.businessId === String(bizId)
      && (previous.pending || (previous.loaded && !force))) return;
    const retained = previous?.businessId === String(bizId) && previous.loaded;
    const request = { businessId: String(bizId), pending: true, loaded: Boolean(retained) };
    lifecycle.request = request;
    const current = () => lifecycle.mounted && lifecycle.request === request;
    setProfileLoading(true);
    setProfileErr('');
    try {
      const data = await getBusinessProfileForEditor(bizId);
      if (!current()) return;
      const biz = data.business;
      const nextForm = profileFormFromBusiness(biz);
      setProfileForm(nextForm);
      profileFieldsBaselineRef.current = {
        profile_headline: nextForm.profile_headline,
        service_radius_miles: nextForm.service_radius_miles,
      };
      setLogoPreview(biz.logo_url || null);
      setCoverPreview(biz.cover_photo_url || null);
      setLogoFile(null);
      setCoverFile(null);
      request.loaded = true;
    } catch {
      if (!current()) return;
      // A listing can omit editable fields. Do not treat it as a complete
      // profile after a failed editor read and then save those omissions.
      if (!retained) setProfileForm(null);
      setProfileErr(t('businessHub.errorProfileLoad'));
    }
    finally { if (current()) { request.pending = false; setProfileLoading(false); } }
  }, [bizId, t]);

  const handleSaveProfile = useCallback(async () => {
    const lifecycle = profileLifecycle.current;
    if (!profileForm || !lifecycle.mounted) return false;
    setProfileSaving(true);
    setProfileErr('');
    try {
      if (logoFile || coverFile) {
        await uploadBusinessPhotos(bizId, logoFile || null, coverFile || null);
      }
      const photoPatch = {};
      if (!logoFile) {
        if (profileForm.logo_url)
          photoPatch.logo_url = profileForm.logo_url;
        else
          photoPatch.clear_logo_url = true;
      }
      if (!coverFile) {
        if (profileForm.cover_photo_url)
          photoPatch.cover_photo_url = profileForm.cover_photo_url;
        else
          photoPatch.clear_cover_photo_url = true;
      }
      const bl = profileFieldsBaselineRef.current;
      const body = {
        business_name:        profileForm.business_name       || undefined,
        business_type:        profileForm.business_type       || undefined,
        description:          String(profileForm.description ?? '').slice(0, DESCRIPTION_MAX),
        phone:                profileForm.phone ?? '',
        website:              normalizeWebsite(profileForm.website),
        address_street:       profileForm.address_street ?? '',
        address_city:         profileForm.address_city ?? '',
        address_state:        profileForm.address_state ?? '',
        address_zip:          profileForm.address_zip ?? '',
        address_country:      profileForm.address_country || 'US',
        show_services:        profileForm.show_services !== false,
        show_gallery:         profileForm.show_gallery !== false,
        show_hours:           profileForm.show_hours !== false,
        show_policies:        profileForm.show_policies !== false,
        show_faqs:            profileForm.show_faqs !== false,
        ...photoPatch,
      };
      if (bl) {
        const curHeadline = profileForm.profile_headline ?? '';
        if (String(curHeadline) !== String(bl.profile_headline))
          body.profile_headline = curHeadline;
        const curR = profileForm.service_radius_miles;
        const curRadiusStr = curR === '' || curR == null ? '' : String(curR);
        const blR = bl.service_radius_miles;
        const blRadiusStr = blR === '' || blR == null ? '' : String(blR);
        if (curRadiusStr !== blRadiusStr) {
          body.service_radius_miles =
            curR === '' || curR == null ? null : parseFloat(curR);
        }
      }
      if (!lifecycle.mounted) return false;
      await updateBusiness(bizId, body);
      if (!lifecycle.mounted) return true;
      toast.success(t('businessHub.toastProfileSaved'));
      setLogoFile(null);
      setCoverFile(null);
      await loadProfile({ force: true });
      return true;
    } catch (e) {
      if (lifecycle.mounted) setProfileErr(e?.response?.data?.error || t('businessHub.errorProfileSave'));
      return false;
    } finally {
      if (lifecycle.mounted) setProfileSaving(false);
    }
  }, [bizId, profileForm, logoFile, coverFile, loadProfile, t]);

  // Content tab loading functions
  const loadServices = useCallback(async () => {
    if (!bizId) return;
    setServicesLoading(true);
    try { setServices(await listBusinessServices(bizId)); }
    catch { setServices([]); toast.error(t('businessHub.errorLoadServices')); }
    finally { setServicesLoading(false); }
  }, [bizId, t]);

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

  const loadHours = useCallback(async () => {
    if (!bizId) return;
    setHoursLoading(true);
    try { setHours(await listBusinessHours(bizId)); }
    catch { setHours([]); toast.error(t('businessHub.errorLoadHours')); }
    finally { setHoursLoading(false); }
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
      loadServices();
      loadGallery();
      loadFAQs();
      loadHours();
      loadTeam();
    }
    else if (tab === 'services') loadServices();
    else if (tab === 'gallery') loadGallery();
    else if (tab === 'policies') loadPolicies();
    else if (tab === 'faqs') loadFAQs();
    else if (tab === 'property-ops') loadPropertyOperations();
    else if (tab === 'trades-ops') loadTradesOperations();
    else if (tab === 'beauty-ops') loadBeautyOperations();
    else if (tab === 'creative-ops') loadCreativeOperations();
    else if (tab === 'professional-ops') loadProfessionalOperations();
    else if (tab === 'continuity-ops') loadContinuityOperations();
    else if (tab === 'calendar') loadHours();
    else if (tab === 'skills') loadSkills();
    else if (tab === 'ai') { /* AI tab loads its own data */ }
    // Invoice room has its own scoped lifecycle.
    else if (tab === 'tax') loadTax();
    else if (tab === 'goals') {
      loadGoals();
      loadAnalytics();
    }
    else if (tab === 'maintenance') loadMaintenance();
    else if (tab === 'team') loadTeam();
    // Slice C item 16 (BO-14): the Credit tab needs the same team roster
    // the Team tab loads — without this, opening /workspace/credit by
    // direct link passes members=[] to the funding panel and history rows
    // show raw recipient UUIDs. The revenue section above loads its own
    // data; members are the only shared dependency.
    else if (tab === 'credit') loadTeam();
  }, [loadingBiz, businesses, bizId, tab, loadProfile, loadServices, loadGallery, loadPolicies, loadFAQs, loadHours, loadSkills, loadAnalytics, loadTax, loadGoals, loadMaintenance, loadPropertyOperations, loadTradesOperations, loadBeautyOperations, loadCreativeOperations, loadProfessionalOperations, loadContinuityOperations, loadTeam]);

  // ── switcher ──────────────────────────────────────────────────────────────
  function handleSwitchBiz(id) {
    if(!businesses.some(row=>String(row.id)===String(id)))return;
    localStorage.setItem(storageKey, id);
    setAnalyticsLoading(true);
    setAnalytics(null); setAnalyticsError(false); setInvoiceOffset(0); setTaxData(null); setGoals([]); setMaintenanceData({ requests: [], stats: null }); setPropertyOpsData(null); setTradesOpsData(null); setBeautyOpsData(null); setCreativeOpsData(null); setProfessionalOpsData(null); setContinuityOpsData(null);
    setMembersLoading(true);
    setMembers([]);
    navigate(businessWorkspacePath(id, tab), { replace: true, state: location.state });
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
    setTab(nextTab);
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
    invoiceEditScope.current = financeScope;
    invoiceEditBaseline.current = fields;
    setSelected(row || null); setForm(fields); setFormErr(''); setModal(kind);
  }
  async function openInvoiceEdit(row) {
    if (!canWriteInvoice || !invoiceActions(row, true).edit) return;
    const request = ++invoiceEditRequest.current;
    const key = financeScope;
    invoiceEditScope.current = key;
    setFormErr(''); setSelected(null); setModal('edit-inv-loading');
    const current = () => request === invoiceEditRequest.current && mountedInvoiceScope.current.financeScope === key && mountedInvoiceScope.current.allowed && mountedInvoiceScope.current.tab === 'invoices';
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
    if (!canWriteInvoice || saving || invoiceFormSubmitting.current || invoiceEditScope.current !== financeScope) return;
    if (!form.client_name?.trim()) { setFormErr(t('businessHub.errClientNameRequired')); return; }
    if (!form.due_date) { setFormErr(t('businessHub.errDueDateRequired')); return; }
    const draft = modal === 'add-inv' || selected?.status === 'draft';
    const baseline = invoiceEditBaseline.current;
    const moneyChanged = modal === 'add-inv' || (draft && (
      JSON.stringify(form.line_items) !== JSON.stringify(baseline?.line_items) ||
      String(form.invoice_tax_rate ?? '') !== String(baseline?.invoice_tax_rate ?? '')
    ));
    const items = (form.line_items || []).filter(li => li.description?.trim());
    if (moneyChanged && !items.length) { setFormErr(t('businessHub.errLineItemRequired')); return; }
    invoiceFormSubmitting.current = true; setSaving(true);
    try {
      const payload = {
        client_name: form.client_name, client_email: form.client_email, client_company: form.client_company,
        due_date: form.due_date, notes: form.notes,
      };
      if (modal === 'add-inv') payload.status = 'draft';
      if (moneyChanged) {
        payload.invoice_tax_rate = form.invoice_tax_rate !== '' && form.invoice_tax_rate != null ? parseFloat(form.invoice_tax_rate) : undefined;
        payload.line_items = items.map(li => ({
          description: li.description, quantity: parseFloat(li.quantity) || 1,
          unit_price: parseFloat(li.unit_price) || 0,
          type: ['item', 'discount', 'fee'].includes(li.type) ? li.type : 'item',
        }));
      }
      if (modal === 'add-inv') {
        await createInvoice(bizId, payload);
        toast.success(t('businessHub.toastInvoiceCreated'));
      } else {
        await updateInvoice(bizId, selected.id, payload);
        toast.success(t('businessHub.toastInvoiceUpdated'));
      }
      closeModal();
      await loadInvoices();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastInvoiceSaveFail')); }
    finally { invoiceFormSubmitting.current = false; setSaving(false); }
  }

  async function handleMarkInvoicePaid() {
    if (!canWriteInvoice || saving || invoiceFormSubmitting.current || invoiceEditScope.current !== financeScope || !invoiceActions(selected, true).pay) return;
    invoiceFormSubmitting.current = true; setSaving(true);
    try {
      const proof = String(form.paymentProofReference || '').trim();
      if (!proof) {
        setFormErr(t('businessHub.invoicePaymentProofRequired'));
        return;
      }
      await markInvoicePaid(bizId, selected.id, {
        amount: form.amount ? parseFloat(form.amount) : undefined,
        paymentProofReference: proof,
        paymentProofAttachment: form.paymentProofAttachment || undefined,
      });
      toast.success(t('businessHub.toastInvoicePaid'));
      closeModal();
      await loadInvoices();
    } catch (e) {
      const code = e?.response?.data?.code;
      if (code === 'invoice_mark_paid_second_approver_required') {
        setFormErr(t('businessHub.invoiceMarkPaidSecondApprover'));
      } else {
        setFormErr(e?.response?.data?.error || t('businessHub.toastGenericFail'));
      }
    } finally {
      invoiceFormSubmitting.current = false; setSaving(false);
    }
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

  async function handleSendInvoice(inv) {
    if (!canWriteInvoice || invoiceMutation.current || !invoiceActions(inv, true).send) return;
    invoiceMutation.current = inv.id; setPendingInvoiceAction(inv.id);
    try {
      const result = await sendInvoice(bizId, inv.id);
      const { isInternalUser, publicToken } = result;

      if (isInternalUser) {
        toast.success(t('businessHub.toastInvoiceSentInternal'));
      } else if (publicToken) {
        const publicUrl = `${window.location.origin}/invoice/p/${publicToken}`;
        navigator.clipboard.writeText(publicUrl);
        toast.success(t('businessHub.toastInvoiceSentExternal'));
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

  // ── team ──────────────────────────────────────────────────────────────────
  async function handleInviteMember() {
    if (!form.invite_email?.trim()) { setFormErr(t('businessHub.errEmailRequired')); return; }
    if (!form.invite_role) { setFormErr(t('businessHub.errRoleRequired')); return; }
    // S-03: optional pay rate, entered in major units, stored as cents.
    let payRateCents;
    if (form.invite_pay_rate !== undefined && form.invite_pay_rate !== '') {
      const parsed = Number(form.invite_pay_rate);
      if (!Number.isFinite(parsed) || parsed < 0) { setFormErr(t('businessHub.errPayRateInvalid')); return; }
      payRateCents = Math.round(parsed * 100);
    }
    setSaving(true);
    try {
      const result = await inviteMember(bizId, {
        email: form.invite_email.trim(),
        role: form.invite_role,
        member_type: form.invite_member_type || 'staff',
        company_name: form.invite_company_name?.trim() || undefined,
        job_role: form.invite_job_role || undefined,
        pay_rate_cents: payRateCents,
        pay_rate_period: payRateCents !== undefined ? (form.invite_pay_period || 'hour') : undefined,
      });
      toast.success(result.user_found ? t('businessHub.toastInviteSent') : t('businessHub.toastInviteRecorded'));
      closeModal();
      await loadTeam();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastInviteSendFail')); }
    finally { setSaving(false); }
  }

  async function handleRevokeMember(member) {
    const isActive = member.status === 'active';
    const name = member.first_name || member.invite_email;
    if (!isActive) {
      if (!window.confirm(t('businessHub.confirmCancelInvite', { email: member.invite_email }))) return;
      try {
        await revokeMember(bizId, member.id);
        toast.success(t('businessHub.toastMemberRemoved'));
        await loadTeam();
      } catch (e) {
        // The member may have become active since the list loaded; the
        // server then applies the offboarding blocker gate to this route
        // too, and that refusal deserves its honest message.
        if (e?.response?.status === 409 && e?.response?.data?.code === 'remove_blocked') {
          toast.error(t('businessHub.toastMemberRemoveBlocked'));
        } else {
          toast.error(t('businessHub.toastMemberRemoveFail'));
        }
      }
      return;
    }
    // 297 (G5-34, D-1866) / G5-R34 (D-1842): show everything the removal
    // will move before asking, all 8 preview counts plus any blockers,
    // not just tasks and visits.
    // A failed preview falls back to the plain confirm, never blocks.
    let preview = null;
    try { preview = await getOffboardingPreview(bizId, member.id); } catch { preview = null; }
    const counts = preview?.counts || {};
    const blockers = (preview?.blockers || []).filter((b) => b === 'visit_in_progress' || b === 'clocked_in');
    const blockerText = blockers.map((b) => t(b === 'clocked_in' ? 'businessHub.removeBlockerClockedIn' : 'businessHub.removeBlockerVisitInProgress')).join(' ');
    const label = preview
      ? t('businessHub.confirmRemoveMemberFull', {
        name,
        tasks: counts.open_tasks ?? 0,
        visits: counts.upcoming_visits ?? 0,
        inProgress: counts.in_progress_visits ?? 0,
        crew: counts.crew_spots ?? 0,
        exceptions: counts.exceptions_routed_to_me ?? 0,
        coverage: counts.coverage_claims ?? 0,
        shifts: counts.future_shifts ?? 0,
        clockIns: counts.open_clock_ins ?? 0,
      }) + (blockerText ? ` ${t('businessHub.confirmRemoveMemberBlockers', { blockers: blockerText })}` : '')
      : t('businessHub.confirmRemoveMember', { name });
    if (!window.confirm(label)) return;
    // G5-R30 (D-1832): blockers need an explicit second confirm — the
    // removal moves in-progress work to a manager and closes the punch.
    let overrideBlockers = false;
    if (blockers.length) {
      if (!window.confirm(t('businessHub.confirmRemoveMemberOverride', { name }))) return;
      overrideBlockers = true;
    }
    try {
      // Active members are kicked via the dedicated remove endpoint.
      // Pending invites — including invites sent to existing users — are
      // cancelled through revokeMember (S-10): the Vortex-gated deny
      // endpoint 503s while Vortex is launch-hidden, which left owners
      // unable to withdraw an invite sent to the wrong person.
      const removed = await removeMembership(bizId, member.id, overrideBlockers ? { override_blockers: true } : undefined);
      setLastOffboarding({ name, offboarding: removed?.offboarding || null });
      toast.success(t('businessHub.toastMemberRemoved'));
      await loadTeam();
    } catch (e) {
      // Server backstop: a direct call (or a stale preview) that hits a
      // blocker without the override gets a 409, not a silent removal.
      if (e?.response?.status === 409 && e?.response?.data?.code === 'remove_blocked') {
        toast.error(t('businessHub.toastMemberRemoveBlocked'));
      } else {
        toast.error(t('businessHub.toastMemberRemoveFail'));
      }
    }
  }

  async function handleResendInvite(member) {
    if (!bizId) return;
    try {
      await resendMemberInvite(bizId, member.id);
      toast.success(t('businessHub.toastInviteResent'));
      await loadTeam();
    } catch { toast.error(t('businessHub.toastInviteResendFail')); }
  }

  // S-10: expire a pending invite immediately (no waiting for the sweep).
  async function handleExpireInvite(member) {
    if (!bizId) return;
    if (!window.confirm(t('businessHub.confirmExpireInvite', { email: member.invite_email }))) return;
    try {
      await expireMemberInvite(bizId, member.id);
      toast.success(t('businessHub.toastInviteExpired'));
      await loadTeam();
    } catch { toast.error(t('businessHub.toastInviteExpireFail')); }
  }

  // S-11 (Slice B BT-10): rehire sends an invitation pre-filled with
  // the previous role/job/pay; the person must accept to rejoin, and the
  // owner must approve first when the owner removed them.
  async function handleRehire(record) {
    if (!bizId || !record.user_id) return;
    if (!window.confirm(t('businessHub.confirmRehire', { name: record.user_name || record.user_email }))) return;
    try {
      const data = await rehireMember(bizId, { user_id: record.user_id });
      toast.success(t(data?.requiresOwnerApproval ? 'businessHub.toastRehireInviteNeedsApproval' : 'businessHub.toastRehireInviteSent'));
      await loadTeam();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('businessHub.toastRehireFail'));
    }
  }

  async function handleApproveRehire(member) {
    if (!bizId || !member?.id) return;
    try {
      await approveRehire(bizId, member.id);
      toast.success(t('businessHub.toastRehireApproved'));
      await loadTeam();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('businessHub.toastRehireApproveFail'));
    }
  }

  async function handleApproveMember(member) {
    if (!bizId) return;
    try {
      await approveMembership(bizId, member.id);
      toast.success(t('businessHub.toastMemberApproved'));
      await loadTeam();
    } catch { toast.error(t('businessHub.toastMemberApproveFail')); }
  }

  async function handleDenyMember(member) {
    if (!bizId) return;
    if (!window.confirm(t('businessHub.confirmDenyMember'))) return;
    try {
      await denyMembership(bizId, member.id);
      toast.success(t('businessHub.toastMemberDenied'));
      await loadTeam();
    } catch { toast.error(t('businessHub.toastMemberDenyFail')); }
  }

  // S-09: a role change no longer fires straight from the dropdown. It
  // opens a confirmation that requires a reason; the server records the
  // reason in the audit log and rejects unconfirmed changes.
  function handleChangeMemberRole(member, newRole) {
    if (!bizId) return;
    if (newRole === member.role) return;
    setFormErr('');
    setRoleChange({ member, newRole, reason: '' });
  }

  async function confirmChangeMemberRole() {
    if (!roleChange) return;
    const reason = roleChange.reason.trim();
    if (!reason) { setFormErr(t('businessHub.errReasonRequired')); return; }
    setSaving(true);
    try {
      await changeMembershipRole(bizId, roleChange.member.id, roleChange.newRole, { reason, confirm: true });
      toast.success(t('businessHub.toastRoleChanged'));
      setRoleChange(null);
      setFormErr('');
      await loadTeam();
    } catch { toast.error(t('businessHub.toastRoleChangeFail')); }
    finally { setSaving(false); }
  }

  async function handleAcceptInvitation(inv) {
    try {
      await acceptInvitation(inv.id);
      toast.success(t('businessHub.toastInviteAccepted', { name: inv.business_name }));
      await loadTeam();
    } catch (e) { toast.error(e?.response?.data?.error || t('businessHub.toastInviteAcceptFail')); }
  }

  async function handleDeclineInvitation(inv) {
    try {
      await declineInvitation(inv.id);
      toast.success(t('businessHub.toastInviteDeclined'));
      await loadTeam();
    } catch { toast.error(t('businessHub.toastInviteDeclineFail')); }
  }

  // ── vortex token handlers ─────────────────────────────────────────────────
  async function handleGenerateToken() {
    if (!bizId) return;
    setGeneratingToken(true);
    try {
      await generateVortexToken(bizId, tokenForm);
      toast.success(t('businessHub.toastVortexGenerated'));
      const tokens = await listVortexTokens(bizId).catch(() => null);
      if (tokens) { setVortexTokens(tokens); setTeamSectionErrors((e) => ({ ...e, tokens: false })); }
      else setTeamSectionErrors((e) => ({ ...e, tokens: true }));
    } catch (e) { toast.error(e?.response?.data?.error || t('businessHub.toastVortexGenerateFail')); }
    finally { setGeneratingToken(false); }
  }

  async function handleRevokeToken(tokenId) {
    if (!bizId) return;
    try {
      await revokeVortexToken(bizId, tokenId);
      toast.success(t('businessHub.toastTokenRevoked'));
      const tokens = await listVortexTokens(bizId).catch(() => null);
      if (tokens) { setVortexTokens(tokens); setTeamSectionErrors((e) => ({ ...e, tokens: false })); }
      else setTeamSectionErrors((e) => ({ ...e, tokens: true }));
    } catch { toast.error(t('businessHub.toastTokenRevokeFail')); }
  }

  async function handleCreateAccessCode() {
    if (!bizId) return;
    setGeneratingAccessCode(true);
    try {
      const label = accessCodeForm.label.trim();
      const maxUses = parseInt(accessCodeForm.max_uses, 10);
      const expiresInDays = parseInt(accessCodeForm.expires_in_days, 10);
      const created = await createAccessCode(bizId, {
        role: accessCodeForm.role,
        label: label || null,
        requires_approval: accessCodeForm.requires_approval,
        max_uses: Number.isFinite(maxUses) && maxUses >= 1 ? maxUses : undefined,
        expires_in_days: Number.isFinite(expiresInDays) && expiresInDays >= 1 ? expiresInDays : undefined,
      });
      // Show-once: the server returns the full secret exactly once here.
      if (created?.code) {
        setShowOnceCode({ code: created.code, label: created.label, role: created.role });
      }
      toast.success(t('businessHub.toastAccessCodeCreated'));
      setAccessCodeForm(current => ({ ...current, label: '', max_uses: '', expires_in_days: '' }));
      const codes = await listAccessCodes(bizId).catch(() => null);
      if (codes) { setAccessCodes(codes); setTeamSectionErrors((e) => ({ ...e, codes: false })); }
      else setTeamSectionErrors((e) => ({ ...e, codes: true }));
    } catch (e) {
      toast.error(e?.response?.data?.error || t('businessHub.toastAccessCodeCreateFail'));
    } finally {
      setGeneratingAccessCode(false);
    }
  }

  async function handleRevokeAccessCode(codeId) {
    if (!bizId) return;
    try {
      await revokeAccessCode(bizId, codeId);
      toast.success(t('businessHub.toastAccessCodeRevoked'));
      const codes = await listAccessCodes(bizId).catch(() => null);
      if (codes) { setAccessCodes(codes); setTeamSectionErrors((e) => ({ ...e, codes: false })); }
      else setTeamSectionErrors((e) => ({ ...e, codes: true }));
    } catch {
      toast.error(t('businessHub.toastAccessCodeRevokeFail'));
    }
  }

  async function handleRotateAccessCode(codeId) {
    if (!bizId) return;
    if (!window.confirm(t('businessHub.confirmRotateCode'))) return;
    try {
      const rotated = await rotateAccessCode(bizId, codeId);
      // Show-once: the server returns the new secret exactly once here.
      if (rotated?.code) {
        setShowOnceCode({ code: rotated.code, label: rotated.label, role: rotated.role });
      }
      toast.success(t('businessHub.toastCodeRotated'));
      const codes = await listAccessCodes(bizId).catch(() => null);
      if (codes) { setAccessCodes(codes); setTeamSectionErrors((e) => ({ ...e, codes: false })); }
      else setTeamSectionErrors((e) => ({ ...e, codes: true }));
    } catch {
      toast.error(t('businessHub.toastCodeRotateFail'));
    }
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
  function calcTotals(lineItems, taxRate) {
    // Mirrors the server computeInvoiceTotals: discounts reduce the taxable
    // subtotal, fees are added after tax.
    let items = 0, discounts = 0, fees = 0;
    for (const li of (lineItems || [])) {
      const amount = (parseFloat(li.quantity) || 0) * (parseFloat(li.unit_price) || 0);
      if (li.type === 'discount') discounts += amount;
      else if (li.type === 'fee') fees += amount;
      else items += amount;
    }
    const subtotal = Math.max(0, items - discounts);
    const taxAmt   = subtotal * ((parseFloat(taxRate) || 0) / 100);
    return { subtotal, taxAmt, total: subtotal + taxAmt + fees, discountTotal: discounts, feeTotal: fees };
  }

  // ── services CRUD ─────────────────────────────────────────────────────────
  async function handleSaveService() {
    if (!form.name?.trim()) { setFormErr(t('businessHub.errServiceNameRequired')); return; }
    if (!form.price && form.price !== 0) { setFormErr(t('businessHub.errPriceRequired')); return; }
    const price = Math.round(parseFloat(form.price) * 100) / 100;
    if (isNaN(price)) { setFormErr(t('businessHub.errPriceNumeric')); return; }
    if (price < 0 || price > 999999.99) { setFormErr(t('businessHub.errPriceRange')); return; }
    setSaving(true);
    try {
      const payload = { ...form, price };
      if (modal === 'add-service') {
        await createBusinessService(bizId, payload);
        toast.success(t('businessHub.toastServiceCreated'));
      } else {
        await updateBusinessService(bizId, selected.id, payload);
        toast.success(t('businessHub.toastServiceUpdated'));
      }
      closeModal();
      await loadServices();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastServiceCreateFail')); }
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
    setSaving(true);
    try {
      const hoursData = [0, 1, 2, 3, 4, 5, 6].map(dayNum => ({
        day_of_week: dayNum,
        is_closed: form[`closed_${dayNum}`],
        start_time: form[`closed_${dayNum}`] ? null : (form[`start_${dayNum}`] || null),
        end_time: form[`closed_${dayNum}`] ? null : (form[`end_${dayNum}`] || null),
      }));
      await updateBusinessHours(bizId, { hours: hoursData });
      toast.success(t('businessHub.toastHoursUpdated'));
      closeModal();
      await loadHours();
    } catch (e) { setFormErr(e?.response?.data?.error || t('businessHub.toastHoursUpdateFail')); }
    finally { setSaving(false); }
  }

  // ── current biz object + caller's role ───────────────────────────────────
  async function handleUpdateMaintenanceRequest(requestId, payload) {
    try {
      await updateMaintenanceRequest(requestId, payload);
      toast.success(t('businessHub.maintenance.toastUpdated'));
      await loadMaintenance();
    } catch (e) {
      toast.error(e?.response?.data?.error || t('businessHub.maintenance.toastUpdateFail'));
    }
  }

  async function handleConvertMaintenanceRequest(requestId) {
    try {
      const { job } = await convertMaintenanceRequestToJob(requestId);
      toast.success(t('businessHub.maintenance.toastConverted'));
      await loadMaintenance();
      if (job?.id && window.confirm(t('businessHub.maintenance.confirmOpenNewJob'))) {
        window.open(`/jobs/${job.id}`, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      toast.error(e?.response?.data?.error || t('businessHub.maintenance.toastConvertFail'));
    }
  }

  async function handlePublishCurrentBusiness() {
    if (!currentBiz?.id) return;
    setSaving(true);
    try {
      await completeBusinessOnboarding(currentBiz.id);
      toast.success(t('businessCreation.published', 'Your business is now live.'));
      await loadBusinesses();
    } catch (error) {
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

  // tab label resolver
  const tabLabel = (tb) => {
    if (tb === 'workflow') return t('businessHub.tabWorkflowLabel');
    if (tb === 'profile') return t('businessHub.tabEditProfile');
    if (tb === 'services') return t('businessHub.tabServicesLabel');
    if (tb === 'gallery') return t('businessHub.tabGalleryLabel');
    if (tb === 'policies') return t('businessHub.tabPoliciesLabel');
    if (tb === 'faqs') return t('businessHub.tabFAQsLabel');
    if (tb === 'hours') return t('businessHub.tabHoursLabel');
    if (tb === 'skills') return t('businessHub.tabSkillsLabel');
    if (tb === 'team') return t('businessHub.tabTeamLabel');
    if (tb === 'hiring') return t('businessHub.tabHiringLabel');
    if (tb === 'overview') return t('businessHub.tabOverviewLabel');
    if (tb === 'analytics') return t('businessAnalytics.title');
    if (tb === 'invoices') return t('businessHub.tabInvoicesLabel');
    if (tb === 'credit') return t('businessHub.tabCreditLabel');
    if (tb === 'tax') return t('businessHub.tabTaxLabel');
    if (tb === 'goals') return t('businessHub.tabGoalsLabel');
    if (tb === 'maintenance') return t('businessHub.tabMaintenanceLabel');
    if (tb === 'property-ops') return t('businessHub.tabPropertyOpsLabel');
    if (tb === 'trades-ops') return t('businessHub.tabTradesOpsLabel');
    if (tb === 'beauty-ops') return t('businessHub.tabBeautyOpsLabel');
    if (tb === 'creative-ops') return t('businessHub.tabCreativeOpsLabel');
    if (tb === 'professional-ops') return t('businessHub.tabProfessionalOpsLabel');
    if (tb === 'continuity-ops') return t('businessHub.tabContinuityOpsLabel');
    if (tb === 'owner-console') return t('bizG56.tabs.ownerConsole');
    if (tb === 'my-work') return t('bizG56.tabs.myWork');
    if (tb === 'calendar') return t('businessHub.tabCalendarLabel');
    if (tb === 'clients') return t('businessHub.tabClientsLabel');
    if (tb === 'media') return t('businessHub.tabMediaLabel');
    if (tb === 'ai') return t('businessHub.tabAILabel');
    if (tb === 'messages')         return t('businessHub.tabMessagesLabel');
    if (tb === 'appointments')     return t('businessHub.tabAppointmentsLabel');
    if (tb === 'booking-services') return t('businessHub.tabBookingServicesLabel');
    if (tb === 'products')         return t('businessHub.tabProductsLabel');
    if (tb === 'service-pricing')  return t('businessHub.tabServicePricingLabel');
    if (tb === 'product-pricing')  return t('businessHub.tabProductPricingLabel');
    if (tb === 'loyalty')          return t('businessHub.tabLoyaltyLabel');
    if (tb === 'integrations')     return t('businessHub.tabIntegrationsLabel');
    if (tb === 'expenses')         return t('businessHub.tabExpensesLabel');
    if (tb === 'quotes')           return t('businessHub.tabQuotesLabel');
    if (tb === 'recurring')        return t('businessHub.tabRecurringLabel');
    if (tb === 'staff')            return t('businessHub.tabStaffLabel');
    if (tb === 'reviews-mgmt')     return t('businessHub.tabReviewsLabel');
    if (tb === 'marketing')        return t('businessHub.tabMarketingLabel');
    if (tb === 'waitlist')         return t('businessHub.tabWaitlistLabel');
    if (tb === 'packages')         return t('businessHub.tabPackagesLabel');
    if (tb === 'health')           return t('businessHub.tabHealthLabel');
    if (tb === 'leads')            return t('businessHub.tabLeadsLabel');
    if (tb === 'msg-templates')    return t('businessHub.tabTemplatesLabel');
    return tb;
  };

  // ── render ────────────────────────────────────────────────────────────────
  return (
    <PageShell hideNav hideFooter>
      <PageMeta title={t('businessHub.metaTitle')} description={t('businessHub.metaDesc')} />
      <div className="bh-page">

        {/* Header: tenant identity leads, workspace label second. */}
        <div className="bh-header" tabIndex={-1} data-workspace-dialog-fallback>
          {loadingBiz||workspaceMissing?<TenantIdentity workspaceLabel={t("tenantIdentity.businessHub")} size="lg"/>:(
          <TenantIdentity
            name={currentBiz?.business_name}
            logoUrl={currentBiz?.logo_url}
            workspaceLabel={isRestaurantBusiness
              ? t('tenantIdentity.restaurantOperations')
              : t('tenantIdentity.businessHub')}
            size="lg"
          >
            <p className="bh-header-desc">{isRestaurantBusiness
              ? t('businessHub.restaurantHeaderDesc')
              : t('businessHub.serviceHeaderDesc')}</p>
          </TenantIdentity>)}
          <div className="bh-header-actions">
            <Link className="bh-btn" to="/">{t('tenantIdentity.exitHome')}</Link>
            <LanguageSelector />
            <ThemeToggle />
            <button className="bh-btn primary" onClick={() => { setFormErr(''); setModal('add-biz'); }} data-track="ui.83b215c0c9.1">
              + {t('businessHub.addBusiness')}
            </button>
          </div>
        </div>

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

            {currentBiz && currentRole === 'owner' && currentBiz.setup_status !== 'active' && (isRestaurantBusiness || tab !== 'overview') && (
              <section className="bh-setup-banner" aria-label={t('businessCreation.setupStatus', 'Business setup status')}>
                <div>
                  <span className="bh-setup-status">{t('businessCreation.privateDraft', 'Private setup')}</span>
                  <h2>{currentBiz.business_kind === 'restaurant'
                    ? t('businessCreation.finishRestaurant', 'Finish restaurant setup before going live')
                    : t('businessCreation.finishService', 'Finish the profile and add a service before going live')}</h2>
                  <p>{currentBiz.business_kind === 'restaurant'
                    ? t('businessCreation.finishRestaurantHelp', 'Add ordering details, hours, and a menu item. OxSteed publishes the restaurant only after readiness checks pass.')
                    : t('businessCreation.finishServiceHelp', 'Add a clear profile, location, and active service. OxSteed keeps the business out of Skills until it is ready.')}</p>
                </div>
                <div className="bh-setup-actions">
                  {currentBiz.business_kind === 'restaurant' ? (
                    <Link className="bh-btn primary" to={`/restaurants/merchant?business=${encodeURIComponent(currentBiz.id)}&setup=1`}>
                      {t('businessCreation.continueRestaurant', 'Continue restaurant setup')}
                    </Link>
                  ) : (
                    <>
                      <button className="bh-btn" type="button" onClick={() => setTab('profile')} data-track="ui.83b215c0c9.5">{t('businessCreation.editProfile', 'Edit profile')}</button>
                      <button className="bh-btn" type="button" onClick={() => setTab('services')} data-track="ui.83b215c0c9.6">{t('businessCreation.addServices', 'Add services')}</button>
                      <button className="bh-btn primary" type="button" onClick={handlePublishCurrentBusiness} disabled={saving} data-track="ui.83b215c0c9.7">
                        {saving ? t('businessCreation.checking', 'Checking...') : t('businessCreation.publish', 'Publish business')}
                      </button>
                    </>
                  )}
                </div>
              </section>
            )}

            {currentBiz && canEditBizProfile && (isRestaurantBusiness || tab !== 'overview') && (
              <section className={`bh-mode-center ${isRestaurantBusiness ? 'restaurant food-experience food-experience--operator' : 'service'}`}>
                <div className="bh-mode-center-copy">
                  <span className="bh-mode-kicker">{isRestaurantBusiness
                    ? t('businessHub.restaurantMode')
                    : t('businessHub.serviceMode')}</span>
                  <h2>{isRestaurantBusiness
                    ? t('businessHub.restaurantCenterTitle')
                    : t('businessHub.serviceCenterTitle')}</h2>
                  <p>{isRestaurantBusiness
                    ? t('businessHub.restaurantCenterHint')
                    : t('businessHub.serviceCenterHint')}</p>
                </div>

                <div className="bh-mode-actions" aria-label={t(isRestaurantBusiness?"businessHub.restaurantCenterTitle":"businessHub.serviceCenterTitle")}>
                  {isRestaurantBusiness ? (
                    <>
                      <Link className="bh-mode-action primary" to={`/restaurants/merchant?business=${encodeURIComponent(currentBiz.id)}&tab=orders`}>
                        <strong>{t('businessHub.restaurantOrders')}</strong>
                        <span>{t('businessHub.restaurantOrdersHint')}</span>
                      </Link>
                      <Link className="bh-mode-action" to={`/restaurants/merchant?business=${encodeURIComponent(currentBiz.id)}&tab=menu`}>
                        <strong>{t('businessHub.restaurantMenu')}</strong>
                        <span>{t('businessHub.restaurantMenuHint')}</span>
                      </Link>
                      <Link className="bh-mode-action" to={`/restaurants/merchant?business=${encodeURIComponent(currentBiz.id)}&tab=store`}>
                        <strong>{t('businessHub.restaurantStore')}</strong>
                        <span>{t('businessHub.restaurantStoreHint')}</span>
                      </Link>
                      {currentBiz.restaurant_id && (
                        <Link className="bh-mode-action" to={`/restaurants/merchant?business=${encodeURIComponent(currentBiz.id)}&tab=home#in-store-screens`}>
                          <strong>{t('businessHub.restaurantDisplays')}</strong>
                          <span>{t('businessHub.restaurantDisplaysHint')}</span>
                        </Link>
                      )}
                    </>
                  ) : (
                    <>
                      {visibleTabs.includes('services') && (
                        <button className="bh-mode-action primary" type="button" onClick={() => setTab('services')} data-track="ui.83b215c0c9.8">
                          <strong>{t('businessHub.serviceList')}</strong>
                          <span>{t('businessHub.serviceListHint')}</span>
                        </button>
                      )}
                      {visibleTabs.includes('clients') && (
                        <button className="bh-mode-action" type="button" onClick={() => setTab('clients')} data-track="ui.83b215c0c9.9">
                          <strong>{t('businessHub.serviceClients')}</strong>
                          <span>{t('businessHub.serviceClientsHint')}</span>
                        </button>
                      )}
                      {visibleTabs.includes('calendar') && (
                        <button className="bh-mode-action" type="button" onClick={() => setTab('calendar')} data-track="ui.83b215c0c9.10">
                          <strong>{t('businessHub.serviceSchedule')}</strong>
                          <span>{t('businessHub.serviceScheduleHint')}</span>
                        </button>
                      )}
                      {visibleTabs.includes('messages') && (
                        <button className="bh-mode-action" type="button" onClick={() => setTab('messages')} data-track="ui.83b215c0c9.11">
                          <strong>{t('businessHub.serviceMessages')}</strong>
                          <span>{t('businessHub.serviceMessagesHint')}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </section>
            )}

            {/* Role-aware top menu (team-role spec section 7) — sits above the
                legacy tab strip and switches the same `tab` state. */}
            {bizId && LAUNCH_VISIBILITY.businessHubRoleMenu ? (
              <RoleMenu
                key={bizId}
                businessId={bizId}
                activeTab={tab}
                availableTabs={visibleTabs}
                onSelectTab={(tb) => setTab(tb)}
              />
            ) : null}

            {invalidRequestedTab && (
              <div className="bh-empty" role="alert">
                <p style={{ fontWeight: 700 }}>{t('businessHub.unknownSectionTitle')}</p>
                <p>{t('businessHub.unknownSectionBody', { section: invalidRequestedTab })}</p>
              </div>
            )}

            {/* Tabs */}
            <label className="bh-mobile-tab-select"><span>{t("businessHub.menu.aria")}</span><select value={tab} onChange={e=>setTab(e.target.value)}>{visibleTabs.map(tb=><option key={tb} value={tb}>{tabLabel(tb)}</option>)}</select></label>
            <div className="bh-tabs" role="group" aria-label={t('businessHub.menu.aria')}>
              {visibleTabs.map(tb => (
                <button key={tb} type="button" aria-pressed={tab === tb} className={`bh-tab${tab === tb ? ' active' : ''}`} onClick={() => setTab(tb)} data-track="ui.83b215c0c9.12">
                  {tabLabel(tb)}
                </button>
              ))}
            </div>

            <Suspense fallback={<p className="bh-loading" role="status">{t('businessHub.rooms.loadingWorkspace')}</p>}>

            {/* ── Profile tab ──────────────────────────────────────── */}
            {canEditBizProfile && (tab === 'profile' || (profileForm && profileLifecycle.current.request?.businessId === String(bizId))) && (
              <div hidden={tab !== 'profile'}>
              <Suspense fallback={<p className="bh-loading" role="status">{t('businessHub.rooms.loadingWorkspace')}</p>}>
              <TabErrorBoundary label={t('businessHub.tabProfileLabel')} resetKey="profile">
              {(profileLoading || profileLifecycle.current.request?.businessId !== String(bizId) || (!profileForm && !profileErr)) ? <p className="bh-loading" role="status">{t('businessHub.loadingProfile')}</p> :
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
              <BusinessProfileEditor
                active={tab === 'profile'}
                form={profileForm}
                logoPreview={logoPreview}
                coverPreview={coverPreview}
                saving={profileSaving}
                err={profileErr}
                currentRole={currentRole}
                currentBiz={currentBiz}
                onChange={(patch) => setProfileForm(f => ({ ...f, ...patch }))}
                onLogoChange={(file) => {
                  setLogoFile(file);
                  setLogoPreview(file ? URL.createObjectURL(file) : null);
                }}
                onCoverChange={(file) => {
                  setCoverFile(file);
                  setCoverPreview(file ? URL.createObjectURL(file) : null);
                }}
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
            {tab === 'services' && (
              <TabErrorBoundary label={t('businessHub.tabServicesLabel')} resetKey="services">
              {servicesLoading ? <p className="bh-loading">{t('businessHub.loadingServices')}</p> :
              <div className="space-y-6">
                <div className="rounded-3xl border border-line-gray-800 bg-surf-gray-900/95 px-6 py-5 shadow-[0_12px_48px_rgba(0,0,0,0.18)]">
                  <div className="mb-4">
                    <h2 className="text-xl font-semibold text-fg-white">{t('businessHub.rooms.servicesBookingTitle')}</h2>
                    <p className="mt-1 text-sm leading-6 text-fg-gray-muted">
                      {t('businessHub.rooms.servicesBookingDescription')}
                    </p>
                  </div>
                  <ServicesTab services={services} businessId={bizId}
                    onNew={() => { setForm({}); setFormErr(''); setModal('add-service'); }}
                    onEdit={svc => { setSelected(svc); setForm(svc); setFormErr(''); setModal('edit-service'); }}
                    onDelete={handleDeleteService}
                  />
                </div>
                {bizId && canEditBizProfile && (
                  <div className="rounded-3xl border border-line-gray-800 bg-surf-gray-900/95 px-6 py-5 shadow-[0_12px_48px_rgba(0,0,0,0.18)]">
                    <div className="mb-4">
                      <h3 className="text-lg font-semibold text-fg-white">{t('businessHub.rooms.bookableServiceTitle')}</h3>
                      <p className="mt-1 text-sm leading-6 text-fg-gray-muted">
                        {t('businessHub.rooms.bookableServiceDescription')}
                      </p>
                    </div>
                    <BusinessServicesTab businessId={bizId} />
                  </div>
                )}
              </div>}
              </TabErrorBoundary>
            )}

            {/* ── Gallery tab ──────────────────────────────────────── */}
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
              maintenanceLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingMaintenance')}</p> :
              <MaintenanceRequestsTab
                businessId={bizId}
                data={maintenanceData}
                currency={currency}
                onRefresh={loadMaintenance}
                onUpdate={handleUpdateMaintenanceRequest}
                onConvert={handleConvertMaintenanceRequest}
              />
            )}

            {tab === 'property-ops' && (
              propertyOpsLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingPropertyOps')}</p> :
              <PropertyOperationsTab
                businessId={bizId}
                workspace={propertyOpsData}
                currency={currency}
                onRefresh={loadPropertyOperations}
                onJumpTab={(nextTab) => setTab(nextTab)}
              />
            )}

            {tab === 'trades-ops' && (
              tradesOpsLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingTradesOps')}</p> :
              <TradesOperationsTab
                businessId={bizId}
                workspace={tradesOpsData}
                currency={currency}
                onRefresh={loadTradesOperations}
                onJumpTab={(nextTab) => setTab(nextTab)}
              />
            )}

            {tab === 'beauty-ops' && (
              beautyOpsLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingBeautyOps')}</p> :
              <BeautyOperationsTab
                businessId={bizId}
                workspace={beautyOpsData}
                currency={currency}
                onRefresh={loadBeautyOperations}
                onJumpTab={(nextTab) => setTab(nextTab)}
              />
            )}

            {tab === 'creative-ops' && (
              creativeOpsLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingCreativeOps')}</p> :
              <CreativeOperationsTab
                businessId={bizId}
                workspace={creativeOpsData}
                currency={currency}
                onRefresh={loadCreativeOperations}
                onJumpTab={(nextTab) => setTab(nextTab)}
              />
            )}

            {tab === 'professional-ops' && (
              professionalOpsLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingProfessionalOps')}</p> :
              <ProfessionalOperationsTab
                businessId={bizId}
                workspace={professionalOpsData}
                currency={currency}
                onRefresh={loadProfessionalOperations}
                onJumpTab={(nextTab) => setTab(nextTab)}
              />
            )}

            {tab === 'continuity-ops' && (
              continuityOpsLoading ? <p className="bh-loading">{t('businessHub.rooms.loadingContinuityOps')}</p> :
              <ContinuityOperationsTab
                businessId={bizId}
                workspace={continuityOpsData}
                currency={currency}
                onRefresh={loadContinuityOperations}
                onJumpTab={(nextTab) => setTab(nextTab)}
              />
            )}

            {tab === 'calendar' && bizId && (
              <TabErrorBoundary label={t('businessHub.tabCalendarLabel')} resetKey="calendar">
              <div className="space-y-6">
                <div className="bh-calendar-wrap">
                  <div className="bh-calendar-header">
                    <h2>{currentBiz?.business_name || t('businessHub.rooms.businessFallback')} {t('businessHub.rooms.scheduleTitleSuffix')}</h2>
                    <p>
                      {t('businessHub.rooms.combinedScheduleDescription')}
                    </p>
                  </div>
                </div>

                <div className="bh-calendar-panel">
                  <div className="mb-4 flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-lg font-semibold">{t('businessHub.rooms.businessHoursTitle')}</h3>
                      <p className="bh-calendar-panel-description">
                        {t('businessHub.rooms.businessHoursDescription')}
                      </p>
                    </div>
                  </div>
                  {hoursLoading ? <p className="bh-loading">{t('businessHub.loadingHours')}</p> : (
                    <HoursTab hours={hours} businessId={bizId}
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
                        setForm(formData);
                        setModal('edit-hours');
                      }}
                    />
                  )}
                </div>

                {canAccessCalendar && (
                  <div className="bh-calendar-panel">
                    <div className="mb-4">
                      <h3 className="text-lg font-semibold">{t('businessHub.rooms.appointmentsTitle')}</h3>
                      <p className="bh-calendar-panel-description">
                        {t('businessHub.rooms.appointmentsDescription')}
                      </p>
                    </div>
                    <AppointmentCalendarView key={`${user?.id}:${bizId}`} businessId={bizId} initialFilter={calendarFocus} currency={currency} />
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
                <div className="bh-calendar-panel">
                  <div className="mb-4">
                    <h3 className="text-lg font-semibold">{t('businessHub.rooms.bookingRequestsTitle')}</h3>
                    <p className="bh-calendar-panel-description">
                      {t('businessHub.rooms.bookingRequestsDescription')}
                    </p>
                  </div>
                  <BookingRequestsPanel compact={false} hideWhenEmpty={!hasPermission('bookings.manage')} />
                </div>

                <div className="bh-calendar-panel">
                  <div className="mb-4">
                    <h3 className="text-lg font-semibold">{t('businessHub.rooms.businessCalendarTitle')}</h3>
                    <p className="bh-calendar-panel-description">
                      {t('businessHub.rooms.businessCalendarDescription')}
                    </p>
                  </div>
                  <BusinessCalendarView bizId={bizId} canManage={hasPermission('calendar.view_all') && hasPermission('calendar.manage_all')} />
                </div>

                {canEditBizProfile && (
                  <div className="bh-calendar-panel">
                    <div className="mb-4">
                      <h3 className="text-lg font-semibold">{t('businessHub.rooms.waitlistTitle')}</h3>
                      <p className="bh-calendar-panel-description">
                        {t('businessHub.rooms.waitlistDescription')}
                      </p>
                    </div>
                    <WaitlistManager businessId={bizId} />
                  </div>
                )}
              </div>
              </TabErrorBoundary>
            )}

            {tab === 'clients' && bizId && canAccessClients && (
              <BusinessClientsTab
                bizId={bizId}
                businessName={currentBiz?.business_name}
                currency={currency}
                canManageClients={canEditBizProfile}
              />
            )}

            {tab === 'media' && bizId && canEditBizProfile && (
              <BusinessMediaTab businessId={bizId} />
            )}

            {/* Group 4 items 199-200: new workspace intro + founder's read-only helper record (owner only; renders nothing otherwise). */}
            {(tab === 'overview' || tab === 'profile') && bizId && currentRole === 'owner' && <Suspense fallback={null}><BusinessWorkspaceIntro businessId={bizId} /></Suspense>}
            {/* Groups 5-6 (items 201-300): owner console and team member work. */}
            {tab === 'owner-console' && bizId && <Suspense fallback={null}><BusinessOwnerConsole businessId={bizId} role={currentRole} /></Suspense>}
            {tab === 'my-work' && bizId && <Suspense fallback={null}><TeamMemberWork businessId={bizId} role={currentRole} /></Suspense>}
            {/* ── Overview tab ────────────────────────────────────── */}
            {tab === 'overview' && bizId && (<>
              <BusinessOperationsOverview businessId={bizId} viewerId={user?.id} role={currentRole}
                onOpen={(panel, task) => { setCalendarFocus(task?.type === 'confirmBookings' ? 'pending' : 'all'); setTab(panel); }} availablePanels={visibleTabs} />
              {/* G5-35/G5-38 (255): denied sections link to the access-request
                  flow (My Work) instead of silently hiding. The code for the
                  section is prefilled; the owner/manager is notified by the
                  existing permission-request flow. */}
              {currentRole !== 'owner' && deniedTabs.length > 0 && (
                <div className="bh-calendar-panel">
                  <div className="mb-4">
                    <h3 className="text-lg font-semibold">{t('businessHub.deniedSectionsTitle')}</h3>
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
                </div>
              )}
            </>)}

            {tab === 'analytics' && bizId && canViewFinanceHub && (
              <BusinessAnalyticsTab businessId={bizId} viewerId={user?.id} onInvoices={() => setTab('invoices')} />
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
                members={members}
                analytics={analytics}
                onJumpTab={setTab}
              />
            )}

            {/* ── Invoices tab ─────────────────────────────────────── */}
            {tab === 'invoices' && bizId && financeAccess.invoiceRead && (
              invoiceResource.status === 'ready' ? <InvoicesTab
                data={invoiceResource.data} businessId={bizId} canWrite={canWriteInvoice} mutationBusy={pendingInvoiceAction !== null}
                onPage={setInvoiceOffset} scopeKey={financeScope}
                onNew={() => openInvoiceForm('add-inv', null, DEFAULT_INV_FORM)}
                onEdit={openInvoiceEdit} onSend={handleSendInvoice}
                onPay={inv => openInvoiceForm('pay-inv', inv, { amount: inv.total || '' })}
                onDelete={handleDeleteInvoice}
              /> : invoiceResource.status === 'loading' || invoiceResource.status === 'idle'
                ? <p className="bh-loading" role="status">{t('businessHub.loadingInvoices')}</p>
                : <><SectionLoadError onRetry={invoiceResource.status === 'forbidden' ? loadBusinesses : invoiceResource.reload} />{invoiceResource.status === 'forbidden' && <p role="status">{t('businessHub.deniedSectionsDescription')}</p>}</>
            )}

            {/* ── Member Credit tab (G-22) ───────────────────────────── */}
            {tab === 'credit' && bizId && (financeAccess.creditRevenueRead || financeAccess.creditFundingRead) && (
              <>
                {financeAccess.creditRevenueRead && <BusinessCreditRevenueSection key={bizId} businessId={bizId} scopeKey={financeScope} />}
                {financeAccess.creditFundingRead && <BusinessCreditFundingTab key={bizId} businessId={bizId} members={members} currency={currency} scopeKey={financeScope} canFund={financeAccess.creditFundingWrite && !loadingBiz} />}
              </>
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
            {tab === 'team' && (
              membersLoading||membersRead==="idle"||membersRead==="loading" ? <p className="bh-loading" role="status">{t('businessHub.loadingTeam')}</p> : membersRead==="error"?<SectionLoadError onRetry={loadTeam}/>:
              <TeamTab
                members={members}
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
                onInvite={() => { setForm({ invite_email: '', invite_role: 'representative', invite_member_type: 'staff', invite_company_name: '' }); setFormErr(''); setModal('invite-member'); }}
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
                canEditPermissions={currentRole === 'owner' || currentRole === 'manager'}
                onEditPermissions={(m) => setPermissionsMember(m)}
                onAccept={handleAcceptInvitation}
                onDecline={handleDeclineInvitation}
                showOnceCode={showOnceCode}
                onDismissShowOnceCode={() => setShowOnceCode(null)}
              />
            )}

            {/* ── Hiring tab ───────────────────────────────────────── */}
            {tab === 'hiring' && bizId && canHire && (
              <HiringPipelineBoard employerType="business" businessId={bizId} />
            )}

            {/* ── Messages tab ─────────────────────────────────────── */}
            {tab === 'messages' && bizId && canAccessMessages && (
              <TabErrorBoundary label={t('businessHub.tabMessagesLabel')} resetKey="messages">
                {/* 289 (D-929): the support-conversation workspace, where the
                    escalation status for each conversation is shown. */}
                <div className="bh-support-link-block">
                  <Link className="bh-btn" to={`/support/agent/workspace?business=${bizId}`}>{t('businessHub.openSupportConversations')}</Link>
                  <p className="bh-support-link-hint">{t('businessHub.supportConversationsHint')}</p>
                </div>
                <MessagingWorkspace role="helper" businessId={bizId} embedded />
              </TabErrorBoundary>
            )}

            {/* ── Products tab ─────────────────────────────────────── */}
            {tab === 'products' && bizId && canEditBizProfile && LAUNCH_VISIBILITY.businessHubProductCommerce && (
              <ProductManagement businessId={bizId} />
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
              <BusinessIntegrations businessId={bizId} />
            )}

            {/* ── Expense Tracker ──────────────────────────────────── */}
            {tab === 'expenses' && bizId && canEditBizProfile && (
              <ExpenseTracker businessId={bizId} />
            )}

            {/* ── Quote Builder ────────────────────────────────────── */}
            {tab === 'quotes' && bizId && canEditBizProfile && (
              <QuoteBuilder businessId={bizId} />
            )}

            {/* ── Recurring Billing ────────────────────────────────── */}
            {tab === 'recurring' && bizId && canEditBizProfile && (
              <RecurringBillingManager businessId={bizId} />
            )}

            {/* ── Staff Scheduler ──────────────────────────────────── */}
            {tab === 'staff' && bizId && canEditBizProfile && (
              <StaffScheduler businessId={bizId} isManager={canEditBizProfile} restaurantExperience={isRestaurantBusiness} />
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
          </>
        )}

        {/* ── Modal: Add Business ───────────────────────────────────── */}
        {modal === 'add-biz' && (
          <Suspense fallback={<WorkspaceDialogLoading onClose={closeModal} />}>
          <BusinessCreationWizard
            initialCountry={user?.country || 'US'}
            initialKind={requestedCreateKind}
            helperHandoff={searchParams.get('from') === 'helper'}
            onCancel={closeModal}
            onCreated={handleBusinessCreated}
          />
          </Suspense>
        )}

        {/* ── Modal: Add / Edit Invoice ─────────────────────────────── */}
        {modal === 'edit-inv-loading' && financeAccess.invoiceWrite && <WorkspaceDialogLoading onClose={closeModal} />}
        {modal === 'edit-inv-error' && financeAccess.invoiceWrite && (
          <BusinessWorkspaceDialog title={t('businessHub.modalEditInvoice')} onClose={closeModal} busy={loadingBiz}>
            <SectionLoadError onRetry={() => openInvoiceEdit(selected)} />
            <div className="bh-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('businessHub.btnCancel')}</button></div>
          </BusinessWorkspaceDialog>
        )}
        {(modal === 'add-inv' || modal === 'edit-inv') && financeAccess.invoiceWrite && (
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
                    <div>{t('businessHub.subtotal')}: {hubInvoicePreview(subtotal, modal === 'edit-inv' ? selected?.currency_code : currentBiz?.currency_code, t)}</div>
                    {discountTotal > 0 && <div>{t('businessHub.discountTotal')}: -{hubInvoicePreview(discountTotal, modal === 'edit-inv' ? selected?.currency_code : currentBiz?.currency_code, t)}</div>}
                    {taxAmt > 0 && <div>{t('businessHub.taxLabel')} ({form.invoice_tax_rate || 0}%): {hubInvoicePreview(taxAmt, modal === 'edit-inv' ? selected?.currency_code : currentBiz?.currency_code, t)}</div>}
                    {feeTotal > 0 && <div>{t('businessHub.feeTotal')}: {hubInvoicePreview(feeTotal, modal === 'edit-inv' ? selected?.currency_code : currentBiz?.currency_code, t)}</div>}
                    <div className="grand">{t('businessHub.total')}: {hubInvoicePreview(total, modal === 'edit-inv' ? selected?.currency_code : currentBiz?.currency_code, t)}</div>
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
        {modal === 'pay-inv' && selected && financeAccess.invoiceWrite && (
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

        {/* ── Modal: Invite Team Member ─────────────────────────────── */}
        {modal === 'invite-member' && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{t('businessHub.modalInviteMember')}</h2>
              <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>
                {t('businessHub.inviteMemberDesc')}
              </p>
              <div className="bh-field">
                <label>{t('businessHub.fieldEmailRequired')}</label>
                <input
                  type="email"
                  name="invite_email"
                  value={form.invite_email || ''}
                  onChange={fc}
                  placeholder={t('businessHub.placeholderInviteEmail')}
                />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldRoleRequired')}</label>
                <select name="invite_role" value={form.invite_role || 'representative'} onChange={fc}>
                  <option value="employee">{t('businessHub.roleEmployeeDesc')}</option>
                  <option value="representative">{t('businessHub.roleRepresentativeDesc')}</option>
                  <option value="support_agent">{t('businessHub.roleSupportAgentDesc')}</option>
                  {/* S-09: only owners can create managers. */}
                  {currentRole === 'owner' && (
                    <option value="manager">{t('businessHub.roleManagerDesc')}</option>
                  )}
                </select>
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldMemberType')}</label>
                <select name="invite_member_type" value={form.invite_member_type || 'staff'} onChange={fc}>
                  <option value="staff">{t('businessHub.memberTypeEmployee')}</option>
                  <option value="subcontractor">{t('businessHub.memberTypeSubcontractor')}</option>
                </select>
              </div>
              {(form.invite_member_type === 'subcontractor') && (
                <div className="bh-field">
                  <label>{t('businessHub.fieldCompanyName')}</label>
                  <input
                    type="text"
                    name="invite_company_name"
                    value={form.invite_company_name || ''}
                    onChange={fc}
                    maxLength={120}
                    placeholder={t('businessHub.placeholderCompanyName')}
                  />
                </div>
              )}
              <div className="bh-field">
                <label>{t('businessHub.fieldJobRole')}</label>
                <select name="invite_job_role" value={form.invite_job_role || ''} onChange={fc}>
                  <option value="">{t('businessHub.jobRoleNone')}</option>
                  {jobRoles.map((jr) => (
                    <option key={jr.code} value={jr.code}>{jr.name}</option>
                  ))}
                </select>
              </div>
              {/* BT-2: the pay rate is visible only to payroll.view holders;
                  anyone else invites without setting a rate they cannot see. */}
              {hasPermission('payroll.view') && (
              <div className="bh-field">
                <label>{t('businessHub.fieldPayRate')}</label>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    name="invite_pay_rate"
                    value={form.invite_pay_rate || ''}
                    onChange={fc}
                    placeholder={t('businessHub.placeholderPayRate')}
                  />
                  <select name="invite_pay_period" value={form.invite_pay_period || 'hour'} onChange={fc}>
                    <option value="hour">{t('businessHub.payPeriodHour')}</option>
                    <option value="week">{t('businessHub.payPeriodWeek')}</option>
                    <option value="month">{t('businessHub.payPeriodMonth')}</option>
                    <option value="year">{t('businessHub.payPeriodYear')}</option>
                  </select>
                </div>
              </div>
              )}
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.24">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleInviteMember} disabled={saving} data-track="ui.83b215c0c9.25">{saving ? t('businessHub.btnSending') : t('businessHub.btnSendInvite')}</button>
              </div>
            </div>
          </div>
        )}

        {/* ── Modal: Confirm Role Change (S-09: confirmation + reason) ── */}
        {roleChange && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && setRoleChange(null)}>
            <div className="bh-modal">
              <h2>{t('businessHub.modalChangeRole')}</h2>
              <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>
                {t('businessHub.changeRoleDesc', {
                  name: roleChange.member.first_name || roleChange.member.invite_email,
                  from: t(ROLE_LABEL_KEYS[roleChange.member.role] || 'businessHub.roleEmployee'),
                  to: t(ROLE_LABEL_KEYS[roleChange.newRole] || 'businessHub.roleEmployee'),
                })}
              </p>
              <div className="bh-field">
                <label>{t('businessHub.fieldChangeReason')}</label>
                <textarea
                  value={roleChange.reason}
                  onChange={e => setRoleChange({ ...roleChange, reason: e.target.value })}
                  placeholder={t('businessHub.placeholderChangeReason')}
                  rows={3}
                />
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={() => { setRoleChange(null); setFormErr(''); }} data-track="ui.83b215c0c9.101">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={confirmChangeMemberRole} disabled={saving} data-track="ui.83b215c0c9.102">{t('businessHub.btnConfirmChange')}</button>
              </div>
            </div>
          </div>
        )}
        {/* ── S-08: per-member permission overrides editor ──────────── */}
        {permissionsMember && (
          <Suspense fallback={<WorkspaceDialogLoading onClose={() => setPermissionsMember(null)} />}>
          <MemberPermissionsEditor
            businessId={bizId}
            member={permissionsMember}
            onClose={() => setPermissionsMember(null)}
            onSaved={() => { setPermissionsMember(null); loadTeam(); }}
          />
          </Suspense>
        )}

        {/* ── Service Modal ────────────────────────────────────────────── */}
        {(modal === 'add-service' || modal === 'edit-service') && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{modal === 'add-service' ? t('businessHub.modalAddService') : t('businessHub.modalEditService')}</h2>
              <div className="bh-field">
                <label>{t('businessHub.fieldServiceNameRequired')}</label>
                <input type="text" name="name" value={form.name || ''} onChange={fc} placeholder={t('businessHub.placeholderServiceName')} />
              </div>
              <div className="bh-field">
                <label>{t('businessHub.fieldServiceDescription')}</label>
                <textarea name="description" rows="3" value={form.description || ''} onChange={fc} placeholder={t('businessHub.placeholderServiceDesc')} />
              </div>
              <div className="bh-field bh-responsive-grid-2">
                <div>
                  <label>{t('businessHub.fieldPriceRequired')}</label>
                  <input type="number" name="price" value={form.price || ''} onChange={fc} placeholder={t('businessHub.placeholderPrice')} step="0.01" min="0" />
                </div>
                <div>
                  <label>{t('businessHub.fieldPriceUnit')}</label>
                  <select name="price_unit" value={form.price_unit || 'flat'} onChange={fc}>
                    <option value="flat">{t('businessHub.priceUnitFlat')}</option>
                    <option value="hour">{t('businessHub.priceUnitHour')}</option>
                    <option value="starting_at">{t('businessHub.priceUnitStarting')}</option>
                    <option value="quote">{t('businessHub.priceUnitQuote')}</option>
                  </select>
                </div>
              </div>
              <div className="bh-field bh-responsive-grid-2">
                <div>
                  <label>{t('businessHub.fieldDuration')}</label>
                  <input type="text" name="duration" value={form.duration || ''} onChange={fc} placeholder={t('businessHub.placeholderDuration')} />
                </div>
                <div>
                  <label>{t('businessHub.fieldCategory')}</label>
                  <input type="text" name="category" value={form.category || ''} onChange={fc} placeholder={t('businessHub.placeholderCategory')} />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '1.5rem', fontSize: '0.85rem' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                  <input type="checkbox" name="popular" checked={form.popular || false} onChange={e => setForm(f => ({ ...f, popular: e.target.checked }))} data-track="ui.83b215c0c9.26" />
                  {t('businessHub.fieldPopular')}
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                  <input type="checkbox" name="is_active" checked={form.is_active !== false} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} data-track="ui.83b215c0c9.27" />
                  {t('businessHub.fieldActive')}
                </label>
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.28">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSaveService} disabled={saving} data-track="ui.83b215c0c9.29">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSaveService')}</button>
              </div>
            </div>
          </div>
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

        {/* ── Hours Modal ──────────────────────────────────────────────── */}
        {modal === 'edit-hours' && (
          <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && closeModal()}>
            <div className="bh-modal">
              <h2>{t('businessHub.modalEditHours')}</h2>
              <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)', marginBottom: '1.5rem' }}>{t('businessHub.helpHours')}</p>
              <div style={{ display: 'grid', gap: '1rem', maxHeight: '60vh', overflowY: 'auto' }}>
                {[0, 1, 2, 3, 4, 5, 6].map(dayNum => {
                  const days = [t('businessHub.daysSunday'), t('businessHub.daysMonday'), t('businessHub.daysTuesday'), t('businessHub.daysWednesday'), t('businessHub.daysThursday'), t('businessHub.daysFriday'), t('businessHub.daysSaturday')];
                  const isClosed = form[`closed_${dayNum}`];
                  return (
                    <div key={dayNum} style={{ padding: '1rem', background: 'rgba(0,0,0,0.2)', borderRadius: '0.5rem' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                        <label style={{ flex: 1, display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                          <input type="checkbox" checked={isClosed} onChange={e => setForm(f => ({ ...f, [`closed_${dayNum}`]: e.target.checked }))} data-track="ui.83b215c0c9.36" />
                          <strong>{days[dayNum]}</strong>
                        </label>
                      </div>
                      {!isClosed && (
                        <div className="bh-responsive-grid-2 bh-responsive-grid-2--compact">
                          <input type="time" value={form[`start_${dayNum}`] || ''} onChange={e => setForm(f => ({ ...f, [`start_${dayNum}`]: e.target.value }))} />
                          <input type="time" value={form[`end_${dayNum}`] || ''} onChange={e => setForm(f => ({ ...f, [`end_${dayNum}`]: e.target.value }))} />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {formErr && <p style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem', marginTop: '1rem' }}>{formErr}</p>}
              <div className="bh-modal-actions">
                <button className="bh-btn" onClick={closeModal} data-track="ui.83b215c0c9.37">{t('businessHub.btnCancel')}</button>
                <button className="bh-btn primary" onClick={handleSaveHours} disabled={saving} data-track="ui.83b215c0c9.38">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSaveHours')}</button>
              </div>
            </div>
          </div>
        )}

        {!loadingBiz&&!workspaceMissing&&currentBiz?.id && <Suspense fallback={null}><TeamReadiness key={String(currentBiz.id)} businessId={currentBiz.id}/></Suspense>}
        <PoweredByOxSteed />
      </div>
    </PageShell>
  );
}

function KPI({ label, value, cls, sub }) {
  return (
    <div className="bh-kpi">
      <div className="bh-kpi-label">{label}</div>
      <div className={`bh-kpi-value${cls ? ' ' + cls : ''}`}>{value}</div>
      {sub && <div className="bh-kpi-sub">{sub}</div>}
    </div>
  );
}

// ── Matched payments for one invoice (706, D-423) ─────────────────────────
// Manual links only, never auto-matching: the owner names an existing
// payment record (a Stripe intent, a Credit transaction, or a manual
// bank/cheque reference) and the server verifies the link. Linking never
// changes amount_paid, status, or paid_at — POST .../pay stays the only
// writer of those.
const INVOICE_PAYMENT_TYPES = ['stripe_payment_intent', 'credit_transaction', 'manual_reference'];

function InvoiceMatchedPayments({ businessId, invoice, canWrite, scopeKey }) {
  const { t } = useTranslation();
  const [paymentType, setPaymentType] = useState('manual_reference');
  const [paymentReference, setPaymentReference] = useState('');
  const [amount, setAmount] = useState('');
  const [linkError, setLinkError] = useState('');
  const [linking, setLinking] = useState(false);
  const [notice, setNotice] = useState('');

  const read = useCallback(async () => {
    const result = await getInvoicePayments(businessId, invoice.id);
    if (!result?.invoice || String(result.invoice.id) !== String(invoice.id) || !validFinancialRows(result.payments)) throw new Error('Invalid invoice matching response');
    return result;
  }, [businessId, invoice.id]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, invoice.id]), enabled: true, read });
  const data = resource.data;
  const actions = invoiceActions(data?.invoice, canWrite && resource.status === 'ready');
  const canLink = actions.link && data?.matchingAmountsAvailable === true;
  const canUnlink = actions.unlink;
  const operation = useRef(false);

  const handleLink = async (event) => {
    event.preventDefault();
    if (!canLink || operation.current) return;
    setLinkError('');
    setNotice('');
    const parsed = parseFloat(amount);
    if (!paymentReference.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      setLinkError(t('businessHub.invoiceLinkPaymentInvalid'));
      return;
    }
    operation.current = true; setLinking(true);
    try {
      await linkInvoicePayment(businessId, invoice.id, {
        paymentType,
        paymentReference: paymentReference.trim(),
        amount: parsed,
      });
      setPaymentReference('');
      setAmount('');
      setNotice(t('businessHub.invoiceLinkPaymentSuccess'));
      await resource.reload();
    } catch (e) {
      setLinkError(e?.response?.data?.error || t('businessHub.invoiceLinkPaymentFailed'));
    } finally {
      operation.current = false; setLinking(false);
    }
  };

  const paymentTypeLabel = (type) => {
    if (type === 'stripe_payment_intent') return t('businessHub.invoiceLinkPaymentTypeStripe');
    if (type === 'credit_transaction') return t('businessHub.invoiceLinkPaymentTypeCredit');
    return t('businessHub.invoiceLinkPaymentTypeManual');
  };

  // G14-A4 (D-853): a wrong link is reversible — unlink deletes only
  // the link row (never amount_paid/status/paid_at) and is audit-logged
  // server-side. Same confirm pattern as the invoice delete on this page.
  const handleUnlink = async (payment) => {
    if (!canUnlink || operation.current) return;
    if (!window.confirm(t('businessHub.confirmUnlinkPayment', { num: invoice.invoice_number }))) return;
    setLinkError('');
    setNotice('');
    operation.current = true; setLinking(true);
    try {
      await unlinkInvoicePayment(businessId, invoice.id, payment.id);
      setNotice(t('businessHub.invoiceUnlinkPaymentSuccess'));
      await resource.reload();
    } catch (e) {
      setLinkError(e?.response?.data?.error || t('businessHub.invoiceUnlinkPaymentFailed'));
    } finally { operation.current = false; setLinking(false); }
  };

  return (
    <div className="bh-invpay-panel">
      <h3 className="bh-invpay-title">{t('businessHub.invoiceMatchedPaymentsTitle', { num: invoice.invoice_number })}</h3>
      {resource.status === 'loading' ? <p role="status">{t('businessHub.invoiceMatchedPaymentsLoading')}</p> : resource.status !== 'ready' ? <SectionLoadError compact onRetry={resource.reload} /> : data && (
        <>
          <p className="bh-invpay-totals">
            {t('businessHub.invoiceLinkedTotal', { amount: hubMajor(data.linkedTotal, data.invoice?.currencyCode, t, data.invoice?.currencyMinorUnits) })}
            {' · '}
            {t('businessHub.invoicePaidTotal', { amount: hubMajor(data.invoice?.amountPaid, data.invoice?.currencyCode, t, data.invoice?.currencyMinorUnits) })}
            {' · '}
            {t('businessHub.invoiceRemaining', { amount: hubMajor(data.remaining, data.invoice?.currencyCode, t, data.invoice?.currencyMinorUnits) })}
            {' · '}
            {data.matchingAmountsAvailable === false || typeof data.fullyMatched !== 'boolean' ? t('businessHub.financialAmountUnavailable') : data.fullyMatched ? t('businessHub.invoiceFullyMatched') : t('businessHub.invoiceNotFullyMatched')}
          </p>
          {(data.payments || []).length === 0 ? (
            <p className="bh-invpay-empty">{t('businessHub.invoiceNoLinkedPayments')}</p>
          ) : (
            <div className="bh-table-wrap"><table className="bh-table">
              <thead>
                <tr>
                  <th>{t('businessHub.invoiceLinkPaymentType')}</th>
                  <th>{t('businessHub.invoiceLinkPaymentReference')}</th>
                  <th className="num">{t('businessHub.colTotal')}</th>
                  <th>{t('businessHub.colDue')}</th>
                  {canUnlink && <th>{t('businessHub.colActions')}</th>}
                </tr>
              </thead>
              <tbody>
                {data.payments.map((payment) => (
                  <tr key={payment.id}>
                    <td>{paymentTypeLabel(payment.paymentType)}</td>
                    <td className="bh-invpay-ref">{payment.paymentReference}</td>
                    <td className="num">{hubMajor(payment.amount, payment.currencyCode, t, payment.currencyMinorUnits)}</td>
                    <td className="bh-invpay-date">{fmtDate(payment.createdAt)}</td>
                    {canUnlink && (
                      <td>
                        <button type="button" className="bh-btn danger sm" onClick={() => handleUnlink(payment)} disabled={linking} data-track="ui.83b215c0c9.118">
                          {t('businessHub.invoiceUnlinkPayment')}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </>
      )}
      {canLink && (
        <form onSubmit={handleLink} className="bh-invpay-form" data-track="ui.83b215c0c9.113">
          <div className="bh-field bh-invpay-type-field">
            <label htmlFor="bh-link-payment-type">{t('businessHub.invoiceLinkPaymentType')}</label>
            <select id="bh-link-payment-type" value={paymentType} onChange={(event) => setPaymentType(event.target.value)} disabled={linking}>
              {INVOICE_PAYMENT_TYPES.map((type) => (
                <option key={type} value={type}>{paymentTypeLabel(type)}</option>
              ))}
            </select>
          </div>
          <div className="bh-field bh-invpay-ref-field">
            <label htmlFor="bh-link-payment-reference">{t('businessHub.invoiceLinkPaymentReference')}</label>
            <input id="bh-link-payment-reference" value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} disabled={linking} maxLength={255} />
          </div>
          <div className="bh-field bh-invpay-amount-field">
            <label htmlFor="bh-link-payment-amount">{t('businessHub.invoiceLinkPaymentAmount')}</label>
            <input id="bh-link-payment-amount" type="number" value={amount} onChange={(event) => setAmount(event.target.value)} disabled={linking} min="0.01" step="0.01" />
          </div>
          <button type="submit" className="bh-btn primary sm" disabled={linking} data-track="ui.83b215c0c9.114">{t('businessHub.invoiceLinkPaymentSubmit')}</button>
        </form>
      )}
      {linkError && <p role="alert" className="bh-invpay-error">{linkError}</p>}
      {notice && <p role="status" className="bh-invpay-notice">{notice}</p>}
    </div>
  );
}

// ── Invoices tab ──────────────────────────────────────────────────────────────
function InvoicesTab({ data, businessId, canWrite, mutationBusy, scopeKey, onNew, onEdit, onPay, onDelete, onSend, onPage }) {
  const { t } = useTranslation();
  const invalidData = data && (!validFinancialRows(data.invoices) || !data.summary);
  const invoices = validFinancialRows(data?.invoices) ? data.invoices : [];
  const summary  = data?.summary  || {};
  const [expandedInvoiceId, setExpandedInvoiceId] = useState(null);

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
      {/* Summary counts */}
      <div className="bh-kpi-grid" style={{ marginBottom: '1rem' }}>
        <KPI label={t('businessHub.invoiceStatusDraft')}       value={summary.draft       || 0} />
        <KPI label={t('businessHub.invoiceStatusSent')}        value={summary.sent        || 0} />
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
          {canWrite && <button className="bh-btn primary sm" onClick={onNew} disabled={mutationBusy} data-track="ui.83b215c0c9.49">{t('businessHub.btnNewInvoice')}</button>}
        </div>

        {invoices.length === 0 ? (
          <div className="bh-empty"><p>{t('businessHub.noInvoicesYet')}</p>{canWrite && <button className="bh-btn primary" onClick={onNew} disabled={mutationBusy} data-track="ui.83b215c0c9.50">{t('businessHub.btnCreateInvoiceShort')}</button>}</div>
        ) : (
          <div className="bh-table-wrap">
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
        {data?.pagination?.offset > 0 && <button type="button" className="bh-btn" onClick={() => onPage(Math.max(0, data.pagination.offset - data.pagination.limit))}>{t('reviewW11Learn.previousPage')}</button>}
        {data?.pagination?.hasMore && <button type="button" className="bh-btn" onClick={() => onPage(data.pagination.nextOffset)}>{t('reviewW11Learn.nextPage')}</button>}
      </div>
    </>
  );
}

// ── Tax tab ───────────────────────────────────────────────────────────────────
function TaxTab({ data, onRefresh, onPay, currency }) {
  const { t } = useTranslation();
  const estimates = data?.estimates || [];

  const taxStatusLabel = (status) => {
    const map = {
      paid: t('businessHub.statusPaid'),
      overdue: t('businessHub.statusOverdue'),
      draft: t('businessHub.statusDraft'),
      sent: t('businessHub.statusSent'),
    };
    return map[status] || status;
  };

  return (
    <div className="bh-card">
      <div className="bh-card-header">
        <div>
          <h2>{t('businessHub.taxSection')}</h2>
          <p>{t('businessHub.taxSectionDesc')}</p>
        </div>
        <button className="bh-btn sm" onClick={onRefresh} data-track="ui.83b215c0c9.55">{t('businessHub.btnRefreshEstimates')}</button>
      </div>

      {estimates.length === 0 ? (
        <div className="bh-empty"><p>{t('businessHub.noTaxEstimates')}</p></div>
      ) : (
        <div className="bh-table-wrap">
          <table className="bh-table">
            <thead>
              <tr>
                <th>{t('businessHub.colQuarter')}</th><th>{t('businessHub.colDue')}</th><th>{t('businessHub.colStatus')}</th>
                <th className="num">{t('businessHub.colEstNetIncome')}</th><th className="num">{t('businessHub.colEstTax')}</th><th></th>
              </tr>
            </thead>
            <tbody>
              {estimates.map(est => (
                <tr key={est.id}>
                  <td>{t('businessHub.quarterLabel', { q: est.quarter, year: est.tax_year })}</td>
                  <td style={{ whiteSpace: 'nowrap', color: est.status === 'overdue' ? '#f87171' : undefined }}>{fmtDate(est.due_date)}</td>
                  <td><span className={`bh-status ${est.status}`}>{taxStatusLabel(est.status)}</span></td>
                  <td className="num">{fmt$(est.estimated_net_income, currency)}</td>
                  <td className="num">{fmt$(est.estimated_tax, currency)}</td>
                  <td>
                    {est.status !== 'paid' && (
                      <button className="bh-btn sm" onClick={() => onPay(est)} data-track="ui.83b215c0c9.56">{t('businessHub.btnMarkPaid')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Goals tab ─────────────────────────────────────────────────────────────────
function GoalsTab({ goals, analytics, onNew, onEdit, onDelete, currency }) {
  const { t } = useTranslation();

  const goalTypeLabel = (gt) => {
    const map = {
      revenue: t('businessHub.goalTypeRevenue'),
      profit: t('businessHub.goalTypeProfit'),
      jobs: t('businessHub.goalTypeJobs'),
      clients: t('businessHub.goalTypeClients'),
      invoiced: t('businessHub.goalTypeInvoiced'),
    };
    return map[gt] || gt;
  };
  const periodLabel = (p) => {
    const map = {
      weekly: t('businessHub.periodWeekly'),
      monthly: t('businessHub.periodMonthly'),
      quarterly: t('businessHub.periodQuarterly'),
      yearly: t('businessHub.periodYearly'),
    };
    return map[p] || p;
  };

  return (
    <div className="bh-card">
      <div className="bh-card-header">
        <div><h2>{t('businessHub.goalsSection')}</h2></div>
        <button className="bh-btn primary sm" onClick={onNew} data-track="ui.83b215c0c9.57">{t('businessHub.btnAddGoalShort')}</button>
      </div>

      {goals.length === 0 ? (
        <div className="bh-empty"><p>{t('businessHub.noGoalsYet')}</p><button className="bh-btn primary" onClick={onNew} data-track="ui.83b215c0c9.58">{t('businessHub.btnAddAGoal')}</button></div>
      ) : (
        <div className="bh-goal-list">
          {goals.map(g => {
            let current = parseFloat(g.current_value) || 0;
            if (g.goal_type === 'revenue' && analytics?.mtd?.revenue)   current = Math.max(current, parseFloat(analytics.mtd.revenue)  || 0);
            if (g.goal_type === 'profit'  && analytics?.mtd?.profit)    current = Math.max(current, parseFloat(analytics.mtd.profit)   || 0);
            const target = parseFloat(g.target_value) || 1;
            const pct    = Math.min(100, Math.round((current / target) * 100));
            const done   = pct >= 100;
            return (
              <div key={g.id} className="bh-goal">
                <div className="bh-goal-row">
                  <div>
                    <div className="bh-goal-title">{g.title}</div>
                    <div className="bh-goal-meta">{goalTypeLabel(g.goal_type)} · {periodLabel(g.period)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button className="bh-btn sm" onClick={() => onEdit(g)} data-track="ui.83b215c0c9.59">{t('businessHub.btnEdit')}</button>
                    <button className="bh-btn sm danger" onClick={() => onDelete(g)} data-track="ui.83b215c0c9.60">{t('businessHub.btnDelete')}</button>
                  </div>
                </div>
                <div className="bh-goal-progress-track">
                  <div className={`bh-goal-progress-fill${done ? ' done' : ''}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="bh-goal-stats">
                  <span>{t('businessHub.goalPercentComplete', { pct })}</span>
                  <span>{fmt$(current, currency)} / <strong>{fmt$(target, currency)}</strong></span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Team tab ──────────────────────────────────────────────────────────────────
function MaintenanceRequestsTab({ businessId, data, currency, onRefresh, onUpdate, onConvert }) {
  const { t } = useTranslation();
  const requests = data?.requests || [];
  const stats = data?.stats || {};
  const [drafts, setDrafts] = useState({});
  // G-17: property filter + property management for this business.
  const [properties, setProperties] = useState([]);
  const [propertyFilter, setPropertyFilter] = useState('');
  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [propertyForm, setPropertyForm] = useState({ label: '', address: '' });
  // G6-8 (slice E): page through the list, 100 at a time. Page 0 uses the
  // parent-loaded data; later pages (and any filtered page) fetch their own.
  const [page, setPage] = useState(0);
  const [pageData, setPageData] = useState(null);

  useEffect(() => {
    let cancelled = false;
    listBusinessProperties(businessId)
      .then((rows) => { if (!cancelled) setProperties(rows); })
      .catch(() => { if (!cancelled) setProperties([]); });
    return () => { cancelled = true; };
  }, [businessId]);

  useEffect(() => { setPage(0); setPageData(null); }, [businessId, propertyFilter]);

  useEffect(() => {
    if (page === 0 && !propertyFilter) { setPageData(null); return undefined; }
    let cancelled = false;
    listBusinessMaintenanceRequests(businessId, { ...(propertyFilter ? { property_id: propertyFilter } : {}), offset: page * 100, limit: 100 })
      .then((d) => { if (!cancelled) setPageData(d); })
      .catch(() => { if (!cancelled) toast.error(t('businessHub.maintenance.toastLoadFail')); });
    return () => { cancelled = true; };
  }, [businessId, propertyFilter, page]);

  const visibleRequests = pageData ? pageData.requests : requests;
  const visibleStats = pageData ? pageData.stats : stats;

  function applyPropertyFilter(nextFilter) {
    setPropertyFilter(nextFilter);
    setPage(0);
    if (!nextFilter) onRefresh();
  }

  async function handleCreateProperty(event) {
    event.preventDefault();
    if (!propertyForm.label.trim()) return;
    try {
      const created = await createBusinessProperty(businessId, {
        label: propertyForm.label.trim(),
        address: propertyForm.address.trim() || undefined,
      });
      setProperties((current) => [...current, created]);
      setPropertyForm({ label: '', address: '' });
      setShowPropertyForm(false);
      toast.success(t('businessHub.maintenance.propertyCreated'));
    } catch {
      toast.error(t('businessHub.maintenance.propertyCreateFail'));
    }
  }

  function getDraft(request) {
    return drafts[request.id] || {
      status: request.status,
      workflow_stage: request.workflow_stage || 'intake',
      scheduled_start_at: request.scheduled_start_at ? String(request.scheduled_start_at).slice(0, 16) : '',
      assigned_helper_id: request.assigned_helper_id || '',
      tenant_visible_notes: request.tenant_visible_notes || '',
      actual_cost: request.actual_cost || '',
      vendor_name: request.vendor_name || '',
      billable_party: request.billable_party || 'owner',
      resolution_summary: request.resolution_summary || '',
      // Batch J (342, 347): relocation note + return date, and the
      // property the request belongs to (re-link before conversion).
      property_id: request.property_id || '',
      relocation_note: request.relocation_note || '',
      relocation_until: request.relocation_until ? String(request.relocation_until).slice(0, 10) : '',
    };
  }

  function patchDraft(id, patch) {
    setDrafts((current) => ({ ...current, [id]: { ...(current[id] || {}), ...patch } }));
  }

  return (
    <div>
      <div className="bh-kpi-grid">
        <KPI label={t('businessHub.rooms.openRequests')} value={visibleStats.open_count || 0} cls="warn" sub={t('businessHub.rooms.openRequestsHint')} />
        <KPI label={t('businessHub.rooms.completed')} value={visibleStats.completed_count || 0} cls="positive" sub={t('businessHub.rooms.completedHint')} />
        <KPI label={t('businessHub.rooms.followUpsDue')} value={visibleStats.follow_up_count || 0} cls="warn" sub={t('businessHub.rooms.followUpsDueHint')} />
        <KPI label={t('businessHub.rooms.slaAtRisk')} value={visibleStats.overdue_sla_count || 0} cls="danger" sub={t('businessHub.rooms.slaAtRiskHint')} />
        <KPI label={t('businessHub.rooms.trackedCost')} value={fmt$(visibleStats.actual_cost_total || 0, currency)} sub={t('businessHub.rooms.trackedCostHint')} />
      </div>

      {/* G-17: separate work by property. */}
      <div className="bh-card" style={{ marginBottom: '1rem' }}>
        <div className="bh-card-header">
          <div>
            <h2>{t('businessHub.maintenance.propertiesTitle')}</h2>
            <p>{t('businessHub.maintenance.propertiesDescription')}</p>
          </div>
          <div className="bh-header-actions">
            <label>
              {t('businessHub.maintenance.propertyFilter')}
              <select value={propertyFilter} onChange={(e) => applyPropertyFilter(e.target.value)}>
                <option value="">{t('businessHub.maintenance.allProperties')}</option>
                {properties.map((property) => (
                  <option key={property.id} value={property.id}>{property.label}</option>
                ))}
              </select>
            </label>
            <button className="bh-btn" onClick={() => setShowPropertyForm((v) => !v)} data-track="ui.83b215c0c9.110">{t('businessHub.maintenance.addProperty')}</button>
          </div>
        </div>
        {showPropertyForm && (
          <form onSubmit={handleCreateProperty} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', padding: '0 1rem 1rem' }} data-track="ui.83b215c0c9.111">
            <input
              value={propertyForm.label}
              onChange={(e) => setPropertyForm((p) => ({ ...p, label: e.target.value }))}
              placeholder={t('businessHub.maintenance.propertyNamePlaceholder')}
              aria-label={t('businessHub.maintenance.propertyName')}
              maxLength={200}
              required
            />
            <input
              value={propertyForm.address}
              onChange={(e) => setPropertyForm((p) => ({ ...p, address: e.target.value }))}
              placeholder={t('businessHub.maintenance.propertyAddressPlaceholder')}
              aria-label={t('businessHub.maintenance.propertyAddress')}
              maxLength={500}
            />
            <button className="bh-btn" type="submit" data-track="ui.83b215c0c9.112">{t('businessHub.maintenance.saveProperty')}</button>
          </form>
        )}
      </div>

      <div className="bh-card">
        <div className="bh-card-header">
          <div>
            <h2>{t('businessHub.rooms.propertyMaintenanceTitle')}</h2>
            <p>{t('businessHub.rooms.propertyMaintenanceDescription')}</p>
          </div>
          <div className="bh-header-actions">
            <Link className="bh-btn" to={`/business/${businessId}/maintenance-request`} target="_blank" rel="noopener noreferrer">
              {t('businessHub.rooms.openTenantForm')}
            </Link>
            <button className="bh-btn" onClick={onRefresh} data-track="ui.83b215c0c9.61">{t('businessHub.rooms.refresh')}</button>
          </div>
        </div>

        {visibleRequests.length === 0 ? (
          <div className="bh-empty">
            <p style={{ fontWeight: 700 }}>{t('businessHub.rooms.noMaintenanceRequests')}</p>
            <p>{t('businessHub.rooms.noMaintenanceRequestsDescription')}</p>
          </div>
        ) : (
          <div className="bh-maint-list">
            {visibleRequests.map((request) => {
              const draft = getDraft(request);
              // G6-R1 (D-1820): the server says, per row, whether converting
              // is blocked for this viewer and why; the button is disabled
              // with that reason instead of 409ing after the click.
              const convertBlockedText = request.convert_blocked_reason === 'owner_approval_pending'
                ? t('businessHub.rooms.convertApprovalPending')
                : request.convert_blocked_reason === 'owner_approval_declined'
                  ? t('businessHub.rooms.convertApprovalDeclined')
                  : request.convert_blocked_reason === 'owner_approval_required'
                    ? t('businessHub.rooms.convertApprovalRequired')
                    : '';
              return (
                <article className="bh-maint-card" key={request.id}>
                  <div className="bh-maint-main">
                    <div>
                      <span className={`bh-status-badge bh-status-${request.status}`}>{['reported','acknowledged','scheduled','in_progress','completed','cancelled','closed'].includes(request.status) ? t(`businessHub.rooms.status_${request.status}`) : t('businessHub.rooms.statusUnknown')}</span>
                      <h3>{request.title}</h3>
                      <p>{request.description}</p>
                    </div>
                    <div className="bh-maint-meta">
                      <span>{['plumbing','electrical','hvac','appliance','structural','cleaning','other'].includes(request.issue_category) ? t(`businessHub.rooms.category_${request.issue_category}`) : t('businessHub.rooms.category_other')}</span>
                      <span>{['low','normal','high','urgent','emergency'].includes(request.urgency) ? t(`businessHub.rooms.urgency_${request.urgency}`) : t('businessHub.rooms.urgency_normal')}</span>
                      <span>{fmtDate(request.created_at)}</span>
                      {request.unit_label && <span>{t('businessHub.rooms.unitLabel', { unit: request.unit_label })}</span>}
                      {request.job_id && <Link to={`/jobs/${request.job_id}`}>{t('businessHub.rooms.jobCreated')}</Link>}
                    </div>
                  </div>

                  {(request.photo_urls || []).length > 0 && (
                    <div className="bh-maint-photos">
                      {request.photo_urls.slice(0, 5).map((url) => (
                        <a key={url} href={url} target="_blank" rel="noopener noreferrer" data-track="ui.83b215c0c9.62">
                          <img src={url} alt="" loading="lazy" />
                        </a>
                      ))}
                    </div>
                  )}

                  <div className="bh-maint-details">
                    {request.property_name && <p><strong>{t('businessHub.maintenance.property')}:</strong> {request.property_name}</p>}
                    {request.property_label && <p><strong>{t('businessHub.rooms.property')}:</strong> {request.property_label}</p>}
                    {request.follow_up_due_at && <p><strong>{t('businessHub.rooms.followUpDue')}:</strong> {fmtDate(request.follow_up_due_at)}</p>}
                    {request.follow_up_done_at && <p><strong>{t('businessHub.rooms.followUpDone')}:</strong> {fmtDate(request.follow_up_done_at)}</p>}
                    {request.relocation_note && <p><strong>{t('businessHub.rooms.relocationNote')}:</strong> {request.relocation_note}{request.relocation_until ? ` (${t('businessHub.rooms.relocationUntil')} ${fmtDate(request.relocation_until)})` : ''}</p>}
                    {request.preferred_times && <p><strong>{t('businessHub.rooms.preferredTimes')}:</strong> {request.preferred_times}</p>}
                    {request.access_notes && <p><strong>{t('businessHub.rooms.access')}:</strong> {request.access_notes}</p>}
                    {request.template_intake?.location_area && <p><strong>{t('businessHub.rooms.area')}:</strong> {request.template_intake.location_area}</p>}
                    {request.template_intake?.asset_label && <p><strong>{t('businessHub.rooms.asset')}:</strong> {request.template_intake.asset_label}</p>}
                    {request.template_intake?.entry_preference && <p><strong>{t('businessHub.rooms.entryPreference')}:</strong> {request.template_intake.entry_preference}</p>}
                    {request.permission_to_enter && <p><strong>{t('businessHub.rooms.permission')}:</strong> {t('businessHub.rooms.permissionGranted')}</p>}
                  </div>

                  <div className="bh-maint-controls">
                    <label>
                      {t('businessHub.rooms.workflowStage')}
                      <select value={draft.workflow_stage} onChange={(e) => patchDraft(request.id, { workflow_stage: e.target.value })}>
                        {['intake', 'triage', 'dispatch', 'scheduled', 'repair', 'follow_up', 'closed'].map((stage) => (
                          <option key={stage} value={stage}>{stage.replaceAll('_', ' ')}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.status')}
                      <select value={draft.status} onChange={(e) => patchDraft(request.id, { status: e.target.value })}>
                        {['reported', 'accepted', 'scheduled', 'assigned', 'in_progress', 'completed', 'rejected', 'cancelled'].map((status) => (
                          <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.schedule')}
                      <input type="datetime-local" value={draft.scheduled_start_at || ''} onChange={(e) => patchDraft(request.id, { scheduled_start_at: e.target.value })} />
                    </label>
                    <label>
                      {t('businessHub.rooms.helperId')}
                      <input value={draft.assigned_helper_id || ''} onChange={(e) => patchDraft(request.id, { assigned_helper_id: e.target.value })} placeholder={t('businessHub.rooms.optionalHelperId')} />
                    </label>
                    <label>
                      {t('businessHub.rooms.vendorHandyman')}
                      <input value={draft.vendor_name || ''} onChange={(e) => patchDraft(request.id, { vendor_name: e.target.value })} placeholder={t('businessHub.rooms.optional')} />
                    </label>
                    <label>
                      {t('businessHub.rooms.actualCost')}
                      <input type="number" min="0" step="0.01" value={draft.actual_cost || ''} onChange={(e) => patchDraft(request.id, { actual_cost: e.target.value })} placeholder="0.00" />
                    </label>
                    <label>
                      {t('businessHub.rooms.billTo')}
                      <select value={draft.billable_party || 'owner'} onChange={(e) => patchDraft(request.id, { billable_party: e.target.value })}>
                        {['owner', 'tenant', 'hoa', 'internal'].map((value) => (
                          <option key={value} value={value}>{t(`businessHub.rooms.billableParty_${value}`)}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.moveProperty')}
                      <select value={draft.property_id || ''} disabled={!!request.job_id} onChange={(e) => { if (e.target.value) patchDraft(request.id, { property_id: e.target.value }); }}>
                        <option value="">—</option>
                        {properties.map((property) => (
                          <option key={property.id} value={property.id}>{property.label}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.relocationNote')}
                      <input value={draft.relocation_note || ''} onChange={(e) => patchDraft(request.id, { relocation_note: e.target.value })} maxLength={2000} />
                    </label>
                    <label>
                      {t('businessHub.rooms.relocationUntil')}
                      <input type="date" value={draft.relocation_until || ''} onChange={(e) => patchDraft(request.id, { relocation_until: e.target.value })} />
                    </label>
                    <label className="wide">
                      {t('businessHub.rooms.tenantVisibleUpdate')}
                      <textarea value={draft.tenant_visible_notes || ''} onChange={(e) => patchDraft(request.id, { tenant_visible_notes: e.target.value })} rows={2} placeholder={t('businessHub.rooms.tenantVisiblePlaceholder')} />
                    </label>
                    <label className="wide">
                      {t('businessHub.rooms.resolutionSummary')}
                      <textarea value={draft.resolution_summary || ''} onChange={(e) => patchDraft(request.id, { resolution_summary: e.target.value })} rows={2} placeholder={t('businessHub.rooms.resolutionPlaceholder')} />
                    </label>
                  </div>

                  <div className="bh-maint-actions">
                    <button className="bh-btn primary" onClick={() => onUpdate(request.id, draft)} data-track="ui.83b215c0c9.63">{t('businessHub.rooms.saveUpdate')}</button>
                    {request.status === 'completed' && !request.follow_up_done_at && (
                      <button className="bh-btn" onClick={() => onUpdate(request.id, { status: request.status, follow_up_done: true })} data-track="ui.83b215c0c9.117">{t('businessHub.rooms.markFollowUpDone')}</button>
                    )}
                    {/* G6-R4 (slice E, D-1867): a duplicate-linked request
                        must not convert; the server 409s it too. */}
                    <button className="bh-btn" onClick={() => onConvert(request.id)} disabled={!!request.job_id || !!request.convert_blocked_reason || !!request.duplicate_of_id} title={convertBlockedText || undefined} data-track="ui.83b215c0c9.64">
                      {request.job_id ? t('businessHub.rooms.alreadyConverted') : request.duplicate_of_id ? t('businessHub.rooms.duplicateRequest') : t('businessHub.rooms.convertToJob')}
                    </button>
                    <Link className="bh-btn" to="/helpers">{t('businessHub.rooms.findHelper')}</Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {visibleStats.total > 100 && (
          <div className="bh-maint-pager" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0 1rem 1rem' }}>
            <button className="bh-btn" type="button" disabled={page === 0} onClick={() => setPage(page - 1)} data-track="ui.83b215c0c9.121">{t('common.previous')}</button>
            <span>{t('common.pageStatus', { from: page * 100 + 1, to: Math.min(visibleStats.total, page * 100 + visibleRequests.length), total: visibleStats.total })}</span>
            <button className="bh-btn" type="button" disabled={page * 100 + visibleRequests.length >= visibleStats.total} onClick={() => setPage(page + 1)} data-track="ui.83b215c0c9.122">{t('common.next')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

function TeamTab({
  members, invitations, managedBiz,
  vortexTokens, tokenForm, accessCodes, accessCodeForm,
  onTokenFormChange, onAccessCodeFormChange,
  onGenerateToken, generatingToken, onCreateAccessCode, generatingAccessCode,
  onRevokeToken, onRevokeAccessCode, onRotateAccessCode,
  showVortexAccess = false,
  onInvite, onOpenHiring, businessId,
  onRevoke, onResend, onExpireInvite, offboardingRecords = [], onRehire, onApproveRehire,
  lastOffboarding = null,
  onAccept, onDecline, onApprove, onDeny, onChangeRole,
  isOwner = false, canEditPermissions = false, onEditPermissions,
  showOnceCode, onDismissShowOnceCode,
  teamSectionErrors = {}, onRetryTeam,
}) {
  const { t } = useTranslation();
  const roleLabel = (role) => {
    if (role === 'manager') return t('businessHub.roleManager');
    if (role === 'representative') return t('businessHub.roleRepresentative');
    if (role === 'employee') return t('businessHub.roleEmployee');
    if (role === 'support_agent') return t('businessHub.roleSupportAgent');
    return role;
  };

  const [copiedTokenId, setCopiedTokenId] = useState(null);
  const [copiedAccessCodeId, setCopiedAccessCodeId] = useState(null);

  function copyToken(token, tokenId, kind = 'legacy') {
    navigator.clipboard.writeText(token).then(() => {
      if (kind === 'access') {
        setCopiedAccessCodeId(tokenId);
        setTimeout(() => setCopiedAccessCodeId(prev => prev === tokenId ? null : prev), 1500);
        return;
      }
      setCopiedTokenId(tokenId);
      setTimeout(() => setCopiedTokenId(prev => prev === tokenId ? null : prev), 1500);
    });
  }

  const STATUS_COLOR = { active: '#4ade80', used: '#94a3b8', expired: '#f97316', revoked: '#ef4444' };

  const vortexStatusLabel = (status) => {
    const map = {
      active: t('businessHub.vortexStatusActive'),
      used: t('businessHub.vortexStatusUsed'),
      expired: t('businessHub.vortexStatusExpired'),
      revoked: t('businessHub.vortexStatusRevoked'),
    };
    return map[status] || (status ? status.charAt(0).toUpperCase() + status.slice(1) : '');
  };

  return (
    <div className="bh-team">
      {Object.values(teamSectionErrors).some(Boolean) && (
        <SectionLoadError compact onRetry={onRetryTeam} />
      )}
      {isOwner && businessId && <Suspense fallback={null}><RoleTemplates businessId={businessId}/></Suspense>}

      {/* ── Pending invitations received by the logged-in user ─────────── */}
      {invitations.length > 0 && (
        <div className="bh-team-section">
          <h3 className="bh-team-heading">{t('businessHub.pendingInvitations')}</h3>
          <div className="bh-team-invites">
            {invitations.map(inv => (
              <div key={inv.id} className="bh-team-invite-card">
                <div className="bh-team-invite-info">
                  <span className="bh-team-invite-biz">{inv.business_name}</span>
                  <span className="bh-team-invite-from">
                    {t('businessHub.inviteFromLabel', { first: inv.owner_first_name, last: inv.owner_last_name, role: roleLabel(inv.role) })}
                  </span>
                </div>
                <div className="bh-team-invite-actions">
                  <button className="bh-btn primary" onClick={() => onAccept(inv)} data-track="ui.83b215c0c9.65">{t('businessHub.btnAccept')}</button>
                  <button className="bh-btn" onClick={() => onDecline(inv)} data-track="ui.83b215c0c9.66">{t('businessHub.btnDecline')}</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Businesses I manage as a representative / manager ──────────── */}
      {managedBiz.length > 0 && (
        <div className="bh-team-section">
          <h3 className="bh-team-heading">{t('businessHub.businessesIManage')}</h3>
          <div className="bh-team-managed">
            {managedBiz.map(b => (
              <div key={b.id} className="bh-team-managed-card">
                {b.logo_url
                  ? <img src={b.logo_url} alt="" className="bh-team-avatar" />
                  : <div className="bh-team-avatar bh-team-avatar-init">{b.business_name[0]}</div>
                }
                <div>
                  <p className="bh-team-managed-name">{b.business_name}</p>
                  <p className="bh-team-managed-role">{t('businessHub.managedRoleLabel', { role: roleLabel(b.role), first: b.owner_first_name, last: b.owner_last_name })}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showVortexAccess && (
        <>
          {/* ── New Vortex access codes for restaurant apps ─────────────────── */}
          <div className="bh-team-section bh-vortex-method bh-vortex-method-new">
        <div className="bh-vortex-method-title-row">
          <div>
            <p className="bh-vortex-method-eyebrow">{t('businessHub.vortexNewMethodLabel')}</p>
            <h3 className="bh-team-heading">{t('businessHub.accessCodeSection')}</h3>
          </div>
          <span className="bh-vortex-method-pill">{t('businessHub.vortexRecommended')}</span>
        </div>
        <p className="bh-team-vortex-desc">
          {t('businessHub.accessCodeDesc')}
        </p>
        <div className="bh-team-vortex-gen">
          <select
            className="bh-select"
            value={accessCodeForm.role}
            onChange={e => onAccessCodeFormChange({ role: e.target.value })}
          >
            <option value="employee">{t('businessHub.roleEmployee')}</option>
            <option value="manager">{t('businessHub.roleManager')}</option>
            <option value="representative">{t('businessHub.roleRepresentative')}</option>
            <option value="support_agent">{t('businessHub.roleSupportAgent')}</option>
          </select>
          <input
            className="bh-input bh-vortex-label-input"
            type="text"
            value={accessCodeForm.label}
            placeholder={t('businessHub.accessCodeLabelPlaceholder')}
            onChange={e => onAccessCodeFormChange({ label: e.target.value })}
          />
          <label className="bh-vortex-approval-toggle">
            <input
              type="checkbox"
              checked={accessCodeForm.requires_approval}
              onChange={e => onAccessCodeFormChange({ requires_approval: e.target.checked })} data-track="ui.83b215c0c9.67"
            />
            <span>{t('businessHub.accessCodeRequireApproval')}</span>
          </label>
          <input
            className="bh-input"
            type="number"
            min="1"
            value={accessCodeForm.max_uses}
            placeholder={t('businessHub.accessCodeMaxUsesPlaceholder')}
            aria-label={t('businessHub.accessCodeMaxUsesLabel')}
            onChange={e => onAccessCodeFormChange({ max_uses: e.target.value })}
          />
          <input
            className="bh-input"
            type="number"
            min="1"
            value={accessCodeForm.expires_in_days}
            placeholder={t('businessHub.accessCodeExpiresPlaceholder')}
            aria-label={t('businessHub.accessCodeExpiresLabel')}
            onChange={e => onAccessCodeFormChange({ expires_in_days: e.target.value })}
          />
          <button className="bh-btn primary" onClick={onCreateAccessCode} disabled={generatingAccessCode} data-track="ui.83b215c0c9.68">
            {generatingAccessCode ? t('businessHub.btnCreatingAccessCode') : t('businessHub.btnCreateAccessCode')}
          </button>
        </div>

        {accessCodes.length > 0 && (
          <div className="bh-vortex-tokens">
            {accessCodes.map(code => (
              <div key={code.id} className={`bh-vortex-token-row ${code.is_active ? 'bh-vortex-active' : 'bh-vortex-revoked'}`}>
                <div className="bh-vortex-token-info">
                  {code.code ? (
                    <code className="bh-vortex-code bh-vortex-code-strong">{code.code}</code>
                  ) : (
                    <code className="bh-vortex-code bh-vortex-code--hidden" title={t('businessHub.codeHiddenTitle')}>
                      ••••••••••
                    </code>
                  )}
                  <span className={`bh-role-badge bh-role-${code.role}`}>{roleLabel(code.role)}</span>
                  {code.label && <span className="bh-vortex-used-by">{code.label}</span>}
                  <span className="bh-vortex-status" style={{ color: code.is_active ? '#4ade80' : '#ef4444' }}>
                    {code.is_active ? t('businessHub.vortexStatusActive') : t('businessHub.vortexStatusRevoked')}
                  </span>
                  <span className="bh-vortex-expires">
                    {t('businessHub.accessCodeUses', { count: code.uses ?? 0 })}
                  </span>
                  {code.requires_approval && (
                    <span className="bh-vortex-approval-badge">{t('businessHub.accessCodeApprovalRequired')}</span>
                  )}
                </div>
                <div className="bh-vortex-token-actions">
                  {code.is_active && (
                    <>
                      {code.code && (
                        <button
                          className="bh-btn"
                          onClick={() => copyToken(code.code, code.id, 'access')}
                          style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} data-track="ui.83b215c0c9.69"
                        >
                          {copiedAccessCodeId === code.id ? t('businessHub.btnCopied') : t('businessHub.btnCopy')}
                        </button>
                      )}
                      <button
                        className="bh-btn"
                        onClick={() => onRotateAccessCode(code.id)}
                        style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} data-track="ui.83b215c0c9.70"
                      >
                        {t('businessHub.btnRotateCode')}
                      </button>
                      <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevokeAccessCode(code.id)} data-track="ui.83b215c0c9.71">{t('businessHub.btnRevoke')}</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
          </div>

          {/* ── Show-once: new/rotated code secret (never shown again) ──────── */}
          {showOnceCode && (
            <div className="bh-modal-overlay" onClick={e => e.target === e.currentTarget && onDismissShowOnceCode()}>
              <div className="bh-modal">
                <h2>{t('businessHub.showOnceTitle')}</h2>
                <p>{t('businessHub.showOnceDesc')}</p>
                <div className="bh-show-once-code-row">
                  <code className="bh-vortex-code bh-vortex-code-strong bh-show-once-code">{showOnceCode.code}</code>
                  <button
                    className="bh-btn primary"
                    onClick={() => {
                      navigator.clipboard.writeText(showOnceCode.code).then(() => {
                        toast.success(t('businessHub.btnCopied'));
                      }).catch(() => toast.error(t('common.sectionLoadFailed')));
                    }} data-track="ui.83b215c0c9.72"
                  >
                    {t('businessHub.btnCopy')}
                  </button>
                </div>
                {(showOnceCode.label || showOnceCode.role) && (
                  <p className="bh-show-once-meta">
                    {[showOnceCode.label, showOnceCode.role].filter(Boolean).join(' · ')}
                  </p>
                )}
                <div className="bh-modal-actions">
                  <button className="bh-btn primary" onClick={onDismissShowOnceCode} data-track="ui.83b215c0c9.73">
                    {t('businessHub.showOnceDismiss')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ── Legacy Vortex token generator ───────────────────────────────── */}
          <div className="bh-team-section">
        <p className="bh-vortex-method-eyebrow">{t('businessHub.vortexLegacyMethodLabel')}</p>
        <h3 className="bh-team-heading">{t('businessHub.vortexSection')}</h3>
        <p className="bh-team-vortex-desc">
          {t('businessHub.vortexDesc')}
        </p>
        <div className="bh-team-vortex-gen">
          <select
            className="bh-select"
            value={tokenForm.role}
            onChange={e => onTokenFormChange({ role: e.target.value })}
          >
            <option value="representative">{t('businessHub.vortexRoleRepresentative')}</option>
            <option value="manager">{t('businessHub.vortexRoleManager')}</option>
          </select>
          <select
            className="bh-select"
            value={tokenForm.expires_in}
            onChange={e => onTokenFormChange({ expires_in: e.target.value })}
          >
            <option value="24h">{t('businessHub.vortexExpires24h')}</option>
            <option value="7d">{t('businessHub.vortexExpires7d')}</option>
            <option value="30d">{t('businessHub.vortexExpires30d')}</option>
            <option value="60d">{t('businessHub.vortexExpires60d')}</option>
          </select>
          <button className="bh-btn primary" onClick={onGenerateToken} disabled={generatingToken} data-track="ui.83b215c0c9.74">
            {generatingToken ? t('businessHub.btnGenerating') : t('businessHub.btnGenerateToken')}
          </button>
        </div>

        {vortexTokens.length > 0 && (
          <div className="bh-vortex-tokens">
            {vortexTokens.map(tk => {
              const tokenStr = tk.token ?? null;
              const tokenHidden = tk.status === 'active' && tokenStr === null;
              const tokenPrefix = tokenStr ? tokenStr.slice(0, 16) : null;
              const rowKey = tk.id;

              return (
                <div key={rowKey} className={`bh-vortex-token-row bh-vortex-${tk.status}`}>
                  <div className="bh-vortex-token-info">
                    {tokenHidden ? (
                      <code className="bh-vortex-code bh-vortex-code--hidden" title={t('businessHub.tokenHiddenTitle')}>
                        ••••••••••••••••
                      </code>
                    ) : (
                      <code className="bh-vortex-code">{tokenPrefix}…</code>
                    )}
                    <span className="bh-role-badge bh-role-representative" style={{ marginLeft: '0.5rem' }}>{roleLabel(tk.role)}</span>
                    <span className="bh-vortex-status" style={{ color: STATUS_COLOR[tk.status] || 'inherit' }}>
                      {vortexStatusLabel(tk.status)}
                    </span>
                    {tk.status === 'used' && tk.used_by_first && (
                      <span className="bh-vortex-used-by">{t('businessHub.vortexUsedBy', { first: tk.used_by_first, last: tk.used_by_last })}</span>
                    )}
                    {tk.status === 'active' && (
                      <span className="bh-vortex-expires">{t('businessHub.vortexExpiresOn', { date: formatDate(tk.expires_at, { month: 'short', day: 'numeric', year: undefined }) })}</span>
                    )}
                    {tk.created_by_first && (
                      <span className="bh-vortex-creator" style={{ fontSize: '0.75rem', color: 'var(--muted-text)', marginLeft: '0.4rem' }}>
                        {t('businessHub.vortexCreatedBy', { first: tk.created_by_first, last: tk.created_by_last })}
                      </span>
                    )}
                  </div>
                  <div className="bh-vortex-token-actions">
                    {tk.status === 'active' && !tokenHidden && (
                      <>
                        <button
                          className="bh-btn"
                          onClick={() => copyToken(tokenStr, tk.id)}
                          style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} data-track="ui.83b215c0c9.75"
                        >
                          {copiedTokenId === tk.id ? t('businessHub.btnCopied') : t('businessHub.btnCopy')}
                        </button>
                        <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevokeToken(tk.id)} data-track="ui.83b215c0c9.76">{t('businessHub.btnRevoke')}</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
          </div>
        </>
      )}

      {/* ── Members of the currently selected business ─────────────────── */}
      <div className="bh-team-section">
        <div className="bh-team-heading-row">
          <h3 className="bh-team-heading">{t('businessHub.teamMembersSection')}</h3>
          <div className="bh-team-heading-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {onOpenHiring && (
              <button className="bh-btn" onClick={onOpenHiring} data-track="ui.83b215c0c9.77">{t('businessHub.openHiring')}</button>
            )}
            {businessId && (
              <Link className="bh-btn" to={`/business/${businessId}/careers`}>{t('businessHub.viewPublicCareers')}</Link>
            )}
            <button className="bh-btn primary" onClick={onInvite} data-track="ui.83b215c0c9.78">{t('businessHub.btnInvite')}</button>
          </div>
        </div>
        {onOpenHiring && (
          <p className="bh-team-vortex-desc">{t('businessHub.hiringHint')}</p>
        )}

        {members.length === 0 ? (
          <div className="bh-empty" style={{ padding: '2rem 0' }}>
            <p>{t('businessHub.noTeamYet')}</p>
          </div>
        ) : (
          <div className="bh-table-wrap" tabIndex="0" role="region" aria-label={t('businessHub.teamMembersSection')}>
          <table className="bh-team-table">
            <thead>
              <tr>
                <th>{t('businessHub.colNameEmail')}</th>
                <th>{t('businessHub.colRole')}</th>
                <th>{t('businessHub.colStatus')}</th>
                <th>{t('businessHub.colSince')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {members.map(m => (
                <tr key={m.id}>
                  <td data-label={t("businessHub.colNameEmail")}>
                    <div className="bh-team-member-name">
                      {m.first_name ? `${m.first_name} ${m.last_name}` : '-'}
                    </div>
                    <div className="bh-team-member-email">{m.member_email || m.invite_email}</div>
                    {m.member_type === 'subcontractor' && (
                      <div className="bh-team-member-email">{t('businessHub.subcontractorBadge')}{m.company_name ? ` · ${m.company_name}` : ''}</div>
                    )}
                  </td>
                  <td data-label={t("businessHub.colRole")}>
                    {isOwner && m.status === 'active' ? (
                      <select
                        className="bh-select"
                        value={m.role}
                        aria-label={t('businessHub.colRole')}
                        onChange={e => onChangeRole(m, e.target.value)}
                      >
                        <option value="employee">{t('businessHub.roleEmployee')}</option>
                        <option value="representative">{t('businessHub.roleRepresentative')}</option>
                        <option value="manager">{t('businessHub.roleManager')}</option>
                        <option value="support_agent">{t('businessHub.roleSupportAgent')}</option>
                      </select>
                    ) : (
                      <span className={`bh-role-badge bh-role-${m.role}`}>{roleLabel(m.role)}</span>
                    )}
                  </td>
                  <td data-label={t("businessHub.colStatus")}>
                    <span className={`bh-status-badge bh-status-${m.status}`}>
                      {m.status === 'pending'
                        ? (m.member_id ? t('businessHub.statusAwaitingApproval') : t('businessHub.statusInviteSent'))
                        : m.status==='active'?t('businessHub.statusActive'):'—'}
                    </span>
                  </td>
                  <td data-label={t("businessHub.colSince")} style={{ fontSize: '0.82rem', color: 'var(--muted-text)' }}>
                    {formatDate(m.accepted_at || m.invited_at, { month: 'short', day: 'numeric', year: 'numeric' })}
                    {m.status === 'pending' && m.expires_at && (
                      <div>{t('businessHub.inviteExpires', { date: formatDate(m.expires_at, { month: 'short', day: 'numeric', year: 'numeric' }) })}</div>
                    )}
                  </td>
                  <td className="bh-team-row-actions">
                    {m.status === 'pending' && m.member_id ? (
                      // Code-join approvals are a Vortex code flow: the
                      // approve/deny APIs 503 while VORTEX_ENABLED is off, so
                      // the buttons only render when the feature is launched.
                      // Email invites to existing users also land in this
                      // state; those are managed through resend/cancel
                      // (revokeMember), which never depends on Vortex (S-10).
                      showVortexAccess ? (
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button
                          className="bh-btn primary"
                          style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }}
                          onClick={() => onApprove(m)} data-track="ui.83b215c0c9.79"
                        >
                          {t('businessHub.btnApprove')}
                        </button>
                        <button className="bh-btn bh-btn-danger-sm" onClick={() => onDeny(m)} data-track="ui.83b215c0c9.80">
                          {t('businessHub.btnDeny')}
                        </button>
                      </div>
                      ) : (
                        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontSize: '0.78rem', color: 'var(--muted-text)' }}>
                            {t('businessHub.statusAwaitingApproval')}
                          </span>
                          {isOwner && m.rehire_owner_approval_required && !m.rehire_owner_approved_at && (
                            <button className="bh-btn primary sm" onClick={() => onApproveRehire(m)} data-track="ui.83b215c0c9.123">
                              {t('businessHub.btnApproveRehire')}
                            </button>
                          )}
                          <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onResend(m)} data-track="ui.83b215c0c9.103">
                            {t('businessHub.btnResendInvite')}
                          </button>
                          <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onExpireInvite(m)} data-track="ui.83b215c0c9.108">
                            {t('businessHub.btnExpireInvite')}
                          </button>
                          <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevoke(m)} data-track="ui.83b215c0c9.104">
                            {t('businessHub.btnCancelInvite')}
                          </button>
                        </div>
                      )
                    ) : m.status === 'pending' ? (
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onResend(m)} data-track="ui.83b215c0c9.105">
                          {t('businessHub.btnResendInvite')}
                        </button>
                        <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onExpireInvite(m)} data-track="ui.83b215c0c9.107">
                          {t('businessHub.btnExpireInvite')}
                        </button>
                        <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevoke(m)} data-track="ui.83b215c0c9.81">
                          {t('businessHub.btnCancelInvite')}
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                        {canEditPermissions && m.status === 'active' && (
                          <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onEditPermissions(m)} data-track="ui.83b215c0c9.106">
                            {t('businessHub.btnPermissions')}
                          </button>
                        )}
                        <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevoke(m)} data-track="ui.83b215c0c9.82">
                          {t('businessHub.btnRemoveMember')}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}

        {/* S-11: offboarding history + rehire. Only people with a user
            account can be rehired; the record shows what was reassigned
            and how long history must be kept. */}
        {offboardingRecords.length > 0 && (
          <>
          {lastOffboarding?.offboarding && (
            <div role="status" className="rounded-xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 mt-8">
              <p className="text-sm">
                {t('businessHub.offboardingRemovedSummary', {
                  name: lastOffboarding.name,
                  tasks: lastOffboarding.offboarding.teamTasksReassigned ?? 0,
                  bookings: lastOffboarding.offboarding.bookingsReassigned ?? 0,
                  appointments: lastOffboarding.offboarding.appointmentsReassigned ?? 0,
                  jobs: lastOffboarding.offboarding.jobsReassigned ?? 0,
                })}
              </p>
              <p className="text-sm mt-1">
                <a href="#offboarding-history" className="underline" data-track="ui.83b215c0c9.116">{t('businessHub.offboardingViewHistory')}</a>
              </p>
            </div>
          )}
          <div id="offboarding-history" className="mt-8">
            <h4 className="bh-section-title">{t('businessHub.offboardingTitle')}</h4>
            <p style={{ fontSize: '0.82rem', color: 'var(--muted-text)', marginBottom: '0.75rem' }}>
              {t('businessHub.offboardingSubtitle')}
            </p>
            <div className="bh-table-wrap">
              <table className="bh-team-table">
                <thead>
                  <tr>
                    <th>{t('businessHub.colNameEmail')}</th>
                    <th>{t('businessHub.offboardingRemoved')}</th>
                    <th>{t('businessHub.offboardingReassigned')}</th>
                    <th>{t('businessHub.offboardingRetainUntil')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {offboardingRecords.map(r => (
                    <tr key={r.id}>
                      <td data-label={t("businessHub.colNameEmail")}>
                        <div className="bh-team-member-name">{r.user_name || '-'}</div>
                        <div className="bh-team-member-email">{r.user_email || ''}</div>
                        {r.reason && <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)' }}>{r.reason}</div>}
                      </td>
                      <td data-label={t("businessHub.offboardingRemoved")} style={{ fontSize: '0.82rem' }}>
                        {formatDate(r.removed_at, { month: 'short', day: 'numeric', year: 'numeric' })}
                        {r.rehired_at && <div style={{ color: '#4ade80' }}>{t('businessHub.offboardingRehired')}</div>}
                      </td>
                      <td data-label={t("businessHub.offboardingReassigned")} style={{ fontSize: '0.82rem' }}>
                        {t('businessHub.offboardingReassignedDetail', {
                          tasks: (r.crew_tasks_reassigned || 0) + (r.corrective_actions_reassigned || 0),
                          pins: r.pins_deactivated || 0,
                        })}
                      </td>
                      <td data-label={t("businessHub.offboardingRetainUntil")} style={{ fontSize: '0.82rem' }}>
                        {formatDate(r.retain_until, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </td>
                      <td className="bh-team-row-actions">
                        {r.rehired_membership_id && !r.rehired_at ? (
                          <span>
                            {t('businessHub.offboardingRehirePending')}
                          </span>
                        ) : !r.rehired_at && r.user_id && (
                          <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onRehire(r)} data-track="ui.83b215c0c9.109">
                            {t('businessHub.btnRehire')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── Content Tab Components (Services, Gallery, Policies, FAQs, Hours) ────────

function ServicesTab({ services, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();
  const list = Array.isArray(services) ? services : [];

  if (list.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noServicesYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.addServicesToYourBusiness')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.83">{t('businessHub.addService')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {list.map(svc => (
        <div key={svc.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex-1">
              <h4 className="font-semibold text-fg-white">{svc.name}</h4>
              {svc.description && <p className="text-sm text-fg-gray-muted mt-1">{svc.description}</p>}
              <p className="text-sm text-fg-orange-muted mt-2">${svc.price || 0}{svc.price_unit === 'hour' ? '/hr' : ''}</p>
              {!svc.is_active && <span style={{ fontSize: '0.75rem', color: '#f87171', marginLeft: '0.5rem' }}>({t('businessHub.rooms.inactive')})</span>}
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-surf-gray-800 hover:bg-surf-gray-700 rounded transition sm:flex-none" onClick={() => onEdit(svc)} data-track="ui.83b215c0c9.84">{t('businessHub.btnEdit')}</button>
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-red-500/10 hover:bg-red-500/20 text-fg-red-muted rounded transition sm:flex-none" onClick={() => onDelete(svc)} data-track="ui.83b215c0c9.85">{t('businessHub.btnDelete')}</button>
            </div>
          </div>
        </div>
      ))}
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.86">
        {t('businessHub.addService')}
      </button>
    </div>
  );
}

function GalleryTab({ gallery, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();

  if (!gallery || gallery.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noGalleryYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.uploadPhotosToShowcase')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.87">{t('businessHub.uploadPhotos')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
        {gallery.map(photo => (
          <div key={photo.id} className="relative bg-surf-gray-900 rounded-lg overflow-hidden border border-line-gray-800 group">
            <img src={photo.url} alt={photo.alt || photo.caption || t('businessHub.galleryPhoto')} className="w-full h-48 object-cover" loading="lazy" />
            <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2">
              <button className="px-3 py-1 text-sm bg-solid-orange hover:bg-solid-orange-hover rounded text-on-solid" onClick={() => onEdit(photo)} data-track="ui.83b215c0c9.88">{t('businessHub.btnEdit')}</button>
              <button className="px-3 py-1 text-sm bg-solid-red hover:bg-solid-red-hover rounded text-on-solid" onClick={() => onDelete(photo)} data-track="ui.83b215c0c9.89">{t('businessHub.btnDelete')}</button>
            </div>
          </div>
        ))}
      </div>
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.90">
        {t('businessHub.uploadPhotos')}
      </button>
    </div>
  );
}

function PoliciesTab({ policies, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();

  if (!policies || policies.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noPoliciesYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.addPoliciesForClients')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.91">{t('businessHub.addPolicy')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {policies.map(policy => (
        <div key={policy.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex-1">
              <h4 className="font-semibold text-fg-white">{policy.title}</h4>
              <p className="text-sm text-fg-gray-muted mt-2" style={{ whiteSpace: 'pre-wrap' }}>{policy.content}</p>
            </div>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-surf-gray-800 hover:bg-surf-gray-700 rounded transition sm:flex-none" onClick={() => onEdit(policy)} data-track="ui.83b215c0c9.92">{t('businessHub.btnEdit')}</button>
              <button className="min-h-[44px] flex-1 px-3 py-1 text-sm bg-red-500/10 hover:bg-red-500/20 text-fg-red-muted rounded transition sm:flex-none" onClick={() => onDelete(policy)} data-track="ui.83b215c0c9.93">{t('businessHub.btnDelete')}</button>
            </div>
          </div>
        </div>
      ))}
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.94">
        {t('businessHub.addPolicy')}
      </button>
    </div>
  );
}

function FAQsTab({ faqs, businessId, onNew, onEdit, onDelete }) {
  const { t } = useTranslation();
  const [expandedId, setExpandedId] = useState(null);

  if (!faqs || faqs.length === 0) {
    return (
      <div className="bh-empty" style={{ padding: '2rem 0' }}>
        <p>{t('businessHub.noFAQsYet')}</p>
        <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)' }}>
          {t('businessHub.addFAQsForClients')}
        </p>
        <button className="bh-btn primary" style={{ marginTop: '1rem' }} onClick={onNew} data-track="ui.83b215c0c9.95">{t('businessHub.addFAQ')}</button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {faqs.map(faq => (
        <div key={faq.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg">
          <button
            onClick={() => setExpandedId(expandedId === faq.id ? null : faq.id)}
            className="w-full px-4 py-3 flex justify-between items-center hover:bg-surf-gray-800/50 transition" data-track="ui.83b215c0c9.96"
          >
            <h4 className="font-semibold text-fg-white text-left">{faq.question}</h4>
            <span className="text-fg-gray-muted">{expandedId === faq.id ? '−' : '+'}</span>
          </button>
          {expandedId === faq.id && (
            <div className="px-4 py-3 border-t border-line-gray-800 bg-surf-gray-900/50">
              <p className="text-fg-gray text-sm" style={{ whiteSpace: 'pre-wrap' }}>{faq.answer}</p>
              <div className="flex gap-2 mt-3">
                <button className="px-3 py-1 text-sm bg-surf-gray-800 hover:bg-surf-gray-700 rounded transition" onClick={() => onEdit(faq)} data-track="ui.83b215c0c9.97">{t('businessHub.btnEdit')}</button>
                <button className="px-3 py-1 text-sm bg-red-500/10 hover:bg-red-500/20 text-fg-red-muted rounded transition" onClick={() => onDelete(faq)} data-track="ui.83b215c0c9.98">{t('businessHub.btnDelete')}</button>
              </div>
            </div>
          )}
        </div>
      ))}
      <button className="w-full py-2 px-4 bg-orange-600/20 hover:bg-orange-600/30 text-fg-orange-muted rounded-lg transition border border-orange-600/30" onClick={onNew} data-track="ui.83b215c0c9.99">
        {t('businessHub.addFAQ')}
      </button>
    </div>
  );
}

function HoursTab({ hours, businessId, onEdit }) {
  const { t } = useTranslation();
  const days = [t('businessHub.daysSunday'), t('businessHub.daysMonday'), t('businessHub.daysTuesday'), t('businessHub.daysWednesday'), t('businessHub.daysThursday'), t('businessHub.daysFriday'), t('businessHub.daysSaturday')];
  const list = Array.isArray(hours) ? hours : [];

  return (
    <div className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-6">
      <div className="flex justify-between items-center mb-6">
        <h3 className="text-lg font-semibold text-fg-white">{t('businessHub.businessHours')}</h3>
        <button className="bh-btn sm" onClick={onEdit} data-track="ui.83b215c0c9.100">{t('businessHub.btnEdit')}</button>
      </div>
      <div className="space-y-4">
        {[0, 1, 2, 3, 4, 5, 6].map(dayNum => {
          const dayHours = list.find(h => h.day_of_week === dayNum);
          return (
            <div key={dayNum} className="flex items-center justify-between p-4 bg-surf-gray-800/50 rounded-lg">
              <span className="font-medium text-fg-gray min-w-[100px]">{days[dayNum]}</span>
              {dayHours?.is_closed ? (
                <span className="text-fg-gray-muted italic">{t('businessHub.closed')}</span>
              ) : (
                <span className="text-fg-gray">
                  {dayHours?.start_time || '-'} – {dayHours?.end_time || '-'}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

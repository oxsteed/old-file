import { useState, useEffect } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuth }   from '../../hooks/useAuth';
import { useTheme }  from '../../context/ThemeContext';
import useAdminSupportAvailability from '../hooks/useAdminSupportAvailability';
import { useMyScopes } from '../lib/GrantGuard';
import { useOneTruthNavAccess } from '../hooks/useOneTruthNavAccess';
import { adminRoute } from '../adminRouteManifest';
import {
  isAdminNavItemVisible,
  isNavGroupExpanded,
  mergeNavGroups,
  modifierHotkeyLabel,
  nextOpenGroups,
} from './adminNavUtils';
import { OxSteedIcon } from '../../components/OxSteedIcon';
import AdminOperationalNotices from '../components/AdminOperationalNotices';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard, Users, Briefcase,
  Flag, Shield, DollarSign, Settings, ToggleRight,
  FileText, BarChart2, LogOut, TrendingUp,
  ScrollText, Wrench, Trash2, UserCog,
  Menu, X, Sun, Moon, HeadphonesIcon,
  Search, Key, ClipboardList, Building2, CreditCard, MessageSquare,
  HeartHandshake, Calendar, UserPlus, Map, MapPinned, ShoppingCart, Layers, Fingerprint,
  AlertTriangle, Crown, Globe, Network, Package, Truck, ShieldAlert, BookOpen, Link2,
  Settings2, Check, ChevronDown, Wallet, Activity, Eye, EyeOff, Sparkles, Scale, ShieldCheck, ListChecks, Phone,
} from 'lucide-react';

const ADMIN_NAV_MODE_KEY = 'oxsteed:admin-nav-mode';
const routePath = (key) => adminRoute(key).path;

// Slice D (items 19-20): one visibility rule for every menu surface
// (sidebar, command palette, workspace home) lives in adminNavUtils
// (isAdminNavItemVisible). An entry is visible when the admin holds its
// grant, any of its grants array, or — for One Truth — an active
// investigation grant. Super-admins see everything; an entry with neither
// a grant nor a grants array is super-only in the super section and open
// to every admin in the regular section.

// AD-P2-9: groups that have a function landing page link their header to it.
const GROUP_HOME_AREA = { support: 'support', trust: 'trust', money: 'finance', operations: 'operations' };

function GroupHeading({ group, t, onNavigate }) {
  const className = 'mt-3 block px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500 first:mt-0';
  const area = GROUP_HOME_AREA[group];
  if (!area) return <p className={className}>{t(`adminNavGroups.${group}`)}</p>;
  return (
    <NavLink to={routePath('workspaceHome').replace(':area', area)} onClick={onNavigate} className={className} data-track-private>
      {t(`adminNavGroups.${group}`)}
    </NavLink>
  );
}

const ADMIN_NAV_OPEN_KEY = 'oxsteed:admin-nav-open-groups';

const INVEST_REVIEW_GRANTS = [
  'review_invest_participation',
  'review_invest_opportunity_publish',
  'review_invest_close',
  'review_invest_release_proceeds',
];
const LENDER_OVERSIGHT_GRANTS = [
  'review_lender_participation',
  'review_lender_raises',
  'review_lender_funding',
  'review_lender_payouts',
  'review_lender_withdrawals',
];
const MONEY_APPROVAL_GRANTS = ['manage_financials', 'issue_refunds'];


function readOpenGroups() {
  try {
    return JSON.parse(localStorage.getItem(ADMIN_NAV_OPEN_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

export const REGULAR_NAV = [
  { group: 'overview', tabKey: 'dashboard', to: routePath('dashboard'),        icon: LayoutDashboard, labelKey: 'adminNav.dashboard', grant: adminRoute('dashboard').grant },
  { group: 'overview', tabKey: 'unifiedDashboard', to: routePath('unifiedDashboard'), icon: LayoutDashboard, labelKey: 'adminNav.unifiedDashboard', grant: adminRoute('unifiedDashboard').grant },
  { group: 'overview', tabKey: 'operations', to: routePath('operations'),       icon: Activity,        labelKey: 'adminNav.operationsOverview', grant: adminRoute('operations').grant },
  { group: 'people', tabKey: 'users', to: routePath('users'),            icon: Users,           labelKey: 'adminNav.users', grant: adminRoute('users').grant },
  { group: 'people', tabKey: 'customer360Ops', to: routePath('customer360Queues'), icon: ListChecks, labelKey: 'adminNav.customer360Ops', grant: adminRoute('customer360Queues').grant },
  { group: 'people', tabKey: 'businesses', to: routePath('businesses'),       icon: Building2,       labelKey: 'adminNav.businesses', grant: adminRoute('businesses').grant       },
  { group: 'people', tabKey: 'restaurants', to: routePath('restaurants'),     icon: Building2,       labelKey: 'adminNav.restaurants', grant: adminRoute('restaurants').grant     },
  { group: 'people', tabKey: 'businessAudit', to: routePath('businessAudit'), icon: ScrollText, labelKey: 'adminNav.businessAudit', grant: adminRoute('businessAudit').grant },
  { group: 'people', tabKey: 'adminUserSettings', to: routePath('userSettings'), icon: Settings, labelKey: 'adminNav.adminUserSettings' },
  { group: 'work', tabKey: 'jobs', to: routePath('jobs'),             icon: Briefcase,       labelKey: 'adminNav.jobs', grant: adminRoute('jobs').grant },
  { group: 'work', tabKey: 'skills', to: routePath('skills'),           icon: Wrench,          labelKey: 'adminNav.skills', grant: adminRoute('skills').grant },
  { group: 'work', tabKey: 'toolRentals', to: routePath('toolRentals'),     icon: Wrench,          labelKey: 'adminNav.toolRentals', grant: adminRoute('toolRentals').grant     },
  { group: 'work', tabKey: 'plannedNeeds', to: routePath('plannedNeeds'),        icon: ClipboardList,      labelKey: 'adminNav.plannedNeeds', grant: adminRoute('plannedNeeds').grant    },
  { group: 'work', tabKey: 'consulting', to: routePath('consulting'),           icon: HeartHandshake,     labelKey: 'adminNav.consulting'      , grant: adminRoute('consulting').grant },
  { group: 'work', tabKey: 'scheduling', to: routePath('scheduling'), icon: Calendar,           labelKey: 'adminNav.scheduling'      , grant: adminRoute('scheduling').grant },
  { group: 'work', tabKey: 'businessLaunch', to: routePath('businessLaunch'), icon: Briefcase,    labelKey: 'adminNav.businessLaunch' , grant: adminRoute('businessLaunch').grant },
  { group: 'work', tabKey: 'businessReviews', to: routePath('businessReviews'), icon: ListChecks, labelKey: 'adminNav.businessReviews', grant: adminRoute('businessReviews').grant },
  { group: 'work', tabKey: 'consultingSessions', to: routePath('consultingSessions'),  icon: Calendar,           labelKey: 'adminNav.consultingSessions', grant: adminRoute('consultingSessions').grant },
  { group: 'work', tabKey: 'orgChart', to: routePath('orgChart'),  icon: Network,            labelKey: 'adminNav.orgChart'       , grant: adminRoute('orgChart').grant },
  { group: 'work', tabKey: 'corporateAssignments', to: routePath('corporateAssignments'),icon: Crown,              labelKey: 'adminNav.corporateTitles', grant: adminRoute('corporateAssignments').grant },
  { group: 'support', tabKey: 'support', to: routePath('support'),          icon: HeadphonesIcon,  labelKey: 'adminNav.supportTickets', grant: adminRoute('support').grant  },
  { group: 'support', tabKey: 'supportCallbacks', to: routePath('supportCallbacks'), icon: Phone, labelKey: 'adminNav.supportCallbacks', grant: adminRoute('supportCallbacks').grant },
  { group: 'support', tabKey: 'queueOversight', to: routePath('queueOversight'), icon: ListChecks, labelKey: 'adminNav.queueOversight', grant: adminRoute('queueOversight').grant },
  { group: 'support', tabKey: 'supportChat', to: routePath('supportChat'),     icon: MessageSquare,   labelKey: 'adminNav.liveSupport'    , grant: adminRoute('supportChat').grant },
  { group: 'support', tabKey: 'quoteRequests', to: routePath('quoteRequests'),   icon: FileText,        labelKey: 'adminNav.quoteRequests', grant: adminRoute('quoteRequests').grant   },
  { group: 'support', tabKey: 'directOps', to: routePath('directOps'),           icon: HeartHandshake,   labelKey: 'adminNav.directOps',        external: true },
  { group: 'support', tabKey: 'directServiceAreas', to: routePath('directServiceAreas'), icon: MapPinned,    labelKey: 'adminNav.directServiceAreas', grant: adminRoute('directServiceAreas').grant },
  { group: 'support', tabKey: 'directCatalog', to: routePath('directCatalog'),       icon: Package,      labelKey: 'adminNav.directCatalog', grant: adminRoute('directCatalog').grant       },
  { group: 'support', tabKey: 'messages', to: routePath('messages'),         icon: MessageSquare,   labelKey: 'adminNav.messages',         grant: adminRoute('messages').grant },
  { group: 'support', tabKey: 'restaurantSupport', to: routePath('restaurantSupport'), icon: HeadphonesIcon, labelKey: 'adminNav.restaurantSupport', grant: adminRoute('restaurantSupport').grant },
  { group: 'trust', tabKey: 'reports', to: routePath('reports'),          icon: Flag,            labelKey: 'adminNav.reports'         , grant: adminRoute('reports').grant },
  // Weekly self-audit 2026-11-04 item 6: remaining URL-only pages, each
  // with its manifest grant where one exists.
  { group: 'trust', tabKey: 'reportsDashboard', to: routePath('reportsDashboard'), icon: BarChart2, labelKey: 'adminNav.reportsDashboard', grant: adminRoute('reportsDashboard').grant },
  { group: 'trust', tabKey: 'moderation', to: routePath('moderation'),       icon: Shield,          labelKey: 'adminNav.moderation'      , grant: adminRoute('moderation').grant },
  { group: 'trust', tabKey: 'enforcement', to: routePath('enforcement'),      icon: AlertTriangle,   labelKey: 'adminNav.enforcement'     , grant: adminRoute('enforcement').grant },
  { group: 'trust', tabKey: 'contentRemovals', to: routePath('contentRemovals'), icon: Trash2,          labelKey: 'adminNav.contentRemovals', grant: adminRoute('contentRemovals').grant },
  // UI gaps item 18: media flags were routed and grant-guarded but in no
  // nav, so they were URL-only. Same pattern as the dead-ends item-6 set.
  { group: 'trust', tabKey: 'mediaFlags', to: routePath('mediaFlags'), icon: Flag, labelKey: 'adminNav.mediaFlags', grant: adminRoute('mediaFlags').grant },
  { group: 'trust', tabKey: 'accessRequests', to: routePath('accessRequests'), icon: FileText, labelKey: 'progressiveAccess.admin.nav', grant: adminRoute('accessRequests').grant },
  { group: 'trust', tabKey: 'serviceAccounts', to: routePath('serviceAccounts'), icon: Key, labelKey: 'adminNav.serviceAccounts', grant: adminRoute('serviceAccounts').grant },
  { group: 'trust', tabKey: 'investReviewQueue', to: routePath('investReviewQueue'), icon: FileText, labelKey: 'adminNav.investReviewQueue', grants: INVEST_REVIEW_GRANTS },
  { group: 'trust', tabKey: 'lenderOversight', to: routePath('lenderOversight'), icon: Scale, labelKey: 'adminNav.lenderOversight', grants: LENDER_OVERSIGHT_GRANTS },
  { group: 'trust', tabKey: 'disputeList', to: routePath('disputeList'), icon: ShieldAlert, labelKey: 'adminNav.disputes', grant: adminRoute('disputeList').grant },
  { group: 'trust', tabKey: 'restaurantMediaFlags', to: routePath('restaurantMediaFlags'), icon: Flag, labelKey: 'adminNav.restaurantMediaFlags', grant: adminRoute('restaurantMediaFlags').grant },
  { group: 'trust', tabKey: 'foodFraudSignals', to: routePath('foodFraudSignals'), icon: ShieldAlert, labelKey: 'adminNav.foodFraudSignals', grant: adminRoute('foodFraudSignals').grant },
  // C6 (D-1022, P2-13): no manifest grant; visible to super-admins and to
  // analysts holding an active investigation grant (isAdminNavItemVisible).
  { group: 'trust', tabKey: 'oneTruth', to: routePath('oneTruth'), icon: Fingerprint, labelKey: 'adminNav.oneTruth', investigationGrant: true },
  { group: 'money', tabKey: 'payments', to: routePath('payments'),             icon: CreditCard,         labelKey: 'adminNav.payments',        grant: adminRoute('payments').grant },
  { group: 'money', tabKey: 'orders', to: routePath('orders'),               icon: ShoppingCart,       labelKey: 'adminNav.orders'          , grant: adminRoute('orders').grant },
  // UI gaps item 18: food orders were routed and grant-guarded but in no
  // nav, so they were URL-only. Same pattern as the dead-ends item-6 set.
  { group: 'money', tabKey: 'foodOrders', to: routePath('foodOrders'), icon: ShoppingCart, labelKey: 'adminNav.foodOrders', grant: adminRoute('foodOrders').grant },
  { group: 'money', tabKey: 'templates', to: routePath('templates'),            icon: Layers,             labelKey: 'adminNav.templates'       , grant: adminRoute('templates').grant },
  { group: 'money', tabKey: 'consultingPayments', to: routePath('consultingPayments'),  icon: CreditCard,         labelKey: 'adminNav.consultingPay'  , grant: adminRoute('consultingPayments').grant },
  { group: 'growth', tabKey: 'growthOverview', to: routePath('growthOverview'), icon: TrendingUp, labelKey: 'growthInsights.title', grant: adminRoute('growthOverview').grant },
  { group: 'growth', tabKey: 'growthPartnerTools', to: routePath('growthPartnerTools'), icon: Link2, labelKey: 'growthInsights.partners', grant: adminRoute('growthPartnerTools').grant },
  { group: 'growth', tabKey: 'markets', to: routePath('markets'), icon: Map, labelKey: 'adminNav.markets', grant: adminRoute('markets').grant },
  { group: 'growth', tabKey: 'restaurantAnalytics', to: routePath('restaurantAnalytics'), icon: TrendingUp, labelKey: 'adminNav.restaurantAnalytics', grant: adminRoute('restaurantAnalytics').grant },
  { group: 'growth', tabKey: 'consultingAnalytics', to: routePath('consultingAnalytics'), icon: BarChart2, labelKey: 'adminNav.consultingAnalytics', grant: adminRoute('consultingAnalytics').grant },
  { group: 'operations', tabKey: 'licenses', to: routePath('licenses'), icon: FileText, labelKey: 'adminNav.licenses', grant: adminRoute('licenses').grant },
  { group: 'operations', tabKey: 'countryAccess', to: routePath('countryAccess'), icon: Globe, labelKey: 'adminNav.countryAccess', grant: adminRoute('countryAccess').grant },
  { group: 'operations', tabKey: 'logistics', to: routePath('logistics'),            icon: Truck,              labelKey: 'adminNav.logisticsOps'   , grant: adminRoute('logistics').grant },
  // Verify and Logistics admin pages were routed and grant-guarded
  // (manage_operations) but in no nav, so they were URL-only. The nav
  // entry also feeds the admin command palette with the same grant.
  { group: 'operations', tabKey: 'oxsteedVerify', to: routePath('oxsteedVerify'), icon: Fingerprint, labelKey: 'adminNav.oxsteedVerify', grant: adminRoute('oxsteedVerify').grant },
  { group: 'operations', tabKey: 'oxsteedLogistics', to: routePath('oxsteedLogistics'), icon: Package, labelKey: 'adminNav.oxsteedLogistics', grant: adminRoute('oxsteedLogistics').grant },
  { group: 'learn', tabKey: 'learnSubmissions', to: routePath('learnSubmissions'),    icon: BookOpen,           labelKey: 'adminNav.learnSubmissions', grant: adminRoute('learnSubmissions').grant},
  { group: 'learn', tabKey: 'learnProductLinks', to: routePath('learnProductLinks'), icon: Link2,              labelKey: 'adminNav.learnProductLinks', grant: adminRoute('learnProductLinks').grant},
  { group: 'learn', tabKey: 'learnAiSuggestions', to: routePath('learnAiSuggestions'), icon: Sparkles,          labelKey: 'adminNav.learnAiSuggestions', grant: adminRoute('learnAiSuggestions').grant},
  { group: 'learn', tabKey: 'learnAssessments', to: routePath('learnAssessments'), icon: ClipboardList, labelKey: 'adminNav.learnAssessments', grant: adminRoute('learnAssessments').grant },
  { group: 'learn', tabKey: 'learnCohorts', to: routePath('learnCohorts'), icon: Users, labelKey: 'adminNav.learnCohorts', grant: adminRoute('learnCohorts').grant },
  { group: 'learn', tabKey: 'learnCorrections', to: routePath('learnCorrections'), icon: ListChecks, labelKey: 'adminNav.learnCorrections', grant: adminRoute('learnCorrections').grant },
  { group: 'learn', tabKey: 'learnMentors', to: routePath('learnMentors'), icon: Users, labelKey: 'adminNav.learnMentors', grant: adminRoute('learnMentors').grant },
  { group: 'platform', tabKey: 'search', to: routePath('search'),           icon: Search,          labelKey: 'adminNav.search', grant: adminRoute('search').grant },
];

export const SUPER_NAV = [
  { group: 'overview', tabKey: 'superDashboard', to: routePath('superDashboard'),      icon: BarChart2,     labelKey: 'adminNav.superDashboard'  },
  { group: 'money', tabKey: 'money', to: routePath('money'),          icon: DollarSign,    labelKey: 'adminNav.money',            grant: adminRoute('money').grant },
  // ADM-016: dual-approval queue for above-threshold money movements.
  { group: 'money', tabKey: 'moneyApprovals', to: routePath('moneyApprovals'), icon: ShieldCheck, labelKey: 'adminNav.moneyApprovals', grants: MONEY_APPROVAL_GRANTS },
  { group: 'money', tabKey: 'restaurantCredit', to: routePath('restaurantCredit'), icon: Wallet,      labelKey: 'adminNav.restaurantCredit' },
  { group: 'money', tabKey: 'restaurantTopupApprovals', to: routePath('restaurantTopupApprovals'), icon: Wallet, labelKey: 'adminNav.restaurantTopupApprovals', grant: adminRoute('restaurantTopupApprovals').grant },
  { group: 'money', tabKey: 'oxsteedCredit', to: routePath('oxsteedCredit'), icon: Wallet,         labelKey: 'adminNav.oxsteedCredit'    , grant: adminRoute('oxsteedCredit').grant },
  { group: 'money', tabKey: 'oxsteedCreditBackfill', to: routePath('oxsteedCreditBackfill'), icon: Wallet, labelKey: 'adminNav.oxsteedCreditBackfill', grant: adminRoute('oxsteedCreditBackfill').grant },
  { group: 'money', tabKey: 'oxsteedCreditLicence', to: routePath('oxsteedCreditLicence'), icon: ShieldCheck, labelKey: 'adminNav.oxsteedCreditLicence', grant: adminRoute('oxsteedCreditLicence').grant },
  { group: 'money', tabKey: 'oxsteedCreditCurrencyQuotes', to: routePath('oxsteedCreditCurrencyQuotes'), icon: Wallet, labelKey: 'adminNav.currencyQuotes', grant: adminRoute('oxsteedCreditCurrencyQuotes').grant },
  { group: 'money', tabKey: 'revenue', to: routePath('revenue'),        icon: TrendingUp,    labelKey: 'adminNav.revenue',          grant: adminRoute('revenue').grant },
  { group: 'money', tabKey: 'feeConfig', to: routePath('feeConfig'),           icon: DollarSign,    labelKey: 'adminNav.feeConfig'        },
  { group: 'money', tabKey: 'pricingConfig', to: routePath('pricingConfig'),        icon: DollarSign,    labelKey: 'adminNav.pricingConfig'    },
  { group: 'money', tabKey: 'pricingOverrides', to: routePath('pricingOverrides'), icon: Globe,      labelKey: 'adminNav.pricingOverrides' },
  { group: 'money', tabKey: 'financials', to: routePath('financials'),     icon: DollarSign,    labelKey: 'adminNav.financials',       grant: adminRoute('financials').grant },
  { group: 'money', tabKey: 'payouts', to: routePath('payouts'),          icon: FileText,       labelKey: 'adminNav.payouts',          grant: adminRoute('payouts').grant },
  { group: 'money', tabKey: 'affiliatePayouts', to: routePath('affiliatePayouts'), icon: DollarSign, labelKey: 'adminNav.affiliatePayouts', grant: adminRoute('affiliatePayouts').grant },
  { group: 'money', tabKey: 'affiliateQueues', to: routePath('affiliateQueues'), icon: ListChecks, labelKey: 'adminNav.affiliateQueues', grant: adminRoute('affiliateQueues').grant },
  // Weekly self-audit 2026-11-04 item 6: these four money pages were wired
  // in manifest, AdminApp, and allowlist but appeared in no nav and no
  // palette, so they were URL-only. Each entry carries its page's grant.
  { group: 'money', tabKey: 'featuredPlacements', to: routePath('featuredPlacements'), icon: Sparkles, labelKey: 'adminNav.featuredPlacements', grant: adminRoute('featuredPlacements').grant },
  { group: 'money', tabKey: 'statementOperations', to: routePath('statementOperations'), icon: FileText, labelKey: 'adminNav.statementOperations', grant: adminRoute('statementOperations').grant },
  { group: 'money', tabKey: 'restaurantPayouts', to: routePath('restaurantPayouts'), icon: Wallet, labelKey: 'adminNav.restaurantPayouts', grant: adminRoute('restaurantPayouts').grant },
  { group: 'money', tabKey: 'restaurantPayRuns', to: routePath('restaurantPayRuns'), icon: DollarSign, labelKey: 'adminNav.restaurantPayRuns', grant: adminRoute('restaurantPayRuns').grant },
  { group: 'money', tabKey: 'paymentDisputes', to: routePath('paymentDisputes'), icon: Scale, labelKey: 'adminNav.paymentDisputes', grant: adminRoute('paymentDisputes').grant },
  { group: 'money', tabKey: 'chargebacks', to: routePath('chargebacks'), icon: CreditCard, labelKey: 'adminNav.chargebacks' },
  { group: 'money', tabKey: 'webhookReceipts', to: routePath('webhookReceipts'), icon: Activity, labelKey: 'adminNav.webhookReceipts' },
  { group: 'money', tabKey: 'restaurantWalletIntegrity', to: routePath('restaurantWalletIntegrity'), icon: Wallet, labelKey: 'adminNav.restaurantWalletIntegrity' },
  { group: 'money', tabKey: 'adminSubscriptions', to: routePath('adminSubscriptions'), icon: CreditCard, labelKey: 'adminNav.adminSubscriptions' },
  { group: 'money', tabKey: 'treasury', to: routePath('treasury'),         icon: DollarSign,    labelKey: 'adminNav.treasury',         grant: adminRoute('treasury').grant },
  { group: 'people', tabKey: 'conversations', to: routePath('conversations'),   icon: MessageSquare,  labelKey: 'adminNav.conversations'    },
  { group: 'people', tabKey: 'adminAccounts', to: routePath('adminAccounts'),  icon: UserCog,        labelKey: 'adminNav.adminAccounts',   grant: adminRoute('adminAccounts').grant },
  { group: 'people', tabKey: 'permissions', to: routePath('permissions'),    icon: Key,           labelKey: 'adminNav.permissions',      grant: adminRoute('permissions').grant },
  { group: 'people', tabKey: 'workforce', to: routePath('workforce'),     icon: Users,         labelKey: 'adminNav.workforce',        grant: adminRoute('workforce').grant },
  { group: 'people', tabKey: 'regions', to: routePath('regions'),        icon: Map,           labelKey: 'adminNav.regions'          },
  { group: 'people', tabKey: 'internalAccess', to: routePath('internalAccess'), icon: Key, labelKey: 'adminNav.internalAccess' },
  { group: 'people', tabKey: 'gateLockouts', to: routePath('gateLockouts'), icon: ShieldAlert, labelKey: 'adminNav.gateLockouts' },
  { group: 'people', tabKey: 'createUser', to: routePath('createUser'),   icon: UserPlus,      labelKey: 'adminNav.createUser'      },
  { group: 'people', tabKey: 'searchLogs', to: routePath('searchLogs'),    icon: ClipboardList, labelKey: 'adminNav.searchLogs'      },
  { group: 'trust', tabKey: 'legalAcceptances', to: routePath('legalAcceptances'), icon: Scale,      labelKey: 'adminNav.legal'          , grant: adminRoute('legalAcceptances').grant },
  // Weekly self-audit 2026-11-04 item 6: the legal set was URL-only from
  // the sidebar (LegalSubNav links them once you are on a legal page, but
  // nothing led there). Same no-grant pattern as legalAcceptances: super
  // admins see them, regular admins do not.
  { group: 'trust', tabKey: 'legalAuditLog', to: routePath('legalAuditLog'), icon: ScrollText, labelKey: 'adminNav.legalAuditLog', grant: adminRoute('legalAuditLog').grant },
  { group: 'trust', tabKey: 'legalComplianceMetrics', to: routePath('legalComplianceMetrics'), icon: BarChart2, labelKey: 'adminNav.legalComplianceMetrics', grant: adminRoute('legalComplianceMetrics').grant },
  { group: 'trust', tabKey: 'legalCcpaRequests', to: routePath('legalCcpaRequests'), icon: ShieldCheck, labelKey: 'adminNav.legalCcpaRequests', grant: adminRoute('legalCcpaRequests').grant },
  { group: 'trust', tabKey: 'legalCcpaErasureReview', to: routePath('legalCcpaErasureReview'), icon: Trash2, labelKey: 'adminNav.legalCcpaErasureReview', grant: adminRoute('legalCcpaErasureReview').grant },
  { group: 'trust', tabKey: 'visitors', to: routePath('visitors'),    icon: Eye,         labelKey: 'adminNav.visitors',    grant: adminRoute('visitors').grant },
  { group: 'trust', tabKey: 'profileVisibility', to: routePath('profileVisibility'), icon: EyeOff, labelKey: 'adminNav.profileVisibility', grant: adminRoute('profileVisibility').grant },
  { group: 'trust', tabKey: 'pageVisibility', to: routePath('pageVisibility'), icon: EyeOff, labelKey: 'adminNav.pageVisibility', grant: adminRoute('pageVisibility').grant },
  { group: 'growth', tabKey: 'queryBuilder', to: routePath('queryBuilder'), icon: TrendingUp, labelKey: 'queryBuilder.title', grant: adminRoute('queryBuilder').grant },
  { group: 'operations', tabKey: 'serviceOps', to: routePath('serviceOps'),          icon: Activity,      labelKey: 'adminNav.serviceOps',    grant: adminRoute('serviceOps').grant },
  { group: 'operations', tabKey: 'reliability', to: routePath('reliability'),          icon: Activity,      labelKey: 'adminNav.reliability',    grant: adminRoute('reliability').grant },
  { group: 'platform', tabKey: 'accessControl', to: routePath('accessControl'), icon: ToggleRight, labelKey: 'adminNav.accessControl', grant: adminRoute('accessControl').grant },
  { group: 'platform', tabKey: 'settings', to: routePath('settings'),       icon: Settings,      labelKey: 'adminNav.settings',         grant: adminRoute('settings').grant },
  { group: 'platform', tabKey: 'auditLog', to: routePath('auditLog'),      icon: ScrollText,    labelKey: 'adminNav.auditLog',        grant: adminRoute('auditLog').grant },
  { group: 'platform', tabKey: 'userActionLog', to: routePath('userActionLog'), icon: ScrollText,    labelKey: 'adminNav.userActionLog', grant: adminRoute('userActionLog').grant },
  { group: 'platform', tabKey: 'franchiseHq', to: routePath('franchiseHq'),             icon: Globe,         labelKey: 'adminNav.franchiseHq'    },
  { group: 'platform', tabKey: 'franchiseRoyaltyFailures', to: routePath('franchiseRoyaltyFailures'), icon: AlertTriangle, labelKey: 'adminNav.franchiseRoyaltyFailures' },
  { group: 'platform', tabKey: 'careers', to: routePath('careers'),                icon: Briefcase,     labelKey: 'adminNav.careers'         },
  { group: 'platform', tabKey: 'countryPacks', to: routePath('countryPacks'),          icon: Globe,         labelKey: 'adminNav.countryPacks'   },
  { group: 'platform', tabKey: 'corporateSetup', to: routePath('corporateSetup'),  icon: Building2,     labelKey: 'adminNav.corporateSetup' },
  { group: 'platform', tabKey: 'modePolicies', to: routePath('modePolicies'),          icon: Key,           labelKey: 'adminNav.modePolicies'   },
  { group: 'platform', tabKey: 'modeApprovals', to: routePath('modeApprovals'),        icon: Key,           labelKey: 'adminNav.modeApprovals'  },
  { group: 'platform', tabKey: 'governance', to: routePath('governance'),           icon: ShieldCheck,   labelKey: 'adminNav.governance'     },
];

// Simple mode keeps the operational paths close at hand without removing access
// to any route. Full mode remains the default for existing admin sessions.
const SIMPLE_REGULAR_NAV = [
  routePath('dashboard'),
  routePath('operations'),
  routePath('users'),
  routePath('jobs'),
  routePath('support'),
  routePath('supportChat'),
  routePath('directOps'),
  routePath('directServiceAreas'),
  routePath('directCatalog'),
  routePath('payments'),
];

const SIMPLE_SUPER_NAV = [
  routePath('superDashboard'),
  routePath('restaurantCredit'),
  routePath('oxsteedCredit'),
  routePath('conversations'),
  routePath('careers'),
  routePath('accessControl'),
  routePath('settings'),
  routePath('auditLog'),
];

function readAdminNavMode() {
  try {
    return localStorage.getItem(ADMIN_NAV_MODE_KEY) === 'simple';
  } catch {
    return false;
  }
}

const navClass = ({ isActive }) =>
  `flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium
   transition-all ${
    isActive
      ? 'bg-orange-500 text-white'
      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800'
  }`;

export default function AdminLayout() {
  const { t } = useTranslation();
  const { user, logout }        = useAuth();
  const navigate                = useNavigate();
  const { isDark, toggleTheme } = useTheme();
  const isSuper                 = user?.role === 'super_admin';
  const { scopes: myScopes }    = useMyScopes();
  const { hasAccess: hasOneTruthAccess } = useOneTruthNavAccess();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [sidebarNavSearch, setSidebarNavSearch] = useState('');
  const [simpleMode, setSimpleMode] = useState(readAdminNavMode);
  const [tabSettingsOpen, setTabSettingsOpen] = useState(false);
  const [tabPrefs, setTabPrefs] = useState({});
  const [openGroups, setOpenGroups] = useState(readOpenGroups);
  const [hotkeyHint] = useState(() => modifierHotkeyLabel('K'));

  const toggleGroup = (group) => {
    setOpenGroups((current) => {
      const next = nextOpenGroups(current, group);
      try {
        localStorage.setItem(ADMIN_NAV_OPEN_KEY, JSON.stringify(next));
      } catch {
        // Collapse state is a convenience; ignore storage failures.
      }
      return next;
    });
  };

  const openCommandPalette = () => {
    window.dispatchEvent(new CustomEvent('oxsteed:open-command-palette'));
  };
  const {
    availability: supportAvailable,
    liveReady: supportLiveReady,
    busy: supportAvailabilityBusy,
    setAvailability: setSupportAvailability,
  } = useAdminSupportAvailability({ autoOnline: true });

  useEffect(() => {
    const syncAdminNavMode = (event) => {
      if (event.key === ADMIN_NAV_MODE_KEY) {
        setSimpleMode(event.newValue === 'simple');
      }
    };
    window.addEventListener('storage', syncAdminNavMode);
    return () => window.removeEventListener('storage', syncAdminNavMode);
  }, []);

  // Load per-admin tab preferences (essential vs hidden).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { default: api } = await import('../../api/axios');
        const { data } = await api.get('/admin/settings/me/tabs');
        if (!cancelled && data?.prefs) setTabPrefs(data.prefs);
      } catch {
        // Non-fatal; show all tabs by default.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleLogout = async () => {
    await setSupportAvailability(false, { silent: true }).catch(() => {});
    await logout();
    navigate('/admin/login');
  };

  const closeSidebar = () => setSidebarOpen(false);

  const toggleSimpleMode = () => {
    setSimpleMode((current) => {
      const next = !current;
      try {
        localStorage.setItem(ADMIN_NAV_MODE_KEY, next ? 'simple' : 'full');
      } catch {
        // Keep the switch usable when browser storage is unavailable.
      }
      return next;
    });
  };

  const setAdminNavMode = (nextSimpleMode) => {
    setSimpleMode(nextSimpleMode);
    try {
      localStorage.setItem(ADMIN_NAV_MODE_KEY, nextSimpleMode ? 'simple' : 'full');
    } catch {
      // Keep the preset usable when browser storage is unavailable.
    }
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (q.length < 2) return;
    navigate(`/admin/search?q=${encodeURIComponent(q)}`);
    setSearchInput('');
    closeSidebar();
  };

  // Plain function (not a component) - avoids remount on every render
  const renderSidebar = () => {
    const query = sidebarNavSearch.trim().toLowerCase();
    const matches = ({ labelKey, to }) => !query || `${t(labelKey)} ${to}`.toLowerCase().includes(query);
    // Filter out tabs the admin marked as non-essential.
    const isEssential = ({ tabKey }) => !tabKey || tabPrefs[tabKey] !== false;
    const regularNav = simpleMode
      ? REGULAR_NAV.filter(({ to }) => SIMPLE_REGULAR_NAV.includes(to))
      : REGULAR_NAV;
    const fullSuperNav = simpleMode
      ? SUPER_NAV.filter(({ to }) => SIMPLE_SUPER_NAV.includes(to))
      : SUPER_NAV;
    // Super-admins see everything. Plain admins only see entries backed by
    // an explicit grant (or any-of grants); super-admin-only pages have no
    // grant and must not be advertised to a regular admin who would be
    // rejected after navigation. One Truth also opens for analysts with an
    // active investigation grant.
    const visibility = { isSuper, scopes: myScopes, hasOneTruthAccess };
    const allowedRegularNav = regularNav.filter((item) => isAdminNavItemVisible(item, { ...visibility, superSection: false }));
    const allowedSuperNav = fullSuperNav.filter((item) => isAdminNavItemVisible(item, { ...visibility, superSection: true }));
    const visibleRegularNav = allowedRegularNav.filter((item) => matches(item) && isEssential(item));
    const visibleSuperNav = allowedSuperNav.filter((item) => matches(item) && isEssential(item));
    // C10 (D-1025, P2-9): the sidebar groups entries by job function.
    // The arrays are pre-ordered by group, so consecutive same-group items
    // form one section; a search or grant filter can split a group, and the
    // header renders only for groups with visible items.
    const groupNavItems = (items) => {
      const groups = [];
      for (const item of items) {
        const group = item.group || 'platform';
        const last = groups[groups.length - 1];
        if (last && last.group === group) last.items.push(item);
        else groups.push({ group, items: [item] });
      }
      return groups;
    };

    const totalAdminTabs = allowedRegularNav.length + allowedSuperNav.length;
    const visibleAdminTabs = visibleRegularNav.length + visibleSuperNav.length;

    return (
      <>
      {/* Logo */}
      <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <OxSteedIcon size={28} />
          <div>
            <p className="font-bold text-gray-900 dark:text-white text-sm">OxSteed Admin</p>
            <p className={`text-xs font-medium mt-0.5 ${
              isSuper ? 'text-orange-400' : 'text-gray-600 dark:text-gray-400'
            }`}>
              {isSuper ? t('adminNav.roleSuper') : t('adminNav.roleAdmin')}
            </p>
          </div>
        </div>
        {/* Close button - mobile only */}
        <button
          type="button"
          onClick={closeSidebar}
          aria-label={t('closeMenu')}
          className="lg:hidden text-gray-500 hover:text-gray-900 dark:hover:text-white transition p-1" data-track-private
        >
          <X size={18} />
        </button>
      </div>

      {/* Nav */}
      <nav aria-label={t('adminNav.sidebarLabel', { defaultValue: 'Admin navigation' })} className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
        <div className="sticky top-0 z-10 -mx-3 bg-white dark:bg-gray-900 px-3 pb-3">
          <div className={`rounded-xl border bg-gray-50/50 dark:bg-gray-950/50 transition-colors ${tabSettingsOpen ? 'border-gray-300 dark:border-gray-700' : 'border-gray-200 dark:border-gray-800'}`}>
            <div className="flex items-center justify-between gap-2 px-3 py-2.5">
              <button
                type="button"
                onClick={() => setTabSettingsOpen((open) => !open)}
                aria-expanded={tabSettingsOpen}
                aria-controls="admin-tab-settings"
                className="flex min-w-0 items-center gap-2 text-left text-xs font-semibold text-gray-700 dark:text-gray-200 hover:text-gray-900 dark:hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-gray-900" data-track-private
              >
                <Settings2 size={14} className="shrink-0 text-orange-400" />
                <span className="truncate">{t('adminNav.tabSettings')}</span>
                <span className="rounded-full bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 text-[10px] font-medium text-gray-600 dark:text-gray-400">
                  {simpleMode ? t('adminNav.modeEssential') : t('adminNav.modeAll')}
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={simpleMode}
                aria-label={simpleMode ? t('adminNav.switchToFullAria') : t('adminNav.switchToSimpleAria')}
                onClick={toggleSimpleMode}
                title={simpleMode ? t('adminNav.switchToFullTitle') : t('adminNav.switchToSimpleTitle')}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-gray-900 ${simpleMode ? 'bg-orange-500' : 'bg-gray-200 dark:bg-gray-700'}`} data-track-private
              >
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${simpleMode ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </button>
            </div>
            {tabSettingsOpen && (
              <div id="admin-tab-settings" className="border-t border-gray-200 dark:border-gray-800 px-3 pb-3 pt-2">
                <p className="mb-2 text-[10px] leading-4 text-gray-500">
                  {t('adminNav.tabSettingsHelp')}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { value: true, labelKey: 'adminNav.presetEssential', detailKey: 'adminNav.presetEssentialDetail' },
                    { value: false, labelKey: 'adminNav.presetAll', detailKey: 'adminNav.presetAllDetail' },
                  ].map(({ value, labelKey, detailKey }) => (
                    <button
                      key={value ? 'essential' : 'all'}
                      type="button"
                      onClick={() => setAdminNavMode(value)}
                      aria-pressed={simpleMode === value}
                      className={`rounded-lg border px-2 py-2 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${simpleMode === value ? 'border-orange-500/70 bg-orange-500/10 text-white' : 'border-gray-200 dark:border-gray-800 bg-white/60 dark:bg-gray-900/60 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-700 hover:text-gray-700 dark:hover:text-gray-200'}`} data-track-private
                    >
                      <span className="flex items-center justify-between gap-1 text-[11px] font-semibold">
                        {t(labelKey)}
                        {simpleMode === value && <Check size={12} className="text-orange-400" />}
                      </span>
                      <span className="mt-0.5 block text-[10px] text-gray-500">{t(detailKey)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <label className="relative block">
            <span className="sr-only">{t('adminNav.findTabSr')}</span>
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input
              value={sidebarNavSearch}
              onChange={(event) => setSidebarNavSearch(event.target.value)}
              placeholder={t('adminNav.findTabPlaceholder')}
              aria-label={t('adminNav.findTabSr')}
              className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 py-2 pl-9 pr-8 text-xs text-gray-900 dark:text-white placeholder-gray-500 focus:border-orange-500 focus:outline-none"
            />
            {sidebarNavSearch && (
              <button
                type="button"
                onClick={() => setSidebarNavSearch('')}
                aria-label={t('adminNav.clearTabSearch')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gray-500 hover:text-gray-900 dark:hover:text-white" data-track-private
              >
                <X size={13} />
              </button>
            )}
          </label>
          {query && (
            <p className="mt-1.5 px-1 text-[10px] text-gray-500">
              {t('adminNav.tabsFound', { count: visibleAdminTabs })}
            </p>
          )}
          {!query && (
            <p className="mt-1.5 px-1 text-[10px] text-gray-600">
              {t('adminNav.showingTabs', { count: totalAdminTabs })}
            </p>
          )}
        </div>

        {/* Admin layout redesign: one grouped sidebar. Regular and super
            entries share a single section per job function, super-only
            entries carry a SUPER tag, and groups collapse. */}
        {mergeNavGroups(
          groupNavItems(visibleRegularNav).map((g) => ({ ...g, items: g.items.map((item) => ({ ...item, isSuperItem: false })) })),
          groupNavItems(visibleSuperNav).map((g) => ({ ...g, items: g.items.map((item) => ({ ...item, isSuperItem: true })) })),
        ).map(({ group, items }) => {
          const expanded = isNavGroupExpanded(openGroups, group, query);
          const groupPanelId = `admin-nav-group-${group}`;
          return (
            <div key={group} className="pt-1">
              <div className="flex items-center justify-between">
                <GroupHeading group={group} t={t} onNavigate={closeSidebar} />
                <button
                  type="button"
                  onClick={() => { if (!query) toggleGroup(group); }}
                  disabled={Boolean(query)}
                  aria-expanded={expanded}
                  aria-controls={groupPanelId}
                  aria-label={t(expanded ? 'adminNav.collapseGroup' : 'adminNav.expandGroup', { group: t(`adminNavGroups.${group}`) })}
                  className="mr-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-gray-500 hover:text-gray-900 dark:hover:text-white disabled:cursor-default disabled:hover:text-gray-500" data-track-private
                >
                  <span>{items.length}</span>
                  <ChevronDown size={12} className={`transition-transform ${expanded ? '' : '-rotate-90'}`} />
                </button>
              </div>
              <div id={groupPanelId} hidden={!expanded}>
              {expanded && items.map(({ to, icon: Icon, labelKey, external, isSuperItem }) => (
                external ? (
                  <a key={to} href={to} className={navClass({ isActive: false })} onClick={closeSidebar} data-track-private>
                    <Icon size={16} />
                    <span className="flex-1 truncate">{t(labelKey)}</span>
                  </a>
                ) : (
                  <NavLink key={to} to={to} end={to === routePath('support')} className={navClass} onClick={closeSidebar}>
                    <Icon size={16} />
                    <span className="flex-1 truncate">{t(labelKey)}</span>
                    {isSuperItem && (
                      <span className="inline-flex shrink-0 items-center rounded px-1.5 py-0.5 text-xs font-semibold tracking-wide bg-purple-700 text-white">{t('adminNav.superTag')}</span>
                    )}
                  </NavLink>
                )
              ))}
              </div>
            </div>
          );
        })}
        {!visibleRegularNav.length && !visibleSuperNav.length && (
          <p className="px-3 py-4 text-xs text-gray-500">{t('adminNav.noMatch')}</p>
        )}
        {simpleMode && !query && (
          <p className="px-3 pt-4 text-[10px] leading-4 text-gray-500">
            {t('adminNav.simpleHint')}
          </p>
        )}
      </nav>

      {/* Bottom */}
      <div className="px-3 py-4 border-t border-gray-200 dark:border-gray-800">
        <button
          type="button"
          onClick={() => setSupportAvailability(!supportAvailable)}
          disabled={supportAvailabilityBusy || supportAvailable === null}
          title={t('adminNav.liveSupportTitle')}
          className={`mb-3 flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm font-medium transition disabled:opacity-50 ${
            supportLiveReady
              ? 'border-green-700/50 bg-green-500/10 text-green-300 hover:bg-green-500/15'
              : 'border-gray-300 dark:border-gray-700 bg-gray-50/40 dark:bg-gray-950/40 text-gray-600 dark:text-gray-400 hover:border-gray-300 dark:hover:border-gray-600 hover:text-gray-900 dark:hover:text-white'
          }`} data-track-private
        >
          <span className={`h-2.5 w-2.5 rounded-full ${supportLiveReady ? 'bg-green-400 shadow-[0_0_10px_rgba(74,222,128,0.6)]' : supportAvailable ? 'bg-amber-400' : 'bg-gray-600'}`} />
          <span className="min-w-0">
            <span className="block truncate">{t('adminNav.liveSupport')}: {supportLiveReady ? t('adminNav.liveReady') : supportAvailable ? t('adminNav.liveConnecting') : t('adminNav.liveOffline')}</span>
            <span className="block truncate text-[10px] font-normal opacity-70">
              {supportLiveReady ? t('adminNav.liveReadyHint') : supportAvailable ? t('adminNav.liveConnectingHint') : t('adminNav.liveOfflineHint')}
            </span>
          </span>
        </button>
        <div className="px-3 py-2 mb-2 flex items-center justify-between">
          <p className="text-xs text-gray-500 truncate">{user?.email}</p>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? t('adminNav.lightMode') : t('adminNav.darkMode')}
            title={isDark ? t('adminNav.lightMode') : t('adminNav.darkMode')}
            className="p-1.5 rounded-lg text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-gray-700 transition-all shrink-0 ml-2" data-track-private
          >
            {isDark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          aria-label={t('adminNav.signOut')}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-red-400 hover:bg-red-950 hover:text-red-300 transition-all" data-track-private
        >
          <LogOut size={16} />
          {t('adminNav.signOut')}
        </button>
      </div>
      </>
    );
  };

  return (
    <div className="flex h-screen bg-gray-50 dark:bg-gray-950 text-gray-100 overflow-hidden">

      {/* ── Desktop sidebar ── */}
      <aside className="hidden lg:flex w-60 bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 flex-col shrink-0">
        {renderSidebar()}
      </aside>

      {/* ── Mobile sidebar overlay ── */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={closeSidebar}
        />
      )}
      <aside id="admin-mobile-sidebar" aria-label={t('adminNav.sidebarLabel', { defaultValue: 'Admin navigation' })} aria-hidden={!sidebarOpen} inert={!sidebarOpen ? '' : undefined} className={`fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800 flex flex-col transition-transform duration-200 lg:hidden ${
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      }`}>
        {renderSidebar()}
      </aside>

      {/* ── Main content ── */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">

        {/* Mobile top bar */}
        <header className="lg:hidden flex items-center gap-3 px-4 py-3 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-expanded={sidebarOpen}
            aria-controls="admin-mobile-sidebar"
            aria-label={t('openMenu')}
            className="text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition" data-track-private
          >
            <Menu size={20} />
          </button>
          <div className="flex items-center gap-2">
            <OxSteedIcon size={24} />
            <span className="font-bold text-gray-900 dark:text-white text-sm">OxSteed Admin</span>
          </div>
          {/* Mobile search bar */}
          <form onSubmit={handleSearchSubmit} className="flex-1 mx-1" data-track-private>
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
              <input
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder={t('adminNav.searchMobile')}
                className="w-full pl-8 pr-2 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-xs text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus:border-orange-500"
              />
            </div>
          </form>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? t('adminNav.lightMode') : t('adminNav.darkMode')}
            title={isDark ? t('adminNav.lightMode') : t('adminNav.darkMode')}
            className="p-1.5 rounded-lg text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-gray-700 transition-all" data-track-private
          >
            {isDark ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </header>

        {/* Desktop search bar */}
        <div className="hidden lg:flex items-center px-4 py-2.5 bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 shrink-0">
          <form onSubmit={handleSearchSubmit} className="w-full max-w-xl" data-track-private>
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
              <input
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder={t('adminNav.searchDesktop')}
                className="w-full pl-9 pr-16 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-xs text-gray-900 dark:text-white placeholder-gray-500 focus:outline-none focus:border-orange-500"
              />
              {/* Cmd/Ctrl+K is owned by CommandPalette; this hint only opens it. */}
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label={t('adminNav.openCommandPalette', { shortcut: hotkeyHint })}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded border border-gray-300 dark:border-gray-700 px-1.5 py-0.5 text-[10px] text-gray-500 hover:text-gray-900 dark:hover:text-white" data-track-private
              >
                <kbd className="font-sans">{hotkeyHint}</kbd>
              </button>
            </div>
          </form>
          <div className="ml-auto flex items-center gap-3 pl-4">
            <span className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
              <span className={`h-2 w-2 rounded-full ${supportLiveReady ? 'bg-green-500' : supportAvailable ? 'bg-amber-400' : 'bg-gray-500'}`} />
              {t('adminNav.liveSupport')}: {supportLiveReady ? t('adminNav.liveReady') : supportAvailable ? t('adminNav.liveConnecting') : t('adminNav.liveOffline')}
            </span>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? t('adminNav.lightMode') : t('adminNav.darkMode')}
              title={isDark ? t('adminNav.lightMode') : t('adminNav.darkMode')}
              className="p-1.5 rounded-lg text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200 dark:hover:bg-gray-700 transition-all" data-track-private
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </div>

        <main className="flex-1 overflow-y-auto bg-gray-50 dark:bg-gray-950">
          <AdminOperationalNotices />
          <Outlet />
        </main>
      </div>
    </div>
  );
}

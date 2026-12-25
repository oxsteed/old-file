import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getLaunchRedirect } from '../utils/launchScope';
import {
  Activity,
  Briefcase,
  CalendarDays,
  FileText,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  QrCode,
  Search,
  Settings,
  ShieldCheck,
  Store,
  UtensilsCrossed,
  WalletCards,
  Wrench,
} from 'lucide-react';
import '../styles/Dashboard.css';

const link = (to, labelKey, Icon, tone = '', activityKey = '', action = '', pro = false) => ({
  to,
  labelKey,
  Icon,
  tone,
  activityKey,
  action,
  pro,
});

const QR_GENERATOR_LINK = link('/qr-generator', 'nav.qrGenerator', QrCode, '', '', '', true);
const QR_PAY_LINK = link('/qr-payments', 'qrPay.quickLink', QrCode);
const WALLET_LINK = link('/wallet', 'nav.wallet', WalletCards);

export const DASHBOARD_QUICK_LINKS = {
  helper: [
    link('/statements?statementRecord=helperEarnings', 'statementCenter.helperEarnings', FileText),
    link('/activity', 'helperDashboard.viewHistory', Activity, 'history'),
    link('/verify-identity', 'helperDashboard.verifyId', ShieldCheck, 'verify'),
    link('/jobs', 'helperDashboard.browseJobs', Briefcase),
    link('/my-bids', 'helperDashboard.myBids', FileText, '', 'bids'),
    link('/calendar', 'nav.calendar', CalendarDays, '', 'calendar'),
    link('/helper/clients', 'helperDashboard.client', LayoutDashboard),
    link('/helper/messages', 'nav.messages', MessageSquare, '', 'messages'),
    link('/disputes', 'helperDashboard.disputes', ShieldCheck, '', 'disputes'),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    QR_PAY_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
  life: [
    link('/activity', 'dashboard.recentActivity', Activity),
    link('/calendar', 'nav.calendar', CalendarDays),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
  toolOwner: [
    link('/tool-rentals', 'toolRentals.browsePage', Wrench),
    link('/tool-rentals/analytics', 'toolRentals.analytics', Activity),
    link('/calendar', 'nav.calendar', CalendarDays),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
  franchise: [
    link('/franchise/status', 'franchiseApplicantDashboard.title', FileText),
    link('/franchise/territory', 'franchiseApplicantDashboard.territory', Store),
    link('/franchise/my-locations', 'dashboards.franchise.myLocationsTitle', MapPin),
    link('/support', 'nav.support', ShieldCheck),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
  consultant: [
    link('/consulting/contractor-dashboard', 'consultantContractorDashboard.page.title', LayoutDashboard),
    link('/consulting', 'nav.consulting', Briefcase),
    link('/messages', 'nav.messages', MessageSquare),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
  businessOwner: [
    link('/statements?statementRecord=business', 'statementCenter.business', FileText),
    link('/statements?statementRecord=restaurantSettlement', 'statementCenter.restaurantSettlement', FileText),
    link('/jobs', 'nav.browseJobs', Search),
    link('/restaurants', 'nav.localFoodDirectory', UtensilsCrossed),
    link('/post-job', 'nav.postJob', FileText),
    link('/business-hub', 'nav.business', Store),
    link('/messages', 'nav.messages', MessageSquare),
    link('/calendar', 'nav.calendar', CalendarDays),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    QR_PAY_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
  businessRole: [
    link('/messages', 'nav.messages', MessageSquare),
    link('/calendar', 'nav.calendar', CalendarDays),
    link('/vortex', 'businessRoleDashboard.viewAllWorkspaces', Store),
    QR_GENERATOR_LINK,
    WALLET_LINK,
    link('/settings', 'nav.settings', Settings),
  ],
};

export default function DashboardQuickLinks({ items, className = '', activity = {}, onActivityOpen, onAction }) {
  const { t } = useTranslation();

  // UI gaps item 3: hide links whose targets the launch gate currently
  // bounces, the same way the command palette filters gated pages. A
  // franchise/consultant quick link that lands on Business Hub is worse
  // than no link: it reads as a broken destination. The links reappear
  // automatically when their flags turn on, since getLaunchRedirect then
  // returns null for them.
  const visibleItems = (items || []).filter((item) => !getLaunchRedirect(item.to));

  return (
    <nav
      className={`dashboard-quick-links ${className}`.trim()}
      aria-label={t('dashboard.customer.quickLinks')}
    >
      <span className="dashboard-quick-links__label">
        {t('dashboard.customer.quickLinks')}
      </span>
      {visibleItems.map(({ to, labelKey, Icon, tone, activityKey, action, pro }) => (
        <Link
          key={to}
          to={to}
          onClick={(event) => {
            if (action) onAction?.(action, event);
            if (activityKey) onActivityOpen?.(activityKey);
          }}
          className={`dashboard-quick-links__link${tone ? ` dashboard-quick-links__link--${tone}` : ''}`}
        >
          <Icon size={15} aria-hidden="true" />
          <span>{t(labelKey)}</span>
          {pro && <span className="dashboard-quick-links__badge" aria-label={t('dashboard.customer.quickLinksPro')}>{t('dashboard.customer.quickLinksPro')}</span>}
          {activityKey && activity[activityKey] > 0 && (
            <span
              className="dashboard-quick-links__activity"
              aria-label={t('helperDashboard.newActivityCount', { count: activity[activityKey] })}
            >
              {activity[activityKey] > 99 ? '99+' : activity[activityKey]}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

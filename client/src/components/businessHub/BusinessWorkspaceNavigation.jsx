import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard, CalendarDays, Users, MessageSquare, ClipboardList, Package,
  Wrench, FileText, Receipt, CreditCard, Briefcase, BarChart3,
  UserRound, Image, Plug, ShieldCheck, Menu, X, Settings,
} from 'lucide-react';
import { orderWorkspaceTabs } from '../../utils/businessHubRoleMenu';
import { groupWorkspaceTabs } from '../../utils/businessWorkspaceNavigation';

const ROOM_ICONS = {
  overview: LayoutDashboard, calendar: CalendarDays, clients: Users, messages: MessageSquare,
  'my-work': ClipboardList, services: Wrench, products: Package, quotes: FileText,
  invoices: Receipt, credit: CreditCard, team: Users, hiring: Briefcase, staff: Users,
  analytics: BarChart3, profile: UserRound, media: Image, integrations: Plug,
  'owner-console': ShieldCheck,
};

// Both layouts consume the exact already-authorized projection. No local
// role assumptions, hidden product actions, or new permissions are introduced.
export default function BusinessWorkspaceNavigation({
  role, roleMenuEnabled, availableTabs, activeTab, invalidRequestedTab,
  deniedRequestedTab, onRequestAccess, onSelectTab, tabLabel,
}) {
  const { t } = useTranslation();
  const groups = groupWorkspaceTabs(orderWorkspaceTabs(role, availableTabs, roleMenuEnabled));
  const [mobileOpen, setMobileOpen] = useState(false);
  const toggleRef = useRef(null);
  useEffect(() => { setMobileOpen(false); }, [activeTab, role, availableTabs.join('|')]);
  const select = (id, fromMenu = false) => {
    if (!availableTabs.includes(id)) return;
    if (fromMenu && mobileOpen) toggleRef.current?.focus();
    setMobileOpen(false);
    onSelectTab(id);
  };
  return <div className="bh-workspace-navigation" data-mobile-open={mobileOpen} onKeyDown={event => {
    if (event.key === 'Escape' && mobileOpen) {
      event.preventDefault();
      event.stopPropagation();
      setMobileOpen(false);
      toggleRef.current?.focus();
    }
  }}>
    {roleMenuEnabled && role && <span className="bh-role-pill">{t(`vortex.roles.${role}`, { defaultValue: role.replace('_', ' ') })}</span>}
    {invalidRequestedTab && <div className="bh-navigation-warning" role="alert">
      <strong>{t('businessHub.unknownSectionTitle')}</strong>
      <p>{t('businessHub.unknownSectionBody', { section: invalidRequestedTab })}</p>
    </div>}
    {deniedRequestedTab && <div className="bh-navigation-warning" role="alert">
      <strong>{tabLabel(deniedRequestedTab)} · {t('businessHub.deniedSectionsTitle')}</strong>
      <p>{t('businessHub.deniedSectionsDescription')}</p>
      {onRequestAccess && <button type="button" className="bh-btn" onClick={() => onRequestAccess(deniedRequestedTab)} data-track-private>{t('businessHub.requestAccess')}</button>}
    </div>}
    {groups.length > 0 && <>
      <div className="bh-mobile-navigation-controls">
        <button type="button" className="bh-mobile-navigation-toggle" ref={toggleRef}
          aria-label={t('businessHub.menu.aria')} aria-controls="bh-workspace-rooms"
          aria-expanded={mobileOpen} onClick={() => setMobileOpen(open => !open)} data-track-private>
          {mobileOpen ? <X size={22} aria-hidden="true" /> : <Menu size={22} aria-hidden="true" />}
        </button>
        <label className="bh-mobile-tab-select">
          <span className="bh-visually-hidden">{t('businessHub.menu.aria')}</span>
          <select value={activeTab} onChange={event => select(event.target.value)}>
            {groups.map(group => <optgroup key={group.id} label={t(group.label)}>
              {group.tabs.map(tab => <option key={tab} value={tab}>{tabLabel(tab)}</option>)}
            </optgroup>)}
          </select>
        </label>
      </div>
      <nav className="bh-tabs" id="bh-workspace-rooms" aria-label={t('businessHub.menu.aria')}>
        {groups.map(group => <div key={group.id} className="bh-workspace-group" role="group" aria-labelledby={`bh-group-${group.id}`}>
          <div className="bh-workspace-group-label" id={`bh-group-${group.id}`}>{t(group.label)}</div>
          <div className="bh-workspace-group-rooms" data-workspace-group={group.id}>
            {group.tabs.map(tab => {
              const Icon = ROOM_ICONS[tab] || Settings;
              return <button key={tab} data-workspace-tab={tab} type="button" aria-pressed={tab === activeTab}
                aria-current={tab === activeTab ? 'page' : undefined}
                className={`bh-tab${tab === activeTab ? ' active' : ''}`}
                onClick={() => select(tab, true)} data-track="ui.83b215c0c9.12"><Icon size={17} aria-hidden="true" /><span>{tabLabel(tab)}</span></button>;
            })}
          </div>
        </div>)}
      </nav>
    </>}
  </div>;
}

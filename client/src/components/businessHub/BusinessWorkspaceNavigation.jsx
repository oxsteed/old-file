import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import WorkspaceRoleSummary from './WorkspaceRoleSummary';
import { orderWorkspaceTabs } from '../../utils/businessHubRoleMenu';

// A single desktop tab strip and its mobile selector share exactly the same
// authorized room order and canonical labels. Role preference changes order,
// never scope, launch state, destination or selected route.
export default function BusinessWorkspaceNavigation({
  role, roleMenuEnabled, availableTabs, activeTab, invalidRequestedTab, onSelectTab, tabLabel,
}) {
  const { t } = useTranslation();
  const tabs = orderWorkspaceTabs(role, availableTabs, roleMenuEnabled);
  const tabOrderKey = tabs.join('|');
  const strip = useRef(null);
  const active = useRef(null);
  useEffect(() => {
    const container = strip.current;
    const button = active.current;
    if (!container || !button || !container.getClientRects().length) return;
    const bounds = container.getBoundingClientRect();
    const item = button.getBoundingClientRect();
    const delta = item.left < bounds.left ? item.left - bounds.left : item.right > bounds.right ? item.right - bounds.right : 0;
    if (delta) container.scrollBy({ left: delta, behavior: 'auto' });
  }, [activeTab, role, tabOrderKey]);
  const select = id => { if (tabs.includes(id)) onSelectTab(id); };
  return <div className="bh-workspace-navigation">
    {roleMenuEnabled && <WorkspaceRoleSummary role={role} />}
    {invalidRequestedTab && <div className="bh-empty" role="alert">
      <p className="bh-navigation-error-title">{t('businessHub.unknownSectionTitle')}</p>
      <p>{t('businessHub.unknownSectionBody', { section: invalidRequestedTab })}</p>
    </div>}
    {tabs.length > 0 && <>
      <label className="bh-mobile-tab-select">
        <span>{t('businessHub.menu.aria')}</span>
        <select value={activeTab} onChange={event => select(event.target.value)}>
          {tabs.map(tab => <option key={tab} value={tab}>{tabLabel(tab)}</option>)}
        </select>
      </label>
      <nav ref={strip} className="bh-tabs" aria-label={t('businessHub.menu.aria')}>
        {tabs.map(tab => (
          <button key={tab} type="button" ref={tab === activeTab ? active : null}
            aria-pressed={tab === activeTab} aria-current={tab === activeTab ? 'page' : undefined}
            className={`bh-tab${tab === activeTab ? ' active' : ''}`}
            onClick={() => select(tab)} data-track="ui.83b215c0c9.12">
            {tabLabel(tab)}
          </button>
        ))}
      </nav>
    </>}
  </div>;
}

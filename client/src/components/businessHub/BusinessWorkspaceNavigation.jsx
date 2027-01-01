import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { orderWorkspaceTabs } from '../../utils/businessHubRoleMenu';
import { groupWorkspaceTabs } from '../../utils/businessWorkspaceNavigation';

// All authorized rooms remain reachable; desktop shows only the current
// task group, while the mobile picker has the same grouped room projection.
export default function BusinessWorkspaceNavigation({
  role, roleMenuEnabled, availableTabs, activeTab, invalidRequestedTab,
  deniedRequestedTab, onRequestAccess, onSelectTab, tabLabel,
}) {
  const { t } = useTranslation();
  const groups = groupWorkspaceTabs(orderWorkspaceTabs(role, availableTabs, roleMenuEnabled));
  const activeGroup = groups.find(group => group.tabs.includes(activeTab));
  const [browseGroup, setBrowseGroup] = useState(null);
  useEffect(() => { setBrowseGroup(null); }, [activeTab,role]);
  const expandedGroup=groups.find(group=>group.id===browseGroup)||activeGroup;
  const select = id => { if (availableTabs.includes(id)) onSelectTab(id); };
  return <div className="bh-workspace-navigation">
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
      <label className="bh-mobile-tab-select">
        <span className="bh-visually-hidden">{t('businessHub.menu.aria')}</span>
        <select value={activeTab} onChange={event => select(event.target.value)}>
          {groups.map(group => <optgroup key={group.id} label={t(group.label)}>
            {group.tabs.map(tab => <option key={tab} value={tab}>{tabLabel(tab)}</option>)}
          </optgroup>)}
        </select>
      </label>
      <div className="bh-workspace-group-strip" role="group" aria-label={t('businessHub.menu.aria')}>
        {groups.map(group => <button key={group.id} type="button"
          data-workspace-group-selector={group.id} data-active-group={activeGroup?.id===group.id}
          aria-expanded={expandedGroup?.id===group.id} aria-controls={`bh-rooms-${group.id}`}
          onClick={() => { if(group.tabs.length===1)select(group.tabs[0]);else setBrowseGroup(group.id); }}
          data-track-private>{t(group.label)}</button>)}
      </div>
      <nav className="bh-tabs" aria-label={t('businessHub.menu.aria')}>
        {groups.map(group => <div key={group.id} className="bh-workspace-group-rooms"
          id={`bh-rooms-${group.id}`} data-workspace-group={group.id} hidden={expandedGroup?.id !== group.id}>
          {group.tabs.map(tab => <button key={tab} data-workspace-tab={tab} type="button" aria-pressed={tab === activeTab}
            aria-current={tab === activeTab ? 'page' : undefined}
            className={`bh-tab${tab === activeTab ? ' active' : ''}`}
            onClick={() => select(tab)} data-track="ui.83b215c0c9.12">{tabLabel(tab)}</button>)}
        </div>)}
      </nav>
    </>}
  </div>;
}

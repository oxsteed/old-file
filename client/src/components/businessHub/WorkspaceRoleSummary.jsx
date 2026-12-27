import { useTranslation } from 'react-i18next';
import { getWorkspaceRoleConfig } from '../../utils/businessHubRoleMenu';
import { LAUNCH_VISIBILITY } from '../../utils/launchScope';

// The selected-business response already resolved effective role and
// permissions. Do not fetch a second membership or portray unknown as owner.
export default function WorkspaceRoleSummary({ role }) {
  const { t } = useTranslation();
  const config = getWorkspaceRoleConfig(role);
  if (!config) return null;
  return (
    <div className="bh-role-summary">
      <span className="bh-role-pill">{t(`vortex.roles.${role}`, { defaultValue: role.replace('_', ' ') })}</span>
      <span className="bh-role-summary-intro">{t('businessHub.menu.intro', { defaultValue: 'Your view is tailored to your role.' })}</span>
      {LAUNCH_VISIBILITY.businessHubRoleMenuWidgets && config.widgets?.length > 0 && role !== 'owner' && (
        <p className="bh-role-widget-hint">{t('businessHub.menu.widgetsHint', {
          defaultValue: 'Home widgets shown on Overview: {{list}}',
          list: config.widgets.map(w => t(`businessHub.widgets.${w}`, { defaultValue: w.replace(/_/g, ' ') })).join(', '),
        })}</p>
      )}
    </div>
  );
}

import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { REGULAR_NAV, SUPER_NAV } from '../layouts/AdminLayout';
import { useMyScopes } from '../lib/GrantGuard';
import { useAuth } from '../../hooks/useAuth';
import { useOneTruthNavAccess } from '../hooks/useOneTruthNavAccess';
import AdminNotFound from './AdminNotFound';

// AD-P2-9: one landing page per job function so Support, Trust and Safety,
// Finance and Operations staff start from the pages their grants allow
// instead of one flat sidebar. The same grant rules as the sidebar apply:
// nothing is listed the admin could not open.
const AREAS = {
  support: { titleKey: 'adminHome.support', groups: ['support'] },
  trust: { titleKey: 'adminHome.trust', groups: ['trust'] },
  finance: { titleKey: 'adminHome.finance', groups: ['money'] },
  operations: { titleKey: 'adminHome.operations', groups: ['operations', 'work'] },
};

export default function WorkspaceHomePage() {
  const { area } = useParams();
  const { t } = useTranslation();
  const { user } = useAuth();
  const isSuper = user?.role === 'super_admin';
  const { scopes: myScopes } = useMyScopes();
  const { hasAccess: hasOneTruthAccess } = useOneTruthNavAccess();
  const config = Object.prototype.hasOwnProperty.call(AREAS, area) ? AREAS[area] : null;
  if (!config) return <AdminNotFound />;

  const allowed = (item) => (
    (isSuper || (item.grant && myScopes.includes(item.grant)) || (!item.grant && !item.investigationGrant))
    && (!item.investigationGrant || isSuper || hasOneTruthAccess)
  );
  const regular = REGULAR_NAV.filter((item) => config.groups.includes(item.group) && allowed(item));
  const superOnly = SUPER_NAV.filter((item) => config.groups.includes(item.group) && (isSuper || (item.grant && myScopes.includes(item.grant))));
  const items = [...regular, ...superOnly];

  return (
    <div className="p-6">
      <h1 className="text-xl font-bold text-gray-900 dark:text-white">{t(config.titleKey)}</h1>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('adminHome.subtitle')}</p>
      {items.length === 0 ? (
        <p className="mt-6 text-sm text-gray-600 dark:text-gray-400">{t('adminHome.empty')}</p>
      ) : (
        <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map(({ to, labelKey, icon: Icon, external }) => (
            <li key={to}>
              {external ? (
                <a href={to} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-sm font-semibold text-gray-900 hover:border-orange-400 dark:border-gray-800 dark:bg-gray-900 dark:text-white">
                  <Icon size={18} aria-hidden="true" />{t(labelKey)}
                </a>
              ) : (
                <Link to={to} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-sm font-semibold text-gray-900 hover:border-orange-400 dark:border-gray-800 dark:bg-gray-900 dark:text-white">
                  <Icon size={18} aria-hidden="true" />{t(labelKey)}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

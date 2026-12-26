import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useHasGrant } from '../lib/GrantGuard';
import { adminDateTime } from '../lib/formatters';

/**
 * G4R-A2: stalled Didit identity verifications, visible to ops.
 * Mounted on the admin users page; renders only for admins holding the
 * verify_users grant (the server enforces the same grant on
 * GET /admin/didit-stalled). Shows status, age, and enforcement only:
 * verdict/match summary, never document data.
 */
export default function DiditStalledSection() {
  const { t } = useTranslation();
  const { allowed } = useHasGrant('verify_users');
  const [state, setState] = useState({ loading: false, error: false, data: null });

  useEffect(() => {
    if (!allowed) return undefined;
    let live = true;
    setState((prev) => ({ ...prev, loading: true, error: false }));
    adminApi.get('/admin/didit-stalled')
      .then(({ data }) => { if (live) setState({ loading: false, error: false, data }); })
      .catch(() => { if (live) setState({ loading: false, error: true, data: null }); });
    return () => { live = false; };
  }, [allowed]);

  if (!allowed) return null;

  const verifications = state.data?.verifications || [];
  const threshold = state.data?.threshold_hours ?? 48;

  const ageLabel = (hours) => {
    if (hours == null) return t('adminDiditStalled.ageUnknown');
    if (hours >= 48) return t('adminDiditStalled.ageDays', { count: Math.floor(hours / 24) });
    return t('adminDiditStalled.ageHours', { count: hours });
  };

  return (
    <section className="mb-5 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-100/50 dark:bg-gray-800/50 p-4 sm:p-5">
      <h2 className="text-base font-semibold text-gray-900 dark:text-white">
        {t('adminDiditStalled.title')}
      </h2>
      <p className="mt-0.5 text-sm text-fg-gray dark:text-gray-400">
        {t('adminDiditStalled.subtitle', { hours: threshold })}
      </p>
      {state.loading && (
        <p className="mt-3 text-sm text-fg-gray dark:text-gray-400" role="status">
          {t('adminDiditStalled.loading')}
        </p>
      )}
      {state.error && (
        <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">
          {t('adminDiditStalled.loadFailed')}
        </p>
      )}
      {!state.loading && !state.error && verifications.length === 0 && (
        <p className="mt-3 text-sm text-fg-gray dark:text-gray-400">
          {t('adminDiditStalled.empty')}
        </p>
      )}
      {verifications.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-300/60 dark:divide-gray-700/60">
          {verifications.map((row) => {
            const name = [row.first_name, row.last_name].filter(Boolean).join(' ') || row.email;
            return (
              <li key={row.user_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                <Link
                  to={`/admin/users/${row.user_id}`}
                  className="font-medium text-gray-900 hover:underline dark:text-white"
                >
                  {name}
                </Link>
                <span className="text-fg-gray-muted dark:text-gray-400">{row.email}</span>
                <span className="rounded-full bg-yellow-500/15 px-2 py-0.5 text-xs font-medium text-yellow-700 dark:text-yellow-300">
                  {t(row.didit_status === 'in_review'
                    ? 'adminDiditStalled.statusInReview'
                    : 'adminDiditStalled.statusPending')}
                </span>
                <span className="text-gray-700 dark:text-gray-300">{ageLabel(row.age_hours)}</span>
                {row.started_at && (
                  <span className="text-xs text-fg-gray-muted dark:text-gray-400">
                    {t('adminDiditStalled.startedAt', { date: adminDateTime(row.started_at) })}
                  </span>
                )}
                {row.didit_enforcement_required && (
                  <span className="text-xs font-medium text-red-600 dark:text-red-400">
                    {t('adminDiditStalled.enforcementRequired')}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {state.data && state.data.total > verifications.length && (
        <p className="mt-2 text-xs text-fg-gray-muted dark:text-gray-400">
          {t('adminDiditStalled.showing', { shown: verifications.length, total: state.data.total })}
        </p>
      )}
    </section>
  );
}

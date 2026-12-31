import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Phone, PhoneOff } from 'lucide-react';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import EmptyState from '../components/EmptyState';
import api from '../api/axios';
import { formatDateTime } from '../lib/format';

// G18R-A6 / D-1950: the callback-contacted notification links to
// /support/callbacks, which did not exist, and GET
// /support/callbacks/my had no UI. This page is that route: the
// signed-in user's own callback requests, newest first, read-only.
// Requesting a callback stays in the support widget.
const STATUS_TONE = {
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300',
  contacted: 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  completed: 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300',
  cancelled: 'bg-gray-100 text-fg-gray dark:bg-gray-800 dark:text-gray-300',
};

export default function MyCallbacksPage() {
  const { t } = useTranslation();
  const [callbacks, setCallbacks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const [nextBefore,setNextBefore] = useState(null);
  const load = useCallback(async (before = null) => {
    setLoading(true);
    setFailed(false);
    try {
      const { data } = await api.get('/support/callbacks/my', { params: before ? {before} : {} });
      const page=Array.isArray(data?.callbacks) ? data.callbacks : [];
      setCallbacks(old => before ? [...old, ...page.filter(row=>!old.some(prior=>prior.id===row.id))] : page);
      setNextBefore(data?.nextBefore || null);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <PageShell>
      <PageMeta
        title={t('myCallbacks.title')}
        description={t('myCallbacks.subtitle')}
        url="https://oxsteed.com/support/callbacks"
      />
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center gap-3">
          <Phone size={22} className="text-fg-orange-muted shrink-0" aria-hidden="true" />
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {t('myCallbacks.title')}
          </h1>
        </div>
        <p className="text-sm text-fg-gray dark:text-gray-400 mt-1 mb-6">
          {t('myCallbacks.subtitle')}
        </p>

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-24 rounded-2xl bg-gray-100 dark:bg-gray-800 animate-pulse" />
            ))}
          </div>
        ) : failed ? (
          <div className="text-center py-16">
            <p className="text-fg-gray dark:text-gray-300 font-medium mb-4">
              {t('myCallbacks.loadFailed')}
            </p>
            <button
              type="button"
              onClick={()=>load()}
              className="inline-flex items-center min-h-[44px] px-5 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-sm font-semibold"
            >
              {t('common.retry')}
            </button>
          </div>
        ) : callbacks.length === 0 ? (
          <EmptyState
            icon={PhoneOff}
            title={t('myCallbacks.emptyTitle')}
            copy={t('myCallbacks.emptyBody')}
          />
        ) : (
          <ul className="space-y-3">
            {callbacks.map((cb) => (
              <li
                key={cb.id}
                className="p-4 sm:p-5 rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900"
              >
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${STATUS_TONE[cb.status] || STATUS_TONE.cancelled}`}>
                    {t(`myCallbacks.status.${STATUS_TONE[cb.status] ? cb.status : 'cancelled'}`)}
                  </span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-300">
                    {cb.channel === 'phone'
                      ? t('myCallbacks.channelPhone')
                      : t('myCallbacks.channelInApp')}
                  </span>
                </div>
                <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
                  <div className="flex gap-2 min-w-0">
                    <dt className="text-fg-gray-muted dark:text-gray-400 shrink-0">{t('myCallbacks.window')}</dt>
                    <dd className="text-gray-900 dark:text-gray-100 break-words">{cb.requested_window}</dd>
                  </div>
                  <div className="flex gap-2 min-w-0">
                    <dt className="text-fg-gray-muted dark:text-gray-400 shrink-0">{t('myCallbacks.timezone')}</dt>
                    <dd className="text-gray-900 dark:text-gray-100 break-words">{cb.timezone}</dd>
                  </div>
                  <div className="flex gap-2 min-w-0">
                    <dt className="text-fg-gray-muted dark:text-gray-400 shrink-0">{t('myCallbacks.requestedOn')}</dt>
                    <dd className="text-gray-900 dark:text-gray-100">{formatDateTime(cb.created_at)}</dd>
                  </div>
                  {cb.contacted_at && (
                    <div className="flex gap-2 min-w-0">
                      <dt className="text-fg-gray-muted dark:text-gray-400 shrink-0">{t('myCallbacks.contactedOn')}</dt>
                      <dd className="text-gray-900 dark:text-gray-100">{formatDateTime(cb.contacted_at)}</dd>
                    </div>
                  )}
                  {cb.completed_at && (
                    <div className="flex gap-2 min-w-0">
                      <dt className="text-fg-gray-muted dark:text-gray-400 shrink-0">{t('myCallbacks.completedOn')}</dt>
                      <dd className="text-gray-900 dark:text-gray-100">{formatDateTime(cb.completed_at)}</dd>
                    </div>
                  )}
                </dl>
              </li>
            ))}
          </ul>
        )}
        {!loading && !failed && nextBefore && <button className="mt-4 min-h-[44px] underline" onClick={()=>load(nextBefore)}>{t('common.loadMore')}</button>}
      </div>
    </PageShell>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Phone } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { adminDate } from '../lib/formatters';

// G18R-A1: adminApi is the shared client with baseURL /api and NO
// /admin prefix, so admin calls must carry the full /admin/... path
// (server/routes/admin.js mounts GET/PATCH /support/callbacks under
// /api/admin). Calling /support/callbacks here hit the user route.
// Slice C item 29 (G18-A6): callback-request agent queue. The flow is
// the request, this queue, and the record. There is no phone-call
// integration: in-app contact is the default channel and a phone call
// happens only when the user asked for it.
const STATUS_TABS = ['pending', 'contacted', 'completed', 'cancelled', 'all'];

export default function SupportCallbacks() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('pending');
  const [acting, setActing] = useState(null);

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/admin/support/callbacks', {
      params: { status: tab }, signal,
    });
    return { callbacks: payload.callbacks || [], total: payload.total ?? null, truncated: payload.truncated === true };
  }, [tab]);

  const callbacks = data?.callbacks ?? [];
  const truncated = data?.truncated === true;
  const total = data?.total ?? callbacks.length;

  const handleUpdate = async (callbackId, status) => {
    setActing(callbackId);
    try {
      await adminApi.patch(`/admin/support/callbacks/${callbackId}`, { status });
      await reload();
    } catch (err) {
      console.error(err);
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="p-8">
      <div className="flex items-center gap-3 mb-6">
        <Phone size={22} className="text-fg-orange-muted" />
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('adminSupportCallbacks.title')}</h1>
          <p className="text-fg-gray-muted text-sm mt-0.5">{t('adminSupportCallbacks.subtitle')}</p>
        </div>
      </div>

      <div className="flex gap-2 mb-6 flex-wrap">
        {STATUS_TABS.map(statusKey => (
          <button
            key={statusKey}
            onClick={() => setTab(statusKey)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize transition ${
              tab === statusKey
                ? 'bg-solid-orange text-on-solid'
                : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white'
            }`}
          >
            {t(`adminSupportCallbacks.status.${statusKey}`, { defaultValue: statusKey })}
          </button>
        ))}
      </div>

      {truncated && (
        <p role="status" className="mb-4 text-sm text-fg-amber">
          {t('adminSupportCallbacks.truncated', { shown: callbacks.length, total })}
        </p>
      )}

      {error ? (
        <AdminErrorState onRetry={reload} />
      ) : loading ? (
        <div className="text-center py-16 text-fg-gray-muted">{t('common.loading')}</div>
      ) : callbacks.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-fg-gray-muted font-medium">{t('adminSupportCallbacks.empty')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {callbacks.map(cb => (
            <div key={cb.id} className="bg-surf-gray-800 border border-line-gray-700 rounded-2xl p-5">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex-1">
                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full capitalize ${
                      cb.status === 'pending' ? 'bg-surf-yellow-900 text-fg-yellow-muted'
                        : cb.status === 'contacted' ? 'bg-surf-blue-900 text-fg-blue-muted'
                        : cb.status === 'completed' ? 'bg-surf-green-900 text-fg-green-muted'
                        : 'bg-surf-gray-700 text-fg-gray-muted'
                    }`}>
                      {t(`adminSupportCallbacks.status.${cb.status}`, { defaultValue: cb.status })}
                    </span>
                    <span className="text-xs px-2 py-0.5 bg-surf-gray-700 text-fg-gray-muted rounded-full">
                      {cb.channel === 'phone'
                        ? t('adminSupportCallbacks.channelPhone')
                        : t('adminSupportCallbacks.channelInApp')}
                    </span>
                  </div>
                  <p className="font-semibold text-fg-white">
                    {cb.requester_name || cb.requester_email || t('adminSupportCallbacks.unknownRequester')}
                  </p>
                  <div className="flex items-center gap-4 mt-2 text-xs text-fg-gray-muted flex-wrap">
                    <span>{cb.phone}</span>
                    <span>{t('adminSupportCallbacks.window')}: <span className="text-fg-gray">{cb.requested_window}</span></span>
                    <span>{cb.timezone}</span>
                    <span>{adminDate(cb.created_at)}</span>
                    {cb.agent_name && (
                      <span>{t('adminSupportCallbacks.agent')}: <span className="text-fg-gray">{cb.agent_name}</span></span>
                    )}
                  </div>
                </div>
                <div className="flex gap-2 shrink-0">
                  {cb.status === 'pending' && (
                    <button
                      onClick={() => handleUpdate(cb.id, 'contacted')}
                      disabled={acting === cb.id}
                      className="px-3 py-1.5 bg-surf-blue-900 text-fg-blue text-xs font-semibold rounded-lg hover:bg-surf-blue-800 disabled:opacity-85 transition"
                    >
                      {t('adminSupportCallbacks.markContacted')}
                    </button>
                  )}
                  {cb.status === 'contacted' && (
                    <button
                      onClick={() => handleUpdate(cb.id, 'completed')}
                      disabled={acting === cb.id}
                      className="px-3 py-1.5 bg-surf-green-900 text-fg-green text-xs font-semibold rounded-lg hover:bg-surf-green-800 disabled:opacity-85 transition"
                    >
                      {t('adminSupportCallbacks.markCompleted')}
                    </button>
                  )}
                  {['pending', 'contacted'].includes(cb.status) && (
                    <button
                      onClick={() => handleUpdate(cb.id, 'cancelled')}
                      disabled={acting === cb.id}
                      className="px-3 py-1.5 bg-surf-gray-700 text-fg-gray text-xs font-semibold rounded-lg hover:bg-surf-gray-600 disabled:opacity-85 transition"
                    >
                      {t('adminSupportCallbacks.cancel')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

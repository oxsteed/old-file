import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, PenLine } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

const K = 'adminWritingAssistant';
const panel = 'rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-[#111318]';
const muted = 'text-fg-gray dark:text-gray-400';

function Breakdown({ title, rows, labelFor }) {
  const { t } = useTranslation();
  return (
    <section className={panel}>
      <h2 className="mb-3 font-semibold text-gray-900 dark:text-white">{title}</h2>
      {rows.length === 0 ? (
        <p className={muted}>{t(`${K}.none`)}</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {rows.map((row) => (
            <li key={labelFor(row)} className="flex justify-between gap-4">
              <span className="text-gray-700 dark:text-gray-300">{labelFor(row)}</span>
              <strong className="text-gray-900 dark:text-white">{row.events}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function WritingAssistantAdmin() {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/admin/writing-assistant', { signal });
    return payload;
  }, []);

  const toggle = async () => {
    setSaving(true);
    try {
      await adminApi.put('/admin/writing-assistant/settings', {
        enabled: !data.settings.enabled,
      });
      toast.success(t(`${K}.updated`));
      reload();
    } catch {
      toast.error(t(`${K}.loadError`));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-fg-orange-muted" />
      </div>
    );
  }
  if (error || !data) {
    return <AdminErrorState message={t(`${K}.loadError`)} onRetry={reload} />;
  }

  const stats = data.stats || {};
  const cards = [
    [t(`${K}.events`), stats.events || 0],
    [t(`${K}.users`), stats.users || 0],
    [t(`${K}.issues`), stats.issues || 0],
    [t(`${K}.optedIn`), stats.optedInUsers || 0],
    [t(`${K}.styleGuides`), stats.styleGuides || 0],
  ];

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="writing-assistant-admin-page">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white">
            <PenLine size={20} aria-hidden /> {t(`${K}.title`)}
          </h1>
          <p className={`mt-1 max-w-2xl text-sm ${muted}`}>{t(`${K}.subtitle`)}</p>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={toggle}
          className="rounded-lg border border-line-orange-500/85 px-3 py-2 text-sm font-semibold text-orange-700 hover:bg-orange-500/10 disabled:opacity-85 dark:text-orange-300"
        >
          {data.settings.enabled ? t(`${K}.turnOff`) : t(`${K}.turnOn`)}
        </button>
      </header>

      <section className={panel}>
        <p className="font-semibold text-gray-900 dark:text-white">
          {data.settings.enabled ? t(`${K}.enabled`) : t(`${K}.disabled`)}
        </p>
        <p className={`mt-1 text-sm ${muted}`}>
          {data.aiAvailable ? t(`${K}.aiAvailable`) : t(`${K}.aiUnavailable`)}
        </p>
        <p className={`mt-1 text-sm ${muted}`}>{t(`${K}.privacyNote`)}</p>
      </section>

      <section>
        <h2 className="mb-3 font-semibold text-gray-900 dark:text-white">{t(`${K}.window`)}</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {cards.map(([label, value]) => (
            <div key={label} className={panel}>
              <p className={`text-xs ${muted}`}>{label}</p>
              <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">{value}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-3">
        <Breakdown
          title={t(`${K}.bySurface`)}
          rows={stats.bySurface || []}
          labelFor={(row) => t(`writingAssistant.surfaces.${row.surface}`)}
        />
        <Breakdown
          title={t(`${K}.byAction`)}
          rows={stats.byAction || []}
          labelFor={(row) => t(`writingAssistant.actions.${row.action}`)}
        />
        <Breakdown
          title={t(`${K}.byLocale`)}
          rows={stats.byLocale || []}
          labelFor={(row) => t(`writingAssistant.locales.${row.locale}`)}
        />
      </div>
    </div>
  );
}

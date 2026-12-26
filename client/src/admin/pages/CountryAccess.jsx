import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Globe, Loader2, Search } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';

const K = 'adminCountryAccess';
const panel = 'rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-[#111318]';
const input = 'w-full rounded-lg border border-gray-300 bg-gray-100 px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white';
const btnOpen = 'rounded-lg border border-green-600/60 px-2.5 py-1.5 text-xs font-semibold text-green-800 hover:bg-green-500/10 disabled:cursor-not-allowed disabled:opacity-85 dark:text-green-300';
const btnClose = 'rounded-lg border border-red-600/50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-85 dark:text-red-300';
const muted = 'text-fg-gray dark:text-gray-400';

export default function CountryAccess() {
  const { t, i18n } = useTranslation();
  const [countries, setCountries] = useState([]);
  const [audit, setAudit] = useState([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [pending, setPending] = useState(null); // { country, nextOpen } | null

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/admin/country-access', { signal });
    return payload;
  }, []);

  useEffect(() => {
    if (data) {
      setCountries(data.countries || []);
      setAudit(data.audit || []);
    }
  }, [data]);

  const openCount = useMemo(() => countries.filter((c) => c.isOpen).length, [countries]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return countries.filter((country) => {
      if (filter === 'open' && !country.isOpen) return false;
      if (filter === 'closed' && country.isOpen) return false;
      if (!needle) return true;
      return country.name.toLowerCase().includes(needle)
        || country.code.toLowerCase() === needle;
    });
  }, [countries, query, filter]);

  const formatDate = (value) => {
    if (!value) return t(`${K}.never`);
    try {
      return new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(new Date(value));
    } catch (_) {
      return String(value);
    }
  };

  const confirmChange = async (reason) => {
    const { country, nextOpen } = pending;
    const { data: payload } = await adminApi.put(`/admin/country-access/${country.code}`, {
      isOpen: nextOpen,
      reason,
    });
    setCountries((prev) => prev.map((c) => (c.code === country.code
      ? { ...c, ...payload.country, updatedBy: c.updatedBy }
      : c)));
    toast.success(t(`${K}.updated`, { name: country.name }));
    reload();
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-fg-orange-muted" />
      </div>
    );
  }

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="country-access-page">
      <header>
        <div className="flex items-center gap-3">
          <Globe className="h-6 w-6 text-fg-orange-muted" aria-hidden="true" />
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{t(`${K}.title`)}</h1>
        </div>
        <p className={`mt-2 max-w-3xl text-sm ${muted}`}>{t(`${K}.subtitle`)}</p>
        <p className={`mt-1 text-sm font-semibold ${muted}`}>
          {t(`${K}.openCount`, { count: openCount })}
          {' · '}
          {t(`${K}.closedCount`, { count: countries.length - openCount })}
        </p>
      </header>

      <section className="rounded-xl border border-line-yellow-500/85 bg-yellow-500/10 p-4 text-sm text-yellow-900 dark:text-yellow-200">
        <div className="flex items-center gap-2 font-bold">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t(`${K}.warningsTitle`)}
        </div>
        <ul className="mt-2 list-disc space-y-1 ps-5">
          <li>{t(`${K}.warnNoExemptions`)}</li>
          <li>{t(`${K}.warnRecovery`)}</li>
          <li>{t(`${K}.warnTravel`)}</li>
          <li>{t(`${K}.warnVpn`)}</li>
        </ul>
      </section>

      {error ? (
        <AdminErrorState onRetry={reload} />
      ) : (
        <>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="relative flex-1">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-gray-muted" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t(`${K}.searchPlaceholder`)}
                aria-label={t(`${K}.searchPlaceholder`)}
                className={`${input} ps-9`}
              />
            </label>
            <div className="flex gap-2" role="group" aria-label={t(`${K}.filterLabel`)}>
              {['all', 'open', 'closed'].map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  aria-pressed={filter === value}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold ${filter === value
                    ? 'border-orange-600 bg-solid-orange text-on-solid'
                    : 'border-gray-300 text-gray-700 hover:bg-gray-500/10 dark:border-gray-700 dark:text-gray-300'}`}
                >
                  {t(`${K}.filter.${value}`)}
                </button>
              ))}
            </div>
          </div>

          <section className={`${panel} overflow-hidden`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-start text-sm">
                <thead>
                  <tr className={`border-b border-gray-200 text-xs uppercase tracking-wide dark:border-gray-800 ${muted}`}>
                    <th className="px-4 py-3 text-start font-semibold">{t(`${K}.colCountry`)}</th>
                    <th className="px-4 py-3 text-start font-semibold">{t(`${K}.colStatus`)}</th>
                    <th className="px-4 py-3 text-start font-semibold">{t(`${K}.colReason`)}</th>
                    <th className="px-4 py-3 text-start font-semibold">{t(`${K}.colUpdated`)}</th>
                    <th className="px-4 py-3 text-end font-semibold">{t(`${K}.colAction`)}</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((country) => (
                    <tr key={country.code} className="border-b border-gray-100 last:border-0 dark:border-gray-800/60">
                      <td className="px-4 py-3">
                        <span className="font-semibold text-gray-900 dark:text-white">{country.name}</span>
                        <span className={`ms-2 text-xs ${muted}`}>{country.code}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-bold ${country.isOpen
                          ? 'bg-green-500/10 text-green-800 dark:text-green-300'
                          : 'bg-gray-500/15 text-gray-700 dark:text-gray-300'}`}
                        >
                          {t(country.isOpen ? `${K}.statusOpen` : `${K}.statusClosed`)}
                        </span>
                      </td>
                      <td className={`max-w-[260px] px-4 py-3 ${muted}`}>{country.reason || t(`${K}.noReason`)}</td>
                      <td className={`px-4 py-3 ${muted}`}>
                        {formatDate(country.updatedAt)}
                        {country.updatedBy?.name ? (
                          <span className="block text-xs">{t(`${K}.byLine`, { name: country.updatedBy.name })}</span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <button
                          type="button"
                          className={country.isOpen ? btnClose : btnOpen}
                          onClick={() => setPending({ country, nextOpen: !country.isOpen })}
                        >
                          {t(country.isOpen ? `${K}.closeAction` : `${K}.openAction`)}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {visible.length === 0 ? (
              <p className={`px-4 py-8 text-center text-sm ${muted}`}>{t(`${K}.noResults`)}</p>
            ) : null}
          </section>

          <section className={`${panel} p-4`}>
            <h2 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.auditTitle`)}</h2>
            {audit.length === 0 ? (
              <p className={`mt-2 text-sm ${muted}`}>{t(`${K}.auditEmpty`)}</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {audit.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${entry.action === 'open'
                      ? 'bg-green-500/10 text-green-800 dark:text-green-300'
                      : 'bg-red-500/10 text-red-800 dark:text-red-300'}`}
                    >
                      {t(entry.action === 'open' ? `${K}.auditOpen` : `${K}.auditClose`)}
                    </span>
                    <span className="font-semibold text-gray-900 dark:text-white">
                      {entry.name} ({entry.code})
                    </span>
                    <span className={muted}>{entry.reason}</span>
                    <span className={`text-xs ${muted}`}>
                      {formatDate(entry.createdAt)}
                      {entry.actor?.name ? ` · ${t(`${K}.byLine`, { name: entry.actor.name })}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        open={Boolean(pending)}
        title={pending ? t(pending.nextOpen ? `${K}.confirmOpenTitle` : `${K}.confirmCloseTitle`) : ''}
        message={pending
          ? t(pending.nextOpen ? `${K}.confirmOpenBody` : `${K}.confirmCloseBody`, {
              name: pending.country.name,
              code: pending.country.code,
            })
          : ''}
        confirmLabel={pending ? t(pending.nextOpen ? `${K}.openAction` : `${K}.closeAction`) : undefined}
        danger={Boolean(pending && !pending.nextOpen)}
        requireReason
        reasonLabel={t(`${K}.reasonLabel`)}
        reasonPlaceholder={t(`${K}.reasonPlaceholder`)}
        onConfirm={confirmChange}
        onClose={() => setPending(null)}
      />
    </div>
  );
}

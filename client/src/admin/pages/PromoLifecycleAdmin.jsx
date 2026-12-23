import { useTranslation } from 'react-i18next';
import i18next from 'i18next';
import { Loader2, Percent } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { moneyMinor } from '../../lib/moneyExact';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

// D-2583: operator view of the shared promo ledger. Net funding is
// shown per currency (never summed across currencies), dispute holds
// are separate from final reversals, and the append-only adjustment
// trail explains every partial refund, dispute, and manual-proof
// reserve. Read-only: money state changes only through checkout,
// refund, dispute, and proof-confirmation paths.
const K = 'adminPromo';
const panel = 'rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-800 dark:bg-[#111318]';
const muted = 'text-fg-gray dark:text-gray-400';
const head = 'px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-fg-gray-muted dark:text-gray-400';
const cell = 'px-3 py-2 text-sm text-gray-800 dark:text-gray-200';

function money(cents, currency) {
  const value = Number(cents);
  return moneyMinor(Number.isSafeInteger(value) ? value : 0,
    String(currency || 'USD').toUpperCase(), i18next.language || 'en');
}

export default function PromoLifecycleAdmin() {
  const { t } = useTranslation();
  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const [statsRes, adjustmentsRes] = await Promise.all([
      adminApi.get('/admin/discount-codes/stats', { signal }),
      adminApi.get('/admin/discount-codes/adjustments?limit=50', { signal }),
    ]);
    return {
      stats: statsRes.data?.data || {},
      adjustments: adjustmentsRes.data?.data || [],
    };
  }, []);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center" role="status" aria-label={t(`${K}.loading`)}>
        <Loader2 className="h-8 w-8 animate-spin text-fg-orange" />
      </div>
    );
  }
  if (error || !data) {
    return <AdminErrorState message={t(`${K}.error`)} onRetry={reload} />;
  }

  const { stats, adjustments } = data;
  const counts = [
    [t(`${K}.partiallyReversed`), stats.partially_reversed_redemptions || 0],
    [t(`${K}.reserved`), stats.reserved_redemptions || 0],
    [t(`${K}.manualProofReserved`), stats.manual_proof_reserved_redemptions || 0],
  ];
  const byCurrency = stats.by_currency || [];

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="promo-lifecycle-admin-page">
      <header>
        <h1 className="flex items-center gap-2 text-xl font-bold text-gray-900 dark:text-white">
          <Percent size={20} aria-hidden /> {t(`${K}.title`)}
        </h1>
        <p className={`mt-1 max-w-2xl text-sm ${muted}`}>{t(`${K}.subtitle`)}</p>
      </header>

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {counts.map(([label, value]) => (
          <div key={label} className={panel}>
            <p className={`text-xs ${muted}`}>{label}</p>
            <p className="mt-1 text-2xl font-bold text-gray-900 dark:text-white">{value}</p>
          </div>
        ))}
      </section>

      <section className={`${panel} overflow-x-auto`}>
        <table className="w-full min-w-[720px] border-collapse">
          <thead>
            <tr>
              <th className={head}>{t(`${K}.currency`)}</th>
              <th className={head}>{t(`${K}.netRedeemed`)}</th>
              <th className={head}>{t(`${K}.grossRedeemed`)}</th>
              <th className={head}>{t(`${K}.reversed`)}</th>
              <th className={head}>{t(`${K}.disputeHeld`)}</th>
              <th className={head}>{t(`${K}.platformFunded`)}</th>
              <th className={head}>{t(`${K}.restaurantFunded`)}</th>
            </tr>
          </thead>
          <tbody>
            {byCurrency.length === 0 ? (
              <tr><td className={cell} colSpan={7}>{t(`${K}.empty`)}</td></tr>
            ) : byCurrency.map((row) => (
              <tr key={row.currency_code} className="border-t border-gray-100 dark:border-gray-800">
                <td className={cell}>{row.currency_code}</td>
                <td className={cell}>{money(row.net_redeemed_cents, row.currency_code)}</td>
                <td className={cell}>{money(row.gross_redeemed_cents, row.currency_code)}</td>
                <td className={cell}>{money(row.reversed_cents, row.currency_code)}</td>
                <td className={cell}>{money(row.dispute_held_cents, row.currency_code)}</td>
                <td className={cell}>{money(row.platform_funded_cents, row.currency_code)}</td>
                <td className={cell}>{money(row.restaurant_funded_cents, row.currency_code)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className={`${panel} overflow-x-auto`}>
        <h2 className="mb-3 font-semibold text-gray-900 dark:text-white">{t(`${K}.adjustments`)}</h2>
        {adjustments.length === 0 ? (
          <p className={muted}>{t(`${K}.empty`)}</p>
        ) : (
          <table className="w-full min-w-[860px] border-collapse">
            <thead>
              <tr>
                <th className={head}>{t(`${K}.when`)}</th>
                <th className={head}>{t(`${K}.code`)}</th>
                <th className={head}>{t(`${K}.surface`)}</th>
                <th className={head}>{t(`${K}.kind`)}</th>
                <th className={head}>{t(`${K}.amount`)}</th>
                <th className={head}>{t(`${K}.net`)}</th>
                <th className={head}>{t(`${K}.reason`)}</th>
                <th className={head}>{t(`${K}.source`)}</th>
              </tr>
            </thead>
            <tbody>
              {adjustments.map((row) => (
                <tr key={row.id} className="border-t border-gray-100 dark:border-gray-800">
                  <td className={cell}>{new Date(row.created_at).toLocaleString(i18next.language || 'en')}</td>
                  <td className={cell}>{row.code}</td>
                  <td className={cell}>{t(`${K}.surfaces.${row.surface}`, row.surface)}</td>
                  <td className={cell}>{t(`${K}.kinds.${row.kind}`, row.kind)}</td>
                  <td className={cell}>{money(row.amount_cents, row.currency_code)}</td>
                  <td className={cell}>
                    {money(Number(row.discount_cents || 0) - Number(row.reversed_cents || 0), row.currency_code)}
                  </td>
                  <td className={cell}>{row.reason || ''}</td>
                  <td className={cell}>{row.source_reference || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { lenderAccessFromProjection } from '../../utils/lender';
import { getLenderDashboard, getLenderTaxStatement } from '../../api/lender';
import { formatUsdCents, LenderNotice, lenderButtonClassName } from './LenderShared';
import LenderSetupPanel from '../../components/lender/LenderSetupPanel';

export default function LenderDashboardPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const projection = useAccessProjection(user);
  const access = lenderAccessFromProjection(projection);
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [taxPreview, setTaxPreview] = useState(null);
  const [taxBusy, setTaxBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getLenderDashboard();
      setDashboard(data);
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (access.lenderEnabled && access.canParticipate) load();
    else setLoading(false);
  }, [access, load]);

  return (
    <PageShell>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <h1 className="text-2xl font-bold text-white">{t('lender.dashboard.title')}</h1>
        <p className="mt-2 text-sm text-gray-400">{t('lender.dashboard.intro')}</p>

        {!access.lenderEnabled ? <div className="mt-6"><LenderNotice tone="warn">{t('lender.common.notAvailable')}</LenderNotice></div> : null}
        {access.lenderEnabled && !access.canParticipate ? (
          <div className="mt-6"><LenderNotice tone="warn">{t('lender.common.inviteRequired')}</LenderNotice></div>
        ) : null}

        {error ? <p className="mt-4 text-sm text-red-300" role="alert">{error}</p> : null}
        {loading ? <p className="mt-4 text-sm text-gray-400">{t('lender.common.loading')}</p> : null}

        {dashboard ? (
          <div className="mt-6 grid gap-6">
            <section className="rounded-2xl border border-gray-700 bg-gray-900 p-5">
              <h2 className="text-base font-semibold text-white">{t('lender.dashboard.balanceTitle')}</h2>
              <p className="mt-2 text-2xl font-bold text-orange-400">{formatUsdCents(dashboard.activeBalanceCents)}</p>
              <Link className={`${lenderButtonClassName} mt-4 inline-block`} to="/lender/raises">{t('lender.dashboard.viewRaises')}</Link>
            </section>

            <section className="rounded-2xl border border-gray-700 bg-gray-900 p-5">
              <h2 className="text-base font-semibold text-white">{t('lender.dashboard.positionsTitle')}</h2>
              <ul className="mt-3 space-y-3">
                {(dashboard.positions || []).map((p) => (
                  <li key={p.commitment_id} className="rounded-lg border border-gray-800 p-3 text-sm text-gray-300">
                    <div className="font-medium text-white">{p.raise_title}</div>
                    <div>{formatUsdCents(p.amount_cents)} · {t(`lender.dashboard.status.${p.status}`, { defaultValue: p.status })}</div>
                    <Link className="mt-2 inline-block text-orange-300" to={`/lender/raises/${p.raise_id}`}>{t('lender.dashboard.openRaise')}</Link>
                  </li>
                ))}
              </ul>
            </section>

            {dashboard.nextPayout ? (
              <section className="rounded-2xl border border-gray-700 bg-gray-900 p-5">
                <h2 className="text-base font-semibold text-white">{t('lender.dashboard.nextPayoutTitle')}</h2>
                <p className="mt-2 text-sm text-gray-300">
                  {dashboard.nextPayout.due_date} · {formatUsdCents(dashboard.nextPayout.amount_cents)} · {t(`lender.calculator.kind.${dashboard.nextPayout.kind}`)}
                </p>
              </section>
            ) : null}

            <LenderSetupPanel positions={dashboard.positions || []} onRefresh={load} />

            <section className="rounded-2xl border border-gray-700 bg-gray-900 p-5">
              <h2 className="text-base font-semibold text-white">{t('lender.dashboard.withdrawalsTitle')}</h2>
              <ul className="mt-3 space-y-2 text-sm text-gray-300">
                {(dashboard.withdrawals || []).map((w) => (
                  <li key={w.id}>
                    {formatUsdCents(w.amount_cents)} · {w.status} · {t('lender.dashboard.earliestRelease', { date: new Date(w.earliest_release_at).toLocaleDateString() })}
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-2xl border border-gray-700 bg-gray-900 p-5">
              <h2 className="text-base font-semibold text-white">{t('lender.dashboard.taxTitle')}</h2>
              <button
                type="button"
                className={`${lenderButtonClassName} mt-3`}
                disabled={taxBusy}
                onClick={async () => {
                  setTaxBusy(true);
                  try {
                    const year = new Date().getFullYear() - 1;
                    const { statement } = await getLenderTaxStatement(year);
                    setTaxPreview(statement);
                  } catch (e) {
                    setError(e?.response?.data?.error || e.message);
                  } finally {
                    setTaxBusy(false);
                  }
                }}
              >
                {taxBusy ? t('lender.dashboard.loadingTax') : t('lender.dashboard.loadTax', { year: new Date().getFullYear() - 1 })}
              </button>
              {taxPreview ? (
                <p className="mt-3 text-sm text-gray-300">
                  {taxPreview.tax_year}: {formatUsdCents(taxPreview.total_interest_cents)} {t('lender.dashboard.interestLabel')},{' '}
                  {formatUsdCents(taxPreview.total_principal_returned_cents)} {t('lender.dashboard.principalLabel')}
                </p>
              ) : null}
              <ul className="mt-3 space-y-2 text-sm text-gray-300">
                {(dashboard.taxStatements || []).map((s) => (
                  <li key={s.id}>{s.tax_year}: {formatUsdCents(s.total_interest_cents)} {t('lender.dashboard.interestLabel')}</li>
                ))}
              </ul>
            </section>
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
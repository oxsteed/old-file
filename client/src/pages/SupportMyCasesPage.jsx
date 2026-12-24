import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { SUPPORT_DESTINATIONS, supportCasePath } from '../shared/supportDestinations';
import { caseStatusKey } from '../components/support/SupportCaseThread';

// My Cases (One Case, Phase 2): the signed-in user's cases from
// GET /api/support/my-cases. Loading, empty, and error are three
// different honest states; an error never renders as an empty list,
// and retry reloads in place.
export default function SupportMyCasesPage() {
  const { t, i18n } = useTranslation();
  const [cases, setCases] = useState(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const { data } = await api.get('/support/my-cases');
      setCases(Array.isArray(data?.cases) ? data.cases : []);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const formatDate = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(i18n.language || undefined);
  };

  return (
    <div className="min-h-screen bg-surf-slate-950 text-fg-white">
      <PageMeta title={t('support.hub.myCases')} noIndex />
      <Navbar />
      <main className="mx-auto w-full max-w-3xl px-4 py-10">
        <h1 className="text-3xl font-bold">{t('support.hub.myCases')}</h1>

        {cases === null && !error && (
          <p className="mt-6 text-sm text-fg-slate" role="status" aria-busy="true">{t('support.hub.casesLoading')}</p>
        )}

        {error && (
          <div className="mt-6 rounded-2xl border border-line-red-800/85 bg-red-500/14 p-4" role="alert">
            <p className="text-sm text-fg-red-strong">{t('support.hub.casesError')}</p>
            <button
              type="button"
              onClick={load}
              className="mt-3 min-h-[44px] rounded-xl bg-solid-orange px-5 py-2.5 font-semibold text-on-solid hover:bg-solid-orange-hover"
              data-track-private
            >
              {t('support.hub.retry')}
            </button>
          </div>
        )}

        {cases !== null && cases.length === 0 && !error && (
          <div className="mt-6 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4">
            <p className="text-sm text-fg-slate">{t('support.hub.casesEmpty')}</p>
            <Link
              to={SUPPORT_DESTINATIONS.hub}
              className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-solid-orange px-5 py-2.5 font-semibold text-on-solid hover:bg-solid-orange-hover"
              data-track-private
            >
              {t('support.hub.newCase')}
            </Link>
          </div>
        )}

        {cases !== null && cases.length > 0 && (
          <ul className="mt-6 space-y-3">
            {cases.map((supportCase) => (
              <li key={supportCase.id}>
                <Link
                  to={supportCasePath(supportCase.id)}
                  className="block min-h-[44px] rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4 transition hover:border-line-orange-400"
                  data-track-private
                >
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-fg-white">
                      {supportCase.subject || t('support.hub.caseNumber', { number: supportCase.case_number })}
                    </span>
                    <span className="rounded-full border border-line-slate-700 px-2.5 py-1 text-xs font-semibold text-fg-slate">
                      {t(`support.hub.${caseStatusKey(supportCase)}`)}
                    </span>
                  </span>
                  <span className="mt-1 block text-xs text-fg-slate">
                    {t('support.hub.caseNumber', { number: supportCase.case_number })}
                    {supportCase.updated_at ? ` · ${formatDate(supportCase.updated_at)}` : ''}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}

        <nav className="mt-8 flex flex-wrap gap-4 text-sm text-fg-orange">
          <Link to={SUPPORT_DESTINATIONS.hub} className="inline-flex min-h-[44px] items-center" data-track-private>{t('support.hub.newCase')}</Link>
        </nav>
      </main>
      <Footer />
    </div>
  );
}

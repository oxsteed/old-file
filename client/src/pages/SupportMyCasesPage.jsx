import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import { useSupportRead,requireCaseList } from '../components/support/useSupportRead';
import '../styles/AccountExperience.css';
import '../styles/SupportCaseExperience.css';
import { SUPPORT_DESTINATIONS, supportCasePath } from '../shared/supportDestinations';
import { caseStatusKey } from '../components/support/SupportCaseThread';

// My Cases (One Case, Phase 2): the signed-in user's cases from
// GET /api/support/my-cases. Loading, empty, and error are three
// different honest states; an error never renders as an empty list,
// and retry reloads in place.
export default function SupportMyCasesPage() {
  const { t, i18n } = useTranslation();
  const {user}=useAuth();
  const scope=JSON.stringify([user?.id??null,currentAuthEpoch()]);
  const read=useCallback(async()=>requireCaseList((await api.get('/support/my-cases')).data),[]);
  const {status,data:cases,load}=useSupportRead(scope,read,Boolean(user?.id));
  const error=status==='error'||status==='not_found';

  const formatDate = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(i18n.language || undefined);
  };

  return (
    <div className="min-h-screen bg-surf-slate-950 text-fg-white">
      <PageMeta title={t('support.hub.myCases')} noIndex />
      <Navbar />
      <main className="ox-account-container ox-support-body ox-support-detail">
        <h1 className="ox-account-heading">{t('support.hub.myCases')}</h1>

        {status === 'loading' && (
          <p className="mt-6 text-sm text-fg-slate" role="status" aria-busy="true">{t('support.hub.casesLoading')}</p>
        )}

        {error && (
          <div className="mt-6 rounded-2xl border border-line-red-800/85 bg-red-500/14 p-4" role="alert">
            <p className="text-sm text-fg-red-strong">{t('support.hub.casesError')}</p>
            <button
              type="button"
              onClick={load}
              className="mt-3 min-h-[44px] ox-account-action ox-account-action--primary"
              data-track-private
            >
              {t('support.hub.retry')}
            </button>
          </div>
        )}

        {status==='ready' && cases.length === 0 && !error && (
          <div className="mt-6 ox-account-panel">
            <p className="text-sm text-fg-slate">{t('support.hub.casesEmpty')}</p>
            <Link
              to={SUPPORT_DESTINATIONS.hub}
              className="mt-3 inline-flex min-h-[44px] items-center ox-account-action ox-account-action--primary"
              data-track-private
            >
              {t('support.hub.newCase')}
            </Link>
          </div>
        )}

        {status==='ready'&&cases.length>=50&&<p className="ox-account-state" role="status">{t('support.hub.recentLimit')}</p>}
        {status==='ready' && cases.length > 0 && (
          <ul className="mt-6 space-y-3">
            {cases.map((supportCase) => (
              <li key={supportCase.id}>
                <Link
                  to={supportCasePath(supportCase.id)}
                  className="block min-h-[44px] ox-account-panel transition hover:border-line-orange-400"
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

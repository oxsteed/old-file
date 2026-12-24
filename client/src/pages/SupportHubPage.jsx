import { useEffect, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import SessionRecoveryPanel from '../components/SessionRecoveryPanel';
import SupportTicketForm, { SUPPORT_EMAIL } from '../components/support/SupportTicketForm';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import { chatStorageScope } from '../lib/supportChatStorage';
import { SUPPORT_DESTINATIONS, supportCasePath } from '../shared/supportDestinations';
import { caseStatusKey } from '../components/support/SupportCaseThread';
import { readSupportEscalationHandoff } from '../components/helperProfile/chat/supportEscalationHandoff';

// The one door (One Case, Phase 2): search first, one intake, and
// My Cases on the same page family. There are no other doors: chat,
// escalation, and report all redirect here with their area preset,
// and one send opens a Case. The form never renders until guest vs
// signed-in is known, so a case is never filed under the wrong
// person.
export default function SupportHubPage() {
  const { t } = useTranslation();
  const { user, loading: authLoading, verificationUnavailable } = useAuth();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  // Contextual doors land here with a handoff: a drafted first
  // message plus the record the case is about (job, booking, access
  // request). The handoff reader is the same one the ticket-era
  // escalation page used, so no door loses its context at the door.
  const handoff = readSupportEscalationHandoff({ search: location.search, state: location.state });
  const initialMessage = typeof location.state?.supportDraft === 'string'
    ? location.state.supportDraft
    : handoff.prefillMessage || '';
  const [query, setQuery] = useState('');
  const [recentCases, setRecentCases] = useState(null);
  // Popular shortcuts preset the form's area through the controlled
  // picker and take the user straight to the form.
  const [presetArea, setPresetArea] = useState(() => searchParams.get('area') || 'money_credit');
  const choosePopular = (areaId) => {
    setPresetArea(areaId);
    setQuery('');
    document.getElementById('support-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const popularTopics = [
    { area: 'money_credit', labelKey: 'support.hub.popularRefund' },
    { area: 'jobs', labelKey: 'support.hub.popularReschedule' },
    { area: 'food_restaurant', labelKey: 'support.hub.popularOrder' },
    { area: 'account_verify', labelKey: 'support.hub.popularVerification' },
  ];
  const faqQuestions = [
    'support.hub.faqRefunds',
    'support.hub.faqNoShow',
    'support.hub.faqVerify',
    'support.hub.faqFoodOrder',
    'support.hub.faqPayment',
  ];

  useEffect(() => {
    if (!user) { setRecentCases(null); return; }
    let live = true;
    api.get('/support/my-cases')
      .then((res) => { if (live) setRecentCases((res.data.cases || []).slice(0, 3)); })
      .catch(() => { if (live) setRecentCases(null); });
    return () => { live = false; };
  }, [user]);

  return (
    <div className="min-h-screen bg-surf-slate-950 text-fg-white">
      <PageMeta title={t('support.hub.title')} />
      <Navbar />
      <main className="mx-auto w-full max-w-6xl px-4 py-10">
        <h1 className="text-3xl font-bold">{t('support.hub.title')}</h1>
        <p className="mt-2 text-fg-slate">{t('support.hub.subtitle')}</p>

        <label htmlFor="support-search" className="mt-6 block text-sm text-fg-white">
          {t('support.hub.searchLabel')}
          <input
            id="support-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('support.hub.searchPlaceholder')}
            className="mt-1 w-full min-h-[44px] rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-400"
          />
        </label>

        <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-fg-slate">
          <span className="font-semibold text-fg-white">{t('support.hub.popularLabel')}</span>
          {popularTopics.map((topic, index) => (
            <span key={topic.area} className="inline-flex items-center gap-2">
              {index > 0 && <span aria-hidden="true">•</span>}
              <button
                type="button"
                onClick={() => choosePopular(topic.area)}
                className="inline-flex min-h-[44px] items-center text-fg-orange underline-offset-2 hover:underline"
                data-track-private
              >
                {t(topic.labelKey)}
              </button>
            </span>
          ))}
        </p>

        <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div id="support-form">
          {authLoading ? (
            <p className="text-sm text-fg-slate" role="status" aria-busy="true">{t('support.hub.loading')}</p>
          ) : !user && verificationUnavailable ? (
            <>
              <SessionRecoveryPanel />
              <p className="mt-4 text-sm text-fg-slate">
                {t('support.hub.emailFallback')}{' '}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="text-fg-orange underline underline-offset-2" data-track-private>
                  <bdi dir="ltr">{SUPPORT_EMAIL}</bdi>
                </a>
              </p>
            </>
          ) : (
            <SupportTicketForm
              key={chatStorageScope(user)}
              user={user}
              initialArea={searchParams.get('area') || ''}
              initialMessage={initialMessage}
              areaQuery={query}
              selectedArea={presetArea}
              onSelectedAreaChange={setPresetArea}
              linkJobId={handoff.jobId}
              accessRequestId={handoff.accessRequestId}
              bookingId={handoff.bookingId}
              toolBookingId={handoff.toolBookingId}
              idPrefix="support-hub"
            />
          )}
        </div>

        <aside className="space-y-6">
          <section className="rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-5" aria-label={t('support.hub.myCases')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">{t('support.hub.myCases')}</h2>
              {user && (
                <Link to={SUPPORT_DESTINATIONS.myCases} className="inline-flex min-h-[44px] items-center text-sm text-fg-orange" data-track-private>
                  {t('support.hub.viewAllCases')}
                </Link>
              )}
            </div>
            {user && recentCases && recentCases.length > 0 ? (
              <ul className="mt-3 space-y-3">
                {recentCases.map((supportCase) => (
                  <li key={supportCase.id}>
                    <Link
                      to={supportCasePath(supportCase.id)}
                      className="block min-h-[44px] rounded-2xl border border-line-slate-700 bg-surf-slate-950 p-4 transition hover:border-line-orange-400"
                      data-track-private
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-fg-white">{supportCase.subject}</span>
                        <span className="rounded-full border border-line-slate-700 px-2.5 py-1 text-xs font-semibold text-fg-slate">
                          {t(`support.hub.${caseStatusKey(supportCase)}`)}
                        </span>
                      </span>
                      <span className="mt-1 block text-xs text-fg-slate">
                        {t('support.hub.caseNumber', { number: supportCase.case_number })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-fg-slate">
                {user ? t('support.hub.casesEmpty') : t('support.hub.myCasesGuestNote')}
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-5" aria-label={t('support.hub.faqHeading')}>
            <h2 className="text-lg font-bold">{t('support.hub.faqHeading')}</h2>
            <ul className="mt-2">
              {faqQuestions.map((key) => (
                <li key={key}>
                  <Link to="/faqs" className="flex min-h-[44px] items-center text-sm text-fg-orange underline-offset-2 hover:underline" data-track-private>
                    {t(key)}
                  </Link>
                </li>
              ))}
            </ul>
            <Link to="/faqs" className="mt-1 inline-flex min-h-[44px] items-center text-sm font-semibold text-fg-orange" data-track-private>
              {t('support.hub.viewAllFaqs')} →
            </Link>
          </section>

          <section className="rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-5" aria-label={t('support.hub.otherWaysHeading')}>
            <h2 className="text-lg font-bold">{t('support.hub.otherWaysHeading')}</h2>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="mt-2 inline-flex min-h-[44px] items-center text-sm text-fg-orange underline underline-offset-2" data-track-private>
              <bdi dir="ltr">{SUPPORT_EMAIL}</bdi>
            </a>
            <p className="mt-1 text-sm text-fg-slate">{t('support.hub.otherWaysNote')}</p>
          </section>
        </aside>
        </div>
      </main>
      <Footer />
    </div>
  );
}

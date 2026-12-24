import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import SupportCaseThread from '../components/support/SupportCaseThread';

// Guest case page (One Case, Phase 2): the emailed link lands here
// with a token that opens exactly this one case. Same thread surface
// as the signed-in page; no account, no verification code, and a bad
// or expired link gets one honest message with the email door.
export default function SupportGuestCasePage() {
  const { t } = useTranslation();
  const { caseId } = useParams();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('t') || '';
  const [caseData, setCaseData] = useState(null);
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!token) { setNotFound(true); return; }
    setError(false);
    try {
      const { data } = await api.get(`/support/guest/cases/${caseId}`, { params: { t: token } });
      setCaseData(data.case);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
    } catch (err) {
      if (err?.response?.status === 404) setNotFound(true);
      else setError(true);
    }
  }, [caseId, token]);

  useEffect(() => { load(); }, [load]);

  const adapter = useMemo(() => ({
    reply: async (content, clientMessageId) => {
      const { data } = await api.post(`/support/guest/cases/${caseId}/reply`, { content, clientMessageId, token });
      setMessages((prev) => [...prev, data.message]);
      await load();
    },
    reopen: async () => {
      const { data } = await api.post(`/support/guest/cases/${caseId}/reopen`, { token });
      setCaseData(data.case);
      return data.case;
    },
    resolve: async () => {
      const { data } = await api.post(`/support/guest/cases/${caseId}/resolve`, { token });
      setCaseData(data.case);
      return data.case;
    },
  }), [caseId, token, load]);

  return (
    <div className="min-h-screen bg-surf-slate-950 text-fg-white">
      <PageMeta title={t('support.hub.myCases')} noIndex />
      <Navbar />
      <main className="mx-auto w-full max-w-3xl px-4 py-10">
        {caseData === null && !error && !notFound && (
          <p className="mt-6 text-sm text-fg-slate" role="status" aria-busy="true">{t('support.hub.casesLoading')}</p>
        )}

        {notFound && (
          <div className="mt-6 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4">
            <p className="text-sm text-fg-slate">{t('support.hub.guestLinkInvalid')}</p>
            <Link
              to="/support"
              className="mt-3 inline-flex min-h-[44px] items-center rounded-xl bg-solid-orange px-5 py-2.5 font-semibold text-on-solid hover:bg-solid-orange-hover"
              data-track-private
            >
              {t('support.hub.newCase')}
            </Link>
          </div>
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

        {caseData && (
          <SupportCaseThread
            caseData={caseData}
            messages={messages}
            adapter={adapter}
            onCaseChange={setCaseData}
          />
        )}
      </main>
      <Footer />
    </div>
  );
}

import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import SessionRecoveryPanel from '../components/SessionRecoveryPanel';
import SupportTicketForm, { SUPPORT_EMAIL } from '../components/support/SupportTicketForm';
import { useAuth } from '../hooks/useAuth';
import { useCapabilities } from '../hooks/useCapabilities';
import { chatStorageScope } from '../lib/supportChatStorage';

// Support hub (D-2749/D-2750, D-2940..D-2945): choose an area, see
// honest staffing and queue truth, then send. The ticket form is
// the shared SupportTicketForm, the same completable path
// /support/chat renders when chat is unavailable; the hub's private
// form copy and its duplicate escalation links are deleted. The
// chat link only shows when chat can actually complete, and the
// form never renders until guest vs signed-in is known, so a ticket
// is never filed under the wrong person.
export default function SupportHubPage() {
  const { t } = useTranslation();
  const { user, loading: authLoading, verificationUnavailable } = useAuth();
  const { isAvailable, loading: capabilitiesLoading } = useCapabilities();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const chatAvailable = !capabilitiesLoading && isAvailable('aiSupport');
  const initialMessage = typeof location.state?.supportDraft === 'string' ? location.state.supportDraft : '';

  return (
    <div className="min-h-screen bg-surf-slate-950 text-fg-white">
      <PageMeta title={t('support.hub.title')} />
      <Navbar />
      <main className="mx-auto w-full max-w-3xl px-4 py-10">
        <h1 className="text-3xl font-bold">{t('support.hub.title')}</h1>
        <p className="mt-2 text-fg-slate">{t('support.hub.subtitle')}</p>

        <div className="mt-6">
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
              idPrefix="support-hub"
            />
          )}
        </div>

        <nav className="mt-8 flex flex-wrap gap-4 text-sm text-fg-orange">
          {chatAvailable && <Link to="/support/chat" className="inline-flex min-h-[44px] items-center" data-track-private>{t('support.hub.chat')}</Link>}
          <Link to="/support/escalation" className="inline-flex min-h-[44px] items-center" data-track-private>
            {user ? t('support.hub.myTickets') : t('support.hub.escalation')}
          </Link>
        </nav>
      </main>
      <Footer />
    </div>
  );
}

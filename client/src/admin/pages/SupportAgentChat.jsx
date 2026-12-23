import { useTranslation } from 'react-i18next';
import SupportConversationWorkspace from '../../components/support/SupportConversationWorkspace';
import { SupportPageShell } from '../components/support/SupportPageChrome';
import useAdminSupportAvailability from '../hooks/useAdminSupportAvailability';

export default function SupportAgentChat() {
  const { t } = useTranslation();
  const { availability, liveReady, busy, toggleAvailability } = useAdminSupportAvailability();
  return (
    <SupportPageShell>
      <div className="mb-4 flex justify-end">
        <button
          type="button"
          onClick={toggleAvailability}
          disabled={busy || availability === null}
          className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition disabled:opacity-85 ${liveReady ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald-strong' : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300'}`}
        >
          <span className={`h-2.5 w-2.5 rounded-full ${liveReady ? 'bg-emerald-400' : availability ? 'bg-amber-400' : 'bg-surf-gray-600'}`} />
          {liveReady ? t('adminSupportAgentChat.liveReady') : availability ? t('adminSupportAgentChat.connecting') : t('adminSupportAgentChat.goOnline')}
        </button>
      </div>
      <SupportConversationWorkspace />
    </SupportPageShell>
  );
}

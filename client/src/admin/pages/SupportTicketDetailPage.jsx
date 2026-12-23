import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { TicketDetail } from './SupportTickets';

// C10 (D-1025, P2-10): the standalone ticket detail route. The same
// TicketDetail the inbox renders in-page, so a shared deep link opens the
// full conversation instead of failing silently to the dashboard.
export default function SupportTicketDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const isSuper = user?.role === 'super_admin';

  return (
    <div className="flex h-full flex-col gap-4 p-8">
      <Link
        to="/admin/support"
        className="inline-flex w-fit items-center gap-2 text-sm font-medium text-fg-gray-muted hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
      >
        ← {t('adminSupportTickets.detail.backToInbox')}
      </Link>
      <TicketDetail
        ticketId={id}
        currentUserId={user?.id}
        isSuper={isSuper}
        onUpdated={() => {}}
      />
    </div>
  );
}

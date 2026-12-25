import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Briefcase, HelpCircle, CreditCard, Home, MessageCircle, Settings, Users, Wallet } from 'lucide-react';

const shortcuts = [
  ['/dashboard', Home, 'dashboard'],
  ['/my-jobs', Briefcase, 'jobs'],
  ['/wallet', Wallet, 'wallet'],
  ['/statements', CreditCard, 'statements'],
  ['/helpers', Users, 'helpers'],
  ['/settings', Settings, 'settings'],
];

export default function InboxNavigation({ basePath, unreadCount }) {
  const { t } = useTranslation();
  return (
    <nav className="inbox-nav" aria-label={t('messages.title')}>
      <Link to={basePath} aria-current="page" data-track-private>
        <MessageCircle size={19} aria-hidden />
        {unreadCount > 0 && <b>{unreadCount > 99 ? '99+' : unreadCount}</b>}
        {t('messages.title')}
      </Link>
      {shortcuts.map(([path, Icon, key]) => (
        <Link key={path} to={path} data-track-private>
          <Icon size={19} aria-hidden />{t(`msgShell.inbox.${key}`)}
        </Link>
      ))}
      <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('oxs:msg-open-help'))} data-track-private>
        <HelpCircle size={19} aria-hidden />{t('msgShell.inbox.help')}
      </button>
    </nav>
  );
}

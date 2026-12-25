import { useTranslation } from 'react-i18next';
import { Archive, Briefcase, ChevronLeft, ChevronRight, CircleUserRound, Filter, Inbox, MessageCircle, Settings, X } from 'lucide-react';
import { conversationSide, isGuestConversation } from '../../utils/inboxRole';
import { countNeedsReply, countVisibleUnread, matchesListFilter, scopeCounts } from './messengerShellState';

function Count({ value }) {
  return <span className="msg-filter-rail-count">{value > 99 ? '99+' : value}</span>;
}

export default function InboxNavigation({ conversations = [], archivedConversations = [], archivedCount = null, managedBusinesses = [], userId = null, newInbound = null, filter = 'all', sideFilter = 'all', businessFilter = 'all', showArchived = false, expanded = false, mobileOpen = false, onToggleExpanded, onClose, onSelectView, onSelectScope, onSelectBusiness, onOpenSettings }) {
  const { t } = useTranslation();
  const unread = countVisibleUnread(conversations, newInbound);
  const needsReply = countNeedsReply(conversations, userId, newInbound);
  const count = (predicate) => conversations.filter(predicate).length;
  const archiveCount = Number.isFinite(Number(archivedCount)) ? Number(archivedCount) : archivedConversations.length;
  const sideCounts = scopeCounts(conversations, (row) => conversationSide(userId, row));
  const views = [
    { id: 'all', label: t('messages.allFilter'), icon: Inbox, count: conversations.length },
    { id: 'active-jobs', label: t('msgShell.inbox.active'), icon: Briefcase, count: count((row) => matchesListFilter(row, 'active-jobs', { userId, newInbound })) },
    { id: 'unread', label: t('messages.unreadFilter'), icon: MessageCircle, count: unread },
    { id: 'needs-reply', label: t('msgList.filterNeedsReply'), icon: MessageCircle, count: needsReply },
    { id: 'archived', label: t('messages.viewArchived'), icon: Archive, count: archiveCount },
  ];
  const scopes = [
    { id: 'all', label: t('msgShell.allWork'), count: conversations.length },
    { id: 'customer', label: t('messages.sideCustomer'), count: sideCounts.customer },
    { id: 'helper', label: t('messages.sideHelper'), count: sideCounts.helper },
  ];
  const moreFilters = [
    { id: 'all', label: t('messages.allFilter'), count: conversations.length },
    { id: 'needs-reply', label: t('msgList.filterNeedsReply'), count: needsReply },
    { id: 'guests', label: t('msgList.filterGuestLeads'), count: count(isGuestConversation) },
    { id: 'bookings', label: t('msgShell.jobsFilter'), count: count((row) => matchesListFilter(row, 'bookings', { userId, newInbound })) },
    { id: 'unread', label: t('messages.unreadFilter'), count: unread },
    { id: 'pinned', label: t('msgList.pin'), count: count((row) => Boolean(row.is_pinned)) },
    { id: 'starred', label: t('msgThread.starred'), count: count((row) => Boolean(row.is_starred)) },
    { id: 'muted', label: t('msgList.muted'), count: count((row) => Boolean(row.is_muted)) },
  ];
  const item = (entry, active, action, keyPrefix) => {
    const Icon = entry.icon || Filter;
    return <button key={`${keyPrefix}-${entry.id}`} type="button" className={active ? 'is-active' : ''} aria-pressed={active} title={entry.label} onClick={() => action(entry.id)} data-track-private><Icon size={16} aria-hidden /><span className="msg-filter-rail-label">{entry.label}</span><Count value={entry.count} /></button>;
  };
  return (
    <>
      {mobileOpen && <button type="button" className="msg-filter-rail-backdrop" aria-label={t('common.close')} onClick={onClose} data-track="ui.8434f092e2.1" />}
      <aside className={`msg-filter-rail${expanded ? ' is-expanded' : ''}${mobileOpen ? ' is-mobile-open' : ''}`} aria-label={t('messages.filterAriaLabel')}>
        <div className="msg-filter-rail-head"><span className="msg-filter-rail-title">{t('messages.title')}</span><button type="button" className="msg-filter-rail-toggle" onClick={onToggleExpanded} aria-label={expanded ? t('msgShell.collapseFilters') : t('msgShell.expandFilters')} title={expanded ? t('msgShell.collapseFilters') : t('msgShell.expandFilters')} data-track="ui.8434f092e2.2">{expanded ? <ChevronLeft size={17} aria-hidden /> : <ChevronRight size={17} aria-hidden />}</button><button type="button" className="msg-filter-rail-close" onClick={onClose} aria-label={t('common.close')} data-track="ui.8434f092e2.3"><X size={17} aria-hidden /></button></div>
        <div className="msg-filter-rail-scroll">
          <section><h2>{t('messages.filterAriaLabel')}</h2>{views.map((entry) => item(entry, showArchived ? entry.id === 'archived' : filter === entry.id, onSelectView, 'view'))}</section>
          <section><h2>{t('msgShell.allWork')}</h2>{scopes.map((entry) => item(entry, sideFilter === entry.id, onSelectScope, 'scope'))}</section>
          {managedBusinesses.length > 0 && <section><h2>{t('messages.allConversations')}</h2>{item({ id: 'all', label: t('messages.allConversations'), count: conversations.length }, businessFilter === 'all', onSelectBusiness, 'business')}{managedBusinesses.map((business) => item({ id: String(business.id), label: business.name, count: count((row) => String(row.business_id) === String(business.id)) }, String(businessFilter) === String(business.id), onSelectBusiness, 'business'))}</section>}
          <section><h2>{t('msgShell.moreFilters')}</h2>{moreFilters.map((entry) => item(entry, !showArchived && filter === entry.id, onSelectView, 'more'))}</section>
          <button type="button" className="msg-filter-rail-archive" aria-pressed={showArchived} onClick={() => onSelectView('archived')} data-track="ui.8434f092e2.4"><Archive size={16} aria-hidden /><span className="msg-filter-rail-label">{t('messages.viewArchived')}</span><Count value={archiveCount} /></button>
        </div>
        <div className="msg-filter-rail-footer"><button type="button" onClick={onOpenSettings} title={t('msgA11y.settingsButton')} data-track="ui.8434f092e2.5"><Settings size={17} aria-hidden /><span className="msg-filter-rail-label">{t('msgA11y.settingsButton')}</span></button><span className="msg-filter-rail-user"><CircleUserRound size={17} aria-hidden /><span className="msg-filter-rail-label">{t('messages.title')}</span></span></div>
      </aside>
    </>
  );
}

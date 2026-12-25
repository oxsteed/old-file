import { useTranslation } from 'react-i18next';
import { Archive, Briefcase, Building2, CalendarCheck, ChevronLeft, ChevronRight, Filter, Inbox, Layers, MessageCircle, Pin, Reply, Settings, Star, User, UserPlus, VolumeX, Wrench, X } from 'lucide-react';
import { conversationSide, isGuestConversation } from '../../utils/inboxRole';
import { countNeedsReply, countVisibleUnread, matchesListFilter, scopeCounts } from './messengerShellState';

function Count({ value }) {
  return <span className={`msg-filter-rail-count${value === 0 ? ' is-zero' : ''}`}>{value > 99 ? '99+' : value}</span>;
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
    { id: 'needs-reply', label: t('msgList.filterNeedsReply'), icon: Reply, count: needsReply },
    { id: 'archived', label: t('messages.viewArchived'), icon: Archive, count: archiveCount },
  ];
  // Every rail entry carries its own icon: the collapsed rail is an
  // icon strip, and entries without one fell back to the same generic
  // Filter funnel, so the strip read as a column of bare numbers
  // (Emile, 2026-12-25).
  const scopes = [
    { id: 'all', label: t('msgShell.allWork'), icon: Layers, count: conversations.length },
    { id: 'customer', label: t('messages.sideCustomer'), icon: User, count: sideCounts.customer },
    { id: 'helper', label: t('messages.sideHelper'), icon: Wrench, count: sideCounts.helper },
  ];
  // Views own All, Unread, and Needs reply; More filters holds only the
  // filters Views do not (live check 2026-12-24: All appeared four times
  // across the rail and Archived had two homes).
  const moreFilters = [
    { id: 'guests', label: t('msgList.filterGuestLeads'), icon: UserPlus, count: count(isGuestConversation) },
    { id: 'bookings', label: t('msgShell.jobsFilter'), icon: CalendarCheck, count: count((row) => matchesListFilter(row, 'bookings', { userId, newInbound })) },
    { id: 'pinned', label: t('msgList.pin'), icon: Pin, count: count((row) => Boolean(row.is_pinned)) },
    { id: 'starred', label: t('msgThread.starred'), icon: Star, count: count((row) => Boolean(row.is_starred)) },
    { id: 'muted', label: t('msgList.muted'), icon: VolumeX, count: count((row) => Boolean(row.is_muted)) },
  ];
  const item = (entry, active, action, keyPrefix) => {
    const Icon = entry.icon || Filter;
    return <button key={`${keyPrefix}-${entry.id}`} type="button" className={active ? 'is-active' : ''} aria-pressed={active} title={entry.label} onClick={() => action(entry.id)} data-track-private><Icon size={16} aria-hidden /><span className="msg-filter-rail-label">{entry.label}</span><Count value={entry.count} /></button>;
  };
  return (
    <>
      {mobileOpen && <button type="button" className="msg-filter-rail-backdrop" aria-label={t('common.close')} onClick={onClose} data-track="ui.8434f092e2.1" />}
      <aside className={`msg-filter-rail${expanded ? ' is-expanded' : ''}${mobileOpen ? ' is-mobile-open' : ''}`} aria-label={t('messages.filterAriaLabel')}>
        <div className="msg-filter-rail-head"><button type="button" className="msg-filter-rail-toggle" onClick={onToggleExpanded} aria-label={expanded ? t('msgShell.collapseFilters') : t('msgShell.expandFilters')} title={expanded ? t('msgShell.collapseFilters') : t('msgShell.expandFilters')} data-track="ui.8434f092e2.2">{expanded ? <ChevronLeft size={17} aria-hidden /> : <ChevronRight size={17} aria-hidden />}</button><button type="button" className="msg-filter-rail-close" onClick={onClose} aria-label={t('common.close')} data-track="ui.8434f092e2.3"><X size={17} aria-hidden /></button></div>
        <div className="msg-filter-rail-scroll">
          <section><h2>{t('messages.filterAriaLabel')}</h2>{views.map((entry) => item(entry, showArchived ? entry.id === 'archived' : filter === entry.id, onSelectView, 'view'))}</section>
          <section><h2>{t('msgShell.allWork')}</h2>{scopes.map((entry) => item(entry, sideFilter === entry.id, onSelectScope, 'scope'))}</section>
          {managedBusinesses.length > 0 && <section><h2>{t('messages.allConversations')}</h2>{item({ id: 'all', label: t('messages.allConversations'), icon: Building2, count: conversations.length }, businessFilter === 'all', onSelectBusiness, 'business')}{managedBusinesses.map((business) => item({ id: String(business.id), label: business.name, icon: Building2, count: count((row) => String(row.business_id) === String(business.id)) }, String(businessFilter) === String(business.id), onSelectBusiness, 'business'))}</section>}
          <section><h2>{t('msgShell.moreFilters')}</h2>{moreFilters.map((entry) => item(entry, !showArchived && filter === entry.id, onSelectView, 'more'))}</section>
        </div>
        <div className="msg-filter-rail-footer"><button type="button" onClick={onOpenSettings} title={t('msgA11y.settingsButton')} data-track="ui.8434f092e2.5"><Settings size={17} aria-hidden /><span className="msg-filter-rail-label">{t('msgA11y.settingsButton')}</span></button></div>
      </aside>
    </>
  );
}

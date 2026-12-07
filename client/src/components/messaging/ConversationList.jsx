import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Archive,
  CheckCheck,
  MessageSquare,
  Pin,
  RotateCcw,
  VolumeX,
} from 'lucide-react';
import { formatInboxTime } from '../../utils/inboxTimeFormat';
import { conversationSide, isGuestConversation } from '../../utils/inboxRole';
import {
  conversationDisplayName,
  conversationPreview,
  groupListConversations,
  isMutedConversation,
  isPinnedConversation,
  resolveBookingStatus,
  rowHasUnread,
  rowUnreadCount,
} from './messengerShellState';
import './MsgList.css';

const SWIPE_OPEN_PX = 60;

/**
 * Shared conversation list for /messages and Business Hub Deals.
 * Slice A (items 1-10): grouped sections (Pinned, Today, Yesterday, This
 * week, Older), booking status chips, real unread counts, per-row pin/mute,
 * hover actions on desktop, swipe actions on mobile, and bulk select.
 *
 * Pass `renderItem` for surface-specific row chrome; the default row is
 * deal-friendly. When renderItem is given the list renders flat, as before.
 */
export default function ConversationList({
  items = [],
  selectedId = null,
  onSelect,
  loading = false,
  empty = null,
  ariaLabel,
  renderItem = null,
  getUnread = null,
  onRestore = null,
  restorePendingId = null,
  restoreLabel = null,
  className = '',
  userId = null,
  dualRole = false,
  newInbound = null,
  showGroups = true,
  onTogglePin = null,
  onToggleMute = null,
  onMarkRead = null,
  onArchive = null,
  selectMode = false,
  onSelectModeChange = null,
  selectedIds = null,
  onToggleSelect = null,
  onBulkMarkRead = null,
  onBulkArchive = null,
  onBulkMute = null,
}) {
  const { t } = useTranslation();
  const [swipedId, setSwipedId] = useState(null);
  const touchStartRef = useRef(null);

  if (loading) {
    return (
      <div className="messages-loading sms-list-loading">
        <div className="messages-spinner" />
        <p>{t('common.loading')}</p>
      </div>
    );
  }

  if (!items.length) {
    return empty || (
      <div className="messages-empty compact sms-list-empty">
        <MessageSquare size={28} aria-hidden />
        <p>{t('messages.shell.listEmpty')}</p>
      </div>
    );
  }

  const selectedSet = selectedIds instanceof Set
    ? selectedIds
    : new Set(Array.isArray(selectedIds) ? selectedIds.map(String) : []);
  const selectedCount = selectedSet.size;
  const hasRowActions = Boolean(onTogglePin || onToggleMute || onMarkRead || onArchive);
  const sections = showGroups && !renderItem
    ? groupListConversations(items)
    : [{ key: 'all', items }];

  const handleRowClick = (conv) => {
    const id = String(conv.id);
    if (swipedId === id) {
      setSwipedId(null);
      return;
    }
    if (selectMode) {
      onToggleSelect?.(conv);
      return;
    }
    onSelect?.(conv);
  };

  const handleTouchStart = (event) => {
    const touch = event.touches?.[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (conv) => (event) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = event.changedTouches?.[0];
    if (!start || !touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dy) > 40) return;
    if (dx <= -SWIPE_OPEN_PX) setSwipedId(String(conv.id));
    else if (dx >= SWIPE_OPEN_PX) setSwipedId(null);
  };

  const renderRowActions = (conv, { name, unread }) => {
    if (!hasRowActions || selectMode || onRestore) return null;
    const pinned = isPinnedConversation(conv);
    const muted = isMutedConversation(conv);
    return (
      <div className="msg-list-row-actions" role="group" aria-label={t('msgList.rowActions', { name })}>
        {onTogglePin && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.3"
            onClick={(event) => { event.stopPropagation(); onTogglePin(conv); }}
            aria-label={`${pinned ? t('msgList.unpin') : t('msgList.pin')} ${name}`}
            title={pinned ? t('msgList.unpin') : t('msgList.pin')}
          >
            <Pin size={15} aria-hidden />
          </button>
        )}
        {onToggleMute && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.4"
            onClick={(event) => { event.stopPropagation(); onToggleMute(conv); }}
            aria-label={`${muted ? t('msgList.unmute') : t('msgList.mute')} ${name}`}
            title={muted ? t('msgList.unmute') : t('msgList.mute')}
          >
            <VolumeX size={15} aria-hidden />
          </button>
        )}
        {onMarkRead && unread && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.5"
            onClick={(event) => { event.stopPropagation(); onMarkRead(conv); }}
            aria-label={`${t('msgList.markRead')} ${name}`}
            title={t('msgList.markRead')}
          >
            <CheckCheck size={15} aria-hidden />
          </button>
        )}
        {onArchive && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.6"
            onClick={(event) => { event.stopPropagation(); onArchive(conv); }}
            aria-label={`${t('msgList.archive')} ${name}`}
            title={t('msgList.archive')}
          >
            <Archive size={15} aria-hidden />
          </button>
        )}
      </div>
    );
  };

  const renderRow = (conv) => {
    const isActive = String(selectedId) === String(conv.id);
    const unread = typeof getUnread === 'function'
      ? getUnread(conv)
      : rowHasUnread(conv, newInbound);
    const muted = isMutedConversation(conv);
    const pinned = isPinnedConversation(conv);
    const isSelected = selectedSet.has(String(conv.id));
    if (typeof renderItem === 'function') {
      return renderItem(conv, {
        isActive,
        unread,
        onSelect,
        onRestore,
        restoreLabel,
        restorePending: String(restorePendingId) === String(conv.id),
      });
    }
    const side = conversationSide(userId, conv);
    const helperSide = side === 'helper';
    const name = conversationDisplayName(
      conv,
      helperSide ? t('messages.customer') : t('common.helper')
    );
    const preview = conversationPreview(conv) || t('messages.noMessages');
    const time = formatInboxTime(conv.last_message_at || conv.created_at);
    const isGuestRow = isGuestConversation(conv);
    const bookingStatus = resolveBookingStatus(conv);
    const unreadCount = rowUnreadCount(conv, newInbound);
    const businessName = conv.conversation_business_name || conv.helper_business_name;
    const swiped = swipedId === String(conv.id);
    const row = (
      <button
        key={conv.id}
        type="button"
        onClick={() => handleRowClick(conv)}
        className={`messages-row sms-conversation-row${unread && !muted ? ' unread' : ''}${isActive ? ' active' : ''}${muted ? ' msg-list-row--muted' : ''}`}
        aria-current={isActive ? 'page' : undefined} data-track="ui.dbc4186eb0.1"
        aria-label={selectMode
          ? `${isSelected ? t('msgList.selected') : t('msgList.notSelected')} ${name}`
          : undefined}
      >
        <div className={`messages-avatar${helperSide ? ' helper' : ''}`}>
          {(name || '?').charAt(0).toUpperCase()}
        </div>
        <div className="messages-row-main">
          <div className="messages-row-top">
            <strong>
              {pinned && (
                <Pin size={13} aria-hidden className="msg-list-pin-ico" />
              )}
              {name}
              {isGuestRow && <em className="messages-guest-badge">{t('messages.guestInquiryBadge')}</em>}
              {dualRole && !isGuestRow && (
                <em className="messages-guest-badge">
                  {helperSide ? t('messages.youAreHelper') : t('messages.youAreCustomer')}
                </em>
              )}
            </strong>
            {time ? <span>{time}</span> : null}
          </div>
          {businessName && (
            <p className="messages-business">
              {helperSide
                ? t('messages.via', { name: businessName })
                : businessName}
            </p>
          )}
          {conv.job_title && (
            <p className="messages-job">
              {bookingStatus ? (
                <span className={`msg-list-job-chip is-${bookingStatus}`}>
                  {t(`msgList.booking.${bookingStatus}`)}
                </span>
              ) : null}
              <span>{conv.job_title}</span>
            </p>
          )}
          <p className="messages-preview">{preview}</p>
        </div>
        {unread && !muted && (
          <span className="messages-unread">{unreadCount}</span>
        )}
        {muted && (
          <span className="msg-list-muted-tag" title={t('msgList.muted')}>
            <VolumeX size={14} aria-hidden />
            <span className="msg-list-sr-only">{t('msgList.muted')}</span>
          </span>
        )}
      </button>
    );

    if (onRestore) {
      return (
        <div key={conv.id} className="messages-row-with-action">
          {row}
          <button
            type="button"
            className="messages-row-restore"
            onClick={(event) => {
              event.stopPropagation();
              onRestore(conv);
            }}
            disabled={String(restorePendingId) === String(conv.id)} data-track="ui.dbc4186eb0.2"
            aria-label={`${restoreLabel || t('messages.restore')} ${name}`}
            title={restoreLabel || t('messages.restore')}
          >
            <RotateCcw size={14} aria-hidden />
            <span>{restoreLabel || t('messages.restore')}</span>
          </button>
        </div>
      );
    }

    return (
      <div
        key={conv.id}
        className={`msg-list-row-wrap${swiped ? ' msg-list-row--swiped' : ''}${isSelected ? ' msg-list-row--selected' : ''}`}
        onTouchStart={hasRowActions && !selectMode ? handleTouchStart : undefined}
        onTouchEnd={hasRowActions && !selectMode ? handleTouchEnd(conv) : undefined}
      >
        {selectMode && (
          <input
            type="checkbox"
            className="msg-list-select-checkbox" data-track="ui.dbc4186eb0.7"
            checked={isSelected}
            onChange={() => onToggleSelect?.(conv)}
            aria-label={`${t('msgList.select')} ${name}`}
          />
        )}
        {row}
        {renderRowActions(conv, { name, unread })}
      </div>
    );
  };

  const bulkButtons = selectMode && selectedCount > 0 && (
    <div className="msg-list-bulk-actions" role="group" aria-label={t('msgList.bulkActions')}>
      {onBulkMarkRead && (
        <button type="button" onClick={() => onBulkMarkRead([...selectedSet])} data-track="ui.dbc4186eb0.8">
          {t('msgList.markRead')}
        </button>
      )}
      {onBulkArchive && (
        <button type="button" onClick={() => onBulkArchive([...selectedSet])} data-track="ui.dbc4186eb0.9">
          {t('msgList.archive')}
        </button>
      )}
      {onBulkMute && (
        <button type="button" onClick={() => onBulkMute([...selectedSet])} data-track="ui.dbc4186eb0.10">
          {t('msgList.mute')}
        </button>
      )}
    </div>
  );

  return (
    <section
      className={`messages-panel sms-conversation-list msg-list ${className}`.trim()}
      aria-label={ariaLabel || t('messages.conversationListAriaLabel')}
    >
      {onSelectModeChange && (
        <div className="msg-list-toolbar">
          {selectMode ? (
            <>
              <span className="msg-list-bulk-count">
                {t('msgList.bulk.selected', { count: selectedCount })}
              </span>
              {bulkButtons}
              <button
                type="button"
                className="msg-list-select-toggle" data-track="ui.dbc4186eb0.11"
                onClick={() => onSelectModeChange(false)}
              >
                {t('msgList.selectDone')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="msg-list-select-toggle" data-track="ui.dbc4186eb0.12"
              onClick={() => onSelectModeChange(true)}
            >
              {t('msgList.select')}
            </button>
          )}
        </div>
      )}
      {sections.map((section) => (
        <div key={section.key} className="msg-list-group">
          {section.key !== 'all' && (
            <div className="msg-list-section">
              <span>{t(`msgList.group.${section.key}`)}</span>
              <span>{section.items.length}</span>
            </div>
          )}
          {section.items.map((conv) => renderRow(conv))}
        </div>
      ))}
    </section>
  );
}

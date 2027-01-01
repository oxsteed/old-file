import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Archive,
  CheckCheck,
  MessageSquare,
  MoreVertical,
  Pin,
  RotateCcw,
  Star,
  VolumeX,
} from 'lucide-react';
import { formatInboxTime, formatRelativeInboxTime } from '../../utils/inboxTimeFormat';
import { conversationSide, isGuestConversation } from '../../utils/inboxRole';
import {
  conversationDisplayName,
  conversationRowPreview,
  formatDraftRowPreview,
  groupListConversations,
  groupPersonaConversations,
  isMutedConversation,
  isPinnedConversation,
  resolveBookingStatus,
  rowHasUnread,
  rowUnreadCount,
} from './messengerShellState';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import ConversationListSearch from './ConversationListSearch';
import './MsgList.css';

const SWIPE_OPEN_PX = 60;

import PresenceDot from './PresenceDot';
import SkeletonRows from './SkeletonRows';


/**
 * Shared conversation list for /messages and Business Hub Deals.
 * Slice A (items 1-10): grouped sections (Pinned, Today, Yesterday, This
 * week, Older), booking status chips, real unread counts, per-row pin/mute,
 * hover actions on desktop, swipe actions on mobile, and bulk select.
 * Slice G: renders ConversationListSearch above the rows (items 62-69) and
 * narrows the rows to the server search matches while a search is active.
 * `onSelect` may receive a second `{ messageId }` argument for jump-to-message
 * (item 64); the workspace appends the #msg-<id> deep link.
 * Pass `getDraftPreview` (conv => draft text) to show a "Draft: ..." preview
 * on rows with an unsent draft (slice C, msg 29).
 *
 * Pass `renderItem` for surface-specific row chrome; the default row is
 * deal-friendly. When renderItem is given the list renders flat, as before.
 */
export default function ConversationList({
  items = [],
  inbox = false,
  selectedId = null,
  onSelect,
  loading = false,
  empty = null,
  ariaLabel,
  renderItem = null,
  getUnread = null,
  getDraftPreview = null,
  onRestore = null,
  restorePendingId = null,
  restoreLabel = null,
  className = '',
  // Slice I (item 81): keyboard navigation. focusedIndex is owned by the
  // workspace hook; rows are roving-tabindex options in a listbox.
  focusedIndex = null,
  onFocusIndexChange = null,
  listRef = null,
  onListKeyDown = null,
  // Slice G: hide the list search panel on surfaces that provide their own.
  showSearch = true,
  userId = null,
  dualRole = false,
  newInbound = null,
  showGroups = true,
  onTogglePin = null,
  onToggleMute = null,
  onToggleStar = null,
  onMarkRead = null,
  onArchive = null,
  selectMode = false,
  onSelectModeChange = null,
  selectedIds = null,
  onToggleSelect = null,
  onBulkMarkRead = null,
  onBulkArchive = null,
  onBulkMute = null,  // Slice H (item 71): presence map keyed by user id; default rows show a
  // dot on the avatar when the counterpart id is known.
  presence = null,
  // v2 (D-1642): persona grouping ('customer' | 'helper' | 'business').
  // When set, the list groups by what the work needs instead of recency.
  persona = null,
  // v2 slice 3 (D-1660): the workspace shell puts its own Select button in
  // the left-pane header. Hide this list's enter-select toggle there so the
  // pane has exactly one; the Done button and bulk bar still render while
  // selectMode is on. Other surfaces keep the toggle (default false).
  hideSelectToggle = false,
  searchQuery = null,
  onSearchQueryChange = null,

}) {
  const { t, i18n } = useTranslation();
  // Slice G: server search state from ConversationListSearch. While active,
  // only the matching conversations render below the search panel.
  const [serverSearch, setServerSearch] = useState(null);
  const visibleItems = serverSearch?.active
    ? items.filter((conv) => serverSearch.conversationIds.includes(String(conv.id)))
    : items;
  const handleJumpToMessage = (conversationId, messageId) => {
    onSelect?.({ id: conversationId }, { messageId });
  };
  const [swipedId, setSwipedId] = useState(null);
  const touchStartRef = useRef(null);
  const longPressRef = useRef(null);

  if (loading) {
    return <SkeletonRows count={6} />;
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
  const hasRowActions = Boolean(onTogglePin || onToggleMute || onToggleStar || onMarkRead || onArchive);
  const sections = inbox && persona === 'customer'
    ? [{ key: 'all', items: visibleItems }]
    : persona
      ? groupPersonaConversations(visibleItems, persona, { userId, newInbound })
      : showGroups && !renderItem
        ? groupListConversations(visibleItems)
        : [{ key: 'all', items: visibleItems }];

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

  const handleTouchStart = (conv) => (event) => {
    const touch = event.touches?.[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    // Long-press is a shortcut to the same menu the visible overflow
    // button opens; no action is gesture-only.
    clearTimeout(longPressRef.current);
    longPressRef.current = setTimeout(() => setSwipedId(String(conv.id)), 550);
  };

  const handleTouchEnd = (conv) => (event) => {
    clearTimeout(longPressRef.current);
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

  const renderRowActions = (conv, { name, unread, open }) => {
    // One row action layout (D-2482): actions exist only while the row
    // menu is open, as an in-flow labeled panel under the row. The old
    // always-rendered hover strip was clipped by the row height and
    // left invisible focusable buttons in the tab order.
    if (!open || !hasRowActions || selectMode || onRestore) return null;
    const pinned = isPinnedConversation(conv);
    const muted = isMutedConversation(conv);
    return (
      <div id={`msg-row-actions-${conv.id}`} className="msg-list-row-actions" role="group" aria-label={t('msgList.rowActions', { name })}>
        {onTogglePin && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.3"
            onClick={(event) => { event.stopPropagation(); onTogglePin(conv); setSwipedId(null); }}
            aria-label={`${pinned ? t('msgList.unpin') : t('msgList.pin')} ${name}`}
            title={pinned ? t('msgList.unpin') : t('msgList.pin')}
          >
            <Pin size={15} aria-hidden />
            <span>{pinned ? t('msgList.unpin') : t('msgList.pin')}</span>
          </button>
        )}
        {onToggleMute && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.4"
            onClick={(event) => { event.stopPropagation(); onToggleMute(conv); setSwipedId(null); }}
            aria-label={`${muted ? t('msgList.unmute') : t('msgList.mute')} ${name}`}
            title={muted ? t('msgList.unmute') : t('msgList.mute')}
          >
            <VolumeX size={15} aria-hidden />
            <span>{muted ? t('msgList.unmute') : t('msgList.mute')}</span>
          </button>
        )}
        {onToggleStar && (
          <button
            type="button"
            className="msg-list-row-action" data-track-private
            onClick={(event) => { event.stopPropagation(); onToggleStar(conv); setSwipedId(null); }}
            aria-label={`${conv.is_starred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')} ${name}`}
            aria-pressed={Boolean(conv.is_starred)}
            title={conv.is_starred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}
          >
            <Star size={15} aria-hidden fill={conv.is_starred ? 'currentColor' : 'none'} />
            <span>{conv.is_starred ? t('msgShell.unstarConversation') : t('msgShell.starConversation')}</span>
          </button>
        )}
        {onMarkRead && unread && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.5"
            onClick={(event) => { event.stopPropagation(); onMarkRead(conv); setSwipedId(null); }}
            aria-label={`${t('msgList.markRead')} ${name}`}
            title={t('msgList.markRead')}
          >
            <CheckCheck size={15} aria-hidden />
            <span>{t('msgList.markRead')}</span>
          </button>
        )}
        {onArchive && (
          <button
            type="button"
            className="msg-list-row-action" data-track="ui.dbc4186eb0.6"
            onClick={(event) => { event.stopPropagation(); onArchive(conv); setSwipedId(null); }}
            aria-label={`${t('msgList.archive')} ${name}`}
            title={t('msgList.archive')}
          >
            <Archive size={15} aria-hidden />
            <span>{t('msgList.archive')}</span>
          </button>
        )}
        {onSelectModeChange && (
          <button
            type="button"
            className="msg-list-row-action" data-track-private
            onClick={(event) => {
              event.stopPropagation();
              onSelectModeChange(true);
              onToggleSelect?.(conv);
              setSwipedId(null);
            }}
            aria-label={`${t('msgShell.selectBulk')} ${name}`}
            title={t('msgShell.selectBulk')}
          >
            <CheckCheck size={15} aria-hidden />
            <span>{t('msgShell.selectBulk')}</span>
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
    // Index in the full items array (not the filtered/grouped view) so the
    // slice-I keyboard nav (focusedIndex, aria-activedescendant) stays
    // correct while a slice-G search narrows the rows.
    const index = items.findIndex((item) => String(item.id) === String(conv.id));
    const isFocused = focusedIndex === index;
    // Slice C (msg 29): an unsent draft wins the row preview.
    const draftPreview = typeof getDraftPreview === 'function'
      ? formatDraftRowPreview(getDraftPreview(conv))
      : '';
    if (typeof renderItem === 'function') {
      return renderItem(conv, {
        isActive,
        unread,
        onSelect,
        onRestore,
        restoreLabel,
        restorePending: String(restorePendingId) === String(conv.id),
        index,
        isFocused,
        onRowFocus: () => onFocusIndexChange?.(index),
        draftPreview,
      });
    }
    const side = conversationSide(userId, conv);
    const helperSide = side === 'helper';
    const name = conversationDisplayName(
      conv,
      helperSide ? t('messages.customer') : t('common.helper')
    );
    const rowPreview = conversationRowPreview(conv, draftPreview);
    const preview = rowPreview.text || t('messages.noMessages');
    const timestamp = conv.last_message_at || conv.created_at;
    const time = inbox ? formatRelativeInboxTime(timestamp, i18n.language) : formatInboxTime(timestamp);
    const isGuestRow = isGuestConversation(conv);
    const bookingStatus = resolveBookingStatus(conv);
    const unreadCount = rowUnreadCount(conv, newInbound);
    const businessName = conv.business_id != null ? conv.conversation_business_name : null;
    const swiped = swipedId === String(conv.id);
    const row = (
      <button
        key={conv.id}
        id={`msg-conv-${conv.id}`}
        data-conv-index={index}
        role="option"
        aria-selected={isActive}
        tabIndex={focusedIndex == null ? 0 : (isFocused ? 0 : -1)}
        type="button"
        onClick={() => handleRowClick(conv)}
        onFocus={() => onFocusIndexChange?.(index)}
        className={`messages-row sms-conversation-row${unread && !muted ? ' unread' : ''}${isActive ? ' active' : ''}${muted ? ' msg-list-row--muted' : ''}`}
        aria-current={isActive ? 'page' : undefined} data-track="ui.dbc4186eb0.1"
        aria-label={selectMode
          ? `${isSelected ? t('msgList.selected') : t('msgList.notSelected')} ${name}`
          : undefined}
      >
        <div className="msg-notify-avatar-wrap">
          <div className={`messages-avatar${helperSide ? ' helper' : ''}`}>
            {(name || '?').charAt(0).toUpperCase()}
          </div>
          {conv.other_user_id && presence ? (
            <PresenceDot presence={presence[String(conv.other_user_id)]} />
          ) : null}
        </div>
        <div className="messages-row-main">
          <div className="messages-row-top">
            <strong>
              {name}
              {isGuestRow && <em className="messages-guest-badge">{t('messages.guestInquiryBadge')}</em>}
              {dualRole && !isGuestRow && (
                <em className="messages-guest-badge">
                  {helperSide ? t('messages.youAreHelper') : t('messages.youAreCustomer')}
                </em>
              )}
            </strong>
            {(pinned || conv.is_starred) && (
              <span className="msg-list-row-flags">
                {pinned && <Pin size={14} aria-hidden className="msg-list-flag-pin" />}
                {conv.is_starred && <Star size={14} aria-hidden className="msg-list-flag-star" fill="currentColor" />}
              </span>
            )}
            {time ? <span>{time}</span> : null}
          </div>
          {businessName && (
            <p className="messages-business">
              {helperSide
                ? t('messages.via', { name: businessName })
                : businessName}
            </p>
          )}
          {conv.job_title ? (
            <p className="messages-job">
              {bookingStatus ? (
                <span className={`msg-list-job-chip is-${bookingStatus}`}>
                  {t(`msgList.booking.${bookingStatus}`)}
                </span>
              ) : null}
              <span className="msg-job-name">
                {conv.job_title}
                {inbox && conv.job_id && <span> · #{String(conv.job_id).split('-')[0]}</span>}
              </span>
              {conv.quote_amount_cents != null && (
                <span className="msg-list-job-amount">
                  {formatCents(conv.quote_amount_cents, i18n.language || 'en')}
                </span>
              )}
            </p>
          ) : persona === 'customer' && !inbox ? (
            <p className="messages-job">
              <span className="msg-list-job-chip is-none">{t('msgList.noJobYet')}</span>
            </p>
          ) : null}
          <p className={`messages-preview${rowPreview.isDraft ? ' draft' : ''}`}>
            {rowPreview.isDraft
              ? t('msgComposer.draftPrefix', { text: preview })
              : preview}
          </p>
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
        onTouchStart={hasRowActions && !selectMode ? handleTouchStart(conv) : undefined}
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
        {hasRowActions && !selectMode && (
          <button
            type="button"
            className="msg-list-row-overflow"
            aria-label={t('msgShell.rowActionsFor', { name })}
            aria-expanded={swiped}
            aria-haspopup="true"
            aria-controls={`msg-row-actions-${conv.id}`}
            title={t('msgShell.rowActionsFor', { name })}
            onClick={(event) => {
              event.stopPropagation();
              setSwipedId(swiped ? null : String(conv.id));
            }}
            data-track-private
          >
            <MoreVertical size={17} aria-hidden />
          </button>
        )}
        {renderRowActions(conv, { name, unread, open: swiped })}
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
      ref={listRef}
      className={`messages-panel sms-conversation-list msg-list ${className}`.trim()}
      aria-label={ariaLabel || t('messages.conversationListAriaLabel')}
      role="listbox"
      aria-activedescendant={focusedIndex != null && items[focusedIndex] ? `msg-conv-${items[focusedIndex].id}` : undefined}
      onKeyDown={onListKeyDown}
    >
      {showSearch ? (
        <ConversationListSearch
          query={searchQuery}
          onQueryChange={onSearchQueryChange}
          onSearchStateChange={setServerSearch}
          onJumpToMessage={handleJumpToMessage}
        />
      ) : null}
      {onSelectModeChange && (selectMode || !hideSelectToggle) && (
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
            hideSelectToggle ? null : (
              <button
                type="button"
                className="msg-list-select-toggle" data-track="ui.dbc4186eb0.12"
                onClick={() => onSelectModeChange(true)}
              >
                {t('msgList.select')}
              </button>
            )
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

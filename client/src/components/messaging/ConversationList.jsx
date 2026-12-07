import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MessageSquare, RotateCcw } from 'lucide-react';
import { formatInboxTime } from '../../utils/inboxTimeFormat';
import {
  conversationDisplayName,
  conversationRowPreview,
  formatDraftRowPreview,
} from './messengerShellState';
import ConversationListSearch from './ConversationListSearch';

/**
 * Shared conversation list for /messages and Business Hub Deals.
 * Pass `renderItem` for surface-specific row chrome; default row is deal-friendly.
 * Slice G: renders ConversationListSearch above the rows (items 62-69) and
 * narrows the rows to the server search matches while a search is active.
 * `onSelect` may receive a second `{ messageId }` argument for jump-to-message
 * (item 64); the workspace appends the #msg-<id> deep link.
 * Pass `getDraftPreview` (conv => draft text) to show a "Draft: ..." preview
 * on rows with an unsent draft (slice C, msg 29).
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
}) {
  const { t } = useTranslation();
  // Slice G: server search state from ConversationListSearch. While active,
  // only the matching conversations render below the search panel.
  const [serverSearch, setServerSearch] = useState(null);
  const visibleItems = serverSearch?.active
    ? items.filter((conv) => serverSearch.conversationIds.includes(String(conv.id)))
    : items;
  const handleJumpToMessage = (conversationId, messageId) => {
    onSelect?.({ id: conversationId }, { messageId });
  };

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

  return (
    <section
      ref={listRef}
      className={`messages-panel sms-conversation-list ${className}`.trim()}
      aria-label={ariaLabel || t('messages.conversationListAriaLabel')}
      role="listbox"
      aria-activedescendant={focusedIndex != null && items[focusedIndex] ? `msg-conv-${items[focusedIndex].id}` : undefined}
      onKeyDown={onListKeyDown}
    >
      {showSearch ? (
        <ConversationListSearch
          onSearchStateChange={setServerSearch}
          onJumpToMessage={handleJumpToMessage}
        />
      ) : null}
      {serverSearch?.active && visibleItems.length === 0 ? null : visibleItems.map((conv) => {
        // Index in the full items array (not the filtered view) so the
        // slice-I keyboard nav (focusedIndex, aria-activedescendant) stays
        // correct while a slice-G search narrows the rows.
        const index = items.findIndex((item) => String(item.id) === String(conv.id));
        const isActive = String(selectedId) === String(conv.id);
        const unread = typeof getUnread === 'function'
          ? getUnread(conv)
          : parseInt(conv.unread_count, 10) > 0;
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
        const name = conversationDisplayName(conv, t('messages.customer'));
        const rowPreview = conversationRowPreview(conv, draftPreview);
        const preview = rowPreview.text || t('messages.noMessages');
        const time = formatInboxTime(conv.last_message_at || conv.created_at);
        const row = (
          <button
            key={conv.id}
            id={`msg-conv-${conv.id}`}
            data-conv-index={index}
            role="option"
            aria-selected={isActive}
            tabIndex={focusedIndex == null ? 0 : (isFocused ? 0 : -1)}
            type="button"
            onClick={() => onSelect?.(conv)}
            onFocus={() => onFocusIndexChange?.(index)}
            className={`messages-row sms-conversation-row${unread ? ' unread' : ''}${isActive ? ' active' : ''}`}
            aria-current={isActive ? 'page' : undefined} data-track="ui.dbc4186eb0.1"
          >
            <div className="messages-avatar">
              {(name || '?').charAt(0).toUpperCase()}
            </div>
            <div className="messages-row-main">
              <div className="messages-row-top">
                <strong>{name}</strong>
                {time ? <span>{time}</span> : null}
              </div>
              <p className={`messages-preview${rowPreview.isDraft ? ' draft' : ''}`}>
                {rowPreview.isDraft
                  ? t('msgComposer.draftPrefix', { text: preview })
                  : preview}
              </p>
            </div>
            {unread ? (
              <span className="messages-unread">
                {conv.unread_count || t('messages.newBadge')}
              </span>
            ) : null}
          </button>
        );

        if (!onRestore) return row;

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
              disabled={String(restorePendingId) === String(conv.id)}
              aria-label={`${restoreLabel || t('messages.restore')} ${name}`}
              title={restoreLabel || t('messages.restore')} data-track="ui.dbc4186eb0.2"
            >
              <RotateCcw size={14} aria-hidden />
              <span>{restoreLabel || t('messages.restore')}</span>
            </button>
          </div>
        );
      })}
    </section>
  );
}

import { useTranslation } from 'react-i18next';
import { MessageSquare, RotateCcw } from 'lucide-react';
import { formatInboxTime } from '../../utils/inboxTimeFormat';
import { conversationDisplayName, conversationPreview } from './messengerShellState';
import PresenceDot from './PresenceDot';

/**
 * Shared conversation list for /messages and Business Hub Deals.
 * Pass `renderItem` for surface-specific row chrome; default row is deal-friendly.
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
  // Slice H (item 71): presence map keyed by user id; default rows show a
  // dot on the avatar when the counterpart id is known.
  presence = null,
}) {
  const { t } = useTranslation();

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
      className={`messages-panel sms-conversation-list ${className}`.trim()}
      aria-label={ariaLabel || t('messages.conversationListAriaLabel')}
    >
      {items.map((conv) => {
        const isActive = String(selectedId) === String(conv.id);
        const unread = typeof getUnread === 'function'
          ? getUnread(conv)
          : parseInt(conv.unread_count, 10) > 0;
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
        const name = conversationDisplayName(conv, t('messages.customer'));
        const preview = conversationPreview(conv) || t('messages.noMessages');
        const time = formatInboxTime(conv.last_message_at || conv.created_at);
        const row = (
          <button
            key={conv.id}
            type="button"
            onClick={() => onSelect?.(conv)}
            className={`messages-row sms-conversation-row${unread ? ' unread' : ''}${isActive ? ' active' : ''}`}
            aria-current={isActive ? 'page' : undefined} data-track="ui.dbc4186eb0.1"
          >
            <div className="msg-notify-avatar-wrap">
              <div className="messages-avatar">
                {(name || '?').charAt(0).toUpperCase()}
              </div>
              {conv.other_user_id && presence ? (
                <PresenceDot presence={presence[String(conv.other_user_id)]} />
              ) : null}
            </div>
            <div className="messages-row-main">
              <div className="messages-row-top">
                <strong>{name}</strong>
                {time ? <span>{time}</span> : null}
              </div>
              <p className="messages-preview">{preview}</p>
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

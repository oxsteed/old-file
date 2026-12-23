import { useTranslation } from 'react-i18next';
import { Maximize2, Minimize2, Pin } from 'lucide-react';
import {
  conversationDisplayName,
  isMutedConversation,
  isPinnedConversation,
  railConversations,
  rowUnreadCount,
} from './messengerShellState';
import PresenceDot from './PresenceDot';

/**
 * D-3202 triage avatar rail: 64px desktop rail, pinned first, then
 * needs-reply and unread, with the same unread rule as the inbox rows
 * (muted rows carry no badge). One home for focus mode at its foot.
 * Hidden under 1024px, where the single pane is the focus mode.
 */
export default function ConversationAvatarRail({
  items = [],
  selectedId = null,
  onSelect,
  userId = null,
  newInbound = null,
  presence = null,
  focusMode = false,
  onToggleFocusMode = null,
}) {
  const { t } = useTranslation();
  const rail = railConversations(items, { userId, newInbound });
  if (rail.length === 0 && !onToggleFocusMode) return null;
  return (
    <nav className="msg-avatar-rail" aria-label={t('msgShell.avatarRail')}>
      <div className="msg-avatar-rail-list">
        {rail.map((conv) => {
          const name = conversationDisplayName(conv, t('messages.customer'));
          const unread = isMutedConversation(conv) ? 0 : rowUnreadCount(conv, newInbound);
          const active = String(conv.id) === String(selectedId);
          return (
            <button
              key={conv.id}
              type="button"
              className={`msg-avatar-rail-btn${active ? ' active' : ''}`}
              onClick={() => onSelect?.(conv)}
              aria-current={active ? 'page' : undefined}
              aria-label={unread > 0
                ? t('msgShell.railUnread', { name, count: unread })
                : name}
              title={name}
              data-track-private
            >
              <span className="msg-avatar-rail-avatar" aria-hidden>
                {(name || '?').charAt(0).toUpperCase()}
              </span>
              {conv.other_user_id && presence ? (
                <PresenceDot presence={presence[String(conv.other_user_id)]} />
              ) : null}
              {isPinnedConversation(conv) ? (
                <Pin size={11} aria-hidden className="msg-avatar-rail-pin" />
              ) : null}
              {unread > 0 ? (
                <span className="msg-avatar-rail-badge" aria-hidden>
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {onToggleFocusMode ? (
        <button
          type="button"
          className={`msg-avatar-rail-btn msg-avatar-rail-focus${focusMode ? ' active' : ''}`}
          onClick={onToggleFocusMode}
          aria-pressed={focusMode}
          aria-label={focusMode ? t('msgShell.exitFocusMode') : t('msgShell.focusMode')}
          title={focusMode ? t('msgShell.exitFocusMode') : t('msgShell.focusMode')}
          data-track-private
        >
          {focusMode ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
        </button>
      ) : null}
    </nav>
  );
}

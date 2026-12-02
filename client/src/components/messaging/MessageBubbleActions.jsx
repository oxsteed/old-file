import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { buildMessageActionItems } from './messengerShellState';

/**
 * Keep common message controls visible and tuck moderation under More.
 */
export default function MessageBubbleActions({
  onCopy,
  onEdit,
  onDelete,
  onReport = () => {},
  onBlock = () => {},
  onUnblock = () => {},
  isBlockedByMe = false,
  canEdit = false,
  canDelete = false,
  canModerate = false,
  className = '',
}) {
  const { t } = useTranslation();
  const items = buildMessageActionItems({ canEdit, canDelete, canModerate });
  const visibleItems = items.filter((item) => item.kind === 'action' && !['report', 'block'].includes(item.id));

  const renderAction = (item) => {
    if (item.id === 'copy') {
      return (
        <button
          key={item.id}
          type="button"
          className="messages-bubble-action-btn"
          onClick={onCopy}
          aria-label={t('messages.copyMessage')} data-track-private
        >
          {t('messages.copy')}
        </button>
      );
    }
    if (item.id === 'edit') {
      return <button key={item.id} type="button" className="messages-bubble-action-btn" onClick={onEdit} data-track-private>{t('common.edit')}</button>;
    }
    if (item.id === 'delete') {
      return <button key={item.id} type="button" className="messages-bubble-action-btn" onClick={onDelete} data-track-private>{t('common.delete')}</button>;
    }
    return null;
  };

  return (
    <div
      className={`messages-bubble-actions ${className}`.trim()}
      role="group"
      aria-label={t('messages.shell.messageActionsAria')}
    >
      {visibleItems.map(renderAction)}
      {canModerate && (
        <details className="messages-bubble-overflow">
          <summary aria-label={t('messages.shell.moreActions')}>
            {t('messages.shell.moreActions')}
            <ChevronDown size={12} aria-hidden="true" />
          </summary>
          <div className="messages-bubble-overflow-menu">
            <button type="button" onClick={(event) => {
              onReport();
              event.currentTarget.closest('details')?.removeAttribute('open');
            }} data-track-private>
              {t('messages.reportMessage', { defaultValue: 'Report' })}
            </button>
            <button type="button" onClick={(event) => {
              // Dec 1 audit batch (C2, D-1158): the menu offers Unblock
              // when the viewer already blocked the other party.
              if (isBlockedByMe) onUnblock();
              else onBlock();
              event.currentTarget.closest('details')?.removeAttribute('open');
            }} data-track-private>
              {isBlockedByMe
                ? t('messages.unblockUser')
                : t('messages.blockUser', { defaultValue: 'Block' })}
            </button>
          </div>
        </details>
      )}
    </div>
  );
}

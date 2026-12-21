import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { buildMessageActionItems } from './messengerShellState';
import { clampDetailsPopover } from './popoverClamp';

/**
 * D-2410: one home per action. Reply and star stay visible; copy,
 * history, edit, delete, report, and block live in the overflow menu so
 * the meta row cannot clip or compete with receipts on narrow screens.
 */
export default function MessageBubbleActions({
  onCopy,
  onEdit,
  onDelete,
  onReport = () => {},
  onBlock = () => {},
  onUnblock = () => {},
  onReply = () => {},
  onToggleStar = () => {},
  onViewHistory = () => {},
  isBlockedByMe = false,
  isStarred = false,
  canEdit = false,
  canDelete = false,
  canModerate = false,
  canReply = false,
  canStar = false,
  showHistory = false,
  className = '',
}) {
  const { t } = useTranslation();
  const items = buildMessageActionItems({ canEdit, canDelete, canModerate, canReply, canStar, showHistory, isStarred });
  const visibleItems = items.filter((item) => item.kind === 'action' && ['reply', 'star', 'unstar'].includes(item.id));
  const overflowItems = items.filter((item) => item.kind === 'action' && !['reply', 'star', 'unstar', 'report', 'block'].includes(item.id));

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
    if (item.id === 'reply') {
      return (
        <button
          key={item.id}
          type="button"
          className="messages-bubble-action-btn"
          onClick={onReply}
          aria-label={t('msgThread.reply')} data-track-private
        >
          {t('msgThread.reply')}
        </button>
      );
    }
    if (item.id === 'star' || item.id === 'unstar') {
      return (
        <button
          key={item.id}
          type="button"
          className="messages-bubble-action-btn"
          onClick={onToggleStar}
          aria-label={item.id === 'star' ? t('msgThread.star') : t('msgThread.unstar')}
          aria-pressed={item.id === 'unstar'} data-track-private
        >
          {item.id === 'star' ? t('msgThread.star') : t('msgThread.unstar')}
        </button>
      );
    }
    if (item.id === 'history') {
      return (
        <button
          key={item.id}
          type="button"
          className="messages-bubble-action-btn"
          onClick={onViewHistory}
          aria-label={t('msgThread.editHistory')} data-track-private
        >
          {t('msgThread.editHistory')}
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
      {(overflowItems.length > 0 || canModerate) && (
        <details className="messages-bubble-overflow" onToggle={clampDetailsPopover}>
          <summary aria-label={t('messages.shell.moreActions')}>
            {t('messages.shell.moreActions')}
            <ChevronDown size={12} aria-hidden="true" />
          </summary>
          <div className="messages-bubble-overflow-menu">
            {overflowItems.map((item) => (
              <span key={item.id} onClick={(event) => event.currentTarget.closest('details')?.removeAttribute('open')}>
                {renderAction(item)}
              </span>
            ))}
            {canModerate && (<>
            <button type="button" onClick={(event) => {
              onReport();
              event.currentTarget.closest('details')?.removeAttribute('open');
            }} data-track-private>
              {t('messages.reportMessage')}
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
                : t('messages.blockUser')}
            </button>
            </>)}
          </div>
        </details>
      )}
    </div>
  );
}

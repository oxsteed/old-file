import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Ban, Copy, Flag, History, Pencil, Reply, Star, Trash2 } from 'lucide-react';
import { buildMessageActionItems } from './messengerShellState';
import ReadAloudButton from './ReadAloudButton';

/**
 * The one home for per-message actions in the signed-in thread (Emile,
 * 2026-12-25): bubbles render text, a compact timestamp and a status
 * check only; every action lives in this menu, opened by long-press on
 * touch, right-click on desktop, or the bubble's overflow button. Items
 * come from buildMessageActionItems, so the menu can only offer actions
 * that exist and are permitted for that message.
 */
export default function MessageContextMenu({
  anchor,
  touchOpened = false,
  onClose,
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
  readAloudId,
  readAloudText,
  readAloudLang,
}) {
  const { t } = useTranslation();
  const menuRef = useRef(null);
  const items = buildMessageActionItems({ canEdit, canDelete, canModerate, canReply, canStar, showHistory, isStarred });

  useEffect(() => {
    if (!touchOpened) {
      menuRef.current?.querySelector('button:not([disabled])')?.focus();
    }
    // Escape must close only the menu. The workspace thread handler
    // (useMessageKeyboardNav) also closes the thread on Escape, and the
    // portalled menu's key events still reach it, so this listener runs
    // in the capture phase on window and stops the event first. Caught
    // live 2026-12-25: Escape closed the menu and exited the thread.
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, touchOpened]);

  const openingMenuClickBlocked = useRef(false);
  const [touchActionsReady, setTouchActionsReady] = useState(!touchOpened);
  useEffect(() => {
    if (!touchOpened) {
      openingMenuClickBlocked.current = false;
      setTouchActionsReady(true);
      return undefined;
    }
    openingMenuClickBlocked.current = true;
    setTouchActionsReady(false);
    const onClick = (event) => {
      if (!openingMenuClickBlocked.current || !menuRef.current?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      openingMenuClickBlocked.current = false;
      setTouchActionsReady(true);
    };
    document.addEventListener('click', onClick, true);
    const fallback = window.setTimeout(() => {
      openingMenuClickBlocked.current = false;
      setTouchActionsReady(true);
    }, 450);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.clearTimeout(fallback);
    };
  }, [touchOpened, anchor.x, anchor.y]);

  const run = (fn) => () => {
    if (touchOpened && openingMenuClickBlocked.current) return;
    fn();
    onClose();
  };

  const itemFor = (item) => {
    switch (item.id) {
      case 'copy':
        return { icon: <Copy size={15} aria-hidden />, label: t('messages.copy'), onClick: run(onCopy) };
      case 'reply':
        return { icon: <Reply size={15} aria-hidden />, label: t('msgThread.reply'), onClick: run(onReply) };
      case 'star':
        return { icon: <Star size={15} aria-hidden />, label: t('msgThread.star'), onClick: run(onToggleStar) };
      case 'unstar':
        return { icon: <Star size={15} aria-hidden />, label: t('msgThread.unstar'), onClick: run(onToggleStar) };
      case 'history':
        return { icon: <History size={15} aria-hidden />, label: t('msgThread.editHistory'), onClick: run(onViewHistory) };
      case 'report':
        return { icon: <Flag size={15} aria-hidden />, label: t('messages.reportMessage'), onClick: run(onReport) };
      case 'block':
        return {
          icon: <Ban size={15} aria-hidden />,
          label: isBlockedByMe ? t('messages.unblockUser') : t('messages.blockUser'),
          onClick: run(isBlockedByMe ? onUnblock : onBlock),
        };
      case 'edit':
        return { icon: <Pencil size={15} aria-hidden />, label: t('common.edit'), onClick: run(onEdit) };
      case 'delete':
        return { icon: <Trash2 size={15} aria-hidden />, label: t('common.delete'), onClick: run(onDelete), danger: true };
      default:
        return null;
    }
  };

  const actionItems = items.filter((item) => item.kind === 'action');
  const menuWidth = 232;
  const estimatedHeight = (actionItems.length + 1) * 41 + 12;
  const coarsePointer = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  const left = Math.max(8, Math.min(anchor.x, window.innerWidth - menuWidth - 8));
  const touchLike = touchOpened || coarsePointer;
  const clampTop = (value) => Math.max(8, Math.min(value, window.innerHeight - estimatedHeight - 8));
  const overlapsFinger = (menuTop) => menuTop + estimatedHeight > anchor.y - 10 && menuTop < anchor.y + 24;
  let top;
  if (touchLike) {
    const above = clampTop(anchor.y - estimatedHeight - 16);
    const below = clampTop(anchor.y + 28);
    const aboveClear = !overlapsFinger(above);
    const belowClear = !overlapsFinger(below);
    if (aboveClear && !belowClear) top = above;
    else if (belowClear && !aboveClear) top = below;
    else if (aboveClear && belowClear) top = above;
    else {
      top = anchor.y < window.innerHeight * 0.45
        ? clampTop(window.innerHeight - estimatedHeight - 8)
        : 8;
    }
  } else {
    top = clampTop(Math.min(anchor.y, window.innerHeight - estimatedHeight - 8));
  }

  // Read aloud sits with the everyday actions, right after star when the
  // message can be starred, otherwise after copy.
  const readAloudIndex = (() => {
    const starIdx = actionItems.findIndex((item) => item.id === 'star' || item.id === 'unstar');
    if (starIdx >= 0) return starIdx + 1;
    const copyIdx = actionItems.findIndex((item) => item.id === 'copy');
    return copyIdx >= 0 ? copyIdx + 1 : 0;
  })();

  const rows = [];
  items.forEach((item, index) => {
    if (item.kind === 'sep') {
      rows.push(<div key={item.id} className="messages-context-menu-sep" role="separator" />);
      return;
    }
    const action = itemFor(item);
    if (!action) return;
    rows.push(
      <button
        key={item.id}
        type="button"
        role="menuitem"
        className={`messages-context-menu-item${action.danger ? ' messages-context-menu-item--danger' : ''}`}
        onClick={action.onClick}
        data-track-private
      >
        {action.icon}
        <span>{action.label}</span>
      </button>,
    );
    const actionIndex = actionItems.findIndex((entry) => entry.id === item.id);
    if (actionIndex === readAloudIndex - 1) {
      rows.push(
        <div key="read-aloud" onClick={onClose}>
          <ReadAloudButton
            id={readAloudId}
            text={readAloudText}
            lang={readAloudLang}
            className="messages-context-menu-item msg-a11y-read-aloud"
          />
        </div>,
      );
    }
  });

  // Portalled to the body: the thread scroll container's overflow would
  // otherwise clip a fixed menu, the same trap the emoji picker hit.
  return createPortal(
    <>
      <div
        className="messages-context-menu-backdrop"
        onPointerDown={() => {
          if (touchOpened && openingMenuClickBlocked.current) return;
          onClose();
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        className="messages-context-menu"
        role="menu"
        aria-label={t('messages.shell.messageActionsAria')}
        style={{ left, top }}
      >
        {rows}
      </div>
    </>,
    document.body,
  );
}

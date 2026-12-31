import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './ConversationActionsSheet.css';

/**
 * One responsive action drawer for regular provider/customer and guest chats.
 * Callers supply only their existing authorized actions. Native modal dialog
 * provides background inertness and keyboard focus containment; selection
 * closes before opening the chosen existing panel, never stacking overlays.
 */
export default function ConversationActionsSheet({
  open, onClose, conversationName, subtitle, initials, isGuest = false,
  isOnline = false, avatarUrl, groups = [], title, emptyMessage,
}) {
  const { t } = useTranslation();
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const triggerRef = useRef(null);
  const headingId = useId();
  const closeCallback = useRef(onClose);
  closeCallback.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    triggerRef.current = document.activeElement;
    if (!dialog.open) dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => { if (dialog.open) dialog.close(); };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const dismiss = () => {
    dialogRef.current?.close();
    closeCallback.current?.();
    // Focus only on dismissal. Choosing an action may open another modal
    // or focus the composer and must not have its focus stolen.
    requestAnimationFrame(() => triggerRef.current?.focus?.({ preventScroll: true }));
  };

  const select = (item) => {
    if (item.disabled || !item.onSelect) return;
    dialogRef.current?.close();
    closeCallback.current?.();
    item.onSelect();
  };

  const heading = title || t('msgActions.title');
  const avatarText = initials || String(conversationName || '?').trim().split(/\s+/).filter(Boolean).slice(0,2).map(word=>word.charAt(0).toUpperCase()).join('') || '?';

  return createPortal(
    <dialog
      ref={dialogRef}
      className="conversation-actions-sheet"
      aria-labelledby={headingId}
      aria-modal="true"
      onCancel={(event)=>{event.preventDefault();dismiss();}}
      onClick={(event)=>{
        if(event.target!==event.currentTarget)return;
        const r=event.currentTarget.getBoundingClientRect();
        if(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom)dismiss();
      }}
      data-track-private
    >
      <div className="conversation-actions-handle" aria-hidden="true" />
      <header className="conversation-actions-header">
        <span className={`conversation-actions-avatar${isGuest ? ' is-guest' : ''}`} aria-hidden="true">
          {avatarUrl ? <img src={avatarUrl} alt="" onError={e=>{e.currentTarget.hidden=true;}} /> : null}
          <span>{avatarText}</span>
          {isOnline&&<i className="conversation-actions-online" />}
        </span>
        <div className="conversation-actions-heading">
          <h2 id={headingId}>{heading}</h2>
          <p>{[conversationName,subtitle].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" className="conversation-actions-close" ref={closeRef} onClick={dismiss} aria-label={t('common.close')} data-track-private>
          <X size={24} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </header>
      <div className="conversation-actions-content">
        {groups.filter(group=>group.items?.length).map((group,index)=>(
          <section key={group.id||index} className="conversation-actions-section" aria-label={group.label}>
            {group.label&&<h3>{group.label}</h3>}
            <div className={`conversation-actions-group conversation-actions-group--${group.layout==='list'?'list':'grid'}`}>
              {group.items.map(item=>{
                const Icon=item.icon;
                return <button
                  key={item.id}
                  type="button"
                  className={['conversation-actions-item',item.wide?'is-wide':'',item.danger?'is-danger':'',item.selected?'is-selected':'',item.description?'has-description':''].filter(Boolean).join(' ')}
                  data-conversation-action={item.id}
                  aria-pressed={typeof item.selected==='boolean'?item.selected:undefined}
                  disabled={Boolean(item.disabled)}
                  onClick={()=>select(item)}
                  data-track-private
                >
                  {Icon&&<Icon size={19} strokeWidth={1.8} aria-hidden="true" />}
                  <span className="conversation-actions-item-text"><strong>{item.label}</strong>{item.description&&<small>{item.description}</small>}</span>
                  {item.chevron!==false&&!item.description&&<ChevronRight className="conversation-actions-chevron" size={15} strokeWidth={1.9} aria-hidden="true" />}
                </button>;
              })}
            </div>
          </section>
        ))}
        {emptyMessage&&!groups.some(group=>group.items?.length) && <p className="conversation-actions-empty" role="status">{emptyMessage}</p>}
      </div>
    </dialog>,
    document.body
  );
}

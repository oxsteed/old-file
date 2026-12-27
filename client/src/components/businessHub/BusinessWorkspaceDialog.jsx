import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { trapDialogFocus } from '../../utils/dialogFocus';
import { registerDialog, unregisterDialog, isTopDialog } from '../attention/dialogStack';

// Preserve the workspace's own surfaces; this is not a global shell/dialog
// rewrite. Headings receive initial focus rather than opening mobile keyboards.
export default function BusinessWorkspaceDialog({ title, children, onClose, busy = false, dirty = false }) {
  const { t } = useTranslation();
  const { t: at } = useTranslation('attention');
  const id = useId();
  const dialogId = `workspace-dialog-${id}`;
  const panel = useRef(null);
  const heading = useRef(null);
  const overlay = useRef(null);
  const trigger = useRef(null);
  const confirmReturn = useRef(null);
  const backdropStart = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const current = useRef({ onClose, busy, dirty, confirmDiscard });
  current.current = { onClose, busy, dirty, confirmDiscard };
  const dismiss = useCallback(() => {
    if (current.current.busy) return;
    if (current.current.dirty) { confirmReturn.current = document.activeElement; setConfirmDiscard(true); }
    else current.current.onClose();
  }, []);
  useLayoutEffect(() => {
    trigger.current = document.activeElement;
    registerDialog(dialogId);
    heading.current?.focus({ preventScroll: true });
    return () => {
      unregisterDialog(dialogId);
      if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
      else document.querySelector('[data-workspace-dialog-fallback]')?.focus({ preventScroll: true });
    };
  }, [dialogId]);
  useLayoutEffect(() => {
    if (!confirmDiscard && confirmReturn.current) {
      const previous = confirmReturn.current;
      confirmReturn.current = null;
      if (previous.isConnected && !previous.disabled) previous.focus({ preventScroll: true });
      else heading.current?.focus({ preventScroll: true });
    }
  }, [confirmDiscard]);
  useEffect(() => {
    const onKey = event => {
      if (!isTopDialog(dialogId)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      } else if (event.key === 'Tab' && event.shiftKey && document.activeElement === heading.current) {
        const tabbable = [...panel.current.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(el => !el.hidden && el.getClientRects().length > 0);
        event.preventDefault(); (tabbable.at(-1) || heading.current).focus({ preventScroll: true });
      } else trapDialogFocus(event, panel.current);
    };
    const onFocus = event => {
      if (isTopDialog(dialogId) && panel.current && !panel.current.contains(event.target)) heading.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocus, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocus, true);
    };
  }, [dialogId, dismiss]);
  // visualViewport coordinates are relative to the layout viewport. Keep the
  // panel inside the actual visible viewport when a keyboard pans/resizes it.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const el = overlay.current;
      if (!el) return;
      el.style.setProperty('--bh-visible-height', `${viewport.height}px`);
      el.style.setProperty('--bh-visible-top', `${viewport.offsetTop}px`);
      el.style.setProperty('--bh-visible-width', `${viewport.width}px`);
      el.style.setProperty('--bh-visible-left', `${viewport.offsetLeft}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
  return (
    <div ref={overlay} className="bh-modal-overlay bh-workspace-dialog"
      onPointerDown={event => { backdropStart.current = event.isPrimary && event.button === 0 && event.target === event.currentTarget; }}
      onPointerCancel={() => { backdropStart.current = false; }}
      onPointerUp={event => {
        const backdrop = backdropStart.current && event.isPrimary && event.button === 0 && event.target === event.currentTarget;
        backdropStart.current = false;
        if (backdrop) {
          event.preventDefault();
          event.stopPropagation();
          // Supplementary pointer dismissal; keyboard users have the
          // explicit close/cancel buttons and Escape inside the dialog.
          // Let the pointer gesture finish before unmounting the overlay.
          const element = overlay.current;
          setTimeout(() => { if (overlay.current === element && element?.isConnected) dismiss(); }, 0);
        }
      }}>
      <div ref={panel} className="bh-modal" role="dialog" tabIndex={-1} aria-modal={confirmDiscard ? undefined : true} aria-labelledby={`${dialogId}-title`} aria-busy={busy || undefined}>
        <header className="bh-dialog-header" aria-hidden={confirmDiscard || undefined}>
          <h2 id={`${dialogId}-title`} ref={heading} tabIndex={-1}>{title}</h2>
          <button type="button" className="bh-btn bh-dialog-close" aria-label={t('common.close')} disabled={busy || confirmDiscard} onClick={dismiss} data-track-private>×</button>
        </header>
        <fieldset className="bh-dialog-body" aria-hidden={confirmDiscard || undefined} disabled={busy || confirmDiscard} onClickCapture={event => {
          // Existing Cancel actions become the same guarded exit as Escape/X.
          // Save-success closes through the caller and never asks to discard.
          const control = event.target.closest('[data-workspace-dialog-cancel]');
          if (control) { event.preventDefault(); event.stopPropagation(); dismiss(); }
        }}>{typeof children === 'function' ? children(dismiss) : children}</fieldset>
        {confirmDiscard && <BusinessWorkspaceDiscardDialog title={at('actions.confirmDiscard')} onKeep={() => setConfirmDiscard(false)} onDiscard={() => { setConfirmDiscard(false); current.current.onClose(); }} />}
      </div>
    </div>
  );
}
function BusinessWorkspaceDiscardDialog({ title, onKeep, onDiscard }) {
  const { t } = useTranslation('attention');
  const id = useId();
  const dialogId = `workspace-discard-${id}`;
  const panel = useRef(null);
  const keep = useRef(null);
  const callbacks = useRef({ onKeep, onDiscard });
  callbacks.current = { onKeep, onDiscard };
  useLayoutEffect(() => {
    const previous = document.activeElement;
    registerDialog(dialogId);
    keep.current?.focus();
    return () => {
      unregisterDialog(dialogId);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [dialogId]);
  useEffect(() => {
    const key = event => {
      if (!isTopDialog(dialogId)) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); callbacks.current.onKeep(); }
      else trapDialogFocus(event, panel.current);
    };
    const focus = event => {
      if (isTopDialog(dialogId) && !panel.current?.contains(event.target)) keep.current?.focus({ preventScroll: true });
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('focusin', focus, true);
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('focusin', focus, true); };
  }, [dialogId]);
  return <div className="bh-discard-overlay"><div ref={panel} className="bh-modal bh-discard-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${dialogId}-title`}>
    <h2 id={`${dialogId}-title`}>{title}</h2>
    <div className="bh-modal-actions"><button type="button" className="bh-btn" ref={keep} onClick={onKeep} data-track-private>{t('attention:actions.keepEditing')}</button><button type="button" className="bh-btn danger" onClick={onDiscard} data-track-private>{t('attention:actions.discardChanges')}</button></div>
  </div></div>;
}

export function WorkspaceDialogLoading({ onClose }) {
  const { t } = useTranslation();
  return <BusinessWorkspaceDialog title={t('businessHub.rooms.loadingWorkspace')} onClose={onClose}>
    <p role="status">{t('businessHub.rooms.loadingWorkspace')}</p>
    <div className="bh-modal-actions"><button type="button" className="bh-btn" data-workspace-dialog-cancel data-track-private>{t('businessHub.btnCancel')}</button></div>
  </BusinessWorkspaceDialog>;
}

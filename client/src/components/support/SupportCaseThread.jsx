import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SUPPORT_DESTINATIONS, supportCasePath } from '../../shared/supportDestinations';
import { activeSupportSlaTargets } from './supportSlaPresentation.mjs';
import { createMessageRequestId } from '../../lib/messageRequestId';

// One Case thread (Phase 2): the shared conversation surface for a
// support case, used by the signed-in case page and the guest case
// page. The case number appears exactly once, in the header; the
// strip under it carries the linked record and a status pill whose
// dropdown holds ACTIONS, not raw statuses: "Mark resolved" while
// the case is open, "Reopen this case" once it is closed. Pending is
// never user-set; when staff replied last the pill reads "Waiting
// for your reply". Reopen keeps the same case and thread; on the
// staff side the case returns to the shared queue unassigned.
export function caseStatusKey(caseData) {
  if (!caseData) return 'statusUnknown';
  if (caseData.status === 'resolved') return 'statusResolved';
  if (caseData.status === 'closed') return 'statusClosed';
  if (caseData.reopened) return 'statusReopened';
  if (caseData.status === 'waiting_for_customer') return 'statusWaitingReply';
  if (caseData.status === 'in_progress') return 'statusInProgress';
  if(caseData.status==='open')return 'statusOpen';
  if(caseData.status==='assigned')return 'statusAssigned';
  if(caseData.status==='pending')return 'statusPending';
  if(caseData.status==='waiting_for_agent')return 'statusWaitingAgent';
  if(caseData.status==='escalated')return 'statusEscalated';
  if(caseData.status==='merged')return 'statusMerged';
  if(caseData.status==='reopened')return 'statusReopened';
  return 'statusUnknown';
}

export default function SupportCaseThread({ caseData, messages, adapter, onCaseChange }) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const requestIdRef=useRef(null),actionLock=useRef(false);
  const menuRef=useRef(null),menuButton=useRef(null),menuAction=useRef(null);
  const replyId=useId();
  const threadEndRef = useRef(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages?.length]);

  const terminal = caseData.status === 'resolved' || caseData.status === 'closed';
  const actionable=terminal||['open','assigned','in_progress','waiting_for_customer','waiting_for_agent','pending','escalated','reopened'].includes(caseData.status);
  useEffect(()=>{
    if(!menuOpen)return;menuAction.current?.focus();
    const close=e=>{if(e.type==='keydown'&&e.key==='Escape'){e.preventDefault();setMenuOpen(false);menuButton.current?.focus();}else if(e.type==='pointerdown'&&!menuRef.current?.contains(e.target))setMenuOpen(false);};
    document.addEventListener('keydown',close);document.addEventListener('pointerdown',close);
    return()=>{document.removeEventListener('keydown',close);document.removeEventListener('pointerdown',close);};
  },[menuOpen]);

  const formatDateTime = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(i18n.language || undefined);
  };

  async function send(event) {
    event.preventDefault();
    const content=draft.trim();
    if (!content||actionLock.current||terminal||!actionable) return;
    actionLock.current=true;
    if(requestIdRef.current?.content!==content)requestIdRef.current={content,id:createMessageRequestId()};
    setBusy(true);
    setError('');
    try {
      await adapter.reply(content,requestIdRef.current.id);
      requestIdRef.current=null;
      setDraft('');
    } catch {
      setError(t('support.hub.replyFailed'));
    } finally {
      actionLock.current=false;setBusy(false);
    }
  }

  async function runAction(action) {
    if(actionLock.current||!actionable)return;
    actionLock.current=true;setMenuOpen(false);
    setActionBusy(true);
    setError('');
    try {
      const updated = action === 'reopen' ? await adapter.reopen() : await adapter.resolve();
      if (updated) onCaseChange(updated);
    } catch {
      setError(t('support.hub.actionFailed'));
    } finally {
      actionLock.current=false;setActionBusy(false);menuButton.current?.focus();
    }
  }

  return (
    <section className="ox-account-panel ox-support-thread">
      <div className="ox-support-thread-header flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="ox-account-heading">
            {t('support.hub.caseNumber', { number: caseData.case_number })}
          </h1>
          <p className="mt-1 text-sm text-fg-slate">{caseData.subject}</p>
        </div>
        <div ref={menuRef} className="relative">
          <button
            ref={menuButton}
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={actionBusy||busy||!actionable}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-line-slate-700 bg-surf-slate-900 px-4 py-2 text-sm font-semibold text-fg-white"
            data-track-private
          >
            {t(`support.hub.${caseStatusKey(caseData)}`)}
            <span aria-hidden="true">▾</span>
          </button>
          {menuOpen && (
            <div role="menu" className="ox-support-status-menu">
              {terminal ? (
                <button
                  type="button"
                  role="menuitem" ref={menuAction}
                  onClick={() => runAction('reopen')}
                  className="block w-full min-h-[44px] rounded-lg px-3 py-2 text-left text-sm text-fg-white hover:bg-surf-slate-800"
                  data-track-private
                >
                  {t('support.hub.reopenCase')}
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem" ref={menuAction}
                  onClick={() => runAction('resolve')}
                  className="block w-full min-h-[44px] rounded-lg px-3 py-2 text-left text-sm text-fg-white hover:bg-surf-slate-800"
                  data-track-private
                >
                  {t('support.hub.markResolved')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {activeSupportSlaTargets(caseData).length > 0 && (
        <ul className="mt-3 text-sm text-fg-slate">
          {activeSupportSlaTargets(caseData).map(({kind,target}) => (
            <li key={kind} data-sla-obligation={kind}>{t(`support.workspace.${kind}`)} · {t('support.workspace.dueAt')}: <time dateTime={target}>{formatDateTime(target)}</time></li>
          ))}
        </ul>
      )}

      {caseData.linked_id && (
        <p className="mt-3 text-sm text-fg-slate">
          {t('support.hub.linkedRecord', {
            type: t(`support.hub.linkedTypes.${['job', 'order', 'booking', 'restaurant_support_case'].includes(caseData.linked_type) ? caseData.linked_type : 'record'}`),
            id: caseData.linked_id,
          })}
        </p>
      )}

      {error && (
        <p className="mt-4 rounded-xl border border-line-red-800/85 bg-red-500/14 p-3 text-sm text-fg-red-strong" role="alert">{error}</p>
      )}

      <ol className="mt-6 space-y-3">
        {(messages || []).map((message) => (
          <li
            key={message.id}
            className={`ox-support-message ${message.is_from_admin?'ox-support-message--staff':'ox-support-message--customer'}`}
          >
            <p className="text-xs text-fg-slate">
              {message.is_from_admin ? t('support.hub.staffSender') : (message.sender_name || t('support.hub.youSender'))}
              {message.created_at ? ` · ${formatDateTime(message.created_at)}` : ''}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-fg-white">{message.content}</p>
            {message.attachment_url && (
              <a href={message.attachment_url} target="_blank" rel="noreferrer"
                className="mt-2 inline-block underline text-sm text-fg-white" data-track-private>
                {message.attachment_name || message.content}
              </a>
            )}
          </li>
        ))}
      </ol>
      <div ref={threadEndRef} />

      {terminal ? (
        <p className="mt-6 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4 text-sm text-fg-slate" role="status">
          {t('support.hub.caseClosedNote')}
        </p>
      ) : !actionable?<div role="status" className="ox-account-state">
        {t(caseData.status === 'merged' ? 'support.hub.statusMerged' : 'support.hub.statusUnknown')}
        {caseData.status === 'merged' && (
          <Link data-track-private className="ox-account-action ox-account-action--secondary"
            to={caseData.merged_into_case_id ? supportCasePath(caseData.merged_into_case_id) : SUPPORT_DESTINATIONS.hub}>
            {t(caseData.merged_into_case_id ? 'support.hub.viewCase' : 'support.hub.newCase')}
          </Link>
        )}
      </div>: (
        <form data-mobile-composer="dock" onSubmit={send} className="mt-6 space-y-3" data-track-private>
          <label htmlFor={replyId} className="block text-sm text-fg-white">{t('support.hub.replyLabel')}
            <textarea
              id={replyId}
              rows={4}
              maxLength={5000}
              value={draft}
              disabled={busy||actionBusy}
              onChange={(event) => setDraft(event.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-400"
            />
          </label>
          <button
            type="submit"
            disabled={busy || actionBusy || !draft.trim()}
            className="ox-account-action ox-account-action--primary"
            data-track-private
          >
            {busy ? t('support.hub.sending') : t('support.hub.sendReply')}
          </button>
        </form>
      )}
    </section>
  );
}

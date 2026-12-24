import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  if (!caseData) return 'statusOpen';
  if (caseData.status === 'resolved') return 'statusResolved';
  if (caseData.status === 'closed') return 'statusClosed';
  if (caseData.reopened) return 'statusReopened';
  if (caseData.status === 'waiting_for_customer') return 'statusWaitingReply';
  if (caseData.status === 'in_progress') return 'statusInProgress';
  return 'statusOpen';
}

export default function SupportCaseThread({ caseData, messages, adapter, onCaseChange }) {
  const { t, i18n } = useTranslation();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const requestIdRef = useRef(null);
  if (!requestIdRef.current) requestIdRef.current = createMessageRequestId();
  const threadEndRef = useRef(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages?.length]);

  const terminal = caseData.status === 'resolved' || caseData.status === 'closed';

  const formatDateTime = (value) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(i18n.language || undefined);
  };

  async function send(event) {
    event.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await adapter.reply(draft.trim(), requestIdRef.current);
      requestIdRef.current = createMessageRequestId();
      setDraft('');
    } catch {
      setError(t('support.hub.replyFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action) {
    setMenuOpen(false);
    setActionBusy(true);
    setError('');
    try {
      const updated = action === 'reopen' ? await adapter.reopen() : await adapter.resolve();
      if (updated) onCaseChange(updated);
    } catch {
      setError(t('support.hub.actionFailed'));
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-fg-white">
            {t('support.hub.caseNumber', { number: caseData.case_number })}
          </h1>
          <p className="mt-1 text-sm text-fg-slate">{caseData.subject}</p>
        </div>
        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={actionBusy}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-line-slate-700 bg-surf-slate-900 px-4 py-2 text-sm font-semibold text-fg-white"
            data-track-private
          >
            {t(`support.hub.${caseStatusKey(caseData)}`)}
            <span aria-hidden="true">▾</span>
          </button>
          {menuOpen && (
            <div role="menu" className="absolute right-0 z-10 mt-2 w-56 rounded-xl border border-line-slate-700 bg-surf-slate-900 p-1 shadow-lg">
              {terminal ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction('reopen')}
                  className="block w-full min-h-[44px] rounded-lg px-3 py-2 text-left text-sm text-fg-white hover:bg-surf-slate-800"
                  data-track-private
                >
                  {t('support.hub.reopenCase')}
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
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
            className={`max-w-[85%] rounded-2xl p-4 ${message.is_from_admin ? 'border border-line-slate-700 bg-surf-slate-900' : 'ml-auto bg-orange-500/10 border border-line-orange-400/40'}`}
          >
            <p className="text-xs text-fg-slate">
              {message.is_from_admin ? t('support.hub.staffSender') : (message.sender_name || t('support.hub.youSender'))}
              {message.created_at ? ` · ${formatDateTime(message.created_at)}` : ''}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm text-fg-white">{message.content}</p>
          </li>
        ))}
      </ol>
      <div ref={threadEndRef} />

      {terminal ? (
        <p className="mt-6 rounded-2xl border border-line-slate-700 bg-surf-slate-900 p-4 text-sm text-fg-slate" role="status">
          {t('support.hub.caseClosedNote')}
        </p>
      ) : (
        <form onSubmit={send} className="mt-6 space-y-3" data-track-private>
          <label htmlFor="case-reply" className="block text-sm text-fg-white">{t('support.hub.replyLabel')}
            <textarea
              id="case-reply"
              rows={4}
              maxLength={5000}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              className="mt-1 w-full min-h-[44px] rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-fg-white placeholder:text-fg-slate-muted focus:outline-none focus:border-line-orange-400"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="min-h-[44px] rounded-xl bg-solid-orange hover:bg-solid-orange-hover px-5 py-2.5 font-semibold text-on-solid disabled:opacity-85"
            data-track-private
          >
            {busy ? t('support.hub.sending') : t('support.hub.sendReply')}
          </button>
        </form>
      )}
    </div>
  );
}

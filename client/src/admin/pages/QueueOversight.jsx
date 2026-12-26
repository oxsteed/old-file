import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ListChecks } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { adminDate } from '../lib/formatters';

// Slice C item 33 (Q11): queue oversight. One view for the support,
// incident, and compliance queues: owner, age, age since last owner
// action, escalation band, and closure checklist state per row. A
// close is rejected by the server when a required closure condition
// is missing, with the missing condition named; the UI shows the
// checklist before the close is attempted.

const QUEUES = ['support', 'incident', 'compliance'];
const BAND_LABELS = { 1: 'band1', 2: 'band2', 3: 'band3', 4: 'band4' };

function formatAge(ms) {
  if (ms == null || Number.isNaN(ms)) return '—';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export default function QueueOversight() {
  const { t } = useTranslation();
  const [queue, setQueue] = useState('support');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [expandedId, setExpandedId] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const [checklistLoading, setChecklistLoading] = useState(false);
  const [action, setAction] = useState(null); // 'close' | 'reopen' | 'reassign' | 'escalate' | 'verify'
  const [closingNote, setClosingNote] = useState('');
  const [moneyReference, setMoneyReference] = useState('');
  const [reason, setReason] = useState('');
  const [toOwnerId, setToOwnerId] = useState('');
  const [stepupChallengeId, setStepupChallengeId] = useState('');
  const [stepupCode, setStepupCode] = useState('');
  const [rootCause, setRootCause] = useState('');
  const [moneyAccountedFor, setMoneyAccountedFor] = useState(false);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState(null);

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get(`/admin/queues/${queue}`, {
      params: { overdue: overdueOnly ? '1' : '0' }, signal,
    });
    return { items: payload.items || [] };
  }, [queue, overdueOnly]);

  const items = data?.items ?? [];

  const loadChecklist = useCallback(async (itemId) => {
    setChecklistLoading(true);
    try {
      const { data: payload } = await adminApi.get(`/admin/queues/${queue}/${itemId}/checklist`);
      setChecklist(payload.checklist);
    } catch (err) {
      setChecklist(null);
    } finally {
      setChecklistLoading(false);
    }
  }, [queue]);

  useEffect(() => {
    setExpandedId(null);
    setChecklist(null);
    setAction(null);
  }, [queue, overdueOnly]);

  const toggleExpand = (item) => {
    if (expandedId === String(item.id)) {
      setExpandedId(null);
      setChecklist(null);
      setAction(null);
      return;
    }
    setExpandedId(String(item.id));
    setAction(null);
    setActionError(null);
    loadChecklist(item.id);
  };

  const resetActionForm = () => {
    setClosingNote('');
    setMoneyReference('');
    setReason('');
    setToOwnerId('');
    setStepupChallengeId('');
    setStepupCode('');
    setRootCause('');
    setMoneyAccountedFor(false);
  };

  const runAction = async (item) => {
    setActing(true);
    setActionError(null);
    try {
      if (action === 'close') {
        await adminApi.post(`/admin/queues/${queue}/${item.id}/close`, {
          closingNote,
          moneyReference: moneyReference || undefined,
          // ADMIN-B5: support closes record a root cause.
          ...(queue === 'support' ? { rootCause: rootCause || undefined } : {}),
          ...(queue === 'compliance'
            ? { stepup: { challengeId: stepupChallengeId, code: stepupCode } }
            : {}),
        });
      } else if (action === 'reopen') {
        await adminApi.post(`/admin/queues/${queue}/${item.id}/reopen`, { reason });
      } else if (action === 'reassign') {
        await adminApi.post(`/admin/queues/${queue}/${item.id}/reassign`, { toOwnerId, reason });
      } else if (action === 'escalate') {
        await adminApi.post(`/admin/queues/${queue}/${item.id}/escalate`, { reason });
      } else if (action === 'verify') {
        await adminApi.post(`/admin/queues/${queue}/${item.id}/verify`, {
          rootCause: rootCause || undefined,
          moneyAccountedFor: moneyAccountedFor || undefined,
        });
      }
      resetActionForm();
      setAction(null);
      setExpandedId(null);
      setChecklist(null);
      await reload();
    } catch (err) {
      const data = err.response?.data;
      setActionError(
        data?.missing
          ? `${data.error} (${data.missing.join(', ')})`
          : (data?.error || 'Operation failed.')
      );
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="p-8">
      <div className="flex items-center gap-3 mb-6">
        <ListChecks size={22} className="text-fg-orange-muted" />
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('adminQueueOversight.title')}</h1>
          <p className="text-fg-gray-muted text-sm mt-0.5">{t('adminQueueOversight.subtitle')}</p>
        </div>
      </div>

      <div className="flex gap-2 mb-4 flex-wrap items-center">
        {QUEUES.map(queueKey => (
          <button
            key={queueKey}
            onClick={() => setQueue(queueKey)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold capitalize transition ${
              queue === queueKey
                ? 'bg-solid-orange text-on-solid'
                : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white'
            }`}
          >
            {t(`adminQueueOversight.queue.${queueKey}`)}
          </button>
        ))}
        <label className="flex items-center gap-2 text-xs text-fg-gray-muted ml-2 cursor-pointer">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={e => setOverdueOnly(e.target.checked)}
            className="accent-orange-500"
          />
          {t('adminQueueOversight.overdueOnly')}
        </label>
      </div>

      <p className="text-xs text-fg-gray-muted mb-6">{t('adminQueueOversight.bandsNote')}</p>

      {error ? (
        <AdminErrorState onRetry={reload} />
      ) : loading ? (
        <div className="text-center py-16 text-fg-gray-muted">{t('common.loading')}</div>
      ) : items.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-fg-gray-muted font-medium">{t('adminQueueOversight.empty')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map(item => (
            <div key={item.id} className="bg-surf-gray-800 border border-line-gray-700 rounded-2xl p-5">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-2">
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                      item.overdue ? 'bg-surf-red-900 text-fg-red' : 'bg-surf-gray-700 text-fg-gray'
                    }`}>
                      {t(`adminQueueOversight.${BAND_LABELS[item.band] || 'band1'}`)}
                    </span>
                    <span className="text-xs px-2 py-0.5 bg-surf-gray-700 text-fg-gray-muted rounded-full capitalize">
                      {item.status}
                    </span>
                    {item.moneyInvolved && (
                      <span className="text-xs px-2 py-0.5 bg-surf-amber-900 text-fg-amber rounded-full">
                        {t('adminQueueOversight.moneyInvolved')}
                      </span>
                    )}
                    <span className="text-xs px-2 py-0.5 bg-surf-gray-700 text-fg-gray-muted rounded-full">
                      {t('adminQueueOversight.checklist', { met: item.checklist.met, total: item.checklist.total })}
                    </span>
                  </div>
                  <p className="font-semibold text-fg-white break-words">{item.title}</p>
                  <div className="flex items-center gap-4 mt-2 text-xs text-fg-gray-muted flex-wrap">
                    <span>
                      {t('adminQueueOversight.owner')}: <span className="text-fg-gray">{item.owner.name}</span>
                      {item.owner.unassigned && (
                        <span className="text-fg-amber-muted"> {t('adminQueueOversight.unassigned')}</span>
                      )}
                    </span>
                    <span>{t('adminQueueOversight.age')}: <span className="text-fg-gray">{formatAge(item.ageMs)}</span></span>
                    <span>{t('adminQueueOversight.sinceAction')}: <span className="text-fg-gray">{formatAge(item.sinceLastOwnerActionMs)}</span></span>
                    <span>{adminDate(item.openedAt)}</span>
                  </div>
                </div>
                <button
                  onClick={() => toggleExpand(item)}
                  className="px-3 py-1.5 bg-surf-gray-700 text-fg-gray text-xs font-semibold rounded-lg hover:bg-surf-gray-600 transition shrink-0"
                >
                  {expandedId === String(item.id) ? t('common.hide') : t('adminQueueOversight.manage')}
                </button>
              </div>

              {expandedId === String(item.id) && (
                <div className="mt-4 pt-4 border-t border-line-gray-700">
                  {checklistLoading ? (
                    <p className="text-xs text-fg-gray-muted">{t('common.loading')}</p>
                  ) : checklist ? (
                    <div className="mb-4">
                      <p className="text-xs font-semibold text-fg-gray mb-2">{t('adminQueueOversight.closureChecklist')}</p>
                      <ul className="space-y-1">
                        {checklist.conditions.map(condition => (
                          <li key={condition.key} className="text-xs flex gap-2">
                            <span className={condition.met ? 'text-fg-green-muted' : 'text-fg-red-muted'}>
                              {condition.met ? '✓' : '✗'}
                            </span>
                            <span className="text-fg-gray-muted">{condition.detail}</span>
                          </li>
                        ))}
                      </ul>
                      {checklist.secondPersonRequired && (
                        <p className="text-xs text-fg-amber-muted mt-2">{t('adminQueueOversight.secondPersonRequired')}</p>
                      )}
                    </div>
                  ) : null}

                  <div className="flex gap-2 flex-wrap mb-3">
                    {['close', 'reopen', 'reassign', 'escalate'].map(actionKey => (
                      <button
                        key={actionKey}
                        onClick={() => { setAction(actionKey); setActionError(null); }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                          action === actionKey
                            ? 'bg-solid-orange text-on-solid'
                            : 'bg-surf-gray-700 text-fg-gray hover:bg-surf-gray-600'
                        }`}
                      >
                        {t(`adminQueueOversight.action.${actionKey}`)}
                      </button>
                    ))}
                    {queue === 'incident' && (
                      <button
                        onClick={() => { setAction('verify'); setActionError(null); }}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition ${
                          action === 'verify'
                            ? 'bg-solid-orange text-on-solid'
                            : 'bg-surf-gray-700 text-fg-gray hover:bg-surf-gray-600'
                        }`}
                      >
                        {t('adminQueueOversight.action.verify')}
                      </button>
                    )}
                  </div>

                  {action === 'close' && (
                    <div className="space-y-2">
                      <textarea
                        value={closingNote}
                        onChange={e => setClosingNote(e.target.value)}
                        rows={3}
                        maxLength={2000}
                        placeholder={t('adminQueueOversight.closingNotePh')}
                        className="w-full px-3 py-2.5 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 resize-none"
                      />
                      <input
                        type="text"
                        value={moneyReference}
                        onChange={e => setMoneyReference(e.target.value)}
                        maxLength={200}
                        placeholder={t('adminQueueOversight.moneyReferencePh')}
                        className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                      />
                      {queue === 'support' && (
                        <input
                          type="text"
                          value={rootCause}
                          onChange={e => setRootCause(e.target.value)}
                          maxLength={2000}
                          placeholder={t('adminQueueOversight.rootCausePh')}
                          className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                        />
                      )}
                      {queue === 'compliance' && (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={stepupChallengeId}
                            onChange={e => setStepupChallengeId(e.target.value)}
                            placeholder={t('adminQueueOversight.stepupChallengePh')}
                            className="flex-1 px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                          />
                          <input
                            type="text"
                            value={stepupCode}
                            onChange={e => setStepupCode(e.target.value)}
                            placeholder={t('adminQueueOversight.stepupCodePh')}
                            className="w-32 px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                          />
                        </div>
                      )}
                    </div>
                  )}
                  {(action === 'reopen' || action === 'escalate') && (
                    <textarea
                      value={reason}
                      onChange={e => setReason(e.target.value)}
                      rows={2}
                      maxLength={2000}
                      placeholder={t('adminQueueOversight.reasonPh')}
                      className="w-full px-3 py-2.5 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 resize-none"
                    />
                  )}
                  {action === 'reassign' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={toOwnerId}
                        onChange={e => setToOwnerId(e.target.value)}
                        placeholder={t('adminQueueOversight.newOwnerPh')}
                        className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                      />
                      <textarea
                        value={reason}
                        onChange={e => setReason(e.target.value)}
                        rows={2}
                        maxLength={2000}
                        placeholder={t('adminQueueOversight.reasonPh')}
                        className="w-full px-3 py-2.5 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 resize-none"
                      />
                    </div>
                  )}
                  {action === 'verify' && (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={rootCause}
                        onChange={e => setRootCause(e.target.value)}
                        maxLength={2000}
                        placeholder={t('adminQueueOversight.rootCausePh')}
                        className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500"
                      />
                      <label className="flex items-center gap-2 text-xs text-fg-gray cursor-pointer">
                        <input
                          type="checkbox"
                          checked={moneyAccountedFor}
                          onChange={e => setMoneyAccountedFor(e.target.checked)}
                          className="accent-orange-500"
                        />
                        {t('adminQueueOversight.moneyAccountedFor')}
                      </label>
                    </div>
                  )}

                  {action && (
                    <div className="mt-3">
                      {actionError && (
                        <p className="text-xs text-fg-red-muted mb-2">{actionError}</p>
                      )}
                      <button
                        onClick={() => runAction(item)}
                        disabled={acting}
                        className="px-4 py-2 bg-solid-orange text-on-solid text-xs font-semibold rounded-lg hover:bg-solid-orange-hover disabled:opacity-85 transition"
                      >
                        {acting ? '...' : t('adminQueueOversight.confirmAction')}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

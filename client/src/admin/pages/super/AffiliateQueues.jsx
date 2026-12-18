import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import ConfirmDialog from '../../lib/ConfirmDialog';

// G15-A6 + G15-B2 (D-904): one admin queue page for the three affiliate
// queues (correction requests, statement disputes, supplier escalations,
// including the 797 close handoff, which lands in the escalation queue).
// The lists are read-only under view_financials; deciding/resolving
// needs manage_financials server-side. Decisions notify the requester
// (G15-A7); the page only records the decision.
const QUEUES = {
  corrections: {
    list: '/affiliate/correction-requests',
    statuses: ['pending', 'approved', 'declined'],
    openStatus: 'pending',
  },
  disputes: {
    list: '/affiliate/statement-disputes',
    statuses: ['open', 'resolved', 'declined'],
    openStatus: 'open',
  },
  escalations: {
    list: '/affiliate/supplier-order-escalations',
    statuses: ['open', 'resolved'],
    openStatus: 'open',
  },
  // PART-A2 (D-2322): fraud-screened commissions held as 'disputed'.
  // Release returns the row to the normal payout claim; void is
  // terminal. A decision note is required (server-enforced too).
  held: {
    list: '/affiliate/disputed-commissions',
    statuses: ['disputed', 'released', 'voided'],
    openStatus: 'disputed',
  },
};

function formatDate(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return String(value);
  }
}

export default function AffiliateQueues() {
  const { t } = useTranslation();
  const [queue, setQueue] = useState('corrections');
  const [status, setStatus] = useState('pending');
  const [confirm, setConfirm] = useState(null);
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const queueDef = QUEUES[queue];

  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get(queueDef.list, {
      signal,
      params: status !== 'all' ? { status } : {},
    });
    return body?.data || [];
  }, [queue, status]);

  const rows = Array.isArray(data) ? data : [];

  useEffect(() => {
    setStatus(QUEUES[queue].openStatus);
  }, [queue]);

  const switchQueue = useCallback((next) => {
    setQueue(next);
    setStatus(QUEUES[next].openStatus);
    setNotice('');
    setActionError('');
    setConfirm(null);
  }, []);

  const setNote = useCallback((id, value) => {
    setNotes((prev) => ({ ...prev, [`${queue}:${id}`]: value }));
  }, [queue]);

  const runAction = useCallback(async (action) => {
    if (!action) return;
    setBusyId(action.row.id);
    setNotice('');
    setActionError('');
    try {
      if (action.queue === 'corrections') {
        await adminApi.post(`/affiliate/correction-requests/${action.row.id}/decide`, {
          decision: action.decision,
          note: action.note || undefined,
        });
      } else if (action.queue === 'disputes') {
        await adminApi.post(`/affiliate/statement-disputes/${action.row.id}/decide`, {
          decision: action.decision,
          note: action.note || undefined,
        });
      } else if (action.queue === 'held') {
        await adminApi.post(`/affiliate/disputed-commissions/${action.row.id}/decide`, {
          decision: action.decision,
          note: action.note,
        });
      } else {
        await adminApi.post(`/affiliate/supplier-order-escalations/${action.row.id}/resolve`, {
          decision_note: action.note || undefined,
        });
      }
      setConfirm(null);
      setNotice(t(action.queue === 'escalations' ? 'affiliateQueues.resolvedNotice' : 'affiliateQueues.decidedNotice'));
      setNotes((prev) => {
        const next = { ...prev };
        delete next[`${action.queue}:${action.row.id}`];
        return next;
      });
      reload();
    } catch (err) {
      setActionError(err?.response?.data?.error?.message || err?.message || t('affiliateQueues.actionFailed'));
    } finally {
      setBusyId(null);
    }
  }, [reload, t]);

  const actionsFor = (row) => {
    if (row.status !== queueDef.openStatus) return null;
    const note = notes[`${queue}:${row.id}`] || '';
    const buttons = [];
    if (queue === 'corrections') {
      buttons.push({ decision: 'approved', label: t('affiliateQueues.approve') });
      buttons.push({ decision: 'declined', label: t('affiliateQueues.decline') });
    } else if (queue === 'disputes') {
      buttons.push({ decision: 'resolved', label: t('affiliateQueues.resolve') });
      buttons.push({ decision: 'declined', label: t('affiliateQueues.decline') });
    } else if (queue === 'held') {
      buttons.push({ decision: 'released', label: t('affiliateQueues.release') });
      buttons.push({ decision: 'voided', label: t('affiliateQueues.void') });
    } else {
      buttons.push({ decision: 'resolved', label: t('affiliateQueues.resolve') });
    }
    return (
      <div className="mt-3 flex flex-col gap-2">
        <input
          value={note}
          onChange={(e) => setNote(row.id, e.target.value)}
          maxLength={500}
          placeholder={t('affiliateQueues.notePlaceholder')}
          className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5 text-sm text-white placeholder:text-gray-500"
        />
        <div className="flex gap-2">
          {buttons.map((b) => (
            <button
              key={b.decision}
              onClick={() => setConfirm({ queue, row, decision: b.decision, note })}
              disabled={busyId === row.id || (queue === 'held' && !note.trim())}
              className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-orange-500 text-white disabled:opacity-50"
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderRow = (row) => {
    let title = `#${row.id}`;
    let detail = '';
    if (queue === 'corrections') {
      title = `#${row.id} · ${row.referredFirstName || row.referredUserId || ''}`;
      detail = `${t('affiliateQueues.field.action')}: ${t(`affiliateQueues.action.${row.requestedAction}`)} · ${t('affiliateQueues.field.reason')}: ${row.reason || ''}`;
    } else if (queue === 'disputes') {
      title = `#${row.id} · ${t('affiliateQueues.field.payout')}: ${row.payout_id}`;
      detail = `${t('affiliateQueues.field.reason')}: ${row.reason || ''} · ${row.description || ''}`;
    } else if (queue === 'held') {
      title = `#${row.id} · ${t('affiliateQueues.field.partner')}: ${row.partnerFirstName || row.partnerId || ''}`;
      detail = `${t('affiliateQueues.field.commission')}: ${(Number(row.commissionCents || 0) / 100).toFixed(2)} · ${t('affiliateQueues.field.order')}: ${row.orderId}`;
    } else {
      title = `#${row.id} · ${t('affiliateQueues.field.order')}: ${row.order_id}`;
      detail = `${t('affiliateQueues.field.reason')}: ${row.reason || ''} · ${row.description || ''}`;
    }
    const raisedBy = row.raised_by_first_name || row.raisedBy || null;
    return (
      <div key={row.id} className="bg-slate-900 border border-slate-700 rounded-xl p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-white font-semibold">{title}</p>
            <p className="text-gray-400 text-sm">{detail}</p>
            <p className="text-gray-500 text-xs mt-1">
              {queue === 'held' && row.decision
                ? t(`affiliateQueues.status.${row.decision}`)
                : t(`affiliateQueues.status.${row.status}`)}
              {' · '}
              {formatDate(row.createdAt || row.created_at)}
              {raisedBy ? ` · ${t('affiliateQueues.field.raisedBy')}: ${raisedBy}` : ''}
              {row.decisionNote ? ` · ${row.decisionNote}` : ''}
              {queue === 'held' && row.decision ? ` · ${t(`affiliateQueues.status.${row.decision}`)}` : ''}
              {row.decision_note ? ` · ${row.decision_note}` : ''}
            </p>
          </div>
        </div>
        {actionsFor(row)}
      </div>
    );
  };

  return (
    <div className="p-6">
      <h1 className="text-white text-xl font-bold mb-1">
        {t('affiliateQueues.title')}
      </h1>
      <p className="text-gray-400 text-sm mb-4">
        {t('affiliateQueues.subtitle')}
      </p>

      <div className="flex gap-2 mb-4 flex-wrap">
        {Object.keys(QUEUES).map((key) => (
          <button
            key={key}
            onClick={() => switchQueue(key)}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${queue === key ? 'bg-orange-500 text-white' : 'bg-slate-800 text-gray-300 hover:bg-slate-700'}`}
          >
            {t(`affiliateQueues.tab.${key}`)}
          </button>
        ))}
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-slate-800 text-gray-300"
        >
          <option value="all">{t('affiliateQueues.filter.all')}</option>
          {queueDef.statuses.map((s) => (
            <option key={s} value={s}>{t(`affiliateQueues.status.${s}`)}</option>
          ))}
        </select>
      </div>

      {loading && <p className="text-gray-400">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={loadError?.message || t('affiliateQueues.loadFailed')} onRetry={reload} />
      )}
      {actionError && (
        <div className="mb-4 rounded border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {actionError}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          {notice}
        </div>
      )}
      {!loading && !loadError && rows.length === 0 && (
        <p className="text-gray-500">{t('affiliateQueues.empty')}</p>
      )}

      {!loading && !loadError && rows.length > 0 && (
        <div className="space-y-2">
          {rows.map(renderRow)}
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        title={t('affiliateQueues.confirmTitle')}
        message={t('affiliateQueues.confirmBody')}
        confirmLabel={confirm ? t(`affiliateQueues.${confirm.decision === 'approved' ? 'approve' : confirm.decision === 'resolved' ? 'resolve' : confirm.decision === 'released' ? 'release' : confirm.decision === 'voided' ? 'void' : 'decline'}`) : ''}
        onConfirm={() => runAction(confirm)}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}

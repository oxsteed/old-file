import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { useAuth } from '../../../hooks/useAuth';
import { useHasGrant } from '../../lib/GrantGuard';
import { formatAdminMinor } from '../../lib/creditAdminAmounts';
import { adminLocale, adminDateTime } from '../../lib/formatters';
import '../../../styles/CreditAdminExperience.css';
import './AffiliateQueues.css';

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

export default function AffiliateQueues() {
  const { user } = useAuth();
  return <AffiliateQueueWorkspace key={JSON.stringify([user?.id,user?.role])} />;
}
function AffiliateQueueWorkspace() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const grant = useHasGrant('manage_financials');
  const canWrite = grant.allowed === true && !grant.loading && !!user?.id;
  const currentPermission = useRef(false);
  currentPermission.current = canWrite;
  const lock = useRef(false);
  const [queue, setQueue] = useState('corrections');
  const [status, setStatus] = useState('pending');
  const [confirm, setConfirm] = useState(null);
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const queueDef = QUEUES[queue];

  const { data, loading: fetching, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get(queueDef.list, {
      signal,
      params: status !== 'all' ? { status } : {},
    });
    if (body?.success !== true || !Array.isArray(body.data)) throw new Error(t('affiliateQueues.loadFailed'));
    return { scope: queue + ":" + status, rows: body.data };
  }, [queue, status]);

  const scope = queue + ':' + status;
  const current = data?.scope === scope;
  const loading = fetching || (!current && !loadError);
  const rows = current && !loading && !loadError ? data.rows : [];
  const ownHeld = row => queue === 'held' && String(row.partnerId) === String(user?.id);
  const confirmed = confirm && canWrite && confirm.scope === scope && rows.some(row => row.status === queueDef.openStatus && !ownHeld(row) && JSON.stringify(row) === JSON.stringify(confirm.row));
  const switchQueue = useCallback((next) => {
    if (lock.current) return;
    setQueue(next);
    setStatus(QUEUES[next].openStatus);
    setNotice('');
    setActionError('');
    setConfirm(null);
    setNotes({});
  }, []);

  const setNote = useCallback((id, value) => {
    setNotes((prev) => ({ ...prev, [`${queue}:${id}`]: value }));
  }, [queue]);

  const runAction = async action => {
    if (!action || !confirmed || lock.current || !currentPermission.current || action.queue !== queue) return;
    lock.current = true;
    setBusyId(action.row.id);
    setNotice('');
    setActionError('');
    try {
      let result;
      if (action.queue === 'corrections') {
        result = await adminApi.post(`/affiliate/correction-requests/${action.row.id}/decide`, {
          decision: action.decision,
          note: action.note || undefined,
        });
      } else if (action.queue === 'disputes') {
        result = await adminApi.post(`/affiliate/statement-disputes/${action.row.id}/decide`, {
          decision: action.decision,
          note: action.note || undefined,
        });
      } else if (action.queue === 'held') {
        result = await adminApi.post(`/affiliate/disputed-commissions/${action.row.id}/decide`, {
          decision: action.decision,
          note: action.note,
        });
      } else {
        result = await adminApi.post(`/affiliate/supplier-order-escalations/${action.row.id}/resolve`, {
          decision_note: action.note || undefined,
        });
      }
      const returned = result?.data?.data;
      const expected = action.queue === 'held' ? returned?.decision : returned?.status;
      if (result?.data?.success !== true || String(returned?.id) !== String(action.row.id) || expected !== action.decision) throw new Error(t('affiliateQueues.actionFailed'));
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
      lock.current = false;
      setBusyId(null);
    }
  };

  const actionsFor = (row) => {
    if (!canWrite || row.status !== queueDef.openStatus) return null;
    if (ownHeld(row)) return <p className="ca-muted">{t('affiliateQueues.ownCommission')}</p>;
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
          aria-label={t('affiliateQueues.notePlaceholder')+' #'+row.id} disabled={busyId !== null}
          value={note}
          onChange={(e) => setNote(row.id, e.target.value)}
          maxLength={500}
          placeholder={t('affiliateQueues.notePlaceholder')}
          className="ca-input"
        />
        <div className="ca-actions">
          {buttons.map((b) => (
            <button
              key={b.decision}
              onClick={() => setConfirm({ queue, scope, row, decision: b.decision, note: note.trim() })}
              disabled={busyId !== null || (queue === 'held' && !note.trim())}
              className={b.decision==='voided' || b.decision==='declined' ? 'ca-danger' : 'ca-primary'}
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
      detail = `${t('affiliateQueues.field.commission')}: ${formatAdminMinor(row.commissionCents, 'USD', adminLocale(i18n.language))} · ${t('affiliateQueues.field.order')}: ${row.orderId}`;
    } else {
      title = `#${row.id} · ${t('affiliateQueues.field.order')}: ${row.order_id}`;
      detail = `${t('affiliateQueues.field.reason')}: ${row.reason || ''} · ${row.description || ''}`;
    }
    const raisedBy = row.raised_by_first_name || row.raisedBy || null;
    return (
      <div key={row.id} className="ca-card affiliate-queue-record">
        <div className="affiliate-queue-record-head">
          <div>
            <p className="ca-section-heading">{title}</p>
            <p className="text-fg-gray-muted text-sm">{detail}</p>
            <p className="text-fg-gray-muted text-xs mt-1">
              {queue === 'held' && row.decision
                ? t(`affiliateQueues.status.${row.decision}`)
                : t(`affiliateQueues.status.${row.status}`)}
              {' · '}
              {adminDateTime(row.createdAt || row.created_at)}
              {raisedBy ? ` · ${t('affiliateQueues.field.raisedBy')}: ${raisedBy}` : ''}
              {row.decisionNote ? ` · ${row.decisionNote}` : ''}
              {row.decision_note ? ` · ${row.decision_note}` : ''}
            </p>
          </div>
        </div>
        {actionsFor(row)}
      </div>
    );
  };

  return (
    <div className="credit-admin-experience affiliate-admin-queues">
      <h1 className="ca-heading">
        {t('affiliateQueues.title')}
      </h1>
      <p className="ca-muted">
        {t('affiliateQueues.subtitle')}
      </p>

      <div className="affiliate-queue-tabs">
        {Object.keys(QUEUES).map((key) => (
          <button
            key={key}
            onClick={() => switchQueue(key)} disabled={busyId !== null} aria-pressed={queue === key}
            className="ca-secondary"
          >
            {t(`affiliateQueues.tab.${key}`)}
          </button>
        ))}
        <select
          value={status}
          aria-label={t('affiliateQueues.filter.all')} disabled={busyId !== null} onChange={e=>{setConfirm(null);setNotes({});setStatus(e.target.value);}}
          className="ca-input affiliate-queue-filter"
        >
          {queue !== 'held' && <option value="all">{t('affiliateQueues.filter.all')}</option>}
          {queueDef.statuses.map((s) => (
            <option key={s} value={s}>{t(`affiliateQueues.status.${s}`)}</option>
          ))}
        </select>
      </div>

      {loading && <p className="ca-loading" role="status">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={loadError?.message || t('affiliateQueues.loadFailed')} onRetry={reload} />
      )}
      {actionError && (
        <div className="mb-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
          {actionError}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded border border-line-amber-500/65 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber">
          {notice}
        </div>
      )}
      {!loading && !loadError && rows.length === 0 && (
        <p className="ca-card ca-muted affiliate-queue-empty">{t('affiliateQueues.empty')}</p>
      )}

      {!loading && !loadError && rows.length > 0 && (
        <div className="space-y-2">
          <p className="ca-muted">{t('affiliateQueues.loadedRecords',{count:rows.length})}</p>{rows.map(renderRow)}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmed}
        title={t('affiliateQueues.confirmTitle')}
        message={confirm ? <div><p>{t('affiliateQueues.confirmBody')}</p><p>#{confirm.row.id} · {t('affiliateQueues.tab.'+confirm.queue)} · {t('affiliateQueues.status.'+confirm.decision)}</p>{confirm.queue==='held'&&<p>{formatAdminMinor(confirm.row.commissionCents,'USD',adminLocale(i18n.language))}</p>}{confirm.note&&<p>{confirm.note}</p>}</div> : ''}
        confirmLabel={confirm ? t(`affiliateQueues.${confirm.decision === 'approved' ? 'approve' : confirm.decision === 'resolved' ? 'resolve' : confirm.decision === 'released' ? 'release' : confirm.decision === 'voided' ? 'void' : 'decline'}`) : ''}
        onConfirm={() => runAction(confirm)}
        onClose={() => {if(!lock.current)setConfirm(null);}}
      />
    </div>
  );
}

import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import RsdPager, { serverErrorMessage } from '../lib/RsdPager';
import { adminDateTime } from '../lib/formatters';
import { reportCount, recordScope, statusTone } from '../lib/creditPaymentAdminView';
import '../../styles/CreditAdminExperience.css';
import '../../styles/CreditAdminPaymentPages.css';

// Webhook receipt recovery (finding 24): filters, total, pager. Stripe rows
// can be replayed; Didit rows carry an explicit cannot-replay state and can
// only be resolved. Resolve requires a note and moves the receipt to a
// distinct 'resolved' status: it never claims the event was processed.
// Async inbox rows also surface here: 'pending' is queued, 'failed' shows
// its next internal retry, and 'dead_letter' exhausted its attempts and
// needs an operator replay or resolve.
const PAGE_LIMIT = 50;

export default function WebhookReceipts() {
  const { t } = useTranslation();
  const [provider, setProvider] = useState('');
  const [status, setStatus] = useState('');
  const [eventType, setEventType] = useState('');
  const [account, setAccount] = useState('');
  const [restaurantId, setRestaurantId] = useState('');
  const [offset, setOffset] = useState(0);
  const [resolveNotes, setResolveNotes] = useState({});
  const lock = useRef(false);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null);

  const scope = JSON.stringify([provider, status, eventType, account, restaurantId, offset]);
  const restaurantValid = !restaurantId || (/^[1-9]\d*$/.test(restaurantId) && Number.isSafeInteger(Number(restaurantId)));
  const { data, loading: fetching, error: loadError, reload } = useAbortableFetch(async (signal) => {
    if (!restaurantValid) return { scope, receipts: [], total: null };
    const { data: body } = await adminApi.get('/admin/super/webhook-receipts', {
      signal,
      timeout: 15000,
      params: {
        ...(provider ? { provider } : {}),
        ...(status ? { status } : {}),
        ...(eventType ? { eventType } : {}),
        ...(account ? { account } : {}),
        ...(restaurantId ? { restaurantId } : {}),
        limit: PAGE_LIMIT,
        offset,
      },
    });
    if (!Array.isArray(body?.receipts)) throw new Error(t('adminWebhookReceipts.loadFailed'));
    return { scope, receipts: body.receipts, total: reportCount(body.total) };
  }, [provider, status, eventType, account, restaurantId, offset]);

  const current = scope === data?.scope;
  const loading = fetching || (!current && !loadError);
  const receipts = current && !loading && !loadError && restaurantValid ? data.receipts : [];
  const total = current && !loading && !loadError && restaurantValid ? data.total : null;
  const fields = ['id', 'provider', 'event_id', 'status', 'account_id', 'last_seen_at', 'attempts', 'canReplay'];
  const confirmed = confirm && receipts.find(row => recordScope(row, fields) === recordScope(confirm.receipt, fields) && row.status !== 'resolved' && row.status !== 'processed');
  const clearSelection = () => { setConfirm(null); setResolveNotes({}); };
  const applyFilter = (setter) => (event) => {
    if (lock.current) return;
    clearSelection();
    setter(event.target.value);
    setOffset(0);
  };

  const replay = async (receipt) => {
    if (lock.current || !confirmed || confirmed !== receipt || !receipt.canReplay || receipt.provider !== 'stripe') return;
    lock.current = true;
    setBusyId(receipt.id);
    setActionError('');
    setNotice('');
    try {
      const { data: body } = await adminApi.post(`/admin/super/webhook-receipts/${receipt.id}/replay`, {});
      if (body?.ok === true && body.code === 'replayed') setNotice(t('adminWebhookReceipts.replayDone'));
      else setActionError(body?.code || t('adminWebhookReceipts.actionFailed'));
      reload();
    } catch (err) {
      setActionError(serverErrorMessage(err, t('adminWebhookReceipts.actionFailed')));
    } finally {
      lock.current = false;
      setConfirm(null);
      setBusyId(null);
    }
  };

  const resolve = async (receipt, note) => {
    if (lock.current || !confirmed || confirmed !== receipt) return;
    if (!note?.trim()) {
      setActionError(t('adminWebhookReceipts.noteRequired'));
      return;
    }
    lock.current = true;
    setBusyId(receipt.id);
    setActionError('');
    setNotice('');
    try {
      const { data: body } = await adminApi.post(`/admin/super/webhook-receipts/${receipt.id}/resolve`, { note: note.trim() });
      if (body?.ok === true && body.code === 'resolved') {
        setNotice(t('adminWebhookReceipts.resolveDone'));
        setResolveNotes(prev => ({ ...prev, [receipt.id]: '' }));
      } else {
        setActionError(body?.code || t('adminWebhookReceipts.actionFailed'));
      }
      reload();
    } catch (err) {
      setActionError(serverErrorMessage(err, t('adminWebhookReceipts.actionFailed')));
    } finally {
      lock.current = false;
      setConfirm(null);
      setBusyId(null);
    }
  };

  return (
    <div className="credit-admin-experience ca-payment-workspace">
      <h1 className="ca-heading">{t('adminWebhookReceipts.title')}</h1>
      <p className="ca-muted">{t('adminWebhookReceipts.subtitle')}</p>
      <p className="mb-4 text-sm text-fg-amber">{t('adminWebhookReceipts.resolveWarning')}</p>

      <div className="ca-filter-bar">
        <label><span>{t('adminWebhookReceipts.allProviders')}</span><select value={provider} onChange={applyFilter(setProvider)} className="ca-input" disabled={busyId !== null}>
          <option value="">{t('adminWebhookReceipts.allProviders')}</option>
          <option value="stripe">stripe</option>
          <option value="didit">didit</option>
        </select></label>
        <label><span>{t('adminWebhookReceipts.allStatuses')}</span><select value={status} onChange={applyFilter(setStatus)} className="ca-input" disabled={busyId !== null}>
          <option value="">{t('adminWebhookReceipts.allStatuses')}</option>
          {['failed', 'pending', 'dead_letter', 'processing', 'resolved'].map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select></label>
        <label><span>{t('adminWebhookReceipts.eventTypePlaceholder')}</span><input value={eventType} onChange={applyFilter(setEventType)} placeholder={t('adminWebhookReceipts.eventTypePlaceholder')} className="ca-input" disabled={busyId !== null} /></label>
        <label><span>{t('adminWebhookReceipts.accountPlaceholder')}</span><input value={account} onChange={applyFilter(setAccount)} placeholder={t('adminWebhookReceipts.accountPlaceholder')} className="ca-input" disabled={busyId !== null} /></label>
        <label><span>{t('adminWebhookReceipts.restaurantIdPlaceholder')}</span><input value={restaurantId} onChange={applyFilter(setRestaurantId)} placeholder={t('adminWebhookReceipts.restaurantIdPlaceholder')} aria-invalid={!restaurantValid} inputMode="numeric" className="ca-input" disabled={busyId !== null} /></label>
      </div>

      {actionError && (
        <div className="mb-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{actionError}</div>
      )}
      {notice && (
        <div className="mb-4 rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</div>
      )}
      {!restaurantValid && <p className="ca-error" role="alert">{t('adminWebhookReceipts.invalidRestaurant')}</p>}
      {loading && <p className="ca-loading" role="status">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={serverErrorMessage(loadError, t('adminWebhookReceipts.loadFailed'))} onRetry={reload} />
      )}
      {restaurantValid && !loading && !loadError && receipts.length === 0 && (
        <p className="ca-card ca-empty ca-muted">{t('adminWebhookReceipts.empty')}</p>
      )}
      {!loading && !loadError && receipts.length > 0 && (
        <div className="space-y-3">
          {receipts.map((receipt) => (
            <div key={receipt.id} className="ca-card ca-list-card">
              <div className="ca-record-head">
                <span className="ca-record-title">{receipt.event_type}</span>
                <span className="ca-badge" data-tone={statusTone(receipt.status)}>{receipt.provider} · {receipt.status}</span>
              </div>
              <p className="mt-1 text-sm text-fg-gray-muted">
                {receipt.event_id}
                {receipt.account_id ? ` · ${t('adminWebhookReceipts.account', { id: receipt.account_id })}` : ''}
                {` · ${t('adminWebhookReceipts.attempts', { count: receipt.attempts })}`}
              </p>
              <p className="mt-1 text-xs text-fg-gray-muted">
                {adminDateTime(receipt.last_seen_at)}
                {receipt.destination ? ` · ${t('adminWebhookReceipts.destination', { destination: receipt.destination })}` : ''}
                {receipt.last_error ? ` · ${receipt.last_error}` : ''}
              </p>
              {receipt.status === 'failed' && receipt.next_attempt_at && (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                  {t('adminWebhookReceipts.nextAttempt', { when: adminDateTime(receipt.next_attempt_at) })}
                </p>
              )}
              {receipt.status === 'dead_letter' && (
                <p className="mt-1 text-xs text-red-700 dark:text-red-300">
                  {t('adminWebhookReceipts.deadLetter', { when: adminDateTime(receipt.dead_letter_at || receipt.last_seen_at) })}
                </p>
              )}
              {receipt.resolution_note && (
                <p className="mt-1 text-sm text-fg-gray">{t('adminWebhookReceipts.resolutionNote', { note: receipt.resolution_note })}</p>
              )}
              {receipt.status !== 'resolved' && receipt.status !== 'processed' && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {receipt.canReplay ? (
                    <button type="button" disabled={busyId !== null} onClick={() => setConfirm({ receipt, action: 'replay', title: t('adminWebhookReceipts.replay') })} className="ca-primary">
                      {t('adminWebhookReceipts.replay')}
                    </button>
                  ) : (
                    <span className="text-xs text-fg-amber">{t('adminWebhookReceipts.cannotReplay')}</span>
                  )}
                  <input
                    aria-label={`${t('adminWebhookReceipts.resolveNotePlaceholder')} · ${receipt.event_id}`}
                    value={resolveNotes[receipt.id] || ''}
                    onChange={(event) => setResolveNotes(prev => ({ ...prev, [receipt.id]: event.target.value }))} maxLength={1000}
                    placeholder={t('adminWebhookReceipts.resolveNotePlaceholder')}
                    className="ca-input" disabled={busyId !== null}
                  />
                  <button type="button" disabled={busyId !== null || !resolveNotes[receipt.id]?.trim()} onClick={() => setConfirm({ receipt, note: resolveNotes[receipt.id]?.trim(), action: 'resolve', title: t('adminWebhookReceipts.resolve') })} className="ca-secondary">
                    {t('adminWebhookReceipts.resolve')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {restaurantValid && !loading && !loadError && total !== null && (
        <RsdPager offset={offset} limit={PAGE_LIMIT} total={total} onPage={next => { if (!lock.current) { clearSelection(); setOffset(next); } }} />
      )}
      {confirmed && (
        <ConfirmDialog
          open
          title={confirm.title}
          message={<div><p>{confirm.action === 'resolve' ? t('adminWebhookReceipts.confirmResolve') : t('adminWebhookReceipts.confirmReplay')}</p><p className="break-all">{confirmed.event_id}</p>{confirm.note && <p>{confirm.note}</p>}</div>}
          confirmLabel={confirm.title}
          onClose={() => { if (!lock.current) setConfirm(null); }}
          onConfirm={async () => {
            if (confirm.action === 'replay') await replay(confirmed);
            else await resolve(confirmed, confirm.note);
          }}
        />
      )}
    </div>
  );
}

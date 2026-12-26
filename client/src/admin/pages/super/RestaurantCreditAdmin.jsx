import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CreditCard,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { adminMoney as money, adminCurrency, adminStatusTone } from './restaurantAdminMoney';
import { useRestaurantQueueDialog } from './useRestaurantQueueDialog';
import '../../../styles/FoodExperience.css';
import '../../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminQueues.css';
import adminApi from '../../../lib/adminApi';
import { SuggestDropdown } from '../../../components/SuggestDropdown';
import '../../lib/suggestDropdownAdmin.css';
import { formatCreditDateTime } from '../../../lib/creditDateTime';
import { createStableIdempotencyKeyStore } from './creditIdempotency';
import {
  AdminActionDialog,
  requestStepupChallengeCode,
  useCreditDialog,
} from './oxsteedCredit/shared';
import CreditFundingSubmissionsSection from './CreditFundingSubmissionsSection';

const PAGE_SIZE = 25;

function getErrorMessage(error, fallback, t) {
  return error?.response?.data?.message || error?.response?.data?.error || fallback || t('errors.generic');
}

function dateTime(value, t) {
  return formatCreditDateTime(
    value,
    value ? (t ? t('adminRestaurantCreditUnknownTime') : 'Unknown time') : (t ? t('adminRestaurantCreditNoActivity') : 'No activity yet'),
  );
}

function shortId(value) {
  if (!value) return '-';
  const text = String(value);
  return text.length > 14 ? `${text.slice(0, 8)}...${text.slice(-4)}` : text;
}

const STATUS_LABEL_KEYS = {
  active: 'adminRestaurantCreditStatusActive',
  suspended: 'adminRestaurantCreditStatusSuspended',
  closed: 'adminRestaurantCreditStatusClosed',
  pending: 'adminRestaurantCreditStatusPending',
  approved: 'adminRestaurantCreditStatusApproved',
  revoked: 'adminCreditApprovalStatusRevoked',
  cancelled: 'adminRestaurantCreditStatusCancelled',
  expired: 'adminRestaurantCreditStatusExpired',
  unknown: 'adminRestaurantCreditStatusUnknown',
};

function StatusBadge({ status }) {
  const { t } = useTranslation();
  const key = STATUS_LABEL_KEYS[String(status || 'unknown').toLowerCase()];
  return (
    <span className="admin-experience-status" data-tone={adminStatusTone(status)}>
      {key ? t(key) : String(status || 'unknown').replace(/_/g, ' ')}
    </span>
  );
}

function MetricCard({ icon: Icon, label, value, hint, tone = 'text-fg-white' }) {
  return (
    <div className="admin-experience-panel">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{label}</p>
          <p className={`mt-2 text-2xl font-semibold sm:text-3xl ${tone}`}>{value}</p>
        </div>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gray-200 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80">
          <Icon className="h-4 w-4 text-gray-700 dark:text-gray-300" />
        </div>
      </div>
      <p className="mt-3 text-xs leading-5 text-fg-gray-muted">{hint}</p>
    </div>
  );
}

function EmptyState({ title, detail }) {
  return (
    <div className="rounded-2xl border border-dashed border-gray-200 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30 px-5 py-10 text-center">
      <Wallet className="mx-auto h-8 w-8 text-gray-700" />
      <p className="mt-3 text-sm font-semibold text-gray-700 dark:text-gray-300">{title}</p>
      {detail && <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-fg-gray-muted">{detail}</p>}
    </div>
  );
}

function SectionHeader({ eyebrow, title, detail, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        {eyebrow && <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-orange">{eyebrow}</p>}
        <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
        {detail && <p className="mt-1 text-sm leading-6 text-fg-gray-muted">{detail}</p>}
      </div>
      {action}
    </div>
  );
}

function ConfirmDialog({ modal, busy, error, onChange, onClose, onConfirm }) {
  const { t } = useTranslation();
  const dialogRef=useRestaurantQueueDialog(!!modal,onClose);
  if (!modal) return null;
  const needsReason = ['decline', 'release', 'status'].includes(modal.kind);
  const requiresReason = modal.kind === 'decline' || modal.kind === 'release' || (modal.kind === 'status' && modal.status === 'suspended');
  const isApproval = modal.kind === 'approve';
  const isStatus = modal.kind === 'status';
  const canConfirm = !busy && (!requiresReason || modal.reason?.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-labelledby="restaurant-credit-dialog-title" ref={dialogRef} tabIndex={-1}>
      <div className="admin-experience-panel admin-queue-dialog w-full max-w-lg p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-orange">{t('adminRestaurantCreditConfirmAction')}</p>
            <h2 id="restaurant-credit-dialog-title" className="mt-2 text-xl font-semibold text-gray-900 dark:text-white">{modal.title}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-fg-gray-muted hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white" aria-label={t('adminRestaurantCreditCloseDialog')}>
            <XCircle className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-3 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminRestaurantCreditConfirmText')}</p>
        <div className="admin-experience-detail-grid">
          <div><p className="admin-experience-muted">{t('adminRestaurantCreditRestaurant')}</p><strong>{modal.request?.restaurantName || modal.wallet?.restaurantName || shortId(modal.request?.restaurantId || modal.wallet?.restaurantId)}</strong></div>
          <div><p className="admin-experience-muted">{t(modal.wallet && !modal.hold ? 'adminRestaurantCreditLedgerBalance' : 'adminRestaurantCreditColAmount')}</p><strong><bdi>{money(modal.request?.amountCents ?? modal.hold?.amountCents ?? modal.wallet?.balanceCents, modal.request?.currencyCode || modal.hold?.currencyCode || modal.wallet?.currencyCode)}</bdi></strong></div>
        </div>

        {isStatus && (
          <label className="mt-5 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('adminRestaurantCreditNewStatus')}
            <select
              value={modal.status || 'suspended'}
              onChange={(event) => onChange({ status: event.target.value })}
              className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
            >
              <option value="suspended">{t('adminRestaurantCreditStatusSuspended')}</option>
              <option value="active">{t('adminRestaurantCreditStatusActive')}</option>
            </select>
          </label>
        )}

        {isApproval ? (
          <label className="mt-5 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('adminRestaurantCreditApprovalNote')} <span className="font-normal text-fg-gray-muted">({t('adminRestaurantCreditOptional')})</span>
            <textarea
              value={modal.approvalNote || ''}
              onChange={(event) => onChange({ approvalNote: event.target.value })}
              rows={3}
              maxLength={500}
              placeholder={t('adminRestaurantCreditApprovalNotePlaceholder')}
              className="mt-2 w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-gray-900 dark:text-white placeholder:text-fg-gray outline-none focus:border-line-orange-400"
            />
          </label>
        ) : needsReason ? (
          <label className="mt-5 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('adminRestaurantCreditReason')} {requiresReason ? <span className="text-fg-orange">*</span> : <span className="font-normal text-fg-gray-muted">({t('adminRestaurantCreditOptional')})</span>}
            <textarea
              value={modal.reason || ''}
              onChange={(event) => onChange({ reason: event.target.value })}
              rows={3}
              maxLength={500}
              placeholder={t('adminRestaurantCreditReasonPlaceholder')}
              className="mt-2 w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-gray-900 dark:text-white placeholder:text-fg-gray outline-none focus:border-line-orange-400"
            />
          </label>
        ) : null}

        {error && <p className="mt-4 rounded-xl border border-line-red-500/65 bg-red-500/12 px-3 py-2 text-sm text-fg-red">{error}</p>}
        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('common.cancel')}</button>
          <button type="button" onClick={onConfirm} disabled={!canConfirm} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('adminRestaurantCreditConfirmActionBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}

function CreditApprovalPanel({ restaurantId, restaurantName }) {
  const { t } = useTranslation();
  const [approval, setApproval] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [newStatus, setNewStatus] = useState('suspended');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadApproval = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    setLoadError('');
    try {
      const response = await adminApi.get(`/food/admin/restaurants/${restaurantId}/credit-approval`);
      setApproval(response.data?.approval || null);
    } catch (err) {
      setApproval(null);
      setLoadError(getErrorMessage(err, t('adminCreditApprovalLoadFailed'), t));
    } finally {
      setLoading(false);
    }
  }, [restaurantId, t]);

  useEffect(() => { loadApproval(); }, [loadApproval]);

  const needsReason = newStatus === 'revoked' || newStatus === 'suspended';
  const canSubmit = !busy && !loading && !loadError && (!needsReason || reason.trim().length > 0);

  const submit = async () => {
    if (!canSubmit) {
      setError(t('adminCreditApprovalReasonRequired'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await adminApi.post(`/food/admin/restaurants/${restaurantId}/credit-approval`, {
        status: newStatus,
        reason: reason.trim() || undefined,
      });
      setReason('');
      if (response.status === 202) {
        // R-3: approving queues a second-admin approval; the body is the
        // pending Money Approvals item, not the restaurant's approval row.
        setNotice(t('adminCreditApprovalQueued'));
        await loadApproval();
      } else {
        setApproval(response.data?.approval || null);
        setNotice(t('adminCreditApprovalUpdated'));
      }
    } catch (err) {
      setError(getErrorMessage(err, t('adminCreditApprovalUpdateFailed'), t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminCreditApprovalTitle')}</h3>
        {!loading && !loadError && approval && <StatusBadge status={approval.status} />}
      </div>
      <p className="mt-2 text-xs leading-5 text-fg-gray-muted">{t('adminCreditApprovalDetail')}</p>
      {loading ? (
        <div className="flex items-center justify-center py-6 text-fg-gray-muted"><Loader2 className="h-5 w-5 animate-spin text-fg-orange-muted" /></div>
      ) : loadError ? (
        <p role="alert" className="mt-3 text-sm text-fg-red">{loadError} <button type="button" className="admin-experience-control" onClick={loadApproval}>{t('common.retry')}</button></p>
      ) : approval && (
        <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
          <div><dt className="text-fg-gray-muted">{t('adminCreditApprovalStatusLabel')}</dt><dd className="mt-0.5 font-semibold text-gray-700 dark:text-gray-200">{approval.grandfathered ? t('adminCreditApprovalGrandfathered') : approval.status}</dd></div>
          {approval.revocationReason && <div className="sm:col-span-2"><dt className="text-fg-gray-muted">{t('adminRestaurantCreditReason')}</dt><dd className="mt-0.5 text-gray-700 dark:text-gray-200">{approval.revocationReason}</dd></div>}
          {approval.revokedAt && <div><dt className="text-fg-gray-muted">{t('adminCreditApprovalRevokedAt')}</dt><dd className="mt-0.5 text-gray-700 dark:text-gray-200">{dateTime(approval.revokedAt, t)}</dd></div>}
          {approval.gracePeriodEndsAt && <div><dt className="text-fg-gray-muted">{t('adminCreditApprovalGraceEnds')}</dt><dd className="mt-0.5 font-semibold text-fg-amber">{dateTime(approval.gracePeriodEndsAt, t)}</dd></div>}
          {approval.migratedAt && <div><dt className="text-fg-gray-muted">{t('adminCreditApprovalMigratedAt')}</dt><dd className="mt-0.5 text-gray-700 dark:text-gray-200">{dateTime(approval.migratedAt, t)}</dd></div>}
        </dl>
      )}
      <div className="mt-4 grid grid-cols-1 gap-3 border-t border-gray-200 dark:border-gray-800 pt-4 sm:grid-cols-[180px_minmax(0,1fr)]">
        <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
          {t('adminCreditApprovalNewStatus')}
          <select
            value={newStatus}
            onChange={(event) => setNewStatus(event.target.value)}
            className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2.5 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
          >
            <option value="approved">{t('adminRestaurantCreditStatusApproved')}</option>
            <option value="suspended">{t('adminRestaurantCreditStatusSuspended')}</option>
            <option value="revoked">{t('adminCreditApprovalStatusRevoked')}</option>
          </select>
        </label>
        <label className="block text-xs font-medium text-gray-700 dark:text-gray-300">
          {t('adminCreditApprovalReason')} {needsReason && <span className="text-fg-orange">*</span>}
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            maxLength={500}
            placeholder={t('adminCreditApprovalReasonPlaceholder')}
            className="mt-2 w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2.5 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray outline-none focus:border-line-orange-400"
          />
        </label>
      </div>
      {notice && <p className="mt-3 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-3 py-2 text-sm text-fg-emerald">{notice}</p>}
      {error && <p className="mt-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-3 py-2 text-sm text-fg-red">{error}</p>}
      <div className="mt-3 flex justify-end">
        <button type="button" onClick={submit} disabled={!canSubmit} className="inline-flex items-center gap-2 rounded-xl bg-solid-orange px-4 py-2.5 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('adminCreditApprovalUpdate')}
        </button>
      </div>
      <p className="mt-1 text-[11px] text-fg-gray">{restaurantName || ''}</p>
    </section>
  );
}

function WalletDetail({ detail, onStatus, onRelease }) {
  const { t } = useTranslation();
  const wallet = detail.wallet;
  const canSuspend = wallet.status === 'active';
  const canChangeStatus = wallet.status !== 'closed';
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-orange">{t('adminRestaurantCreditWalletDetail')}</p>
          <h2 className="mt-1 truncate text-xl font-semibold text-gray-900 dark:text-white">{wallet.customerName || wallet.customerEmail || shortId(wallet.customerId)}</h2>
          <p className="mt-1 break-all text-xs text-fg-gray-muted">{wallet.customerEmail || wallet.customerId} · {wallet.restaurantName || shortId(wallet.restaurantId)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={wallet.status} />
          <button type="button" onClick={() => onStatus(wallet)} disabled={!canChangeStatus} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-85">
            {wallet.status === 'closed' ? t('adminRestaurantCreditWalletClosed') : canSuspend ? t('adminRestaurantCreditSuspendWallet') : t('adminRestaurantCreditReactivateWallet')}
          </button>
        </div>
      </div>

      <CreditApprovalPanel key={wallet.restaurantId} restaurantId={wallet.restaurantId} restaurantName={wallet.restaurantName} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-3"><p className="text-xs text-fg-gray-muted">{t('adminRestaurantCreditLedgerBalance')}</p><p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{money(wallet.balanceCents, wallet.currencyCode)}</p></div>
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-3"><p className="text-xs text-fg-gray-muted">{t('adminRestaurantCreditReserved')}</p><p className="mt-1 text-lg font-semibold text-fg-amber">{money(wallet.reservedCents, wallet.currencyCode)}</p></div>
        <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-3"><p className="text-xs text-fg-gray-muted">{t('adminRestaurantCreditAvailable')}</p><p className="mt-1 text-lg font-semibold text-fg-emerald">{money(wallet.availableBalanceCents, wallet.currencyCode)}</p></div>
      </div>

      <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30 p-3 text-xs text-fg-gray-muted">
        <span className="font-semibold text-gray-700 dark:text-gray-300">{t('adminRestaurantCreditAccount')}:</span> {wallet.accountId} · <span className="font-semibold text-gray-700 dark:text-gray-300">{t('adminRestaurantCreditLedgerVersion')}:</span> {wallet.ledgerVersion} · <span className="font-semibold text-gray-700 dark:text-gray-300">{t('adminRestaurantCreditUpdated')}:</span> {dateTime(wallet.updatedAt, t)}
      </div>

      <HistorySection title={t('adminRestaurantCreditLoadRequests')} count={detail.loadRequests?.length}>
        {!detail.loadRequests?.length ? <p className="text-sm text-fg-gray-muted">{t('adminRestaurantCreditNoLoadRequests')}</p> : (
          <div className="space-y-2">
            {detail.loadRequests.slice(0, 8).map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-3">
                <div><div className="flex flex-wrap items-center gap-2"><StatusBadge status={item.status} /><span className="text-sm font-semibold text-gray-900 dark:text-white">{money(item.amountCents, item.currencyCode)}</span></div><p className="mt-1 text-xs text-fg-gray-muted">{item.note || t('adminRestaurantCreditNoNote')} · {dateTime(item.createdAt, t)}</p></div>
                <span className="text-xs text-fg-gray">#{item.id}</span>
              </div>
            ))}
          </div>
        )}
      </HistorySection>

      <HistorySection title={t('adminRestaurantCreditActiveHolds')} count={detail.holds?.filter((hold) => hold.status === 'active').length || 0}>
        {!detail.holds?.length ? <p className="text-sm text-fg-gray-muted">{t('adminRestaurantCreditNoHolds')}</p> : (
          <div className="space-y-2">
            {detail.holds.slice(0, 8).map((hold) => (
              <div key={hold.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-3">
                <div><div className="flex flex-wrap items-center gap-2"><StatusBadge status={hold.status} /><span className="text-sm font-semibold text-gray-900 dark:text-white">{money(hold.amountCents, hold.currencyCode)}</span></div><p className="mt-1 text-xs text-fg-gray-muted">{hold.purpose || t('adminRestaurantCreditHoldPurpose')} · {dateTime(hold.createdAt, t)}</p></div>
                {hold.status === 'active' && <button type="button" onClick={() => onRelease(hold,wallet)} className="rounded-lg border border-line-amber-500/75 px-3 py-2 text-xs font-semibold text-fg-amber hover:bg-amber-500/10">{t('adminRestaurantCreditReleaseHoldBtn')}</button>}
              </div>
            ))}
          </div>
        )}
      </HistorySection>

      <HistorySection title={t('adminRestaurantCreditTransfers')} count={detail.transfers?.length}>
        {!detail.transfers?.length ? <p className="text-sm text-fg-gray-muted">{t('adminRestaurantCreditNoTransfers')}</p> : (
          <div className="space-y-2">
            {detail.transfers.slice(0, 12).map((transfer) => {
              const outgoing = String(transfer.senderAccountId) === String(wallet.accountId);
              return <div key={transfer.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-3"><div><div className="flex flex-wrap items-center gap-2"><StatusBadge status={transfer.status} /><span className={`text-sm font-semibold ${outgoing ? 'text-fg-red' : 'text-fg-emerald'}`}>{outgoing ? '-' : '+'}{money(transfer.amountCents, transfer.currencyCode)}</span></div><p className="mt-1 text-xs text-fg-gray-muted">{outgoing ? t('adminRestaurantCreditTo') : t('adminRestaurantCreditFrom')} {t('adminRestaurantCreditWalletWord')} {shortId(outgoing ? transfer.recipientAccountId : transfer.senderAccountId)}{transfer.memo ? ` · ${transfer.memo}` : ''}</p></div><span className="text-xs text-fg-gray">{dateTime(transfer.createdAt, t)}</span></div>;
            })}
          </div>
        )}
      </HistorySection>

      <HistorySection title={t('adminRestaurantCreditLedgerActivity')} count={detail.ledger?.length}>
        {!detail.ledger?.length ? <p className="text-sm text-fg-gray-muted">{t('adminRestaurantCreditNoLedger')}</p> : (
          <div className="admin-experience-table-wrap">
            <table className="admin-experience-table"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColEntry')}</th><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColAmount')}</th><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColBalanceAfter')}</th><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColPosted')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              {detail.ledger.slice(0, 20).map((entry) => <tr key={entry.id} className="text-gray-700 dark:text-gray-300"><td className="px-3 py-2"><span className="font-semibold text-gray-900 dark:text-white">{entry.entryType}</span><span className="ml-2 text-fg-gray">#{entry.id}</span><p className="mt-1 max-w-[220px] truncate text-fg-gray-muted">{entry.description || t('adminRestaurantCreditNoDescription')}</p></td><td className="whitespace-nowrap px-3 py-2">{money(entry.amountCents, entry.currencyCode)}</td><td className="whitespace-nowrap px-3 py-2">{money(entry.balanceAfterCents, entry.currencyCode)}</td><td className="whitespace-nowrap px-3 py-2 text-fg-gray-muted">{dateTime(entry.createdAt, t)}</td></tr>)}
            </tbody></table>
          </div>
        )}
      </HistorySection>

      <HistorySection title={t('adminRestaurantCreditOperatorAudit')} count={detail.operatorAudit?.length}>
        {!detail.operatorAudit?.length ? <p className="text-sm text-fg-gray-muted">{t('adminRestaurantCreditNoOperatorActions')}</p> : (
          <div className="space-y-2">{detail.operatorAudit.slice(0, 12).map((event) => <div key={event.id} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold text-gray-900 dark:text-white">{String(event.actionType || t('adminRestaurantCreditOperatorAction')).replace(/_/g, ' ')}</span><span className="text-xs text-fg-gray">{dateTime(event.createdAt, t)}</span></div><p className="mt-1 text-xs text-fg-gray-muted">{event.operatorName || event.operatorEmail || t('adminRestaurantCreditSystemOperator')} · correlation {shortId(event.correlationId)}</p></div>)}</div>
        )}
      </HistorySection>

      <HistorySection title={t('adminRestaurantCreditLinkedPayments')} count={detail.payments?.length}>
        {!detail.payments?.length ? <p className="text-sm text-fg-gray-muted">{t('adminRestaurantCreditNoPayments')}</p> : (
          <div className="admin-experience-table-wrap"><table className="admin-experience-table"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColPayment')}</th><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColAmount')}</th><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColStatus')}</th><th className="px-3 py-2 font-medium">{t('adminRestaurantCreditColCreated')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{detail.payments.slice(0, 12).map((payment) => <tr key={payment.id} className="text-gray-700 dark:text-gray-300"><td className="px-3 py-2"><span className="font-semibold text-gray-900 dark:text-white">{payment.paymentType || t('adminRestaurantCreditPayment')}</span><p className="mt-1 text-fg-gray-muted">{payment.reference || payment.foodOrderId || `#${payment.id}`}</p></td><td className="whitespace-nowrap px-3 py-2">{money(payment.amountCents, payment.currencyCode || wallet.currencyCode)}</td><td className="px-3 py-2"><StatusBadge status={payment.status} /></td><td className="whitespace-nowrap px-3 py-2 text-fg-gray-muted">{dateTime(payment.createdAt, t)}</td></tr>)}</tbody></table></div>
        )}
      </HistorySection>
    </div>
  );
}

function HistorySection({ title, count, children }) {
  return <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/20 dark:bg-gray-950/20 p-4"><div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3><span className="text-xs text-fg-gray">{count || 0}</span></div>{children}</section>;
}

function ConversionPolicySection({ restaurants }) {
  const { t } = useTranslation();
  const { t: tCredit } = useTranslation('credit');
  // Domain 7 #9: a conversion-policy toggle queues a pending action, so the
  // maker proves a fresh step-up first; the dialog below collects the code.
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());
  const [policies, setPolicies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadPolicies = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/restaurant-conversion-policies');
      if (!Array.isArray(response.data?.policies)) throw new Error(t('adminConversionPolicyLoadFailed'));
      setPolicies(response.data.policies);
    } catch (err) {
      setError(getErrorMessage(err, t('adminConversionPolicyLoadFailed'), t));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { loadPolicies(); }, [loadPolicies]);

  const policyByRestaurantId = new Map((policies || []).map((policy) => [String(policy.restaurantId), policy]));

  const togglePolicy = async (restaurant, allow) => {
    if (loading || error) return;
    setBusyId(restaurant.id);
    setNotice('');
    setError('');
    const keyPayload = {
      restaurantId: restaurant.id,
      allowRestaurantToOxsteed: allow,
    };
    try {
      // Domain 7 #9: the maker proves a fresh step-up before the toggle
      // queues; without the code the PUT never goes out.
      const stepup = await requestStepupChallengeCode({
        requestDialog,
        setNotice,
        setError,
        t: tCredit,
        actionType: 'pending_action_request',
        description: tCredit('creditStepupConfirmDescription'),
      });
      if (!stepup) return;
      await adminApi.put('/admin/super/oxsteed-credit/restaurant-conversion-policies', {
        ...keyPayload,
        ...stepup,
      }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-restaurant-conversion-policy', keyPayload) },
      });
      idempotencyKeysRef.current.clear('credit-restaurant-conversion-policy', keyPayload);
      setNotice(t('adminConversionPolicyQueued'));
      await loadPolicies();
    } catch (err) {
      setError(getErrorMessage(err, t('adminConversionPolicyQueueFailed'), t));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
    <section className="admin-experience-panel">
      <SectionHeader
        eyebrow={t('adminConversionPolicyEyebrow')}
        title={t('adminConversionPolicyTitle')}
        detail={t('adminConversionPolicyDetail')}
        action={
          <button type="button" onClick={loadPolicies} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">
            <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('common.refresh')}
          </button>
        }
      />
      {notice && <p className="mt-4 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-3 py-2 text-sm text-fg-emerald">{notice}</p>}
      {error && <p className="mt-4 rounded-xl border border-line-red-500/65 bg-red-500/12 px-3 py-2 text-sm text-fg-red">{error}</p>}
      <div className="mt-5">
        {loading ? (
          <div role="status" className="flex items-center justify-center py-12 text-fg-gray-muted"><Loader2 className="h-6 w-6 animate-spin text-fg-orange-muted" /></div>
        ) : error ? null : !restaurants.length ? (
          <EmptyState title={t('adminConversionPolicyEmpty')} />
        ) : (
          <div className="admin-experience-table-wrap">
            <table className="admin-experience-table">
              <thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted">
                <tr>
                  <th className="px-3 py-3 font-medium">{t('adminConversionPolicyColRestaurant')}</th>
                  <th className="px-3 py-3 font-medium">{t('adminConversionPolicyColStatus')}</th>
                  <th className="px-3 py-3 font-medium">{t('adminConversionPolicyColAction')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {restaurants.map((restaurant) => {
                  const policy = policyByRestaurantId.get(String(restaurant.id));
                  const enabled = policy?.allowRestaurantToOxsteed === true;
                  return (
                    <tr key={restaurant.id} className="text-gray-700 dark:text-gray-300">
                      <td className="max-w-[260px] truncate px-3 py-3 font-semibold text-gray-900 dark:text-white">{restaurant.name || restaurant.id}</td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${enabled ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald' : 'border-gray-300 dark:border-gray-700 bg-gray-100/70 dark:bg-gray-800/70 text-fg-gray dark:text-gray-400'}`}>
                          {enabled ? t('adminConversionPolicyEnabled') : t('adminConversionPolicyDisabled')}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <button
                          type="button"
                          disabled={busyId === restaurant.id}
                          onClick={() => togglePolicy(restaurant, !enabled)}
                          className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-85 ${enabled ? 'border border-line-red-500/65 text-fg-red hover:bg-red-500/10' : 'bg-solid-emerald text-on-solid hover:bg-solid-emerald-hover'}`}
                        >
                          {busyId === restaurant.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {enabled ? t('adminConversionPolicyDisable') : t('adminConversionPolicyEnable')}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
    <AdminActionDialog dialog={dialog} onResolve={resolveDialog} />
    </>
  );
}

export default function RestaurantCreditAdmin() {
  const { t } = useTranslation();
  const { t: tCredit } = useTranslation('credit');
  // Domain 7 #2: hold release, wallet-status, and load approve/decline
  // require a fresh admin step-up; the dialog below collects the code.
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [data, setData] = useState(null);
  const overviewSequence = useRef(0);
  const detailSequence = useRef(0);
  const [loadedScope,setLoadedScope] = useState(null);
  const [detail, setDetail] = useState(null);
  const [selectedAccountId, setSelectedAccountId] = useState(null);
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState({ q: '', status: '', restaurantId: '' });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [modal, setModal] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const scopeKey = JSON.stringify([filters.q,filters.status,filters.restaurantId,page]);
  const loadOverview = useCallback(async () => {
    const sequence = ++overviewSequence.current;
    setLoading(true);
    setError('');
    try {
      const params = {
        page,
        pageSize: PAGE_SIZE,
        ...(filters.q ? { q: filters.q } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.restaurantId ? { restaurantId: filters.restaurantId } : {}),
      };
      const response = await adminApi.get('/admin/super/restaurant-credit/overview', { params });
      if (sequence !== overviewSequence.current) return;
      if (!Array.isArray(response.data?.wallets) || !response.data?.summary) throw new Error(t('adminRestaurantCreditLoadFailed'));
      setData(response.data);
      setLoadedScope(scopeKey);
    } catch (err) {
      if(sequence!==overviewSequence.current) return;
      setLoadedScope(null);
      setError(getErrorMessage(err, t('adminRestaurantCreditLoadFailed'), t));
    } finally {
      if(sequence===overviewSequence.current) setLoading(false);
    }
  }, [filters.q, filters.restaurantId, filters.status, page, t, scopeKey]);

  const loadDetail = useCallback(async (accountId) => {
    if (!accountId) return;
    const sequence = ++detailSequence.current;
    setDetailLoading(true);
    setDetail(null);
    setDetailError('');
    try {
      const response = await adminApi.get(`/admin/super/restaurant-credit/wallets/${accountId}`);
      if(sequence!==detailSequence.current) return;
      if(String(response.data?.wallet?.accountId)!==String(accountId)) throw new Error(t('adminRestaurantCreditDetailFailed'));
      setDetail(response.data);
    } catch (err) {
      if(sequence!==detailSequence.current) return;
      setDetail(null);
      setDetailError(getErrorMessage(err, t('adminRestaurantCreditDetailFailed'), t));
    } finally {
      if(sequence===detailSequence.current) setDetailLoading(false);
    }
  }, [t]);

  useEffect(() => { loadOverview(); return ()=>{ overviewSequence.current++; }; }, [loadOverview]);
  useEffect(() => { if (selectedAccountId) loadDetail(selectedAccountId); return ()=>{ detailSequence.current++; }; }, [loadDetail, selectedAccountId]);
  useEffect(()=>{detailSequence.current++;setSelectedAccountId(null);setDetail(null);setDetailLoading(false);setDetailError('');},[scopeKey]);

  const refresh = async () => {
    await loadOverview();
    if (selectedAccountId) await loadDetail(selectedAccountId);
  };

  const selectWallet = (accountId) => {
    setSelectedAccountId(accountId);
    setDetail(null);
    setDetailError('');
  };

  const openModal = (nextModal) => {
    setActionError('');
    setModal(nextModal);
  };

  const runAction = async () => {
    if (!modal) return;
    setActionBusy(true);
    setActionError('');
    try {
      // Domain 7 #2: prove a fresh step-up before the mutation posts; the
      // money-moving actions bind the challenge to the amount on screen.
      const stepupAction = {
        approve: { actionType: 'restaurant_credit_load_approve', amountCents: modal.request?.amountCents, currencyCode: modal.request?.currencyCode },
        decline: { actionType: 'restaurant_credit_load_decline', amountCents: modal.request?.amountCents, currencyCode: modal.request?.currencyCode },
        release: { actionType: 'restaurant_credit_hold_release', amountCents: modal.hold?.amountCents, currencyCode: modal.hold?.currencyCode },
        // Domain 6 finding 4: the status challenge binds to the wallet's
        // balance on screen (the server re-reads it at verify time); a
        // zero balance falls back to the unbound-equivalent 1, matching
        // the server's skip, and a balance that moved in between fails
        // closed with a mismatch for the admin to retry.
        status: { actionType: 'restaurant_credit_wallet_status_update', amountCents: modal.wallet?.balanceCents, currencyCode: modal.wallet?.currencyCode },
      }[modal.kind];
      const stepup = await requestStepupChallengeCode({
        requestDialog,
        // This page has no notice banner; the step-up dialog itself is the
        // feedback, so the issued notice is dropped.
        setNotice: () => {},
        setError: setActionError,
        t: tCredit,
        actionType: stepupAction.actionType,
        description: tCredit('creditStepupConfirmDescription'),
        amountCents: stepupAction.amountCents,
        currencyCode: stepupAction.currencyCode,
      });
      if (!stepup) { setActionBusy(false); return; }
      let path = '';
      let body = {};
      if (modal.kind === 'approve') {
        path = `/admin/super/restaurant-credit/load-requests/${modal.request.id}/approve`;
        body = { approvalNote: modal.approvalNote?.trim() || undefined };
      } else if (modal.kind === 'decline') {
        path = `/admin/super/restaurant-credit/load-requests/${modal.request.id}/decline`;
        body = { reason: modal.reason.trim() };
      } else if (modal.kind === 'release') {
        path = `/admin/super/restaurant-credit/holds/${modal.hold.id}/release`;
        body = { reason: modal.reason.trim() };
      } else if (modal.kind === 'status') {
        path = `/admin/super/restaurant-credit/wallets/${modal.wallet.accountId}/status`;
        body = { status: modal.status, reason: modal.reason?.trim() || undefined };
      }
      await adminApi.post(path, { ...body, ...stepup });
      setModal(null);
      await refresh();
    } catch (err) {
      setActionError(getErrorMessage(err, t('adminRestaurantCreditActionFailed'), t));
    } finally {
      setActionBusy(false);
    }
  };

  const ready = !loading && !error && loadedScope===scopeKey;
  const scopedData = ready ? data : null;
  const summary = scopedData?.summary || {};
  const pagination = scopedData?.pagination || { page: 1, totalPages: 1, total: 0 };
  const wallets = scopedData?.wallets || [];
  const pendingRequests = scopedData?.pendingRequests || [];

  // Typeahead suggestions from the latest loaded wallet rows.
  const walletSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const wallet of wallets) {
      const id = wallet.accountId ?? wallet.customerId;
      if (id == null || seen.has(id)) continue;
      seen.add(id);
      const title = wallet.customerName || wallet.customerEmail || String(id);
      items.push({ id, title, meta: wallet.customerEmail || wallet.restaurantName || undefined });
    }
    return items;
  }, [wallets]);
  // The overview returns native grouped amounts, not an exchange-rate
  // converted total. Show the scalar only for a genuinely single currency.
  const breakdown = Array.isArray(summary.currencyBreakdown) ? summary.currencyBreakdown : [];
  const summaryCurrency = Number(summary.currencyCount) > 1 ? 'MULTI' : Number(summary.currencyCount) === 1
    ? adminCurrency(breakdown.length === 1 ? breakdown[0].currency : wallets.find(wallet => wallet.currencyCode)?.currencyCode) : null;
  const summaryMoney = (cents) => summaryCurrency === 'MULTI' ? t('adminRestaurantCreditMultiple') : money(cents, summaryCurrency);

  return (
    <main className="food-experience food-experience--admin admin-restaurant-queues admin-credit-queue admin-experience-stack mx-auto w-full max-w-[1600px] pb-10">
      <header className="admin-experience-panel admin-credit-header">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-line-orange-500/65 bg-orange-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-orange">{t('adminOneTruthSuperAdmin')}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-fg-emerald"><ShieldCheck className="h-3.5 w-3.5" /> {t('adminRestaurantCreditAuditProtected')}</span></div>
            <h1 className="admin-experience-heading mt-4">{t('adminRestaurantCreditTitle')}</h1>
            <p className="mt-3 text-sm leading-6 text-fg-gray dark:text-gray-400 sm:text-base">{t('adminRestaurantCreditSubtitle')}</p>
          </div>
          <button type="button" onClick={refresh} disabled={loading || detailLoading} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRestaurantCreditRefreshData')}</button>
        </div>
      </header>

      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="inline-flex items-center gap-2"><AlertTriangle className="h-4 w-4" />{error}</span><button type="button" onClick={loadOverview} className="rounded-lg border border-line-red-500/75 px-3 py-2 font-semibold hover:bg-red-500/10">{t('common.retry')}</button></div>}

      {loading && <p role="status" className="admin-experience-muted">{t('common.loading')}</p>}
      <section className="admin-credit-metrics">
        <MetricCard icon={Wallet} label={t('adminRestaurantCreditWallets')} value={summary.totalWallets ?? '...'} hint={t('adminRestaurantCreditRestaurantsInScope', { count: summary.totalRestaurants ?? "—" })} />
        <MetricCard icon={CreditCard} label={t('adminRestaurantCreditLedgerBalance')} value={summaryMoney(summary.totalBalanceCents)} hint={t('adminRestaurantCreditActiveWallets', { count: summary.activeWallets ?? "—" })} />
        <MetricCard icon={CheckCircle2} label={t('adminRestaurantCreditAvailable')} value={summaryMoney(summary.totalAvailableCents)} hint={summaryCurrency === 'MULTI' ? t('adminRestaurantCreditMultipleCurrencies') : t('adminRestaurantCreditReservedAmount', { amount: summaryMoney(summary.totalReservedCents) })} tone="text-fg-emerald" />
        <MetricCard icon={Clock3} label={t('adminRestaurantCreditPendingLoads')} value={summary.pendingLoadRequests ?? '...'} hint={summaryMoney(summary.pendingLoadAmountCents)} tone="text-fg-sky" />
        <MetricCard icon={AlertTriangle} label={t('adminRestaurantCreditActiveHoldsLabel')} value={summary.activeHolds ?? '...'} hint={summaryMoney(summary.activeHoldAmountCents)} tone="text-fg-amber" />
      </section>
      {ready && breakdown.length > 1 && <section className="admin-experience-panel admin-experience-table-wrap">
        <h2 className="admin-experience-section-title">{t('adminRestaurantCreditMultipleCurrencies')}</h2>
        <table className="admin-experience-table"><thead><tr><th>{t('adminRestaurantCreditWallets')}</th><th>{t('adminRestaurantCreditLedgerBalance')}</th><th>{t('adminRestaurantCreditReserved')}</th><th>{t('adminRestaurantCreditAvailable')}</th></tr></thead><tbody>{breakdown.map(row=><tr key={row.currency}><td><bdi>{row.currency}</bdi> · {row.walletCount}</td><td><bdi>{money(row.balanceCents,row.currency)}</bdi></td><td><bdi>{money(row.reservedCents,row.currency)}</bdi></td><td><bdi>{money(row.availableCents,row.currency)}</bdi></td></tr>)}</tbody></table>
      </section>}
      <section className="admin-experience-panel">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          <form className="min-w-0 flex-1" onSubmit={(event) => { event.preventDefault(); setPage(1); setFilters((current) => ({ ...current, q: searchInput.trim() })); }}>
            <label htmlFor="restaurant-credit-search" className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-gray-muted">{t('adminRestaurantCreditSearchLabel')}</label>
            <div className="mt-2 flex gap-2"><SuggestDropdown
              id="restaurant-credit-search"
              items={walletSuggestItems}
              value={searchInput}
              onQueryChange={setSearchInput}
              onSelect={(item) => setSearchInput(item.title || '')}
              recentsKey="oxsteed_admin_restaurant_credit_search_recents"
              placeholder={t('adminRestaurantCreditSearchPlaceholder')}
              ariaLabel={t('adminRestaurantCreditSearchPlaceholder')}
              className="sd-admin-dark min-w-0 flex-1"
            /><button type="submit" className="rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover">{t('common.search')}</button></div>
          </form>
          <label className="w-full lg:max-w-[220px]"><span className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-gray-muted">{t('adminRestaurantCreditWalletStatus')}</span><select value={filters.status} onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, status: event.target.value })); }} className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="">{t('adminFranchiseAllStatuses')}</option><option value="active">{t('adminRestaurantCreditStatusActive')}</option><option value="suspended">{t('adminRestaurantCreditStatusSuspended')}</option><option value="closed">{t('adminRestaurantCreditStatusClosed')}</option></select></label>
          <label className="w-full lg:max-w-[260px]"><span className="text-xs font-semibold uppercase tracking-[0.16em] text-fg-gray-muted">{t('adminRestaurantCreditRestaurant')}</span><select value={filters.restaurantId} onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, restaurantId: event.target.value })); }} className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400"><option value="">{t('adminRestaurantCreditAllRestaurants')}</option>{(data?.restaurants || []).map((restaurant) => <option key={restaurant.id} value={restaurant.id}>{restaurant.name}</option>)}</select></label>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-gray-muted"><span>{t('adminRestaurantCreditResultsNote', { count: ready ? pagination.total : "—" })}</span>{(filters.q || filters.status || filters.restaurantId) && <button type="button" onClick={() => { setSearchInput(''); setPage(1); setFilters({ q: '', status: '', restaurantId: '' }); }} className="font-semibold text-fg-orange hover:text-fg-orange-strong">{t('adminRestaurantCreditClearFilters')}</button>}</div>
      </section>

      <div className="admin-credit-workspace">
        <section className="admin-experience-panel min-w-0">
          <SectionHeader eyebrow={t('adminRestaurantCreditWalletDirectory')} title={t('adminRestaurantCreditWalletDirectoryTitle')} detail={t('adminRestaurantCreditWalletDirectoryText')} />
          <div className="mt-5">
            {!ready ? (error ? null : <div role="status" className="flex items-center justify-center py-16 text-fg-gray-muted"><Loader2 className="h-6 w-6 animate-spin text-fg-orange-muted" /></div>) : !wallets.length ? <EmptyState title={t('adminRestaurantCreditNoWallets')} detail={t('adminRestaurantCreditNoWalletsText')} /> : <div className="admin-experience-table-wrap"><table className="admin-experience-table admin-credit-wallet-table"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminRestaurantCreditColCustomer')}</th><th className="px-3 py-3 font-medium">{t('adminRestaurantCreditColRestaurant')}</th><th className="px-3 py-3 font-medium">{t('adminRestaurantCreditColBalance')}</th><th className="px-3 py-3 font-medium">{t('adminRestaurantCreditColAvailable')}</th><th className="px-3 py-3 font-medium">{t('adminRestaurantCreditColStatus')}</th><th className="px-3 py-3 font-medium">{t('adminRestaurantCreditColActivity')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{wallets.map((wallet) => <tr key={wallet.accountId} aria-selected={String(selectedAccountId) === String(wallet.accountId)} className={`cursor-pointer text-gray-700 dark:text-gray-300 transition hover:bg-white/70 dark:hover:bg-gray-900/70 focus:bg-white/70 dark:focus:bg-gray-900/70 focus:outline-none ${String(selectedAccountId) === String(wallet.accountId) ? 'bg-orange-500/10' : ''}`}><td className="max-w-[220px] px-3 py-3"><button type="button" onClick={()=>selectWallet(wallet.accountId)} className="admin-credit-wallet-select">{wallet.customerName || wallet.customerEmail || shortId(wallet.customerId)}</button><p className="mt-1 truncate text-fg-gray">{wallet.customerEmail || shortId(wallet.customerId)}</p></td><td className="max-w-[170px] truncate px-3 py-3 text-fg-gray dark:text-gray-400">{wallet.restaurantName || shortId(wallet.restaurantId)}</td><td className="whitespace-nowrap px-3 py-3 font-semibold text-gray-900 dark:text-white">{money(wallet.balanceCents, wallet.currencyCode)}</td><td className="whitespace-nowrap px-3 py-3 text-fg-emerald">{money(wallet.availableBalanceCents, wallet.currencyCode)}</td><td className="px-3 py-3"><StatusBadge status={wallet.status} /></td><td className="whitespace-nowrap px-3 py-3 text-fg-gray-muted">{dateTime(wallet.lastActivityAt, t)}</td></tr>)}</tbody></table></div>}
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 dark:border-gray-800 pt-4 text-xs text-fg-gray-muted"><span>{t('adminRestaurantCreditPage', { page: pagination.page || page, totalPages: pagination.totalPages || 1 })}</span><div className="flex gap-2"><button type="button" disabled={(pagination.page || page) <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><ChevronLeft className="h-4 w-4" /> {t('common.previous')}</button><button type="button" disabled={(pagination.page || page) >= (pagination.totalPages || 1) || loading} onClick={() => setPage((current) => current + 1)} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('common.next')} <ChevronRight className="h-4 w-4" /></button></div></div>
        </section>

        <aside className="admin-experience-panel min-w-0">
          {detailLoading ? <div role="status" className="flex items-center justify-center py-24 text-fg-gray-muted"><Loader2 className="h-6 w-6 animate-spin text-fg-orange-muted" /></div> : detailError ? <div role="alert" className="space-y-3 py-16 text-center"><AlertTriangle className="mx-auto h-8 w-8 text-fg-red-muted" /><p className="text-sm text-fg-red">{detailError}</p><button type="button" onClick={() => loadDetail(selectedAccountId)} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800">{t('common.retry')}</button></div> : ready && String(detail?.wallet?.accountId)===String(selectedAccountId) && detail ? <WalletDetail detail={detail} onStatus={(wallet) => openModal({ kind: 'status', title: wallet.status === 'active' ? t('adminRestaurantCreditSuspendWallet') : t('adminRestaurantCreditReactivateWallet'), wallet, status: wallet.status === 'active' ? 'suspended' : 'active', reason: '' })} onRelease={(hold,wallet) => openModal({ kind: 'release', title: t('adminRestaurantCreditReleaseHold'), hold, wallet, reason: '' })} /> : <div className="flex min-h-[360px] flex-col items-center justify-center text-center"><FileText className="h-9 w-9 text-gray-700" /><h2 className="mt-4 text-lg font-semibold text-gray-900 dark:text-white">{t('adminRestaurantCreditSelectWallet')}</h2><p className="mt-2 max-w-sm text-sm leading-6 text-fg-gray-muted">{t('adminRestaurantCreditSelectWalletText')}</p></div>}
        </aside>
      </div>

      <CreditFundingSubmissionsSection />

      {ready && <ConversionPolicySection restaurants={scopedData?.restaurants || []} />}

      <div className="admin-credit-subgrid">
        <section className="admin-experience-panel"><SectionHeader eyebrow={t('adminRestaurantCreditMakerChecker')} title={t('adminRestaurantCreditPendingRequests')} detail={t('adminRestaurantCreditPendingRequestsText')} />{!ready ? null : !pendingRequests.length ? <div className="mt-5"><EmptyState title={t('adminRestaurantCreditNoPendingRequests')} detail={t('adminRestaurantCreditNoPendingRequestsText')} /></div> : <div className="mt-5 space-y-3">{pendingRequests.slice(0, 8).map((request) => <div key={request.id} className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><StatusBadge status={request.status} /><span className="text-base font-semibold text-gray-900 dark:text-white">{money(request.amountCents, request.currencyCode)}</span></div><p className="mt-2 text-sm text-gray-700 dark:text-gray-300">{request.customerName || request.customerEmail || shortId(request.customerId)}</p><p className="mt-1 text-xs text-fg-gray-muted">{request.restaurantName || shortId(request.restaurantId)} · requested by {request.requestedByName || shortId(request.requestedByUserId)} · {dateTime(request.createdAt, t)}</p>{request.note && <p className="mt-2 text-xs leading-5 text-fg-gray-muted">{request.note}</p>}</div><div className="admin-experience-toolbar"><button type="button" onClick={() => openModal({ kind: 'decline', title: t('adminRestaurantCreditDeclineLoad'), request, reason: '' })} className="rounded-lg border border-line-red-500/65 px-3 py-2 text-xs font-semibold text-fg-red hover:bg-red-500/10">{t('adminRestaurantCreditDecline')}</button><button type="button" onClick={() => openModal({ kind: 'approve', title: t('adminRestaurantCreditApproveLoad'), request, approvalNote: '' })} className="rounded-lg bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover">{t('common.approve')}</button></div></div></div>)}</div>}</section>
        <section className="admin-experience-panel"><SectionHeader eyebrow={t('adminRestaurantCreditAuditStream')} title={t('adminRestaurantCreditRecentActivity')} detail={t('adminRestaurantCreditRecentActivityText')} />{!ready ? null : !scopedData?.recentActivity?.length ? <div className="mt-5"><EmptyState title={t('adminRestaurantCreditNoActivityYet')} detail={t('adminRestaurantCreditNoActivityYetText')} /></div> : <div className="mt-5 space-y-2">{scopedData.recentActivity.slice(0, 10).map((entry) => <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold text-gray-900 dark:text-white">{entry.entryType}</span><span className="text-xs text-fg-gray">{entry.customerName || shortId(entry.customerId)} · {entry.restaurantName || shortId(entry.restaurantId)}</span></div><p className="mt-1 truncate text-xs text-fg-gray-muted">{entry.description || t('adminRestaurantCreditNoDescription')} · {dateTime(entry.createdAt, t)}</p></div><span className="whitespace-nowrap text-sm font-semibold text-gray-700 dark:text-gray-200">{money(entry.amountCents, entry.currencyCode)}</span></div>)}</div>}</section>
      </div>

      <div className="flex items-start gap-3 rounded-2xl border border-line-sky-500/55 bg-sky-500/11 p-4 text-sm leading-6 text-fg-sky-strong"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-fg-sky" /><p><span className="font-semibold">{t('adminRestaurantCreditControlBoundary')}:</span> {t('adminRestaurantCreditControlBoundaryText')}</p></div>

      <ConfirmDialog modal={modal} busy={actionBusy} error={actionError} onClose={() => { if (!actionBusy) setModal(null); }} onChange={(changes) => setModal((current) => ({ ...current, ...changes }))} onConfirm={runAction} />
      <AdminActionDialog dialog={dialog} onResolve={resolveDialog} />
    </main>
  );
}

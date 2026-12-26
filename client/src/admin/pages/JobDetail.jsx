import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft, Briefcase, User, MapPin, DollarSign,
  Calendar, Tag, Loader2, Trash2, AlertTriangle, RotateCcw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { useHasGrant } from '../lib/GrantGuard';
import AdminJobRevisionsPanel from '../components/AdminJobRevisionsPanel';
import { requestStepUpCode } from '../../components/stepup/stepUpPrompt';

// ── Helpers ───────────────────────────────────────────────────────────────────

function ts(d, locale) {
  if (!d) return '-';
  return new Date(d).toLocaleDateString(locale || undefined, {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function money(val, locale) {
  if (val == null) return '-';
  try {
    return new Intl.NumberFormat(locale || undefined, { style: 'currency', currency: 'USD' }).format(Number(val));
  } catch {
    return `$${Number(val).toFixed(2)}`;
  }
}

function jobStatusLabel(status, t) {
  const s = status || 'unknown';
  return t(`adminJobs.status.${s}`, { defaultValue: s.replace(/_/g, ' ') });
}

const STATUS_COLOR = {
  published:   'bg-surf-blue-900 text-fg-blue',
  accepted:    'bg-surf-orange-900 text-fg-orange',
  in_progress: 'bg-surf-yellow-900 text-fg-yellow',
  completed:   'bg-surf-green-900 text-fg-green',
  cancelled:   'bg-surf-red-900 text-fg-red',
  disputed:    'bg-surf-purple-900 text-fg-purple',
};

const BID_COLOR = {
  pending:   'bg-surf-blue-900 text-fg-blue',
  accepted:  'bg-surf-green-900 text-fg-green',
  rejected:  'bg-surf-red-900 text-fg-red',
  withdrawn: 'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400',
  removed:   'bg-surf-red-900 text-fg-red-muted',
};

function Badge({ text, colorClass }) {
  return (
    <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${colorClass}`}>
      {text}
    </span>
  );
}

function Section({ title, children }) {
  return (
    <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h2>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

// ── Action modals ─────────────────────────────────────────────────────────────

function ActionModal({ title, description, danger = false, confirmLabel, onConfirm, onClose, loading, error, children }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={() => !loading && onClose()}>
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <h3 className="font-bold text-gray-900 dark:text-white text-base mb-1">{title}</h3>
        {description && <p className="text-fg-gray dark:text-gray-400 text-sm mb-4">{description}</p>}
        {children}
        {error && <p className="text-fg-red-muted text-xs mt-2">{error}</p>}
        <div className="flex gap-3 mt-4">
          <button onClick={onClose} disabled={loading}
            className="flex-1 px-4 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-700 transition disabled:opacity-85">
            {t('common.cancel')}
          </button>
          <button onClick={onConfirm} disabled={loading}
            className={`flex-1 px-4 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-85 ${
              danger
                ? 'bg-solid-red hover:bg-solid-red-hover text-on-solid'
                : 'bg-solid-orange hover:bg-solid-orange-hover text-on-solid'
            }`}>
            {loading ? t('adminConfirmDialog.working') : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export default function JobDetail() {
  const { t, i18n } = useTranslation();
  const { jobId } = useParams();
  const navigate  = useNavigate();
  const { user: me } = useAuth();
  const isSuper   = me?.role === 'super_admin';
  const { allowed: canRefund } = useHasGrant('issue_refunds');
  const { allowed: canDelete } = useHasGrant('delete_jobs');
  // ADM-146: cancel/flag actions 403 server-side without manage_operations;
  // gate the buttons client-side for consistency with refund/delete.
  const { allowed: canOperate } = useHasGrant('manage_operations');
  const canModerateJob = isSuper || canOperate;

  // Modal state
  const [modal,       setModal]       = useState(null); // 'cancel' | 'flag' | 'delete' | 'refund'
  const [modalReason, setModalReason] = useState('');
  const [modalErr,    setModalErr]    = useState('');
  const [modalBusy,   setModalBusy]   = useState(false);
  // ADM-016: above-threshold refunds queue for a second admin (202).
  const [refundNotice, setRefundNotice] = useState('');

  // Abortable detail load.
  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get(`/admin/jobs/${jobId}`, { signal });
    return {
      job: data.job,
      bids: data.bids || [],
      payment: data.payment || null,
    };
  }, [jobId]);

  const job = data?.job ?? null;
  const bids = data?.bids ?? [];
  const payment = data?.payment ?? null;

  const openModal = (name) => {
    setModal(name);
    setModalReason('');
    setModalErr('');
  };
  const closeModal = () => { setModal(null); setModalErr(''); };

  const runAction = async (action, extraBody = {}) => {
    setModalBusy(true); setModalErr('');
    try {
      if (action === 'delete') {
        if (!modalReason.trim()) { setModalErr(t('adminJobs.reasonRequired')); setModalBusy(false); return; }
        await adminApi.delete(`/admin/jobs/${jobId}`, { data: { reason: modalReason } });
        navigate('/admin/jobs');
        return;
      }
      // forceJobAction: cancel / flag / unflag
      await adminApi.post(`/admin/jobs/${jobId}/action`, { action, reason: modalReason });
      reload();
      closeModal();
    } catch (err) {
      setModalErr(err.response?.data?.error || t('adminConfirmDialog.actionFailed'));
    } finally {
      setModalBusy(false);
    }
  };

  // Refund goes through the shared ConfirmDialog with requireReason.
  // ConfirmDialog stays open and shows the error if the POST fails.
  // ADM-112: issuing a refund moves money under a single grant, so the
  // admin must complete a fresh step-up challenge (code prompt) before the
  // refund POST is sent.
  const confirmRefund = async (reason) => {
    let challengeId;
    try {
      // Auth audit item 6: the server binds the challenge to this job's
      // refund amount, so the issue call must name the job.
      const { data } = await adminApi.post('/admin/stepup-challenges/manual-refund', { jobId });
      challengeId = data?.challenge?.id;
    } catch (err) {
      throw new Error(t('adminJobDetail.modals.refund.stepupFailed'));
    }
    if (!challengeId) throw new Error(t('adminJobDetail.modals.refund.stepupFailed'));
    const code = await requestStepUpCode({ body: t('adminJobDetail.modals.refund.stepupPrompt') });
    if (!code || !code.trim()) throw new Error(t('adminJobDetail.modals.refund.stepupRequired'));
    // ADM-009: this flow is always a full refund of the remaining balance;
    // declare it explicitly. The server rejects a missing amount without
    // the flag instead of silently assuming a full refund.
    // ADM-016: above-threshold refunds queue for a second admin (202).
    const { data } = await adminApi.post(`/admin/jobs/${jobId}/refund`, {
      reason,
      fullRefund: true,
      stepupChallengeId: challengeId,
      stepupCode: code.trim(),
    });
    if (data?.code === 'money_movement_pending_approval') {
      setRefundNotice(t('adminJobDetail.modals.refund.pendingApproval'));
    } else {
      setRefundNotice('');
    }
    reload();
  };

  // ── Loading / error states ────────────────────────────────────────────────

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <Loader2 size={28} className="animate-spin text-fg-orange-muted" />
    </div>
  );

  if (error) return (
    <div className="p-8">
      <AdminErrorState onRetry={reload} />
      <button onClick={() => navigate('/admin/jobs')}
        className="text-sm text-fg-orange-muted hover:text-fg-orange">
        {t('adminJobDetail.backToJobs')}
      </button>
    </div>
  );

  const isFlagged = job?.admin_flagged === true;
  const locale = i18n.language;

  return (
    <div className="p-4 sm:p-8 max-w-6xl">

      {/* Back link */}
      <Link to="/admin/jobs"
        className="inline-flex items-center gap-1.5 text-sm text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white mb-6 transition">
        <ArrowLeft size={14} /> {t('adminJobDetail.backToJobs')}
      </Link>

      {/* ADM-016: refund queued for second-admin approval */}
      {refundNotice && (
        <div className="mb-6 rounded border border-line-amber-500/65 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber">
          {refundNotice}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{job.title}</h1>
            <Badge
              text={jobStatusLabel(job.status, t)}
              colorClass={STATUS_COLOR[job.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'}
            />
            {isFlagged && <Badge text={t('adminJobDetail.flagged')} colorClass="bg-surf-yellow-900 text-fg-yellow" />}
            {job.dispute_status === 'open' && <Badge text={t('adminJobDetail.disputed')} colorClass="bg-surf-purple-900 text-fg-purple" />}
          </div>
          <p className="text-fg-gray-muted text-xs mt-1 font-mono">{job.id}</p>
        </div>

        {/* Admin action buttons */}
        <div className="flex flex-wrap gap-2">
          {/* ADM-150: the cancellation service rejects 'disputed' jobs, so the
              button is hidden for them instead of failing on click. */}
          {canModerateJob && job.status !== 'cancelled' && job.status !== 'completed' && job.status !== 'disputed' && (
            <button onClick={() => openModal('cancel')}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-red-600 hover:text-fg-red-muted rounded-lg text-xs font-medium transition">
              <AlertTriangle size={13} /> {t('adminJobDetail.cancelJob')}
            </button>
          )}
          {canModerateJob && (
          <button onClick={() => openModal(isFlagged ? 'unflag' : 'flag')}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-yellow-600 hover:text-fg-yellow-muted rounded-lg text-xs font-medium transition">
            {isFlagged ? <RotateCcw size={13} /> : <AlertTriangle size={13} />}
            {isFlagged ? t('adminJobDetail.unflag') : t('adminJobDetail.flag')}
          </button>
          )}
          {(isSuper || canRefund) && payment?.status === 'captured' && (
            <button onClick={() => openModal('refund')}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:border-line-orange-500 hover:text-fg-orange-muted rounded-lg text-xs font-medium transition">
              <DollarSign size={13} /> {t('adminJobDetail.refund')}
            </button>
          )}
          {/* ADM-177: the server only deletes published/cancelled/closed jobs;
              hide the button for other statuses instead of 400ing on click. */}
          {(isSuper || canDelete) && ['published', 'cancelled', 'closed'].includes(job.status) && (
            <button onClick={() => openModal('delete')}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-surf-red-950 border border-red-900 text-fg-red-muted hover:bg-surf-red-900 rounded-lg text-xs font-medium transition">
              <Trash2 size={13} /> {t('adminJobDetail.delete')}
            </button>
          )}
        </div>
      </div>

      {/* Two-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* LEFT - main content */}
        <div className="lg:col-span-2 space-y-6">

          {/* Description */}
          {job.description && (
            <Section title={t('adminJobDetail.sections.description')}>
              <p className="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed">
                {job.description}
              </p>
            </Section>
          )}

          {/* Revision history + rollback */}
          <AdminJobRevisionsPanel job={job} onChanged={reload} />

          {/* Bids */}
          <Section title={t('adminJobDetail.sections.bids', { count: bids.length })}>
            {bids.length === 0 ? (
              <p className="text-sm text-fg-gray-muted text-center py-4">{t('adminJobDetail.noBids')}</p>
            ) : (
              <div className="divide-y divide-gray-200 dark:divide-gray-800 -m-4">
                {bids.map(b => (
                  <div key={b.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link to={`/admin/users/${b.helper_id}`}
                            className="text-sm font-medium text-gray-900 dark:text-white hover:text-fg-orange transition truncate">
                            {b.helper_name}
                          </Link>
                          <span className="text-xs text-fg-gray-muted truncate">{b.helper_email}</span>
                        </div>
                        {b.message && (
                          <p className="text-xs text-fg-gray dark:text-gray-400 mt-1 line-clamp-2">{b.message}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-sm font-semibold text-gray-900 dark:text-white">{money(b.amount, locale)}</span>
                        <Badge
                          text={jobStatusLabel(b.status, t)}
                          colorClass={BID_COLOR[b.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'}
                        />
                      </div>
                    </div>
                    <p className="text-xs text-fg-gray mt-1">{ts(b.created_at, locale)}</p>
                  </div>
                ))}
              </div>
            )}
          </Section>

          {/* Payment */}
          {payment && (
            <Section title={t('adminJobDetail.sections.payment')}>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {[
                  [t('adminJobDetail.paymentFields.status'), <Badge key="s" text={payment.status} colorClass={STATUS_COLOR[payment.status] || 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'} />],
                  [t('adminJobDetail.paymentFields.totalAmount'), money(payment.amount, locale)],
                  [t('adminJobDetail.paymentFields.helperPayout'), money(payment.helper_payout, locale)],
                  [t('adminJobDetail.paymentFields.platformFee'), payment.platform_fee != null ? money(payment.platform_fee, locale) : '-'],
                  [t('adminJobDetail.paymentFields.date'), ts(payment.created_at, locale)],
                  [t('adminJobDetail.paymentFields.stripePI'), payment.stripe_payment_intent_id
                    ? <span key="pi" className="font-mono text-xs text-fg-gray dark:text-gray-400 truncate">{payment.stripe_payment_intent_id}</span>
                    : '-'],
                ].map(([label, val]) => (
                  <div key={label}>
                    <dt className="text-fg-gray-muted text-xs">{label}</dt>
                    <dd className="text-gray-900 dark:text-white mt-0.5">{val}</dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}
        </div>

        {/* RIGHT - sidebar */}
        <div className="space-y-6">

          {/* Job details */}
          <Section title={t('adminJobDetail.sections.details')}>
            <dl className="space-y-3 text-sm">
              {[
                [<MapPin key="loc" size={13} className="text-fg-gray-muted" />, t('adminJobDetail.detailFields.location'),
                  [job.location_city, job.location_state].filter(Boolean).join(', ') || '-'],
                [<DollarSign key="bud" size={13} className="text-fg-gray-muted" />, t('adminJobDetail.detailFields.budget'),
                  job.budget_min != null
                    ? `${money(job.budget_min, locale)}${job.budget_max ? ` – ${money(job.budget_max, locale)}` : ''}`
                    : '-'],
                [<Tag key="cat" size={13} className="text-fg-gray-muted" />, t('adminJobDetail.detailFields.category'), job.category_name || '-'],
                [<Briefcase key="val" size={13} className="text-fg-gray-muted" />, t('adminJobDetail.detailFields.jobValue'),
                  job.job_value != null ? money(job.job_value, locale) : '-'],
                [<Calendar key="cr" size={13} className="text-fg-gray-muted" />, t('adminJobDetail.detailFields.created'), ts(job.created_at, locale)],
                [<Calendar key="up" size={13} className="text-fg-gray-muted" />, t('adminJobDetail.detailFields.updated'), ts(job.updated_at, locale)],
              ].map(([icon, label, val]) => (
                <div key={label} className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0">{icon}</span>
                  <div className="flex-1 min-w-0">
                    <dt className="text-fg-gray-muted text-xs">{label}</dt>
                    <dd className="text-gray-900 dark:text-white">{val}</dd>
                  </div>
                </div>
              ))}
            </dl>
          </Section>

          {/* Client */}
          <Section title={t('adminJobDetail.sections.client')}>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center shrink-0">
                <User size={16} className="text-fg-gray dark:text-gray-400" />
              </div>
              <div className="min-w-0">
                <Link to={`/admin/users/${job.client_id}`}
                  className="text-sm font-medium text-gray-900 dark:text-white hover:text-fg-orange transition block truncate">
                  {job.client_name}
                </Link>
                <p className="text-xs text-fg-gray dark:text-gray-400 truncate">{job.client_email}</p>
              </div>
            </div>
          </Section>

          {/* Helper */}
          <Section title={t('adminJobDetail.sections.helper')}>
            {job.helper_user_id ? (
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center shrink-0">
                  <User size={16} className="text-fg-gray dark:text-gray-400" />
                </div>
                <div className="min-w-0">
                  <Link to={`/admin/users/${job.helper_user_id}`}
                    className="text-sm font-medium text-gray-900 dark:text-white hover:text-fg-orange transition block truncate">
                    {job.helper_name}
                  </Link>
                  <p className="text-xs text-fg-gray dark:text-gray-400 truncate">{job.helper_email}</p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-fg-gray-muted italic">{t('adminJobDetail.unassigned')}</p>
            )}
          </Section>
        </div>
      </div>

      {/* ── Modals ───────────────────────────────────────────────────────────── */}

      {modal === 'cancel' && (
        <ActionModal
          title={t('adminJobDetail.modals.cancel.title')}
          description={t('adminJobDetail.modals.cancel.description')}
          confirmLabel={t('adminJobDetail.modals.cancel.confirm')}
          danger
          loading={modalBusy}
          error={modalErr}
          onClose={closeModal}
          onConfirm={() => runAction('cancel')}
        >
          <textarea rows={3} value={modalReason} onChange={e => setModalReason(e.target.value)}
            placeholder={t('adminJobDetail.modals.reasonOptional')}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm p-2.5 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none resize-none" />
        </ActionModal>
      )}

      {(modal === 'flag' || modal === 'unflag') && (
        <ActionModal
          title={isFlagged ? t('adminJobDetail.modals.unflag.title') : t('adminJobDetail.modals.flag.title')}
          description={isFlagged ? t('adminJobDetail.modals.unflag.description') : t('adminJobDetail.modals.flag.description')}
          confirmLabel={isFlagged ? t('adminJobDetail.unflag') : t('adminJobDetail.flag')}
          loading={modalBusy}
          error={modalErr}
          onClose={closeModal}
          onConfirm={() => runAction(isFlagged ? 'unflag' : 'flag')}
        >
          <textarea rows={3} value={modalReason} onChange={e => setModalReason(e.target.value)}
            placeholder={t('adminJobDetail.modals.reasonOptional')}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm p-2.5 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none resize-none" />
        </ActionModal>
      )}

      {modal === 'refund' && (
        <ConfirmDialog
          open
          danger
          requireReason
          title={t('adminJobDetail.modals.refund.title')}
          message={t('adminJobDetail.modals.refund.description')}
          confirmLabel={t('adminJobDetail.modals.refund.confirm')}
          reasonPlaceholder={t('adminJobDetail.modals.refund.reasonPlaceholder')}
          onConfirm={confirmRefund}
          onClose={closeModal}
        />
      )}

      {modal === 'delete' && (
        <ActionModal
          title={t('adminJobDetail.modals.delete.title')}
          description={t('adminJobDetail.modals.delete.description')}
          confirmLabel={t('adminJobDetail.modals.delete.confirm')}
          danger
          loading={modalBusy}
          error={modalErr}
          onClose={closeModal}
          onConfirm={() => runAction('delete')}
        >
          <textarea rows={3} value={modalReason} onChange={e => { setModalReason(e.target.value); setModalErr(''); }}
            placeholder={t('adminJobDetail.modals.delete.reasonPlaceholder')}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm p-2.5 placeholder:text-fg-gray-muted focus:border-line-red-500 focus:outline-none resize-none" />
        </ActionModal>
      )}
    </div>
  );
}

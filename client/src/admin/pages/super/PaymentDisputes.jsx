import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { collectAdminActionStepup } from '../../lib/adminActionStepup';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { adminDateTime, adminMoney } from '../../lib/formatters';

// Payment-dispute queue (main-app refund/payment disputes). This is NOT the
// service-disputes page: that page calls /disputes/admin/all, while this one
// calls /admin/payment-disputes (requireAdmin + manage_disputes) and posts
// decisions to /admin/payment-disputes/:id/decision. The transition map below
// mirrors the server controller exactly; the server still enforces it and
// returns 409 for any move it does not allow.
const STATUSES = ['all', 'open', 'under_review', 'approved', 'denied', 'resolved', 'withdrawn'];
const PAGE_SIZE = 50;
const TRANSITIONS = {
  open: ['under_review', 'approved', 'denied', 'resolved'],
  under_review: ['approved', 'denied', 'resolved'],
  approved: ['resolved'],
};

function serverErrorMessage(err, fallback) {
  const serverError = err?.response?.data?.error;
  if (typeof serverError === 'string' && serverError) return serverError;
  if (serverError?.message) return serverError.message;
  return err?.message || fallback;
}

export default function PaymentDisputes() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('open');
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState(null);
  const [decisionStatus, setDecisionStatus] = useState('');
  const [note, setNote] = useState('');
  const [refundReference, setRefundReference] = useState('');
  const [noRefundReason, setNoRefundReason] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/payment-disputes', {
      signal,
      params: { ...(status !== 'all' ? { status } : {}), limit: PAGE_SIZE, offset },
    });
    return { disputes: body?.disputes || [], total: body?.total || 0 };
  }, [status, offset]);

  const disputes = data?.disputes || [];
  const total = data?.total || 0;
  // Domain 7 #20: when the server reports a total, Next is enabled only
  // while rows remain past this page, so an exact multiple of PAGE_SIZE
  // no longer strands the operator on an empty page. Without a total
  // (older server), fall back to the full-page heuristic.
  const hasMore = total > 0 ? offset + disputes.length < total : disputes.length === PAGE_SIZE;

  useEffect(() => { setOffset(0); }, [status]);

  const startDecide = (dispute) => {
    const allowed = TRANSITIONS[dispute.status] || [];
    setSelected(dispute);
    setDecisionStatus(allowed[0] || '');
    setNote('');
    setRefundReference('');
    setNoRefundReason('');
    setNotice('');
    setActionError('');
  };

  // Domain 7 #16: a closing decision (approved/resolved) with neither a
  // refund reference nor a no-refund reason cannot close; surface that
  // before the confirm dialog opens instead of after the server 400.
  const closingNeedsRefundOrReason = (decisionStatus === 'approved' || decisionStatus === 'resolved')
    && !refundReference.trim() && !noRefundReason.trim();

  const submitDecision = async () => {
    if (!selected || !decisionStatus || !note.trim()) {
      setActionError(t('adminMoneyDisputes.noteRequired'));
      return;
    }
    // Domain 7 #16: pre-block a closing decision with neither a refund
    // reference nor a no-refund reason, so the operator learns before the
    // server 400 (and before burning a step-up challenge).
    if (closingNeedsRefundOrReason) {
      setActionError(t('adminMoneyDisputes.closureNeedsRefundOrReason'));
      return;
    }
    setBusyId(selected.id);
    setNotice('');
    setActionError('');
    try {
      // Domain 7 #1: closing a dispute (approved/resolved) needs a fresh
      // step-up challenge bound to the requested refund amount, issued
      // against this dispute. Non-closing moves need no fresh proof.
      let stepup = {};
      if (decisionStatus === 'approved' || decisionStatus === 'resolved') {
        stepup = await collectAdminActionStepup(adminApi, '/admin/payment-disputes/stepup-challenges', t, { disputeId: selected.id });
      }
      await adminApi.post(`/admin/payment-disputes/${selected.id}/decision`, {
        status: decisionStatus,
        note: note.trim(),
        ...(refundReference.trim() ? { refundReference: refundReference.trim() } : {}),
        ...(noRefundReason.trim() ? { noRefundReason: noRefundReason.trim() } : {}),
        ...stepup,
      });
      setConfirmOpen(false);
      setSelected(null);
      setNotice(t('adminMoneyDisputes.decidedNotice', { id: selected.id }));
      reload();
    } catch (err) {
      setActionError(serverErrorMessage(err, t('adminMoneyDisputes.decideFailed')));
    } finally {
      setBusyId(null);
    }
  };

  const openConfirm = () => {
    if (closingNeedsRefundOrReason) {
      setActionError(t('adminMoneyDisputes.closureNeedsRefundOrReason'));
      return;
    }
    setConfirmOpen(true);
  };

  return (
    <div className="p-6">
      <h1 className="text-fg-white text-xl font-bold mb-1">
        {t('adminMoneyDisputes.title')}
      </h1>
      <p className="text-fg-gray-muted text-sm mb-4">
        {t('adminMoneyDisputes.subtitle')}
      </p>

      <div className="flex gap-2 mb-4 flex-wrap">
        {STATUSES.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => { setStatus(key); setSelected(null); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${status === key ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-800 text-fg-gray hover:bg-surf-slate-700'}`}
          >
            {t(`adminMoneyDisputes.status.${key}`)}
          </button>
        ))}
      </div>

      {loading && <p className="text-fg-gray-muted">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={serverErrorMessage(loadError, t('adminMoneyDisputes.loadFailed'))} onRetry={reload} />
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
      {!loading && !loadError && disputes.length === 0 && (
        <p className="text-fg-gray-muted">{t('adminMoneyDisputes.empty')}</p>
      )}

      {!loading && !loadError && disputes.length > 0 && (
        <div className="space-y-3">
          {disputes.map((dispute) => {
            const allowed = TRANSITIONS[dispute.status] || [];
            const decisions = Array.isArray(dispute.metadata?.decisions) ? dispute.metadata.decisions : [];
            const lastDecision = decisions[decisions.length - 1];
            const isSelected = selected?.id === dispute.id;
            return (
              <div key={dispute.id} className="bg-surf-slate-900 border border-line-slate-700 rounded-xl p-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <p className="text-fg-white font-semibold">
                      {t('adminMoneyDisputes.dispute', { id: dispute.id })}
                      {' · '}
                      {t(`adminMoneyDisputes.status.${dispute.status}`)}
                    </p>
                    <p className="text-fg-gray-muted text-sm mt-1">
                      {dispute.user_name || dispute.user_email || t('adminMoneyDisputes.unknownFiler')}
                      {dispute.user_email && dispute.user_name ? ` (${dispute.user_email})` : ''}
                      {' · '}
                      {dispute.source_type}
                      {dispute.source_id ? ` ${dispute.source_id}` : ''}
                      {dispute.transaction_reference ? ` · ${dispute.transaction_reference}` : ''}
                    </p>
                    <p className="text-fg-gray-muted text-sm">
                      {t('adminMoneyDisputes.reason', { reason: dispute.reason })}
                      {' · '}
                      {t('adminMoneyDisputes.requested', {
                        amount: adminMoney(Number(dispute.requested_refund_cents || 0) / 100, dispute.currency_code || 'USD'),
                      })}
                      {' · '}
                      {t('adminMoneyDisputes.opened', { date: adminDateTime(dispute.opened_at) })}
                      {dispute.support_ticket_number ? ` · ${t('adminMoneyDisputes.ticket', { ticket: dispute.support_ticket_number })}` : ''}
                    </p>
                    {dispute.details && (
                      <p className="text-fg-gray text-sm mt-2">{dispute.details}</p>
                    )}
                    {lastDecision && (
                      <p className="text-fg-gray-muted text-sm mt-1">
                        {t('adminMoneyDisputes.lastDecision', { note: lastDecision.note || '' })}
                        {lastDecision.noRefundReason ? ` · ${t('adminMoneyDisputes.noRefundReasonShown', { reason: lastDecision.noRefundReason })}` : ''}
                        {lastDecision.refundReference ? ` · ${t('adminMoneyDisputes.refundReferenceShown', { reference: lastDecision.refundReference })}` : ''}
                      </p>
                    )}
                  </div>
                  {allowed.length > 0 && (
                    <button
                      type="button"
                      onClick={() => (isSelected ? setSelected(null) : startDecide(dispute))}
                      className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-solid-orange text-on-solid shrink-0"
                    >
                      {isSelected ? t('adminMoneyDisputes.cancelDecision') : t('adminMoneyDisputes.decide')}
                    </button>
                  )}
                </div>

                {isSelected && (
                  <div className="mt-4 border-t border-line-slate-700 pt-4 space-y-3">
                    <h2 className="text-fg-white font-semibold text-sm">{t('adminMoneyDisputes.decideTitle')}</h2>
                    <label className="block text-sm text-fg-gray">
                      {t('adminMoneyDisputes.statusLabel')}
                      <select
                        value={decisionStatus}
                        onChange={(event) => setDecisionStatus(event.target.value)}
                        className="mt-1 block w-full rounded-lg bg-surf-slate-800 border border-line-slate-700 px-3 py-2 text-fg-white"
                      >
                        {allowed.map((next) => (
                          <option key={next} value={next}>{t(`adminMoneyDisputes.status.${next}`)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm text-fg-gray">
                      {t('adminMoneyDisputes.noteLabel')}
                      <textarea
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder={t('adminMoneyDisputes.notePlaceholder')}
                        rows={3}
                        className="mt-1 block w-full rounded-lg bg-surf-slate-800 border border-line-slate-700 px-3 py-2 text-fg-white"
                      />
                    </label>
                    <label className="block text-sm text-fg-gray">
                      {t('adminMoneyDisputes.refundReferenceLabel')}
                      <input
                        type="text"
                        value={refundReference}
                        onChange={(event) => setRefundReference(event.target.value)}
                        placeholder={t('adminMoneyDisputes.refundReferencePlaceholder')}
                        className="mt-1 block w-full rounded-lg bg-surf-slate-800 border border-line-slate-700 px-3 py-2 text-fg-white"
                      />
                    </label>
                    <label className="block text-sm text-fg-gray">
                      {t('adminMoneyDisputes.noRefundReasonLabel')}
                      <input
                        type="text"
                        value={noRefundReason}
                        onChange={(event) => setNoRefundReason(event.target.value)}
                        placeholder={t('adminMoneyDisputes.noRefundReasonPlaceholder')}
                        className="mt-1 block w-full rounded-lg bg-surf-slate-800 border border-line-slate-700 px-3 py-2 text-fg-white"
                      />
                    </label>
                    {closingNeedsRefundOrReason && (
                      <p className="text-sm text-fg-amber">{t('adminMoneyDisputes.closureNeedsRefundOrReason')}</p>
                    )}
                    <button
                      type="button"
                      disabled={!decisionStatus || !note.trim() || busyId === dispute.id}
                      onClick={openConfirm}
                      className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-solid-orange text-on-solid disabled:opacity-85"
                    >
                      {busyId === dispute.id ? t('adminMoneyDisputes.deciding') : t('adminMoneyDisputes.reviewDecision')}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && !loadError && (
        <div className="flex items-center gap-3 mt-4">
          <button
            type="button"
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            disabled={offset === 0}
            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-surf-slate-800 text-fg-gray disabled:opacity-85"
          >
            {t('adminMoneyDisputes.prev')}
          </button>
          <span className="text-fg-gray-muted text-sm">{t('adminMoneyDisputes.pageInfo', { count: disputes.length, total })}</span>
          <button
            type="button"
            onClick={() => setOffset(offset + PAGE_SIZE)}
            disabled={!hasMore}
            className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-surf-slate-800 text-fg-gray disabled:opacity-85"
          >
            {t('adminMoneyDisputes.next')}
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen && !!selected}
        title={t('adminMoneyDisputes.decideConfirmTitle')}
        message={selected ? t('adminMoneyDisputes.decideConfirmBody', {
          id: selected.id,
          status: decisionStatus ? t(`adminMoneyDisputes.status.${decisionStatus}`) : '',
          amount: adminMoney(Number(selected.requested_refund_cents || 0) / 100, selected.currency_code || 'USD'),
        }) : ''}
        confirmLabel={t('adminMoneyDisputes.decide')}
        onConfirm={submitDecision}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}

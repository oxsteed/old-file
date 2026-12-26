import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { collectAdminActionStepup } from '../../lib/adminActionStepup';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { adminDateTime, adminLocale } from '../../lib/formatters';
import { reportMinor, reportCount, recordScope, statusTone } from '../../lib/creditPaymentAdminView';
import '../../../styles/CreditAdminExperience.css';
import '../../../styles/CreditAdminPaymentPages.css';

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
  const { t, i18n } = useTranslation();
  const locale = adminLocale(i18n.language);
  const lock = useRef(false);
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

  const { data, loading: fetching, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/payment-disputes', {
      signal,
      params: { ...(status !== 'all' ? { status } : {}), limit: PAGE_SIZE, offset },
    });
    if (!Array.isArray(body?.disputes)) throw new Error(t('adminMoneyDisputes.loadFailed'));
    return { disputes: body.disputes, total: reportCount(body.total), scope: `${status}:${offset}` };
  }, [status, offset]);

  const current = data?.scope === `${status}:${offset}`;
  const loading = fetching || (!current && !loadError);
  const disputes = current && !loading && !loadError ? data.disputes : [];
  const total = current && !loading && !loadError ? data.total : null;
  const fields = ['id', 'status', 'currency_code', 'requested_refund_cents', 'updated_at'];
  const currentSelection = selected && disputes.find(row => recordScope(row, fields) === recordScope(selected, fields));
  const hasMore = total !== null ? offset + disputes.length < total : disputes.length === PAGE_SIZE;

  const clearSelection = () => { setSelected(null); setConfirmOpen(false); };
  const startDecide = (dispute) => {
    if (lock.current || !disputes.includes(dispute)) return;
    setConfirmOpen(false);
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
    if (lock.current) return;
    if (!currentSelection || !(TRANSITIONS[currentSelection.status] || []).includes(decisionStatus) || !note.trim()) {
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
    lock.current = true;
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
      const { data: body } = await adminApi.post(`/admin/payment-disputes/${selected.id}/decision`, {
        status: decisionStatus,
        note: note.trim(),
        ...(refundReference.trim() ? { refundReference: refundReference.trim() } : {}),
        ...(noRefundReason.trim() ? { noRefundReason: noRefundReason.trim() } : {}),
        ...stepup,
      });
      if (String(body?.dispute?.id) !== String(selected.id) || body?.dispute?.status !== decisionStatus) throw new Error(t('adminMoneyDisputes.decideFailed'));
      setConfirmOpen(false);
      setSelected(null);
      setNotice(t('adminMoneyDisputes.decidedNotice', { id: selected.id }));
      reload();
    } catch (err) {
      setActionError(serverErrorMessage(err, t('adminMoneyDisputes.decideFailed')));
    } finally {
      lock.current = false;
      setBusyId(null);
    }
  };

  const openConfirm = () => {
    if (lock.current || !currentSelection || !(TRANSITIONS[currentSelection.status] || []).includes(decisionStatus)) return;
    if (closingNeedsRefundOrReason) {
      setActionError(t('adminMoneyDisputes.closureNeedsRefundOrReason'));
      return;
    }
    setConfirmOpen(true);
  };

  return (
    <div className="credit-admin-experience ca-payment-workspace">
      <h1 className="ca-heading">
        {t('adminMoneyDisputes.title')}
      </h1>
      <p className="ca-muted">
        {t('adminMoneyDisputes.subtitle')}
      </p>

      <div className="ca-tab-bar">
        {STATUSES.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => { if (!lock.current) { setStatus(key); setOffset(0); clearSelection(); } }}
            aria-pressed={status === key} disabled={busyId !== null}
            className="ca-secondary"
          >
            {t(`adminMoneyDisputes.status.${key}`)}
          </button>
        ))}
      </div>

      {loading && <p className="ca-loading" role="status">{t('common.loading')}</p>}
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
        <p className="ca-card ca-empty ca-muted">{t('adminMoneyDisputes.empty')}</p>
      )}

      {!loading && !loadError && disputes.length > 0 && (
        <div className="space-y-3">
          {disputes.map((dispute) => {
            const allowed = TRANSITIONS[dispute.status] || [];
            const decisions = Array.isArray(dispute.metadata?.decisions) ? dispute.metadata.decisions : [];
            const lastDecision = decisions[decisions.length - 1];
            const isSelected = currentSelection?.id === dispute.id;
            return (
              <div key={dispute.id} className="ca-card ca-list-card">
                <div className="ca-record-head">
                  <div>
                    <p className="ca-record-title">
                      {t('adminMoneyDisputes.dispute', { id: dispute.id })}
                      {' · '}
                      <span className="ca-badge" data-tone={statusTone(dispute.status)}>{t(`adminMoneyDisputes.status.${dispute.status}`)}</span>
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
                        amount: reportMinor(dispute.requested_refund_cents, dispute.currency_code, locale),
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
                      onClick={() => (isSelected ? clearSelection() : startDecide(dispute))} disabled={busyId !== null}
                      className="ca-primary"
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
                        className="ca-input mt-1" disabled={busyId !== null}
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
                        className="ca-input mt-1" disabled={busyId !== null}
                      />
                    </label>
                    <label className="block text-sm text-fg-gray">
                      {t('adminMoneyDisputes.refundReferenceLabel')}
                      <input
                        type="text"
                        value={refundReference}
                        onChange={(event) => setRefundReference(event.target.value)}
                        placeholder={t('adminMoneyDisputes.refundReferencePlaceholder')}
                        className="ca-input mt-1" disabled={busyId !== null}
                      />
                    </label>
                    <label className="block text-sm text-fg-gray">
                      {t('adminMoneyDisputes.noRefundReasonLabel')}
                      <input
                        type="text"
                        value={noRefundReason}
                        onChange={(event) => setNoRefundReason(event.target.value)}
                        placeholder={t('adminMoneyDisputes.noRefundReasonPlaceholder')}
                        className="ca-input mt-1" disabled={busyId !== null}
                      />
                    </label>
                    {closingNeedsRefundOrReason && (
                      <p className="text-sm text-fg-amber">{t('adminMoneyDisputes.closureNeedsRefundOrReason')}</p>
                    )}
                    <button
                      type="button"
                      disabled={!decisionStatus || !note.trim() || busyId !== null || closingNeedsRefundOrReason}
                      onClick={openConfirm}
                      className="ca-primary"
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
            onClick={() => { clearSelection(); setOffset(Math.max(0, offset - PAGE_SIZE)); }}
            disabled={offset === 0 || busyId !== null}
            className="ca-secondary"
          >
            {t('adminMoneyDisputes.prev')}
          </button>
          <span className="text-fg-gray-muted text-sm">{t('adminMoneyDisputes.pageInfo', { count: disputes.length, total: total ?? '—' })}</span>
          <button
            type="button"
            onClick={() => { clearSelection(); setOffset(offset + PAGE_SIZE); }}
            disabled={!hasMore || busyId !== null}
            className="ca-secondary"
          >
            {t('adminMoneyDisputes.next')}
          </button>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen && !!currentSelection}
        title={t('adminMoneyDisputes.decideConfirmTitle')}
        message={selected ? <div><p>{t('adminMoneyDisputes.decideConfirmBody', {
          id: selected.id,
          status: decisionStatus ? t(`adminMoneyDisputes.status.${decisionStatus}`) : '',
          amount: reportMinor(selected.requested_refund_cents, selected.currency_code, locale),
        })}</p><p>{t('adminMoneyDisputes.noteLabel')}: {note}</p>{refundReference.trim() && <p>{t('adminMoneyDisputes.refundReferenceLabel')}: {refundReference}</p>}{noRefundReason.trim() && <p>{t('adminMoneyDisputes.noRefundReasonLabel')}: {noRefundReason}</p>}</div> : ''}
        confirmLabel={t('adminMoneyDisputes.decide')}
        confirmDisabled={!currentSelection || closingNeedsRefundOrReason || busyId !== null}
        onConfirm={submitDecision}
        onClose={() => { if (!lock.current) setConfirmOpen(false); }}
      />
    </div>
  );
}

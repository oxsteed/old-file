import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  adminListRefunds,
  adminGetRefund,
  adminGetRefundDecisions,
  adminProposeRefund,
  adminVerifyRefundStepUp,
  adminApproveRefund,
  adminRejectRefund,
  adminExecuteRefund,
} from '../../../api/logistics';
import { useAuth } from '../../../hooks/useAuth';
import AdminErrorState from '../../lib/AdminErrorState';
import SectionLoadError from '../../../components/SectionLoadError';
import DestructiveConfirmDialog from '../../components/DestructiveConfirmDialog';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import {formatUsdMinor,formatMajorUsd,parseMajorUsd} from '../../../pages/logistics/logisticsFinanceDisplay';

const NS = 'logistics.refunds';
const STATUSES = ['proposed', 'approved', 'executing', 'processed', 'failed', 'rejected', 'expired', 'pending', 'reviewing'];

const fmtDate = (v, lang) => (v ? new Date(v).toLocaleString(lang) : '—');

export default function RefundsAdmin() {
  const {user}=useAuth();
  return <RefundsWorkspace key={JSON.stringify([user?.id,user?.role,user?.internal_access_route])} user={user}/>;
}
function RefundsWorkspace({user}) {
  const { t, i18n } = useTranslation();
  const fmtMoney=cents=>formatUsdMinor(cents,i18n.language);
  const listGeneration=useRef(0), detailGeneration=useRef(0), decisionGeneration=useRef(0), selectedId=useRef(null), busyLock=useRef(false), live=useRef(true);
  const [detailLoading,setDetailLoading]=useState(false),[decisionsLoading,setDecisionsLoading]=useState(false);
  useEffect(()=>{live.current=true;return()=>{live.current=false;listGeneration.current++;detailGeneration.current++;decisionGeneration.current++;}},[]);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const [decisions, setDecisions] = useState([]);
  const [sectionErrors, setSectionErrors] = useState({});
  const [busy, setBusy] = useState(false);

  // Propose form
  const [proposing, setProposing] = useState(false);
  const [pForm, setPForm] = useState({ payment_attempt_id: '', amount_usd: '', refund_method: 'stripe', reason: '' });

  // Step-up (approve) flow
  const [stepUp, setStepUp] = useState(null); // { caseId, code, verifying }
  const [stepUpFresh, setStepUpFresh] = useState(false);

  // Reject form
  const [rejecting, setRejecting] = useState(null); // caseId
  const [rejectReason, setRejectReason] = useState('');

  // Execute confirmation (destructive-confirm contract: no window.confirm)
  const [confirmingExecute, setConfirmingExecute] = useState(false);

  const load = useCallback(() => {
    if(!live.current)return;
    const generation=++listGeneration.current;
    setLoading(true);setLoadError(null);setRows([]);
    adminListRefunds({ status: status || undefined })
      .then((r) => {if(live.current&&generation===listGeneration.current){if(!Array.isArray(r?.data))throw Error('Unavailable refunds');setRows(r.data);}})
      .catch(err=>{if(live.current&&generation===listGeneration.current)setLoadError(err);})
      .finally(() => {if(live.current&&generation===listGeneration.current)setLoading(false);});
  }, [status]);
  useEffect(() => { load(); }, [load]);

  const loadDetail = useCallback(async (row) => {
    const generation=++detailGeneration.current;
    setDetailLoading(true);setSectionErrors(e=>({...e,detail:false}));
    try {
      const r = await adminGetRefund(row.id);
      if(!live.current||generation!==detailGeneration.current||String(selectedId.current)!==String(row.id))return;
      if(!r?.data||String(r.data.id)!==String(row.id))throw Error('Wrong refund detail');
      setSelected(r.data);
    } catch {if(live.current&&generation===detailGeneration.current)setSectionErrors(e=>({...e,detail:true}));}
    finally {if(live.current&&generation===detailGeneration.current)setDetailLoading(false);}
  }, []);
  const loadDecisions = useCallback(async (row) => {
    const generation=++decisionGeneration.current;
    setDecisions([]);setDecisionsLoading(true);setSectionErrors(e=>({...e,decisions:false}));
    try {
      const r = await adminGetRefundDecisions(row.id);
      if(!live.current||generation!==decisionGeneration.current||String(selectedId.current)!==String(row.id))return;
      if(!Array.isArray(r?.data))throw Error('Unavailable decisions');
      setDecisions(r.data);
    } catch {if(live.current&&generation===decisionGeneration.current)setSectionErrors(e=>({...e,decisions:true}));}
    finally {if(live.current&&generation===decisionGeneration.current)setDecisionsLoading(false);}
  }, []);
  const closeCase=()=>{
    selectedId.current=null;detailGeneration.current++;decisionGeneration.current++;
    setSelected(null);setDecisions([]);setStepUp(null);setStepUpFresh(false);setRejecting(null);setRejectReason('');setConfirmingExecute(false);
    setDetailLoading(false);setDecisionsLoading(false);setSectionErrors({});
  };
  const openCase = (row) => {
    if(!row?.id){closeCase();return;}
    selectedId.current=row.id;setSelected(row);setDecisions([]);setSectionErrors({});
    setStepUp(null);setStepUpFresh(false);setRejecting(null);setRejectReason('');setConfirmingExecute(false);
    loadDetail(row); loadDecisions(row);
  };
  const currentReady=!!selected&&!detailLoading&&!decisionsLoading&&!sectionErrors.detail&&!sectionErrors.decisions&&String(selected.id)===String(selectedId.current);
  const acquire=()=>{if(busyLock.current)return false;busyLock.current=true;setBusy(true);return true;};
  const release=()=>{busyLock.current=false;if(live.current)setBusy(false);};

  const statusLabel = (value) => t(`${NS}.status.${value}`, { defaultValue: String(value).replace(/_/g, ' ') });

  const doPropose = async () => {
    const parsed=parseMajorUsd(pForm.amount_usd);
    const amountCents=parsed!==null&&parsed>0n&&parsed<=BigInt(Number.MAX_SAFE_INTEGER)?Number(parsed):null;
    if (!pForm.payment_attempt_id.trim() || !Number.isInteger(amountCents) || amountCents <= 0 || !pForm.reason.trim()) {
      toast.error(t(`${NS}.proposeInvalid`));
      return;
    }
    if(!acquire())return;
    try {
      await adminProposeRefund({
        payment_attempt_id: pForm.payment_attempt_id.trim(),
        amount_cents: amountCents,
        refund_method: pForm.refund_method,
        reason: pForm.reason.trim(),
      });
      toast.success(t(`${NS}.toastProposed`));
      setProposing(false);
      setPForm({ payment_attempt_id: '', amount_usd: '', refund_method: 'stripe', reason: '' });
      load();
    } catch {
      toast.error(t('common.failedToUpdate'));
    } finally { release(); }
  };

  const doVerifyStepUp = async () => {
    if (!stepUp?.code?.trim()||stepUp.verifying||!currentReady||String(stepUp.caseId)!==String(selectedId.current)||!acquire()) return;
    const caseId=stepUp.caseId;
    setStepUp({ ...stepUp, verifying: true });
    try {
      await adminVerifyRefundStepUp(stepUp.code.trim());
      toast.success(t(`${NS}.toastStepupOk`));
      if(live.current&&String(selectedId.current)===String(caseId)){setStepUp(null);setStepUpFresh(true);}
    } catch {
      toast.error(t(`${NS}.toastStepupFailed`));
      if(live.current&&String(selectedId.current)===String(caseId))setStepUp({ ...stepUp, verifying: false });
    } finally {release();}
  };

  const doApprove = async (note) => {
    if(!currentReady||selected.status!=='proposed'||!canReview||!stepUpFresh||!acquire())return;
    const caseId=selected.id;
    try {
      const res = await adminApproveRefund(caseId, note ? { reason: note } : {});
      toast.success(t(`${NS}.toastApproved`));
      setStepUpFresh(false);
      if(live.current&&String(selectedId.current)===String(caseId)){if(String(res?.data?.id)===String(caseId))openCase(res.data);else if(selected){setStepUpFresh(false);loadDetail(selected);loadDecisions(selected);}}
      load();
    } catch {
      if(live.current){setStepUpFresh(false);loadDetail(selected);loadDecisions(selected);toast.error(t('common.failedToUpdate'));}
    } finally { release(); }
  };

  const doReject = async () => {
    if(!currentReady||selected.status!=='proposed'||!canReview||String(rejecting)!==String(selectedId.current))return;
    const caseId=rejecting;
    if (!rejectReason.trim()) { toast.error(t(`${NS}.rejectReasonRequired`)); return; }
    if(!acquire())return;
    try {
      const res = await adminRejectRefund(caseId, { reason: rejectReason.trim() });
      toast.success(t(`${NS}.toastRejected`));
      setRejecting(null);
      setRejectReason('');
      if(live.current&&String(selectedId.current)===String(caseId)){if(String(res?.data?.id)===String(caseId))openCase(res.data);else if(selected){setStepUpFresh(false);loadDetail(selected);loadDecisions(selected);}}
      load();
    } catch {
      toast.error(t('common.failedToUpdate'));
    } finally { release(); }
  };

  const doExecute = async () => {
    if(!currentReady||selected.status!=='approved'||String(confirmingExecute)!==String(selectedId.current)||!acquire())return;
    const caseId=selected.id;
    setConfirmingExecute(false);
    try {
      const res = await adminExecuteRefund(caseId);
      if (res.failed) toast.error(t(`${NS}.toastExecuteFailed`));
      else if (res.replayed) toast.success(t(`${NS}.toastExecuteReplayed`));
      else toast.success(t(`${NS}.toastExecuted`));
      if(live.current&&String(selectedId.current)===String(caseId)){if(String(res?.data?.id)===String(caseId))openCase(res.data);else if(selected){setStepUpFresh(false);loadDetail(selected);loadDecisions(selected);}}
      load();
    } catch {
      toast.error(t('common.failedToUpdate'));
    } finally { release(); }
  };

  const isProposer = selected && user?.id != null && selected.proposed_by != null && String(selected.proposed_by) === String(user.id);
  const canReview = Boolean(selected?.proposed_by != null && user?.id != null && !isProposer);

  return (
    <div className="lx-page logistics-experience logistics-operator logistics-admin-experience lx-risk-admin">
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t(`${NS}.title`)}</h1>
        <p className="lx-page-sub">{t(`${NS}.subtitle`)}</p>
      </div>

      <div className="lx-filter-bar">
        <select className="lx-select" value={status} onChange={(e) => {if(!busyLock.current){listGeneration.current++;setRows([]);setLoading(true);closeCase();setStatus(e.target.value);}}} disabled={busy} aria-label={t(`${NS}.filterStatus`)}>
          <option value="">{t(`${NS}.allStatuses`)}</option>
          {STATUSES.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
        <button className="lx-btn-primary" disabled={busy} onClick={() => setProposing(true)}>{t(`${NS}.proposeButton`)}</button>
      </div>

      {loading && <div className="lx-loading">{t(`${NS}.loading`)}</div>}
      {!loading && loadError && <AdminErrorState onRetry={load} />}

      {!loading && !loadError && (
        <div className="lx-table-wrap">
          <table className="lx-table" role="table">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader">{t(`${NS}.thReference`)}</th>
                <th scope="col" role="columnheader">{t(`${NS}.thAmount`)}</th>
                <th scope="col" role="columnheader">{t(`${NS}.thMethod`)}</th>
                <th scope="col" role="columnheader">{t(`${NS}.thReason`)}</th>
                <th scope="col" role="columnheader">{t(`${NS}.thProposer`)}</th>
                <th scope="col" role="columnheader">{t(`${NS}.thStatus`)}</th>
                <th scope="col" role="columnheader">{t(`${NS}.thCreated`)}</th>
                <th scope="col" role="columnheader"></th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((r) => (
                <tr key={r.id} role="row">
                  <td role="cell" data-label={t(`${NS}.thReference`)}><code style={{ fontSize: '.78rem' }}>{r.reference}</code></td>
                  <td role="cell" data-label={t(`${NS}.thAmount`)} style={{ fontWeight: 700, color: 'var(--color-primary)' }}>{r.amount_cents != null ? fmtMoney(r.amount_cents) : formatMajorUsd(r.requested_amount_usd,i18n.language)}</td>
                  <td role="cell" data-label={t(`${NS}.thMethod`)} style={{ fontSize: '.8rem' }}>{r.refund_method ? t(`${NS}.method.${r.refund_method}`, { defaultValue: r.refund_method }) : '—'}</td>
                  <td role="cell" data-label={t(`${NS}.thReason`)} style={{ fontSize: '.82rem', maxWidth: '16rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.refund_reason}</td>
                  <td role="cell" data-label={t(`${NS}.thProposer`)} style={{ fontSize: '.82rem' }}>{r.proposer_name || '—'}</td>
                  <td role="cell" data-label={t(`${NS}.thStatus`)}><LogisticsStatusPill status={r.status} label={statusLabel(r.status)} /></td>
                  <td role="cell" data-label={t(`${NS}.thCreated`)} style={{ fontSize: '.8rem' }}>{fmtDate(r.created_at, i18n.language)}</td>
                  <td role="cell" className="lx-risk-row-action">
                    <button className="lx-btn-secondary" style={{ fontSize: '.72rem', padding: '.25rem .65rem' }} disabled={busy} onClick={() => openCase(r)}>
                      {t(`${NS}.review`)}
                    </button>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={8} className="lx-table-empty-cell">{t(`${NS}.empty`)}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Detail / review modal ─────────────────────────── */}
      <LogisticsModal open={!!selected} title={selected?.reference} onClose={() => {if(!busyLock.current)closeCase();}}>
        {selected && (
          <>
            {(detailLoading||decisionsLoading)&&<p role="status" className="lx-loading">{t(`${NS}.loading`)}</p>}
            {sectionErrors.detail && <div className="mb-4"><SectionLoadError compact onRetry={() => loadDetail(selected)} /></div>}
            {sectionErrors.decisions && <div className="mb-4"><SectionLoadError compact onRetry={() => loadDecisions(selected)} /></div>}
            <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '.35rem 1rem', fontSize: '.85rem', marginBottom: '1rem' }}>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dAmount`)}</dt><dd>{fmtMoney(selected.amount_cents)}</dd>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dMethod`)}</dt><dd>{selected.refund_method || '—'}</dd>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dPaymentAttempt`)}</dt><dd><code>{selected.original_payment_attempt_id || '—'}</code></dd>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dReason`)}</dt><dd>{selected.refund_reason}</dd>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dProposer`)}</dt><dd>{selected.proposer_name || '—'}</dd>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dApprover`)}</dt><dd>{selected.approver_name || '—'}</dd>
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dFreshAuthAt`)}</dt><dd>{fmtDate(selected.fresh_auth_at, i18n.language)}</dd>
              {selected.stripe_refund_id && (<><dt style={{ fontWeight: 700 }}>{t(`${NS}.dProcessorRef`)}</dt><dd><code>{selected.stripe_refund_id}</code></dd></>)}
              {selected.processor_ref && (<><dt style={{ fontWeight: 700 }}>{t(`${NS}.dProcessorRef`)}</dt><dd><code>{selected.processor_ref}</code></dd></>)}
              {selected.rejection_reason && (<><dt style={{ fontWeight: 700 }}>{t(`${NS}.dRejectionReason`)}</dt><dd>{selected.rejection_reason}</dd></>)}
              <dt style={{ fontWeight: 700 }}>{t(`${NS}.dStatus`)}</dt>
              <dd><LogisticsStatusPill status={selected.status} label={statusLabel(selected.status)} /></dd>
            </dl>

            {decisions.length > 0 && (
              <div style={{ marginBottom: '1rem' }}>
                <h4 style={{ fontSize: '.85rem', marginBottom: '.5rem' }}>{t(`${NS}.dDecisions`)}</h4>
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, fontSize: '.8rem' }}>
                  {decisions.map((d) => (
                    <li key={d.id} style={{ padding: '.4rem 0', borderTop: '1px solid var(--color-border)' }}>
                      <strong>{d.action}</strong> · {d.actor_name || t(`${NS}.system`)} · {fmtDate(d.decided_at, i18n.language)}
                      {d.reason && <div style={{ color: 'var(--color-text-muted)' }}>{d.reason}</div>}
                      {d.fresh_auth_ref && <div style={{ color: 'var(--color-text-muted)' }}><code>auth:{String(d.fresh_auth_ref).slice(0, 12)}…</code></div>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Self-approval guard: the proposer can never approve their own case. */}
            {selected.status === 'proposed' && isProposer && (
              <div className="lx-alert" role="alert" style={{ marginBottom: '1rem' }}>
                {t(`${NS}.selfApprovalBlocked`)}
              </div>
            )}

            <div style={{ display: 'flex', gap: '.5rem', flexWrap: 'wrap' }}>
              {selected.status === 'proposed' && canReview && (
                <>
                  {!stepUpFresh ? (
                    <button className="lx-btn-primary" disabled={busy || !currentReady} onClick={() => setStepUp({ caseId: selected.id, code: '', verifying: false })}>
                      {t(`${NS}.approveButtonStepup`)}
                    </button>
                  ) : (
                    <button className="lx-btn-primary" disabled={busy || !currentReady} onClick={() => doApprove()}>
                      {t(`${NS}.approveButton`)}
                    </button>
                  )}
                  <button className="lx-btn-secondary" disabled={busy || !currentReady} onClick={() => setRejecting(selected.id)}>
                    {t(`${NS}.rejectButton`)}
                  </button>
                </>
              )}
              {selected.status === 'approved' && (
                <button className="lx-btn-primary" disabled={busy || !currentReady} onClick={() => setConfirmingExecute(selected.id)}>
                  {t(`${NS}.executeButton`)}
                </button>
              )}
              {selected.status === 'executing' && (
                <span style={{ fontSize: '.8rem', color: 'var(--color-text-muted)' }}>{t(`${NS}.executingNote`)}</span>
              )}
            </div>
          </>
        )}
      </LogisticsModal>

      {/* ── Propose modal ─────────────────────────────────── */}
      <LogisticsModal open={proposing} title={t(`${NS}.proposeTitle`)} onClose={() => setProposing(false)}>
        <div style={{ display: 'grid', gap: '.75rem' }}>
          <label className="lx-label">{t(`${NS}.fPaymentAttemptId`)}
            <input className="lx-input" value={pForm.payment_attempt_id}
              onChange={(e) => setPForm((f) => ({ ...f, payment_attempt_id: e.target.value }))} />
          </label>
          <p style={{ fontSize: '.78rem', color: 'var(--color-text-muted)', margin: 0 }}>{t(`${NS}.fPaymentAttemptHelp`)}</p>
          <label className="lx-label">{t(`${NS}.fAmountUsd`)}
            <input className="lx-input" type="number" min="0.01" step="0.01" value={pForm.amount_usd}
              onChange={(e) => setPForm((f) => ({ ...f, amount_usd: e.target.value }))} />
          </label>
          <label className="lx-label">{t(`${NS}.fMethod`)}
            <select className="lx-select" value={pForm.refund_method}
              onChange={(e) => setPForm((f) => ({ ...f, refund_method: e.target.value }))}>
              <option value="stripe">{t(`${NS}.method.stripe`)}</option>
              <option value="credit">{t(`${NS}.method.credit`)}</option>
            </select>
          </label>
          <label className="lx-label">{t(`${NS}.fReason`)}
            <textarea className="lx-input" rows={3} maxLength={200} value={pForm.reason}
              onChange={(e) => setPForm((f) => ({ ...f, reason: e.target.value }))} />
          </label>
          <div style={{ display: 'flex', gap: '.5rem', justifyContent: 'flex-end' }}>
            <button className="lx-btn-secondary" onClick={() => setProposing(false)}>{t(`${NS}.cancel`)}</button>
            <button className="lx-btn-primary" disabled={busy} onClick={doPropose}>{t(`${NS}.submit`)}</button>
          </div>
        </div>
      </LogisticsModal>

      {/* ── Step-up modal (fresh TOTP auth before approve) ── */}
      <LogisticsModal open={!!stepUp} title={t(`${NS}.stepupTitle`)} onClose={() => {if(!busyLock.current)setStepUp(null);}}>
        <p style={{ fontSize: '.85rem' }}>{t(`${NS}.stepupBody`)}</p>
        <label className="lx-label">{t(`${NS}.fCode`)}
          <input className="lx-input" inputMode="numeric" autoComplete="one-time-code"
            value={stepUp?.code || ''} disabled={stepUp?.verifying}
            onChange={(e) => setStepUp((s) => ({ ...s, code: e.target.value }))} />
        </label>
        <div style={{ display: 'flex', gap: '.5rem', justifyContent: 'flex-end', marginTop: '.75rem' }}>
          <button className="lx-btn-secondary" disabled={busy} onClick={() => setStepUp(null)}>{t(`${NS}.cancel`)}</button>
          <button className="lx-btn-primary" disabled={stepUp?.verifying || !stepUp?.code?.trim()} onClick={doVerifyStepUp}>
            {t(`${NS}.verify`)}
          </button>
        </div>
      </LogisticsModal>

      {/* ── Reject modal ──────────────────────────────────── */}
      <LogisticsModal open={!!rejecting} title={t(`${NS}.rejectTitle`)} onClose={() => setRejecting(null)}>
        <label className="lx-label">{t(`${NS}.fRejectReason`)}
          <textarea className="lx-input" rows={3} value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)} />
        </label>
        <div style={{ display: 'flex', gap: '.5rem', justifyContent: 'flex-end', marginTop: '.75rem' }}>
          <button className="lx-btn-secondary" onClick={() => setRejecting(null)}>{t(`${NS}.cancel`)}</button>
          <button className="lx-btn-primary" disabled={busy} onClick={doReject}>{t(`${NS}.rejectConfirm`)}</button>
        </div>
      </LogisticsModal>

      {/* ── Execute confirmation (destructive-confirm contract) ── */}
      <DestructiveConfirmDialog
        open={!!confirmingExecute}
        title={t(`${NS}.executeButton`)}
        description={t(`${NS}.executeConfirmBody`)}
        confirmLabel={t(`${NS}.executeButton`)}
        onConfirm={doExecute}
        onCancel={() => setConfirmingExecute(false)}
      />
    </div>
  );
}

import { useHasGrant } from '../../../lib/GrantGuard';
import '../../../../styles/CreditAdminExperience.css';
import './CreditGovernanceExperience.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { exactAdminInteger, formatAdminMinor } from '../../../lib/creditAdminAmounts';
import { useAuth } from '../../../../hooks/useAuth';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import {
  AdminActionDialog,
  CreditSubNav,
  Section,
  dateTime,
  useCreditDialog,
  useCreditPageState,
} from './shared';

import {
  AGENT_ADJUSTMENT_ENDPOINTS,
  canCancelAdjustment,
  canDecideAdjustment,
  isOwnProposal,
} from './agentAdjustmentQueue';

/**
 * Expiry urgency styling for the maker-checker Expires column: expired or
 * under an hour left renders red, under 24 hours renders amber, anything
 * further out keeps the default muted tone.
 */
function expiryUrgencyClass(expiresAt) {
  if (!expiresAt) return 'text-fg-gray-muted';
  const remaining = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(remaining)) return 'text-fg-gray-muted';
  if (remaining <= 0) return 'text-fg-red-muted font-semibold';
  if (remaining < 60 * 60 * 1000) return 'text-fg-red font-semibold';
  if (remaining < 24 * 60 * 60 * 1000) return 'text-fg-amber font-semibold';
  return 'text-fg-gray-muted';
}

function PendingActionQueue({ busy, setBusy, setNotice, setError, requestDialog, refreshSignal = 0 }) {
  const { t, i18n } = useTranslation('credit');
  const { user } = useAuth();
  const adminId = user?.id;
  const grant = useHasGrant('manage_financials');
  const currentRequest = useRef(0);
  const actionLock = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; currentRequest.current++; }; }, []);
  const [actions, setActions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [stepup, setStepup] = useState(null);
  const [stepupCode, setStepupCode] = useState('');

  const loadActions = useCallback(async () => {
    const request = ++currentRequest.current;
    setLoading(true);
    setActions([]);
    setStepup(null); setStepupCode('');
    setLoadError('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/pending-actions', { params: { status: 'pending', limit: 50 } });
      if (request !== currentRequest.current) return;
      if (!Array.isArray(response.data?.pendingActions)) throw new Error('Invalid pending action response');
      setActions(response.data.pendingActions);
    } catch (err) {
      if (request === currentRequest.current) setLoadError(safeCreditErrorMessage(err, t('adminMakerCheckerLoadFailed')));
    } finally {
      if (request === currentRequest.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => { loadActions(); }, [loadActions, refreshSignal]);

  // ADM-155/ADM-156: pending-action payloads carry the amount in camelCase
  // or snake_case depending on the maker route. Read both so the checker
  // queue and the step-up challenge always show/bind the real amount.
  const payloadAmountCents = (action) => {
    const payload = action?.payload || {};
    const raw = payload.amountCents ?? payload.amount_cents;
    return exactAdminInteger(raw);
  };
  const payloadCurrencyCode = (action) => {
    const payload = action?.payload || {};
    return payload.currencyCode || payload.currency_code || undefined;
  };

  const payloadSummary = (action) => {
    const payload = action.payload || {};
    if(action.actionType==='credit_fee_schedule_update'&&payload.create===true){
      const currency=payload.currencyCode;
      const money=value=>formatAdminMinor(value,currency,i18n.language);
      return [currency,t('transactionTransfer'),t('moneyOut.fixedCents')+': '+money(payload.fixedCents),t('moneyOut.bps')+': '+payload.percentageBps,t('moneyOut.minCents')+': '+money(payload.minFeeCents),t('moneyOut.maxCents')+': '+(payload.maxFeeCents==null?'—':money(payload.maxFeeCents)),t(payload.isActive?'adminActive':'adminDisabled')].join(' · ');
    }
    const parts = [];
    const amount = payloadAmountCents(action);
    if (amount !== null) parts.push(formatAdminMinor(amount, payloadCurrencyCode(action), i18n.language));
    const ids = ['settlementId', 'withdrawalId', 'customerId', 'accountId', 'disputeId', 'id'];
    for (const key of ids) {
      if (payload[key]) { parts.push(`${key}: ${String(payload[key]).slice(0, 12)}`); break; }
    }
    if (payload.operationType) parts.push(payload.operationType);
    return parts.length ? parts.join(' · ') : t('adminMakerCheckerNoPayloadSummary');
  };

  const canDecide = action => Boolean(grant.allowed && !grant.loading && adminId && action.requestedBy && String(action.requestedBy) !== String(adminId) && action.status === 'pending' && (action.expiresAt == null || (Number.isFinite(Date.parse(action.expiresAt)) && Date.parse(action.expiresAt) > Date.now())) && !loading && !loadError);
  const issueApproveChallenge = async (action) => {
    if (busy || actionLock.current || !canDecide(action)) return;
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      // ADM-155: bind the challenge to the action's real amount so the
      // checker sees what they are approving.
      const amount = payloadAmountCents(action);
      const response = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', {
        actionType: 'pending_action_approve',
        // Auth audit item 6: the server resolves the amount from the
        // stored action (settlement net_cents, withdrawal row amount)
        // when this id is present, so issue and verify agree even for
        // actions whose payload carries no amount.
        pendingActionId: action.id,
        amountCents: amount !== null && Number.isSafeInteger(Number(amount)) ? Number(amount) : undefined,
        currencyCode: payloadCurrencyCode(action),
      });
      if (!alive.current) return;
      if (!response.data?.challenge?.id) throw new Error('Invalid challenge response');
      setStepup({ actionId: action.id, challengeId: response.data.challenge.id, expiresAt: response.data.challenge.expiresAt });
      setStepupCode('');
      setNotice(t('adminMakerCheckerStepupIssued'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminMakerCheckerChallengeFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };

  const confirmApprove = async () => {
    if (!stepup || busy || actionLock.current || !canDecide(actions.find(action => action.id === stepup.actionId) || {}) || (!Number.isFinite(Date.parse(stepup.expiresAt)) || Date.parse(stepup.expiresAt) <= Date.now())) return;
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/pending-actions/${stepup.actionId}/decision`, {
        decision: 'approve',
        stepupChallengeId: stepup.challengeId,
        stepupCode,
      });
      setNotice(t('adminMakerCheckerApproved'));
      setStepup(null); setStepupCode('');
      await loadActions();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminMakerCheckerDecisionFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };

  const rejectAction = async (action) => {
    if (busy || actionLock.current || !canDecide(action)) return;
    actionLock.current = true; setBusy(true);
    const reason = await requestDialog({
      kind: 'text',
      title: t('adminMakerCheckerRejectTitle'),
      description: t('adminMakerCheckerRejectDescription', { type: action.actionType }),
      label: t('adminRequiredAuditReason'),
    });
    if (!alive.current || !canDecide(action) || !reason?.trim()) { actionLock.current = false; setBusy(false); if (alive.current && !reason?.trim()) setError(t('adminMakerCheckerReasonRequired')); return; }
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/pending-actions/${action.id}/decision`, { decision: 'rejected', reason: reason.trim() });
      setNotice(t('adminMakerCheckerRejected'));
      await loadActions();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('adminMakerCheckerDecisionFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };

  return <Section eyebrow="Pending actions" title="Maker-checker queue" detail="Money-moving actions queued by one admin wait here for a different admin to approve. Approving needs a fresh verification code; rejecting needs a reason. Nothing executes until a second identity approves it.">
    {loadError && <div role="alert" aria-live="assertive" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-amber-500/65 bg-amber-500/11 px-4 py-3 text-sm text-fg-amber-strong"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{loadError}</span><button type="button" onClick={loadActions} disabled={loading || busy} className="rounded-lg border border-line-amber-400/65 px-3 py-2 text-xs font-semibold text-fg-amber-strong hover:bg-amber-500/10 disabled:opacity-85">{t('adminRetry')}</button></div>}
    <div className="mt-5 ca-table-wrap ca-table-mobile">
<table className="ca-table text-sm"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminMakerCheckerAction')}</th><th className="px-3 py-3 font-medium">{t('adminMakerCheckerMaker')}</th><th className="px-3 py-3 font-medium">{t('adminMakerCheckerPayload')}</th><th className="px-3 py-3 font-medium">{t('adminMakerCheckerExpires')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{loadError ? null : loading ? <tr><td colSpan="5" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminLoading')}</td></tr> : !actions.length ? <tr><td colSpan="5" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminMakerCheckerEmpty')}</td></tr> : actions.map((action) => <tr key={action.id}><td data-label={t('adminMakerCheckerAction')} className="px-3 py-3"><span className="font-mono text-[11px] text-fg-orange">{action.actionType}</span><p className="mt-1 font-mono text-[10px] text-gray-700">{action.id.slice(0, 8)}</p></td><td data-label={t('adminMakerCheckerMaker')} className="px-3 py-3 text-gray-900 dark:text-white"><span className="font-mono text-[11px]">{action.requestedBy || t('adminUnknown')}</span><p className="mt-1 text-fg-gray">{dateTime(action.requestedAt)}</p></td><td data-label={t('adminMakerCheckerPayload')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{payloadSummary(action)}<details><summary className="cursor-pointer text-fg-sky">{t('adminViewState')}</summary><pre className="mt-2 max-w-[320px] whitespace-pre-wrap break-words text-[10px] leading-4 text-fg-gray-muted">{JSON.stringify(action.payload || {}, null, 2)}</pre></details></td><td data-label={t('adminMakerCheckerExpires')} className={`px-3 py-3 ${expiryUrgencyClass(action.expiresAt)}`}>{dateTime(action.expiresAt)}</td><td data-label={t('adminControls')} className="px-3 py-3"><div className="flex flex-wrap gap-2">{adminId && String(action.requestedBy) === String(adminId) && <p className="ca-muted">{t('agentAdjQueueOwnProposal')}</p>}<button type="button" disabled={busy || !canDecide(action)} onClick={() => issueApproveChallenge(action)} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminApprove')}</button><button type="button" disabled={busy || !canDecide(action)} onClick={() => rejectAction(action)} className="rounded-lg border border-line-red-500/65 px-2.5 py-2 font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('adminReject')}</button></div></td></tr>)}</tbody></table></div>
    {stepup && <div className="mt-3 rounded-xl border border-line-amber-500/65 bg-amber-500/5 p-3">
      <p className="text-xs text-fg-amber-strong">{t('adminMakerCheckerStepupPrompt')}</p>
      <p className="mt-1 font-mono text-[10px] text-fg-gray-muted">{t('adminMakerCheckerExpires')}: {dateTime(stepup.expiresAt)}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input aria-label={t('adminMakerCheckerCodePlaceholder')} autoComplete="one-time-code" value={stepupCode} onChange={(event) => setStepupCode(event.target.value.replace(/\D/g, '').slice(0, 12))} inputMode="numeric" placeholder={t('adminMakerCheckerCodePlaceholder')} className="w-44 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 font-mono text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-amber-400" />
        <button type="button" onClick={confirmApprove} disabled={busy || stepupCode.length < 4 || !canDecide(actions.find(action => action.id === stepup.actionId) || {}) || !Number.isFinite(Date.parse(stepup.expiresAt)) || Date.parse(stepup.expiresAt) <= Date.now()} className="rounded-lg bg-solid-amber px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-amber-hover disabled:opacity-85">{t('adminMakerCheckerConfirmApprove')}</button>
        <button type="button" onClick={() => { setStepup(null); setStepupCode(''); }} disabled={busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('cancel')}</button>
      </div>
    </div>}
  </Section>;
}

/**
 * Approval queue for agent-proposed OxSteed Credit adjustments.
 *
 * Adjustments at or above the two-person threshold sit here as PENDING until
 * a DIFFERENT admin approves them. The server 403s self-approval, so this UI
 * never offers Approve/Reject to the proposer: their own rows show an
 * explanation plus a Withdraw action instead. This is the human-supervision
 * fail-safe made visible: every row shows who proposed it, the reason, the
 * amount, and the before/after balances (pending until applied).
 */
function AgentAdjustmentQueue({ busy, setBusy, setNotice, setError, requestDialog, refreshSignal = 0 }) {
  const { t, i18n } = useTranslation('credit');
  const { user } = useAuth();
  const adminId = user?.id || null;
  const currentRequest = useRef(0);
  const actionLock = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; currentRequest.current++; }; }, []);
  const [adjustments, setAdjustments] = useState([]);
  const [thresholdCents, setThresholdCents] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // 707 (D-424): the list response carries readOnly: true when the caller
  // holds a finance-read grant but not manage_financials. A read-only
  // viewer sees the queue and the audit trail, never the decide actions.
  const [readOnly, setReadOnly] = useState(true);

  const loadAdjustments = useCallback(async () => {
    const request = ++currentRequest.current;
    setAdjustments([]); setReadOnly(true); setThresholdCents(null);
    setLoading(true);
    setLoadError('');
    try {
      const response = await adminApi.get(AGENT_ADJUSTMENT_ENDPOINTS.pending, { params: { limit: 50 } });
      if (request !== currentRequest.current) return;
      if (!Array.isArray(response.data?.adjustments)) throw new Error('Invalid adjustment queue response');
      setAdjustments(response.data.adjustments);
      setReadOnly(response.data?.readOnly !== false);
      setThresholdCents(exactAdminInteger(response.data?.thresholdCents));
    } catch (err) {
      if (request === currentRequest.current) setLoadError(safeCreditErrorMessage(err, t('agentAdjQueueLoadFailed')));
    } finally {
      if (request === currentRequest.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => { loadAdjustments(); }, [loadAdjustments, refreshSignal]);

  const money = (value, currency) => formatAdminMinor(value, currency, i18n.language);
  const signedMoney = (adjustment) => { const value = exactAdminInteger(adjustment.amountCents); const label = money(value, adjustment.currencyCode); return value !== null && value > 0n && label !== '—' ? '+' + label : label; };
  const permitted = (adjustment, action) => alive.current && !loading && !loadError && !readOnly && (action === 'cancel' ? canCancelAdjustment(adjustment, adminId) : canDecideAdjustment(adjustment, adminId));

  const approveAdjustment = async (adjustment) => {
    if (busy || actionLock.current || !permitted(adjustment, 'decide')) return;
    actionLock.current = true; setBusy(true);
    const confirmed = await requestDialog({
      kind: 'confirm',
      title: t('agentAdjQueueApproveTitle'),
      description: t('agentAdjQueueApproveDescription', { amount: signedMoney(adjustment) }),
    });
    if (!confirmed || !permitted(adjustment, 'decide')) { actionLock.current = false; setBusy(false); return; }
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      // ADM-186: the approver must prove a fresh step-up challenge before
      // money moves, matching the super-admin checker path.
      const challengeResponse = await adminApi.post(AGENT_ADJUSTMENT_ENDPOINTS.stepup, { adjustmentId: adjustment.id });
      if (!alive.current) return;
      const challengeId = challengeResponse.data?.challenge?.id;
      if (!challengeId) { setError(t('agentAdjQueueStepupFailed')); return; }
      setNotice(t('adminMakerCheckerStepupIssued'));
      const code = await requestDialog({
        kind: 'text',
        title: t('agentAdjQueueStepupTitle'),
        description: t('agentAdjQueueStepupDescription', { amount: signedMoney(adjustment) }),
        label: t('agentAdjQueueStepupLabel'),
      });
      if (!alive.current || !permitted(adjustment, 'decide')) return;
      if (!code?.trim()) { setError(t('agentAdjQueueStepupRequired')); return; }
      await adminApi.post(AGENT_ADJUSTMENT_ENDPOINTS.approve(adjustment.id), {
        stepupChallengeId: challengeId,
        stepupCode: code.trim(),
      });
      setNotice(t('agentAdjQueueApproved'));
      await loadAdjustments();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('agentAdjQueueDecisionFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };

  const rejectAdjustment = async (adjustment) => {
    if (busy || actionLock.current || !permitted(adjustment, 'decide')) return;
    actionLock.current = true; setBusy(true);
    const reason = await requestDialog({
      kind: 'text',
      title: t('agentAdjQueueRejectTitle'),
      description: t('agentAdjQueueRejectDescription', { amount: signedMoney(adjustment) }),
      label: t('adminRequiredAuditReason'),
    });
    if (!permitted(adjustment, 'decide') || !reason?.trim()) { actionLock.current = false; setBusy(false); if (alive.current && !reason?.trim()) setError(t('adminMakerCheckerReasonRequired')); return; }
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post(AGENT_ADJUSTMENT_ENDPOINTS.reject(adjustment.id), { rejectReason: reason.trim() });
      setNotice(t('agentAdjQueueRejected'));
      await loadAdjustments();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('agentAdjQueueDecisionFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };

  const cancelAdjustment = async (adjustment) => {
    if (busy || actionLock.current || !permitted(adjustment, 'cancel')) return;
    actionLock.current = true; setBusy(true);
    const confirmed = await requestDialog({
      kind: 'confirm',
      title: t('agentAdjQueueCancelTitle'),
      description: t('agentAdjQueueCancelDescription', { amount: signedMoney(adjustment) }),
    });
    if (!confirmed || !permitted(adjustment, 'cancel')) { actionLock.current = false; setBusy(false); return; }
    actionLock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      await adminApi.post(AGENT_ADJUSTMENT_ENDPOINTS.cancel(adjustment.id));
      setNotice(t('agentAdjQueueCancelled'));
      await loadAdjustments();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('agentAdjQueueDecisionFailed')));
    } finally { actionLock.current = false; setBusy(false); }
  };

  const auditTrail = (adjustment) => [
    [t('agentAdjQueueProposer'), adjustment.proposedByName || adjustment.proposedBy || t('adminUnknown')],
    [t('agentAdjQueueProposedAt'), dateTime(adjustment.proposedAt)],
    [t('agentAdjQueueReason'), adjustment.reason || '-'],
    [t('agentAdjQueueCustomer'), adjustment.customerId || '-'],
    [t('adminMakerCheckerPayload'), `${signedMoney(adjustment)} ${adjustment.currencyCode || t('adminUnknown')} ${adjustment.direction === 'debit' ? '(debit)' : '(credit)'}`],
    [t('agentAdjQueueBalances'), adjustment.beforeBalanceCents == null ? t('agentAdjQueueBalancesPending') : `${money(adjustment.beforeBalanceCents, adjustment.currencyCode)} -> ${money(adjustment.afterBalanceCents, adjustment.currencyCode)}`],
  ];

  return <Section
    eyebrow={t('agentAdjQueueTitle')}
    title={t('agentAdjQueueTitle')}
    detail={t('agentAdjQueueDetail', { threshold: thresholdCents === null ? '—' : String(thresholdCents) })}
  >
    {loadError && <div role="alert" aria-live="assertive" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-amber-500/65 bg-amber-500/11 px-4 py-3 text-sm text-fg-amber-strong"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{loadError}</span><button type="button" onClick={loadAdjustments} disabled={loading || busy} className="rounded-lg border border-line-amber-400/65 px-3 py-2 text-xs font-semibold text-fg-amber-strong hover:bg-amber-500/10 disabled:opacity-85">{t('adminRetry')}</button></div>}
    {readOnly && !loading && !loadError && <div role="note" className="mt-5 rounded-xl border border-line-sky-500/65 bg-sky-500/11 px-4 py-3 text-sm text-fg-sky-strong">{t('agentAdjQueueReadOnlyNote')}</div>}
    <div className="mt-5 ca-table-wrap ca-table-mobile">
<table className="ca-table text-sm"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('agentAdjQueueTitle')}</th><th className="px-3 py-3 font-medium">{t('agentAdjQueueProposer')}</th><th className="px-3 py-3 font-medium">{t('agentAdjQueueReason')}</th><th className="px-3 py-3 font-medium">{t('agentAdjQueueCustomer')}</th><th className="px-3 py-3 font-medium">{t('adminControls')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{loadError ? null : loading ? <tr><td colSpan="5" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminLoading')}</td></tr> : !adjustments.length ? <tr><td colSpan="5" className="px-3 py-10 text-center text-fg-gray-muted">{t('agentAdjQueueEmpty')}</td></tr> : adjustments.map((adjustment) => {
      const own = isOwnProposal(adjustment, adminId);
      const canDecide = canDecideAdjustment(adjustment, adminId);
      const canCancel = canCancelAdjustment(adjustment, adminId);
      const cents = exactAdminInteger(adjustment.amountCents);
      return <tr key={adjustment.id}>
        <td data-label={t('agentAdjQueueTitle')} className="px-3 py-3"><span className={`font-mono text-[13px] font-semibold ${cents < 0 ? 'text-fg-amber' : 'text-fg-emerald'}`}>{signedMoney(adjustment)}</span><span className="ms-1 text-[11px] text-fg-gray-muted">{adjustment.currencyCode || t('adminUnknown')}</span><p className="mt-1 font-mono text-[10px] text-gray-700">{String(adjustment.id || '').slice(0, 8)}</p></td>
        <td data-label={t('agentAdjQueueProposer')} className="px-3 py-3 text-gray-900 dark:text-white"><span className="text-[11px]">{adjustment.proposedByName || t('adminUnknown')}</span><p className="mt-1 text-fg-gray">{dateTime(adjustment.proposedAt)}</p></td>
        <td data-label={t('agentAdjQueueReason')} className="px-3 py-3 text-fg-gray dark:text-gray-400"><p className="max-w-[280px] whitespace-pre-wrap break-words">{adjustment.reason || '-'}</p><details><summary className="cursor-pointer text-fg-sky">{t('agentAdjQueueAuditTrail')}</summary><dl className="mt-2 max-w-[320px] space-y-1 text-[10px] leading-4 text-fg-gray-muted">{auditTrail(adjustment).map(([label, value]) => <div key={label} className="flex gap-2"><dt className="shrink-0 font-semibold text-fg-gray dark:text-gray-400">{label}:</dt><dd className="break-words">{value}</dd></div>)}</dl></details></td>
        <td data-label={t('agentAdjQueueCustomer')} className="px-3 py-3"><span className="font-mono text-[11px] text-fg-gray dark:text-gray-400">{String(adjustment.customerId || '').slice(0, 8)}...</span><p className="mt-1 text-[10px] text-fg-gray">{adjustment.beforeBalanceCents == null ? t('agentAdjQueueBalancesPending') : `${money(adjustment.beforeBalanceCents, adjustment.currencyCode)} -> ${money(adjustment.afterBalanceCents, adjustment.currencyCode)}`}</p></td>
        <td data-label={t('adminControls')} className="px-3 py-3">{readOnly ? <p className="max-w-[220px] text-[11px] leading-4 text-fg-sky-strong/80">{t('agentAdjQueueReadOnlyNote')}</p> : own ? <div><p className="max-w-[220px] text-[11px] leading-4 text-fg-amber-strong/80">{t('agentAdjQueueOwnProposal')}</p><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={busy || !canCancel} onClick={() => cancelAdjustment(adjustment)} className="rounded-lg border border-gray-300 dark:border-gray-700 px-2.5 py-2 font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('agentAdjQueueCancelTitle')}</button></div></div> : <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !canDecide} onClick={() => approveAdjustment(adjustment)} className="rounded-lg bg-solid-emerald px-2.5 py-2 font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{t('adminApprove')}</button><button type="button" disabled={busy || !canDecide} onClick={() => rejectAdjustment(adjustment)} className="rounded-lg border border-line-red-500/65 px-2.5 py-2 font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('adminReject')}</button></div>}</td>
      </tr>;
    })}</tbody></table></div>
  </Section>;
}

export default function OxsteedCreditApprovalsPage() {
  const { user } = useAuth();
  return <ApprovalsContent key={user?.id || 'unknown'} />;
}
function ApprovalsContent() {
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice } = useCreditPageState();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [refreshSignal, setRefreshSignal] = useState(0);
  return (
    <>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
      <main className="credit-admin-experience credit-governance mx-auto w-full max-w-[1500px] space-y-6 pb-10">
        <CreditSubNav />
      <header className="ca-card ca-governance-header">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="ca-heading mt-2">{t('adminPendingActionQueue')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminPendingActionQueueDescription')}</p>
          </div>
          <button type="button" onClick={() => setRefreshSignal((value) => value + 1)} disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => setRefreshSignal((value) => value + 1)} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
        <PendingActionQueue
          busy={busy}
          setBusy={setBusy}
          setNotice={setNotice}
          setError={setError}
          requestDialog={requestDialog}
          refreshSignal={refreshSignal}
        />
        <AgentAdjustmentQueue
          busy={busy}
          setBusy={setBusy}
          setNotice={setNotice}
          setError={setError}
          requestDialog={requestDialog}
          refreshSignal={refreshSignal}
        />
      </main>
    </>
  );
}

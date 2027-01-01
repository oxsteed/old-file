import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownToLine, Percent, RefreshCw, Repeat } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { createStableIdempotencyKeyStore } from './creditIdempotency';
import { formatCreditDateTime } from '../../../lib/creditDateTime';
import {formatAdminMinor,exactAdminInteger} from '../../lib/creditAdminAmounts';
import {useAuth} from '../../../hooks/useAuth';
import '../../../styles/CreditAdminExperience.css';
import { safeCreditErrorMessage } from '../../../lib/creditErrors';

const WITHDRAWAL_STATUSES = ['requested', 'approved', 'processing', 'paid', 'failed', 'rejected', 'cancelled', 'requires_attention'];
const PAGE_SIZE = 50;

function statusClass(status) {
  if (status === 'paid') return 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald';
  if (['approved', 'processing'].includes(status)) return 'border-line-sky-500/65 bg-sky-500/10 text-fg-sky';
  if (status === 'requested') return 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber';
  if (['failed', 'rejected', 'requires_attention'].includes(status)) return 'border-line-red-500/65 bg-red-500/10 text-fg-red';
  return 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400';
}

function Badge({ status, t }) {
  return <span className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] ${statusClass(status)}`}>{t(`moneyOut.statusLabel.${status}`, { defaultValue: String(status||'—').replace(/_/g, ' ') })}</span>;
}

function money(cents,currency,locale){return formatAdminMinor(cents,currency,locale);}

function dateTime(value, t) {
  return formatCreditDateTime(value, value ? t('moneyOut.unknown') : t('moneyOut.notAvailable'), t.lng);
}

function SectionShell({ icon: Icon, eyebrow, title, detail, action, children }) {
  return <section className="ca-card">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted"><Icon className="h-3.5 w-3.5" />{eyebrow}</p>
        <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
        {detail && <p className="mt-1 max-w-2xl text-xs leading-5 text-fg-gray-muted">{detail}</p>}
      </div>
      {action}
    </div>
    {children}
  </section>;
}

function StepupPrompt({ t, pending, code, setCode, onConfirm, onCancel, busy, confirmLabel }) {
  return <div className="mt-3 rounded-xl border border-line-amber-500/65 bg-amber-500/5 p-3">
    <p className="text-xs text-fg-amber-strong">{t('moneyOut.stepupPrompt')}</p>
    <p className="mt-1 font-mono text-[10px] text-fg-gray-muted">{t('moneyOut.challengeExpires')}: {dateTime(pending.expiresAt, t)}</p>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input aria-label={t('moneyOut.stepupCodePlaceholder')} autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 12))} inputMode="numeric" placeholder={t('moneyOut.stepupCodePlaceholder')} className="w-44 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 font-mono text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-amber-400" />
      <button type="button" onClick={onConfirm} disabled={busy || code.length < 4} className="rounded-lg bg-solid-amber px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-amber-hover disabled:opacity-85">{confirmLabel || t('moneyOut.confirmApprove')}</button>
      <button type="button" onClick={onCancel} disabled={busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('moneyOut.cancel')}</button>
    </div>
  </div>;
}

export default function OxsteedCreditMoneyOut({busy=false}){const {user}=useAuth();return <MoneyOutWorkspace key={JSON.stringify([user?.id,user?.role])} busy={busy}/>;}
function MoneyOutWorkspace({ busy = false }) {
  const { t,i18n } = useTranslation('credit');
  const live=useRef(true),epochs=useRef({}),readyRows=useRef({}),lock=useRef(false);
  const [sectionState,setSectionState]=useState({withdrawals:'loading',conversions:'loading',fees:'loading'});
  const [scopeTotal,setScopeTotal]=useState({withdrawals:null,conversions:null});
  useEffect(()=>{live.current=true;return()=>{live.current=false;readyRows.current={};}},[]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [withdrawalStatus, setWithdrawalStatus] = useState('requested');
  const [conversions, setConversions] = useState([]);
  const [feeRows, setFeeRows] = useState([]);
  const [feeDrafts, setFeeDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pendingApproval, setPendingApproval] = useState(null);
  const [stepupCode, setStepupCode] = useState('');
  // Domain 7 #9: fee-schedule saves queue a pending action, so the maker
  // proves a fresh step-up first; the challenge is held here until the
  // code is entered.
  const [pendingFeeSave, setPendingFeeSave] = useState(null);
  // Domain 7 #18: rejecting a withdrawal finally denies a customer payout,
  // so it carries the same step-up bar as approving one; the challenge is
  // held here until the code is entered.
  const [pendingReject, setPendingReject] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());

  const invalidate=section=>{epochs.current[section]=(epochs.current[section]||0)+1;delete readyRows.current[section];setSectionState(previous=>({...previous,[section]:'loading'}));return epochs.current[section];};
  const readSection=async(section,endpoint,key,params,onReady)=>{
    if(!live.current)return;const token=invalidate(section);
    try{
      const response=await adminApi.get(endpoint,{params});
      if(!live.current||epochs.current[section]!==token)return;
      const rows=response.data?.[key];if(!Array.isArray(rows))throw Error('Unavailable section');
      readyRows.current[section]=rows;onReady(rows,response.data);
      setSectionState(p=>({...p,[section]:'ready'}));
    }catch{if(live.current&&epochs.current[section]===token)setSectionState(p=>({...p,[section]:'error'}));}
  };
  const totalOf=data=>data?.total!=null&&Number.isSafeInteger(Number(data.total))&&Number(data.total)>=0?Number(data.total):null;
  const clearWithdrawalDraft=()=>{setPendingApproval(null);setRejectTarget(null);setRejectReason('');setPendingReject(null);setStepupCode('');};
  const loadWithdrawals=async()=>{
    clearWithdrawalDraft();setWithdrawals([]);
    const params={limit:PAGE_SIZE,offset:0};if(withdrawalStatus!=='all')params.status=withdrawalStatus;
    await readSection('withdrawals','/admin/super/oxsteed-credit/withdrawals','withdrawals',params,(rows,data)=>{setWithdrawals(rows);setScopeTotal(p=>({...p,withdrawals:totalOf(data)}));});
  };
  const loadConversions=async()=>{
    setConversions([]);
    await readSection('conversions','/admin/super/oxsteed-credit/restaurant-conversions','conversions',{limit:PAGE_SIZE,offset:0},(rows,data)=>{setConversions(rows);setScopeTotal(p=>({...p,conversions:totalOf(data)}));});
  };
  const loadFees=async()=>{
    setPendingFeeSave(null);setStepupCode('');setFeeRows([]);setFeeDrafts({});
    await readSection('fees','/admin/super/oxsteed-credit/fee-schedule','schedule',undefined,rows=>{
      setFeeRows(rows);setFeeDrafts(Object.fromEntries(rows.map(row=>[row.id,{
        fixedCents:String(row.fixed_cents??''),percentageBps:String(row.percentage_bps??''),minFeeCents:String(row.min_fee_cents??''),maxFeeCents:String(row.max_fee_cents??'')
      }])));
    });
  };
  useEffect(()=>{loadConversions();loadFees();setLoading(false);},[]);
  useEffect(()=>{loadWithdrawals();return()=>{epochs.current.withdrawals=(epochs.current.withdrawals||0)+1;delete readyRows.current.withdrawals;}},[withdrawalStatus]);
  const begin=()=>{if(lock.current||busy||!live.current)return false;lock.current=true;setSaving(true);setError('');return true;};
  const finish=()=>{lock.current=false;if(live.current)setSaving(false);};
  const sameWithdrawal=(row,id)=>Boolean(sectionState.withdrawals==='ready'&&readyRows.current.withdrawals?.some(w=>String(w.id)===String(id)&&w.status==='requested'&&typeof row.currencyCode==='string'&&/^[A-Z]{3}$/.test(row.currencyCode)&&w.currencyCode===row.currencyCode&&exactAdminInteger(row.amountCents)!==null&&exactAdminInteger(row.amountCents)>0n&&exactAdminInteger(w.amountCents)===exactAdminInteger(row.amountCents)));
  const checkChallenge=(challenge,action,amount,currency)=>Boolean(challenge?.id&&challenge.actionType===action&&(amount===undefined||exactAdminInteger(challenge.amountCents)===exactAdminInteger(amount))&&(currency===undefined||challenge.currencyCode===currency));
  const anyPrompt=!!(pendingApproval||pendingReject||pendingFeeSave||rejectTarget);
  const countText=(section,rows)=>t(scopeTotal[section]==null?'moneyOut.loadedCount':'moneyOut.loadedRange',{loaded:rows.length,total:scopeTotal[section]});
  const readMessage=(section,retry)=>sectionState[section]==='loading'?<div className="ca-loading" role="status">{t('moneyOut.loading')}</div>:sectionState[section]==='error'?<div className="ca-error" role="alert"><span>{t('moneyOut.errors.'+(section==='withdrawals'?'loadWithdrawals':section==='fees'?'loadFees':'loadConversions'))}</span><button type="button" className="ca-secondary" onClick={retry} disabled={busy||saving}>{t('moneyOut.refresh')}</button></div>:null;
  const issueApprovalChallenge = async (withdrawal) => {
    if(anyPrompt||!sameWithdrawal(withdrawal,withdrawal.id)||!begin())return;
    setNotice('');
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', {
        actionType: 'withdrawal',
        amountCents: withdrawal.amountCents,
        currencyCode: withdrawal.currencyCode,
      });
      if(!live.current||!sameWithdrawal(withdrawal,withdrawal.id))return;
      if(!checkChallenge(response.data?.challenge,'withdrawal',withdrawal.amountCents,withdrawal.currencyCode))throw Error('Unexpected challenge');
      setPendingApproval({ withdrawalId: withdrawal.id, row:withdrawal, challengeId: response.data.challenge.id, expiresAt: response.data.challenge.expiresAt });
      setStepupCode('');
      setNotice(t('moneyOut.stepupIssued'));
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('moneyOut.errors.issueChallenge')));
    } finally {
      finish();
    }
  };

  const confirmApproval = async () => {
    if (!pendingApproval||!sameWithdrawal(pendingApproval.row,pendingApproval.withdrawalId)||!stepupCode.trim()||!begin()) return;
    try {
      const key = idempotencyKeysRef.current.get(`withdrawal-approve:${pendingApproval.withdrawalId}`);
      const response = await adminApi.post(`/admin/super/oxsteed-credit/withdrawals/${pendingApproval.withdrawalId}/approve`, {
        stepupChallengeId: pendingApproval.challengeId,
        stepupCode,
      }, { headers: { 'Idempotency-Key': key } });
      // Phase 7 (gap 9): approval now queues as a pending action for a
      // second admin instead of executing immediately; 202 means queued.
      setNotice(response.status === 202
        ? t('moneyOut.approveQueued')
        : t('moneyOut.approved'));
      setPendingApproval(null);
      setStepupCode('');
      await loadWithdrawals();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('moneyOut.errors.approve')));
    } finally {
      finish();
    }
  };

  const rejectWithdrawal = async () => {
    if (!rejectTarget||pendingApproval||pendingFeeSave||pendingReject||!sameWithdrawal(rejectTarget,rejectTarget.id)) return;
    if (!rejectReason.trim()) {
      setError(t('moneyOut.errors.rejectReasonRequired'));
      return;
    }
    // Domain 7 #18: rejecting finally denies a customer payout, so the
    // maker proves a fresh amount-bound step-up first, like approve; the
    // reject posts only after the code is entered in the prompt below.
    if(!begin())return;
    const reasonSnapshot=rejectReason.trim();
    try {
      const response = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', {
        actionType: 'withdrawal',
        amountCents: rejectTarget.amountCents,
        currencyCode: rejectTarget.currencyCode,
      });
      if(!live.current||!sameWithdrawal(rejectTarget,rejectTarget.id))return;
      if(!checkChallenge(response.data?.challenge,'withdrawal',rejectTarget.amountCents,rejectTarget.currencyCode))throw Error('Unexpected challenge');
      setPendingReject({ withdrawalId: rejectTarget.id,row:rejectTarget,reason:reasonSnapshot, challengeId: response.data.challenge.id, expiresAt: response.data.challenge.expiresAt });
      setStepupCode('');
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('moneyOut.errors.issueChallenge')));
    } finally {
      finish();
    }
  };

  const confirmRejectWithdrawal = async () => {
    if (!pendingReject||!sameWithdrawal(pendingReject.row,pendingReject.withdrawalId)||!stepupCode.trim()||!begin()) return;
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/withdrawals/${pendingReject.withdrawalId}/reject`, {
        reason: pendingReject.reason,
        stepupChallengeId: pendingReject.challengeId,
        stepupCode,
      });
      setNotice(t('moneyOut.rejected'));
      setPendingReject(null);
      setStepupCode('');
      setRejectTarget(null);
      setRejectReason('');
      await loadWithdrawals();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('moneyOut.errors.reject')));
    } finally {
      finish();
    }
  };

  const saveFeeRow = async (row) => {
    const draft = feeDrafts[row.id];
    if (!draft||anyPrompt||sectionState.fees!=='ready'||!readyRows.current.fees?.some(r=>String(r.id)===String(row.id))) return;
    const toIntOrNull = (value, allowEmpty) => {
      const text = String(value ?? '').trim();
      if (text === '' && allowEmpty) return null;
      if (!/^\d+$/.test(text)) return NaN;
      const valueNumber=Number(text);return Number.isSafeInteger(valueNumber)&&valueNumber>=0?valueNumber:NaN;
    };
    const fixedCents = toIntOrNull(draft.fixedCents);
    const percentageBps = toIntOrNull(draft.percentageBps);
    const minFeeCents = toIntOrNull(draft.minFeeCents);
    const maxFeeCents = toIntOrNull(draft.maxFeeCents, true);
    if ([fixedCents, percentageBps, minFeeCents].some((v) => Number.isNaN(v)) || Number.isNaN(maxFeeCents)) {
      setError(t('moneyOut.errors.feeNumbers'));
      return;
    }
    // Domain 7 #9: a fee-schedule save queues a pending action, so the
    // maker proves a fresh step-up first; the PUT goes out only after the
    // code is entered in the prompt below.
    if(!begin())return;
    try {
      const feePayload = {
        fixedCents, percentageBps, minFeeCents, maxFeeCents,
        ...(row.version?{expectedVersion:row.version}:{}),
        reason: 'Fee schedule updated from the admin money-out page',
      };
      const response = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', {
        actionType: 'pending_action_request',
      });
      if(!live.current||!readyRows.current.fees?.some(r=>String(r.id)===String(row.id)))return;
      if(!checkChallenge(response.data?.challenge,'pending_action_request'))throw Error('Unexpected challenge');
      setPendingFeeSave({ rowId: row.id, feePayload, challengeId: response.data.challenge.id, expiresAt: response.data.challenge.expiresAt });
      setStepupCode('');
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('moneyOut.errors.issueChallenge')));
    } finally {
      finish();
    }
  };

  const confirmFeeSave = async () => {
    if (!pendingFeeSave||sectionState.fees!=='ready'||!readyRows.current.fees?.some(r=>String(r.id)===String(pendingFeeSave.rowId))||!stepupCode.trim()||!begin()) return;
    const { rowId, feePayload } = pendingFeeSave;
    try {
      // ADM-017: requestPendingAction requires an Idempotency-Key; without it
      // the server 400s every attempt.
      const response = await adminApi.put(`/admin/super/oxsteed-credit/fee-schedule/${rowId}`, {
        ...feePayload,
        stepupChallengeId: pendingFeeSave.challengeId,
        stepupCode,
      }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-fee-schedule', { id: rowId, ...feePayload }) },
      });
      idempotencyKeysRef.current.clear('credit-fee-schedule', { id: rowId, ...feePayload });
      // Phase 7 (gap 9): fee schedule updates now queue as pending actions
      // for a second admin instead of applying immediately; 202 means queued.
      setNotice(response.status === 202
        ? t('moneyOut.feeQueued')
        : t('moneyOut.feeSaved'));
      setPendingFeeSave(null);
      setStepupCode('');
      await loadFees();
    } catch (err) {
      setError(safeCreditErrorMessage(err, t('moneyOut.errors.saveFee')));
    } finally {
      finish();
    }
  };

  return <div className="credit-admin-experience ca-money-out space-y-6">
    {error && <p className="rounded-xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{error}</p>}
    {notice && <p className="rounded-xl border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</p>}

    <SectionShell
      icon={ArrowDownToLine}
      eyebrow={t('moneyOut.withdrawalEyebrow')}
      title={t('moneyOut.withdrawalTitle')}
      detail={t('moneyOut.withdrawalDetail')}
      action={<div className="flex items-center gap-2">
        <select aria-label={t('moneyOut.statusFilter')} value={withdrawalStatus} disabled={saving||busy||anyPrompt} onChange={(event)=>{invalidate('withdrawals');setWithdrawals([]);clearWithdrawalDraft();setWithdrawalStatus(event.target.value);}} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none focus:border-line-orange-400">
          <option value="all">{t('moneyOut.allStatuses')}</option>
          {WITHDRAWAL_STATUSES.map((status) => <option key={status} value={status}>{t(`moneyOut.statusLabel.${status}`, { defaultValue: String(status||'—').replace(/_/g, ' ') })}</option>)}
        </select>
        <button type="button" onClick={loadWithdrawals} disabled={saving || busy || anyPrompt || sectionState.withdrawals==='loading'} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className="h-3.5 w-3.5" />{t('moneyOut.refresh')}</button>
      </div>}
    >
      {sectionState.withdrawals==='ready'&&<p className="ca-muted mt-3">{countText('withdrawals',withdrawals)}</p>}
      <div className="mt-5 ca-table-wrap ca-table-mobile">
        {sectionState.withdrawals!=='ready'?readMessage('withdrawals',loadWithdrawals): (
          <table className="ca-table" role="table">
            <thead role="rowgroup" className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted">
              <tr>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.customer')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.amount')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.fee')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.net')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.status')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.requested')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.controls')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-gray-200 dark:divide-gray-800">
              {!withdrawals.length ? <tr><td colSpan="7" className="px-3 py-10 text-center text-fg-gray-muted">{t('moneyOut.noWithdrawals')}</td></tr> :
                withdrawals.map((w) => <tr key={w.id}>
                  <td role="cell" data-label={t('moneyOut.customer')} className="px-3 py-3 text-gray-700 dark:text-gray-300">{w.customerEmail || <span className="font-mono text-[10px] text-fg-gray-muted">{String(w.customerId).slice(0, 8)}</span>}<p className="mt-1 font-mono text-[10px] text-gray-700">{w.id}</p></td>
                  <td role="cell" data-label={t('moneyOut.amount')} className="px-3 py-3 font-semibold text-gray-900 dark:text-white">{money(w.amountCents,w.currencyCode,i18n.language)}</td>
                  <td role="cell" data-label={t('moneyOut.fee')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{money(w.feeCents,w.currencyCode,i18n.language)}</td>
                  <td role="cell" data-label={t('moneyOut.net')} className="px-3 py-3 font-semibold text-fg-emerald">{money(w.netAmountCents,w.currencyCode,i18n.language)}</td>
                  <td role="cell" data-label={t('moneyOut.status')} className="px-3 py-3"><Badge status={w.status} t={t} />{w.statusReasonCode && <p className="mt-1 font-mono text-[10px] text-fg-gray">{w.statusReasonCode}</p>}</td>
                  <td role="cell" data-label={t('moneyOut.requested')} className="px-3 py-3 text-fg-gray-muted">{dateTime(w.createdAt, t)}</td>
                  <td role="cell" data-label={t('moneyOut.controls')} className="px-3 py-3">
                    {w.status === 'requested' && <div className="flex flex-wrap gap-2">
                      <button disabled={busy || saving || anyPrompt || !sameWithdrawal(w,w.id)} onClick={() => issueApprovalChallenge(w)} className="ca-primary">{t('moneyOut.approve')}</button>
                      <button disabled={busy || saving || anyPrompt || !sameWithdrawal(w,w.id)} onClick={() => { if(anyPrompt||!sameWithdrawal(w,w.id))return; setRejectTarget(w); setRejectReason(''); setPendingReject(null); setStepupCode(''); }} className="rounded-lg border border-line-red-500/65 px-2.5 py-2 font-semibold text-fg-red hover:bg-red-500/10 disabled:opacity-85">{t('moneyOut.reject')}</button>
                    </div>}
                  </td>
                </tr>)}
            </tbody>
          </table>
        )}
      </div>
      {pendingApproval && <StepupPrompt t={t} pending={pendingApproval} code={stepupCode} setCode={setStepupCode} onConfirm={confirmApproval} onCancel={() => { setPendingApproval(null); setStepupCode(''); }} busy={busy || saving} />}
      {rejectTarget && <div className="mt-3 rounded-xl border border-line-red-500/65 bg-red-500/5 p-3">
        <p className="text-xs text-fg-red-strong">{t('moneyOut.rejectPrompt')}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input value={rejectReason} disabled={!!pendingReject||saving||busy} onChange={(event) => setRejectReason(event.target.value)} placeholder={t('moneyOut.rejectReasonPlaceholder')} className="w-72 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-red-400" />
          <button type="button" onClick={rejectWithdrawal} disabled={busy || saving || !!pendingReject} className="ca-danger px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-red-hover disabled:opacity-85">{t('moneyOut.confirmReject')}</button>
          <button type="button" onClick={() => { setRejectTarget(null); setRejectReason(''); setPendingReject(null); setStepupCode(''); }} disabled={busy || saving} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('moneyOut.cancel')}</button>
        </div>
      </div>}
      {pendingReject && <StepupPrompt t={t} pending={pendingReject} code={stepupCode} setCode={setStepupCode} onConfirm={confirmRejectWithdrawal} onCancel={() => { setPendingReject(null); setStepupCode(''); }} busy={busy || saving} confirmLabel={t('moneyOut.confirmReject')} />}
    </SectionShell>

    <SectionShell
      icon={Percent}
      eyebrow={t('moneyOut.feeEyebrow')}
      title={t('moneyOut.feeTitle')}
      detail={t('moneyOut.feeDetail')}
    >
      <div className="mt-5 ca-table-wrap ca-table-mobile">
        {sectionState.fees!=='ready'?readMessage('fees',loadFees):<table className="ca-table" role="table">
          <thead role="rowgroup" className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted">
            <tr>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.operation')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.currency')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.fixedCents')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.bps')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.minCents')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.maxCents')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.controls')}</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="divide-y divide-gray-200 dark:divide-gray-800">
            {!feeRows.length ? <tr><td colSpan="7" className="px-3 py-10 text-center text-fg-gray-muted">{t('moneyOut.noFees')}</td></tr> :
              feeRows.map((row) => {
                const draft = feeDrafts[row.id] || {};
                const setDraft = (field, value) => setFeeDrafts((prev) => ({ ...prev, [row.id]: { ...prev[row.id], [field]: value } }));
                return <tr key={row.id}>
                  <td role="cell" data-label={t('moneyOut.operation')} className="px-3 py-3 font-semibold text-gray-900 dark:text-white">{t(`moneyOut.operation.${row.operation_type}`, { defaultValue: row.operation_type })}</td>
                  <td role="cell" data-label={t('moneyOut.currency')} className="px-3 py-3 text-fg-sky">{row.currency_code}</td>
                  {[['fixedCents', draft.fixedCents], ['percentageBps', draft.percentageBps], ['minFeeCents', draft.minFeeCents], ['maxFeeCents', draft.maxFeeCents]].map(([field, value]) => (
                    <td key={field} role="cell" data-label={t('moneyOut.'+({fixedCents:'fixedCents',percentageBps:'bps',minFeeCents:'minCents',maxFeeCents:'maxCents'}[field]))} className="px-3 py-3"><input value={value ?? ''} disabled={saving||busy||anyPrompt} onChange={(event) => setDraft(field,event.target.value)} inputMode="numeric" className="w-24 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-2 py-1.5 font-mono text-xs text-gray-900 dark:text-white outline-none focus:border-line-orange-400" /></td>
                  ))}
                  <td role="cell" data-label={t('moneyOut.controls')} className="px-3 py-3"><button disabled={busy||saving||anyPrompt||sectionState.fees!=='ready'} onClick={() => saveFeeRow(row)} className="ca-secondary">{t('moneyOut.save')}</button></td>
                </tr>;
              })}
          </tbody>
        </table>}
      </div>
      {pendingFeeSave && <StepupPrompt t={t} pending={pendingFeeSave} code={stepupCode} setCode={setStepupCode} onConfirm={confirmFeeSave} onCancel={() => { setPendingFeeSave(null); setStepupCode(''); }} busy={busy || saving} confirmLabel={t('moneyOut.save')} />}
    </SectionShell>

    <SectionShell
      icon={Repeat}
      eyebrow={t('moneyOut.conversionEyebrow')}
      title={t('moneyOut.conversionTitle')}
      detail={t('moneyOut.conversionDetail')}
      action={<button type="button" onClick={loadConversions} disabled={saving||busy||anyPrompt||sectionState.conversions==='loading'} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className="h-3.5 w-3.5" />{t('moneyOut.refresh')}</button>}
    >
      {sectionState.conversions==='ready'&&<p className="ca-muted mt-3">{countText('conversions',conversions)}</p>}
      <div className="mt-5 ca-table-wrap ca-table-mobile">
        {sectionState.conversions!=='ready'?readMessage('conversions',loadConversions):<table className="ca-table" role="table">
          <thead role="rowgroup" className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted">
            <tr>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.direction')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.sourceAmount')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.convertedAmount')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.fee')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.rate')}</th>
              <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('moneyOut.created')}</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className="divide-y divide-gray-200 dark:divide-gray-800">
            {!conversions.length ? <tr><td colSpan="6" className="px-3 py-10 text-center text-fg-gray-muted">{t('moneyOut.noConversions')}</td></tr> :
              conversions.map((c) => <tr key={c.id}>
                <td role="cell" data-label={t('moneyOut.direction')} className="px-3 py-3 text-gray-700 dark:text-gray-300">{t(`moneyOut.direction.${c.direction}`, { defaultValue: c.direction.replace(/_/g, ' ') })}</td>
                <td role="cell" data-label={t('moneyOut.sourceAmount')} className="px-3 py-3 font-semibold text-gray-900 dark:text-white">{money(c.sourceAmountCents,c.currencyCode,i18n.language)}</td>
                <td role="cell" data-label={t('moneyOut.convertedAmount')} className="px-3 py-3 font-semibold text-fg-emerald">{money(c.convertedAmountCents,c.currencyCode,i18n.language)}</td>
                <td role="cell" data-label={t('moneyOut.fee')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{money(c.feeCents,c.currencyCode,i18n.language)}</td>
                <td role="cell" data-label={t('moneyOut.rate')} className="px-3 py-3 font-mono text-fg-gray dark:text-gray-400">{c.rate}</td>
                <td role="cell" data-label={t('moneyOut.created')} className="px-3 py-3 text-fg-gray-muted">{dateTime(c.createdAt, t)}</td>
              </tr>)}
          </tbody>
        </table>}
      </div>
    </SectionShell>
  </div>;
}

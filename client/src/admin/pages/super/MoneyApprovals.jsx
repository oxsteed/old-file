import {reservePricingText} from '../../../pages/food/restaurantReservePricingText';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import AuditQueuePager from '../../lib/AuditQueuePager';
import adminApi from '../../../lib/adminApi';
import { useAuth } from '../../../hooks/useAuth';
import { requestStepUpCode } from '../../../components/stepup/stepUpPrompt';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { getCreditMinorUnits } from '../../../lib/creditCurrency';
import { formatAdminMinor,exactAdminInteger } from '../../lib/creditAdminAmounts';
import '../../../styles/CreditAdminExperience.css';

/**
 * MoneyApprovals — dual-approval (maker-checker) queue for money movements.
 *
 * ADM-016: money movements at or above the configured threshold are queued
 * here instead of executing on a single admin's approval. A DIFFERENT admin
 * reviews each request and approves (fresh step-up challenge required, money
 * moves on approval) or rejects with a reason. Self-approval is blocked
 * server-side; the approve button is also disabled client-side for the
 * requester's own rows.
 */

const MOVEMENT_TYPE_LABELS = {
  food_refund: 'adminOpsAudit.foodRefund',
  agent_food_refund: 'adminOpsAudit.foodRefund',
  job_refund: 'adminMoneyApprovals.typeJobRefund',
  marketplace_refund: 'adminMoneyApprovals.typeMarketplaceRefund',
  dispute_refund: 'adminMoneyApprovals.typeDisputeRefund',
  restaurant_payout: 'adminMoneyApprovals.typeRestaurantPayout',
  restaurant_credit_funding_verify: 'adminMoneyApprovals.typeRestaurantCreditFundingVerify',
  invest_distribution: 'adminMoneyApprovals.typeInvestDistribution',
  affiliate_payout: 'adminMoneyApprovals.typeAffiliatePayout',
  fee_config_change: 'adminMoneyApprovals.typeFeeConfig',
  funding_instructions_change: 'adminMoneyApprovals.typeFundingInstructionsChange',
  restaurant_credit_approval: 'adminMoneyApprovals.typeRestaurantCreditApproval',
  restaurant_payout_connect: 'adminMoneyApprovals.typeRestaurantPayoutConnect',
  restaurant_payout_disconnect: 'adminMoneyApprovals.typeRestaurantPayoutDisconnect',
};

// These queue with a 1-cent placeholder amount (they move no money
// themselves), so the amount column must not render it.
const NO_AMOUNT_MOVEMENT_TYPES = new Set([
  'fee_config_change',
  'funding_instructions_change',
  'restaurant_credit_approval',
  'restaurant_payout_connect',
  'restaurant_payout_disconnect',
]);

function formatApprovalAmount(approval,locale) {
  if(approval.movementType!=='job_refund'&&approval.movementType!=='dispute_refund')return formatAdminMinor(approval.amountCents,approval.currencyCode,locale);
  const amount=exactAdminInteger(approval.amountCents);if(amount===null)return '—';
  const scaled=amount*10n**BigInt(getCreditMinorUnits(approval.currencyCode));
  return scaled%100n===0n?formatAdminMinor(scaled/100n,approval.currencyCode,locale):'—';
}

function formatDateTime(value,locale) {
  if(!value)return '—';const d=new Date(value);
  return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(d);
}

export default function MoneyApprovals(){const {user}=useAuth();return <MoneyApprovalsWorkspace key={JSON.stringify([user?.id,user?.role])} user={user}/>;}
function MoneyApprovalsWorkspace({user}) {
  const {t,i18n}=useTranslation();
  const pricingText=reservePricingText(i18n.language);const [transferTimes,setTransferTimes]=useState({});
  const epoch=useRef(0),live=useRef(true),lock=useRef(false),currentRows=useRef(null);
  const [actionError,setActionError]=useState(''),[rejectTarget,setRejectTarget]=useState(null);
  useEffect(()=>{live.current=true;return()=>{live.current=false;epoch.current++;currentRows.current=null;}},[]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(null);
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    if(!live.current)return;
    const token=++epoch.current;currentRows.current=null;setLoading(true);setLoadError('');setApprovals([]);setTotal(null);
    try {
      const { data } = await adminApi.get('/admin/money-approvals', { params: { limit: 50, offset } });
      if(!live.current||token!==epoch.current)return;
      if(!Array.isArray(data?.approvals))throw Error('Unavailable approvals');
      const count=data.total==null||String(data.total).trim()===''?null:Number(data.total);
      setTotal(Number.isSafeInteger(count)&&count>=0?count:null);
      setApprovals(data.approvals);currentRows.current=data.approvals;
      if(offset&&!data.approvals.length)setOffset(Math.max(0,offset-50));
    } catch {if(live.current&&token===epoch.current)setLoadError(t('adminMoneyApprovals.loadFailed'));}
    finally {if(live.current&&token===epoch.current)setLoading(false);}
  }, [t,offset]);
  useEffect(()=>{load();return()=>{epoch.current++;currentRows.current=null;};},[load]);
  const isOwn=approval=>user?.id!=null&&approval.requestedBy!=null&&String(approval.requestedBy)===String(user.id);
  const canDecide=approval=>Boolean(user?.id&&approval?.requestedBy&&!isOwn(approval)&&approval.status==='pending'&&currentRows.current?.some(r=>r===approval));
  const acquire=approval=>{if(lock.current||!canDecide(approval))return false;lock.current=true;setBusyId(approval.id);setNotice('');setActionError('');return true;};
  const release=()=>{lock.current=false;if(live.current)setBusyId(null);};
  const openFundingEvidence=async approval=>{
    if(!approval.fundingQuoteEvidence||!canDecide(approval))return;
    const tab=window.open('about:blank','_blank');if(!tab)return;tab.opener=null;
    try{const {data}=await adminApi.get('/food/admin/credit-funding/submissions/'+approval.fundingQuoteEvidence.submissionId+'/proof');
     const url=new URL(data?.url);if(!live.current||!canDecide(approval)||!['https:','http:'].includes(url.protocol))throw Error();
     tab.location.replace(url.href);
    }catch{tab.close();if(live.current)setActionError(t('adminCreditFundingProofOpenFailed','Could not open payment proof. Try again.'));}
  };
  const handleApprove=async approval=>{
    const raw=transferTimes[approval.id];
    if(approval.fundingQuoteReviewRequired&&(!approval.fundingQuoteEvidence||!raw||!Number.isFinite(Date.parse(raw))||new Date(raw).toISOString()!==approval.fundingQuoteEvidence.reviewedTransferAt))return;
    if(!acquire(approval))return;
    const token=epoch.current;
    try{
      const {data}=await adminApi.post('/admin/stepup-challenges/money-approval',{approvalId:approval.id});
      const challenge=data?.challenge;
      if(!live.current||token!==epoch.current||!canDecide(approval))return;
      if(!challenge?.id||challenge.actionType!=='money_movement_approve'||challenge.subjectType!=='money_movement_approval'||String(challenge.subjectId)!==String(approval.id)
        ||exactAdminInteger(approval.amountCents)===null||exactAdminInteger(approval.amountCents)<=0n||exactAdminInteger(challenge.amountCents)!==exactAdminInteger(approval.amountCents)||challenge.currencyCode!==approval.currencyCode){
        throw new Error(t('adminMoneyApprovals.stepupFailed'));
      }
      const code=await requestStepUpCode({body:t('adminMoneyApprovals.stepupPrompt')});
      if(!live.current||token!==epoch.current||!canDecide(approval))return;
      if(!code||!code.trim())throw new Error(t('adminMoneyApprovals.stepupRequired'));
      const {data:decision}=await adminApi.post(`/admin/money-approvals/${approval.id}/approve`,{stepupChallengeId:challenge.id,stepupCode:code.trim(),...(approval.fundingQuoteReviewRequired?{reviewedTransferAt:new Date(raw).toISOString()}: {})});
      if(live.current){if(decision?.approval?.status==='executed')setNotice(t('adminMoneyApprovals.approved'));else if(decision?.approval?.status==='approved')setNotice(t('common.processing'));else setActionError(t('adminMoneyApprovals.approveFailed'));await load();}
    }catch(err){if(live.current){setActionError([t('adminMoneyApprovals.stepupFailed'),t('adminMoneyApprovals.stepupRequired')].includes(err.message)?err.message:t('adminMoneyApprovals.approveFailed'));await load();}}
    finally{release();}
  };
  const handleReject=async reason=>{
    const approval=rejectTarget;
    if(!approval||!reason?.trim()||!acquire(approval))throw Error(t('adminMoneyApprovals.rejectReasonRequired'));
    try{
      await adminApi.post(`/admin/money-approvals/${approval.id}/reject`,{reason:reason.trim()});
      if(live.current){setNotice(t('adminMoneyApprovals.rejected'));setRejectTarget(null);await load();}
    }catch {if(live.current){setActionError(t('adminMoneyApprovals.rejectFailed'));await load();}throw Error(t('adminMoneyApprovals.rejectFailed'));}
    finally{release();}
  };
  return (
    <div className="credit-admin-experience p-4 sm:p-8 max-w-6xl ca-money-approvals">
      <div className="flex items-start justify-between mb-2">
        <div>
          <h1 className="ca-heading flex items-center gap-2">
            <ShieldCheck className="text-fg-emerald-muted" size={24} />
            {t('adminMoneyApprovals.title')}
          </h1>
          <p className="text-fg-gray-muted text-sm mt-1">{t('adminMoneyApprovals.subtitle')}</p>
        </div>
        <button
          onClick={load}
          disabled={loading||busyId!==null||!!rejectTarget}
          className="ca-secondary"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          {t('adminMoneyApprovals.refresh')}
        </button>
      </div>

      {notice && (
        <div className="ca-success mb-4" role="status">
          <CheckCircle2 size={16} /> {notice}
        </div>
      )}
      {(loadError||actionError) && (
        <div className="ca-error mb-4" role="alert">
          <AlertTriangle size={16} /> {loadError||actionError}
        </div>
      )}

      {loading ? (
        <p className="ca-loading" role="status">{t('adminMoneyApprovals.loading')}</p>
      ) : loadError ? null : approvals.length === 0 ? (
        <div className="ca-card ca-muted text-center">
          {t('adminMoneyApprovals.empty')}
        </div>
      ) : (
        <div className="ca-table-wrap ca-table-mobile">
          <table className="ca-table" role="table">
            <thead role="rowgroup">
              <tr role="row" className="bg-surf-gray-800/80 text-left text-fg-gray">
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.type')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.subject')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.reason')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.reference')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.amount')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.requestedBy')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.requestedAt')}</th>
                <th scope="col" role="columnheader" className="px-4 py-3 font-medium">{t('adminMoneyApprovals.actions')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {approvals.map((approval) => {
                const own = isOwn(approval);
                const busy = busyId!==null;
                return (
                  <tr role="row" key={approval.id} className="border-t border-line-gray-700/86 text-fg-gray-strong">
                    <td role="cell" data-label={t('adminMoneyApprovals.type')} className="px-4 py-3">
                      {MOVEMENT_TYPE_LABELS[approval.movementType]
                        ? t(MOVEMENT_TYPE_LABELS[approval.movementType])
                        : approval.movementType}
                    </td>
                    <td role="cell" data-label={t('adminMoneyApprovals.subject')} className="px-4 py-3 text-sm">{approval.resolvedSubject || t('adminMoneyApprovals.subjectUnknown')}{approval.subjectStatus ? ` (${approval.subjectStatus})` : ''}</td>
                    <td role="cell" data-label={t('adminMoneyApprovals.reason')} className="px-4 py-3 text-sm text-fg-gray">{approval.movementReason || '—'}</td>
                    <td role="cell" data-label={t('adminMoneyApprovals.reference')} className="px-4 py-3 font-mono text-xs">{approval.referenceKey}</td>
                    <td role="cell" data-label={t('adminMoneyApprovals.amount')} className="px-4 py-3 font-semibold text-fg-white">
                      {NO_AMOUNT_MOVEMENT_TYPES.has(approval.movementType)
                        ? '—'
                        : formatApprovalAmount(approval,i18n.language)}
                    </td>
                    <td role="cell" data-label={t('adminMoneyApprovals.requestedBy')} className="px-4 py-3">
                      <span className="font-mono text-xs">{approval.requestedBy}</span>
                      {own && (
                        <span className="ml-2 rounded bg-amber-500/20 px-2 py-0.5 text-xs text-fg-amber">
                          {t('adminMoneyApprovals.ownRequest')}
                        </span>
                      )}
                    </td>
                    <td role="cell" data-label={t('adminMoneyApprovals.requestedAt')} className="px-4 py-3 text-fg-gray-muted">{formatDateTime(approval.requestedAt,i18n.language)}</td>
                    <td role="cell" className="px-4 py-3" data-action-cell="true">
                      {approval.fundingQuoteEvidence&&<div className="text-xs space-y-1" data-track-private>
                       <p><bdi>{approval.fundingQuoteEvidence.quoteId}</bdi></p>
                       <p>{pricingText.fee}: {formatAdminMinor(approval.fundingQuoteEvidence.feeCents,approval.currencyCode,i18n.language)} · {pricingText.net}: {formatAdminMinor(approval.fundingQuoteEvidence.issuableCents,approval.currencyCode,i18n.language)}</p>
                       <p>{pricingText.transferTime}: <bdi>{approval.fundingQuoteEvidence.reviewedTransferAt}</bdi></p>
                       <button type="button" disabled={busy||!canDecide(approval)} className="underline" onClick={()=>openFundingEvidence(approval)}>{t('adminCreditFundingOpenProof','Open payment proof')}</button>
                       <label>{pricingText.transferTime}<input placeholder="2027-01-01T12:00:00Z" value={transferTimes[approval.id]||''} onChange={e=>setTransferTimes(old=>({...old,[approval.id]:e.target.value}))}/></label>
                      </div>}
                      <div className="ca-actions">
                        <button
                          onClick={() => handleApprove(approval)}
                          disabled={busy||!canDecide(approval)||Boolean(approval.fundingQuoteReviewRequired&&(!approval.fundingQuoteEvidence||!transferTimes[approval.id]||!Number.isFinite(Date.parse(transferTimes[approval.id]))||new Date(transferTimes[approval.id]).toISOString()!==approval.fundingQuoteEvidence.reviewedTransferAt))}
                          title={own ? t('adminMoneyApprovals.cannotApproveOwn') : undefined}
                          className="ca-primary"
                        >
                          <CheckCircle2 size={14} /> {t('adminMoneyApprovals.approve')}
                        </button>
                        <button
                          onClick={() => setRejectTarget(approval)}
                          disabled={busy||!canDecide(approval)}
                          className="ca-danger"
                        >
                          <XCircle size={14} /> {t('adminMoneyApprovals.reject')}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-4 text-xs text-fg-gray-muted">{t('adminMoneyApprovals.thresholdNote')}</p>
      <AuditQueuePager offset={offset} limit={50} total={total??0} busy={loading||!!busyId||!!rejectTarget||total==null||!!loadError} onChange={(next)=>{currentRows.current=null;epoch.current++;setLoading(true);setOffset(next);}} />
      <ConfirmDialog open={!!rejectTarget} title={t('adminMoneyApprovals.reject')} message={rejectTarget?.resolvedSubject||rejectTarget?.referenceKey||''} confirmLabel={t('adminMoneyApprovals.reject')} requireReason reasonLabel={t('adminMoneyApprovals.rejectReasonPrompt')} danger onConfirm={handleReject} onClose={()=>{if(!lock.current)setRejectTarget(null);}}/>
    </div>
  );
}

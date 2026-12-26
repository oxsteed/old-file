import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { lenderAccessFromProjection } from '../../utils/lender';
import NotFoundPage from '../NotFoundPage';
import { fundLenderRaise, getLenderRaise } from '../../api/lender';
import { computeLenderInterestOnlyReturn } from '../../shared/lenderInterestOnlyReturn';
import { createStableIdempotencyKeyStore } from '../../lib/idempotency';
import LenderReturnCalculator from './LenderReturnCalculator';
import { formatUsdCents, LenderNotice, LenderHeader, LenderNav, LenderReadState, lenderButtonClassName, lenderSecondaryClassName, lenderInputClassName, lenderScopeKey, useLenderCurrent, parseLenderUsdCents, lenderRemaining, lenderScheduleInputs, safeLenderInteger } from './LenderShared';
import LenderStripePayment from '../../components/lender/LenderStripePayment';
import LenderProofUpload from '../../components/lender/LenderProofUpload';

export default function LenderRaisePage(){
 const {id}=useParams();const {user}=useAuth();
 return <LenderRaiseBody key={JSON.stringify([id,lenderScopeKey(user)])} id={id} user={user}/>;
}
function LenderRaiseBody({id,user}) {
  const { t }=useTranslation();
  const projection=useAccessProjection(user),access=lenderAccessFromProjection(projection);
  const allowed=access.lenderEnabled&&access.canParticipate;
  const current=useLenderCurrent(allowed),sessionCurrent=useLenderCurrent(true),seq=useRef(0),lock=useRef(false),keys=useRef(createStableIdempotencyKeyStore());
  const [raise,setRaise]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
  const [amountText,setAmountText]=useState('');
  const [intervalMonths,setIntervalMonths]=useState('1');
  const [interestStartDate,setInterestStartDate]=useState(new Date().toISOString().slice(0,10));
  const [paymentMethod,setPaymentMethod]=useState('card');
  const [message,setMessage]=useState(null),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(null);
  const [reviewing,setReviewing]=useState(false);
  const [pendingPayment,setPendingPayment]=useState(null),[pendingCommitment,setPendingCommitment]=useState(null),[proofResumable,setProofResumable]=useState(false);

  const load=useCallback(async()=>{
    if(!allowed)return;
    const generation=++seq.current;setLoading(true);setError('');setRaise(null);
    try{
      const data=await getLenderRaise(id);
      if(!current()||generation!==seq.current)return;
      if(String(data?.raise?.id)!==String(id))throw Error('unknown raise');
      setRaise(data.raise);
    }catch{if(current()&&generation===seq.current)setError(t('lender.common.loadFailed'));}
    finally{if(current()&&generation===seq.current)setLoading(false);}
  },[id,allowed,t]);
  useEffect(()=>{if(allowed)load();else{seq.current++;setRaise(null);setReviewing(false);setLoading(true);}return()=>{seq.current++;};},[allowed,load]);

  const principal=parseLenderUsdCents(amountText),interval=safeLenderInteger(intervalMonths,{min:1,max:120});
  const inputs=lenderScheduleInputs(raise,principal,interval,interestStartDate);
  const ready=Boolean(allowed&&raise&&raise.status==='open'&&(!raise.deadline_at||Date.parse(raise.deadline_at)>Date.now())&&inputs&&principal!==null&&computeLenderInterestOnlyReturn(inputs).ok);
  const draft=ready?{amountCents:principal,payoutIntervalMonths:interval,paymentMethod}:null;
  const inputsLocked=busy||Boolean(uncertain||pendingCommitment||reviewing);
  const visibleMethod=pendingCommitment?.payment_method??paymentMethod;
  const proofAvailable=proofResumable&&pendingCommitment?.status==='reserved'&&pendingCommitment.payment_method==='proof';
  const paymentAvailable=Boolean(pendingPayment?.clientSecret&&['reserved','pending_payment','failed'].includes(pendingCommitment?.status)&&['card','ach'].includes(pendingCommitment?.payment_method));

  const fund=async()=>{
    if(lock.current||!current()||loading||error||pendingCommitment||(!uncertain&&!ready))return;
    const intent=uncertain||draft;
    if(!intent)return;
    lock.current=true;setBusy(true);setReviewing(false);setMessage(null);
    const scoped={id,...intent},key=keys.current.get('lender-funding',scoped);
    try{
      // The server chooses the actual interest start after confirmed funds.
      // Keep the exact same idempotency key and payload if the outcome was unknown.
      const result=await fundLenderRaise(id,intent,key);
      if(!sessionCurrent())return;
      const commitment=result?.commitment;
      if(!commitment?.id||String(commitment.raise_id)!==String(id)||safeLenderInteger(commitment.amount_cents)!==intent.amountCents||safeLenderInteger(commitment.payout_interval_months)!==intent.payoutIntervalMonths||commitment.payment_method!==intent.paymentMethod)throw Error('commitment mismatch');
      keys.current.clear('lender-funding',scoped);setUncertain(null);setPendingCommitment(commitment);
      // Replays may return an already reviewed/active/closed commitment.
      // Treat its actual lifecycle as authoritative, never re-offer a charge
      // or proof upload just because the original intent used that method.
      // Existing proof reservations can still submit evidence, even if the
      // raise closed after the reservation; no new transfer is requested.
      const canProof=commitment.payment_method==='proof'&&commitment.status==='reserved';
      // The server alone decides whether the existing Stripe intent is
      // action-needed and resumable, including the legacy failed state.
      const canPay=['card','ach'].includes(commitment.payment_method)&&['reserved','pending_payment','failed'].includes(commitment.status)&&Boolean(result.payment?.clientSecret);
      setProofResumable(canProof);setPendingPayment(canPay?result.payment:null);
      if(canProof)setMessage({tone:'info',text:t('lender.raise.proofNext')});
      else if(canPay)setMessage({tone:'info',text:t('lender.raise.payNext')});
      else setMessage({tone:'info',text:t('lender.raise.fundingResumeUnavailable')});
    }catch(e){if(sessionCurrent()){
      const rejected=!uncertain&&['lender_raise_not_open','lender_raise_deadline_passed','lender_oversubscribe','lender_below_minimum_slice','not_found'].includes(e?.response?.data?.code);
      if(rejected){keys.current.clear('lender-funding',scoped);setUncertain(null);setMessage({tone:'error',text:t('lender.common.actionFailed')});load();}
      else{setUncertain(intent);setMessage({tone:'error',text:t('lender.raise.fundingUnknown')});}
    }}
    finally{lock.current=false;if(sessionCurrent())setBusy(false);}
  };

  // #69 (D-1560): a closed Lender page is absent, not explained.
  if (access.settled && !(access.lenderEnabled && access.canParticipate)) return <NotFoundPage />;
  if(!allowed)return <PageShell><p className="px-4 py-16" role="status">{t('lender.common.loading')}</p></PageShell>;
  return <PageShell><main className="lender-experience"><div className="lender-shell">
    <LenderNav/>
    <LenderReadState loading={loading} error={error} onRetry={load}>
      {raise&&<>
        <LenderHeader title={raise.title} detail={t('lender.raise.terms',{rate:safeLenderInteger(raise.annual_rate_bps)!==null?(Number(raise.annual_rate_bps)/100).toFixed(2):'—',term:raise.term_months??'—',goal:formatUsdCents(raise.goal_cents)})}
          actions={<span className="lender-status">{t(`lender.raise.status.${raise.status}`,{defaultValue:raise.status})}</span>}/>
        <section className="lender-grid lender-raise-metrics">
          <article className="lender-card"><p className="lender-meta">{t('lender.raise.remaining')}</p><p className="lender-amount"><bdi>{formatUsdCents(lenderRemaining(raise))}</bdi></p></article>
          <article className="lender-card"><p className="lender-meta">{t('lender.raise.funded')}</p><p className="lender-amount"><bdi>{formatUsdCents(raise.funded_cents)}</bdi></p></article>
          <article className="lender-card"><p className="lender-meta">{t('lender.raise.reserved')}</p><p className="lender-amount"><bdi>{formatUsdCents(raise.reserved_cents)}</bdi></p></article>
        </section>
        <LenderReturnCalculator raise={raise} amountText={amountText} onAmountTextChange={setAmountText} intervalMonths={intervalMonths} onIntervalMonthsChange={setIntervalMonths} interestStartDate={interestStartDate} onInterestStartDateChange={setInterestStartDate} disabled={inputsLocked}/>
        <section className="lender-card lender-stack">
          <h2>{t('lender.raise.fundTitle')}</h2><LenderNotice>{t('lender.raise.fundNotice')}</LenderNotice>
          <label>{t('lender.raise.paymentMethod')}<select className={lenderInputClassName} value={visibleMethod} disabled={inputsLocked} onChange={e=>setPaymentMethod(e.target.value)}>
            <option value="card">{t('lender.raise.methods.card')}</option><option value="ach">{t('lender.raise.methods.ach')}</option><option value="proof">{t('lender.raise.methods.proof')}</option>
          </select></label>
          {!pendingCommitment&&!reviewing&&!uncertain&&<button type="button" className={lenderButtonClassName} disabled={busy||!ready} onClick={()=>setReviewing(true)}>{t('lender.raise.reserveSlice')}</button>}
          {reviewing&&<div className="lender-panel lender-stack" role="group" aria-label={t('lender.raise.reviewTitle')}>
            <h3>{t('lender.raise.reviewTitle')}</h3><p>{t('lender.raise.reviewDetails',{amount:formatUsdCents(principal),interval,method:t(`lender.raise.methods.${paymentMethod}`)})}</p>
            <LenderNotice tone="warn">{t('lender.calculator.interestStartNotice')}</LenderNotice>
            <div className="lender-actions"><button className={lenderSecondaryClassName} type="button" onClick={()=>setReviewing(false)}>{t('lender.common.cancel')}</button><button type="button" className={lenderButtonClassName} disabled={busy||!ready} onClick={fund}>{t('lender.raise.confirmReservation')}</button></div>
          </div>}
          {message&&<LenderNotice tone={message.tone}>{message.text}</LenderNotice>}
          {uncertain&&<div className="lender-actions"><button type="button" className={lenderButtonClassName} disabled={busy} onClick={fund}>{busy?t('lender.common.loading'):t('lender.raise.retryReservation')}</button><Link className={lenderSecondaryClassName} to="/lender/dashboard">{t('lender.dashboard.title')}</Link></div>}
          {busy&&<p role="status">{t('lender.common.loading')}</p>}
          {pendingCommitment&&<div className="lender-stack">
            <p>{t('lender.raise.commitmentStatus',{id:pendingCommitment.id,status:t('lender.dashboard.status.'+pendingCommitment.status,{defaultValue:pendingCommitment.status||'—'})})}</p>
            {!paymentAvailable&&!proofAvailable&&<Link className={lenderSecondaryClassName} to="/lender/dashboard">{t('lender.dashboard.title')}</Link>}
          </div>}
          {paymentAvailable&&<div data-track-private><LenderStripePayment clientSecret={pendingPayment.clientSecret} onComplete={()=>{if(current()){setPendingPayment(null);setMessage({tone:'info',text:t('lender.raise.paymentSubmitted')});}}} onError={()=>{if(current())setMessage({tone:'error',text:t('lender.payment.failed')});}}/></div>}
          {proofAvailable&&<LenderProofUpload commitmentId={pendingCommitment.id} onSubmitted={updated=>{if(current()){setProofResumable(false);if(String(updated?.id)===String(pendingCommitment.id)&&updated.status){setPendingCommitment(updated);setMessage({tone:'info',text:t(updated.status==='awaiting_proof_review'?'lender.proof.submitted':'lender.raise.fundingResumeUnavailable')});}else setMessage({tone:'info',text:t('lender.raise.fundingResumeUnavailable')});}}} onError={()=>{if(current())setMessage({tone:'error',text:t('lender.common.actionFailed')});}}/>}
        </section>
      </>}
    </LenderReadState>
  </div></main></PageShell>;
}

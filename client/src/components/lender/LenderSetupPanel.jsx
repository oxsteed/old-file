import React,{useRef,useState} from 'react';
import { useTranslation } from 'react-i18next';
import { loadStripe } from '@stripe/stripe-js';
import { completeLenderBankSession,getLenderAgreement,linkLenderBank,requestLenderWithdrawal,signLenderAgreement,startLenderBankSession } from '../../api/lender';
import { LenderNotice,lenderButtonClassName,lenderSecondaryClassName,lenderInputClassName,parseLenderUsdCents,safeLenderInteger,formatUsdCents,useLenderCurrent } from '../../pages/lender/LenderShared';
import { createStableIdempotencyKeyStore } from '../../lib/idempotency';

export default function LenderSetupPanel({positions=[],profile,onRefresh,allowed=true}){
 const {t}=useTranslation(),current=useLenderCurrent(allowed),lock=useRef(false),keys=useRef(createStableIdempotencyKeyStore());
 const [bankLastFour,setBankLastFour]=useState(''),[bankLabel,setBankLabel]=useState(''),[withdrawCommitment,setWithdrawCommitment]=useState(''),[withdrawAmount,setWithdrawAmount]=useState(''),[withdrawKind,setWithdrawKind]=useState('early');
 const [message,setMessage]=useState(null),[busy,setBusy]=useState(null),[agreement,setAgreement]=useState(null),[review,setReview]=useState(false),[uncertain,setUncertain]=useState(null);
 const eligible=positions.filter(p=>p.status==='active'),selected=eligible.find(p=>String(p.commitment_id)===String(withdrawCommitment)),amount=parseLenderUsdCents(withdrawAmount);
 const withdrawReady=allowed&&selected&&amount!==null&&safeLenderInteger(selected.amount_cents)!==null&&amount<=safeLenderInteger(selected.amount_cents)&&['early','maturity'].includes(withdrawKind);
 const run=async(key,fn,{refresh=true}={})=>{
  if(lock.current||!current())return false;lock.current=true;setBusy(key);setMessage(null);
  try{const result=await fn();if(!current()||result===null)return false;setMessage({ok:true,text:t('lender.setup.saved')});if(refresh)onRefresh?.();return true;}
  catch{if(current())setMessage({ok:false,text:t('lender.common.actionFailed')});return false;}
  finally{lock.current=false;if(current())setBusy(null);}
 };
 const loadAgreement=()=>run('agreement',async()=>{
  const result=await getLenderAgreement();if(!current())return null;
  const a=result?.agreement;if(!a?.version||!a?.documentHash)throw Error('missing agreement');
  setAgreement(a);return null;
 },{refresh:false});
 const acceptAgreement=()=>run('agreement',async()=>{
  if(!agreement||!current())return null;
  return signLenderAgreement({agreementVersion:agreement.version,documentHash:agreement.documentHash});
 });
 const withdraw=async()=>{
  if(lock.current||!current()||(!uncertain&&!withdrawReady))return;
  const payload=uncertain||{commitmentId:withdrawCommitment,kind:withdrawKind,amountCents:amount};
  const key=keys.current.get('lender-withdrawal',payload);let unknown=false;
  setReview(false);
  const ok=await run('withdraw',async()=>{
   try{
    const result=await requestLenderWithdrawal(payload,key);
    if(!current())return null;
    const row=result?.withdrawal;
    if(!row?.id||String(row.commitment_id)!==String(payload.commitmentId)||safeLenderInteger(row.amount_cents)!==payload.amountCents||row.kind!==payload.kind)throw Error('withdrawal mismatch');
    keys.current.clear('lender-withdrawal',payload);setUncertain(null);setWithdrawAmount('');setWithdrawCommitment('');return result;
   }catch(e){if(current()){
      const rejected=!uncertain&&['lender_commitment_not_active','lender_withdrawal_in_progress','lender_withdrawal_premature','validation_failed','not_found'].includes(e?.response?.data?.code);
      unknown=!rejected;if(unknown)setUncertain(payload);else{keys.current.clear('lender-withdrawal',payload);setUncertain(null);}
    }throw e;}
  });
  if(!ok&&unknown&&current())setMessage({ok:false,text:t('lender.setup.withdrawalUnknown')});
 };
 return <div className="lender-grid">
 {message&&<div className="md:col-span-2"><LenderNotice tone={message.ok?'info':'error'}>{message.text}</LenderNotice></div>}
 <section className="lender-card lender-stack">
  <h2>{t('lender.setup.agreementTitle')}</h2><p className="lender-meta">{t('lender.setup.agreementIntro')}</p>
  {profile?.agreement_signed_at&&<span className="lender-status">{t('lender.setup.agreementSigned',{version:profile.agreement_version||'—'})}</span>}
  {!agreement?<button type="button" className={lenderSecondaryClassName} disabled={Boolean(busy)||!allowed} onClick={loadAgreement}>{t('lender.setup.reviewAgreement')}</button>:<div className="lender-panel lender-stack" data-track-private>
  <p>{t('lender.setup.agreementVersion',{version:agreement.version})}</p><code dir="ltr" className="break-all text-xs">{agreement.documentHash}</code><div className="lender-actions"><button type="button" className={lenderSecondaryClassName} disabled={Boolean(busy)} onClick={()=>setAgreement(null)}>{t('lender.common.cancel')}</button><button type="button" className={lenderButtonClassName} disabled={Boolean(busy)||!allowed} onClick={acceptAgreement}>{t('lender.setup.agreementSign')}</button></div></div>}
 </section>
 <section className="lender-card lender-stack" data-track-private>
  <h2>{t('lender.setup.bankTitle')}</h2><p className="lender-meta">{t('lender.setup.bankIntro')}</p>
  {profile?.bank_account_linked_at&&<span className="lender-status">{t('lender.setup.bankLinked',{lastFour:profile.bank_account_last_four||'—'})}</span>}
  {import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY?<button type="button" className={lenderButtonClassName} disabled={Boolean(busy)||!allowed} onClick={()=>run('bank',async()=>{
    const {clientSecret,sessionId}=await startLenderBankSession();if(!current())return null;
    const stripe=await loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY);if(!current())return null;
    if(!stripe||!clientSecret||!sessionId)throw Error('bank session unavailable');
    const result=await stripe.collectFinancialConnectionsAccounts({clientSecret});if(!current())return null;if(result?.error)throw Error('bank collection unsuccessful');
    return completeLenderBankSession(sessionId);
  })}>{t('lender.setup.bankStripeLink')}</button>:<>
   <label>{t('lender.setup.bankLabel')}<input className={lenderInputClassName} disabled={Boolean(busy)} value={bankLabel} onChange={e=>setBankLabel(e.target.value)}/></label>
   <label>{t('lender.setup.bankLastFour')}<input className={lenderInputClassName} disabled={Boolean(busy)} inputMode="numeric" maxLength={4} pattern="\d{4}" value={bankLastFour} onChange={e=>setBankLastFour(e.target.value)}/></label>
   <button type="button" className={lenderButtonClassName} disabled={Boolean(busy)||!allowed||!/^\d{4}$/.test(bankLastFour)} onClick={()=>run('bank',()=>linkLenderBank({label:bankLabel,lastFour:bankLastFour}))}>{t('lender.setup.bankLink')}</button>
  </>}
 </section>
 <section className="lender-card lender-stack md:col-span-2" data-track-private>
  <h2>{t('lender.setup.withdrawalTitle')}</h2><LenderNotice tone="warn">{t('lender.setup.withdrawalIntro')}</LenderNotice>
  {eligible.length===0?<p className="lender-meta">{t('lender.setup.noActivePosition')}</p>:<div className="grid gap-3 md:grid-cols-3">
   <label>{t('lender.setup.withdrawalPosition')}<select className={lenderInputClassName} disabled={Boolean(busy||uncertain||review)} value={withdrawCommitment} onChange={e=>{setWithdrawCommitment(e.target.value);setWithdrawAmount('');setWithdrawKind('early');}}><option value="">{t('lender.setup.withdrawalPick')}</option>{eligible.map(p=><option key={p.commitment_id} value={p.commitment_id}>{p.raise_title} · {formatUsdCents(p.amount_cents)}</option>)}</select></label>
   <label>{t('lender.setup.withdrawalKind')}<select className={lenderInputClassName} disabled={Boolean(busy||uncertain||review)} value={withdrawKind} onChange={e=>setWithdrawKind(e.target.value)}><option value="early">{t('lender.setup.withdrawalEarly')}</option><option value="maturity">{t('lender.setup.withdrawalMaturity')}</option></select></label>
   <label>{t('lender.setup.withdrawalAmount')}<input className={lenderInputClassName} disabled={Boolean(busy||uncertain||review)} inputMode="decimal" value={withdrawAmount} onChange={e=>setWithdrawAmount(e.target.value)} placeholder="1000.00"/></label>
  </div>}
  {withdrawAmount&&!withdrawReady&&!uncertain&&<p role="status" className="lender-meta">{t('lender.setup.withdrawalInvalid')}</p>}
  {!review&&!uncertain&&<button type="button" className={lenderButtonClassName} disabled={Boolean(busy)||!withdrawReady} onClick={()=>setReview(true)}>{t('lender.setup.withdrawalSubmit')}</button>}
  {review&&<div className="lender-panel lender-stack" role="group" aria-label={t('lender.setup.withdrawalReview')}>
   <p>{t('lender.setup.withdrawalReviewDetails',{amount:formatUsdCents(amount),position:selected?.raise_title||'—',kind:t(withdrawKind==='maturity'?'lender.setup.withdrawalMaturity':'lender.setup.withdrawalEarly')})}</p><div className="lender-actions"><button type="button" className={lenderSecondaryClassName} disabled={Boolean(busy)} onClick={()=>setReview(false)}>{t('lender.common.cancel')}</button><button type="button" className={lenderButtonClassName} disabled={Boolean(busy)||!withdrawReady} onClick={withdraw}>{t('lender.setup.withdrawalConfirm')}</button></div></div>}
  {uncertain&&<><LenderNotice tone="warn">{t('lender.setup.withdrawalUnknown')}</LenderNotice><button type="button" className={lenderButtonClassName} disabled={Boolean(busy)||!allowed} onClick={withdraw}>{t('lender.setup.retryWithdrawal')}</button></>}
 </section>
 </div>;
}

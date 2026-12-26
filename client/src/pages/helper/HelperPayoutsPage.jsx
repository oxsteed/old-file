import React,{useCallback,useRef,useState,useEffect} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import HelperPayoutTimeline from '../../components/HelperPayoutTimeline';
import SectionLoadError from '../../components/SectionLoadError';
import {requestStepUpCode} from '../../components/stepup/stepUpPrompt';
import {useAuth} from '../../hooks/useAuth';
import {accountScope,useActiveAccount,useCreditRead,currencyCode,exactWhole,formatMinorExact} from '../../lib/creditCustomerRead';
import '../../styles/CreditCustomerExperience.css';
import '../../styles/CreditRecordsExperience.css';

const initialMethod=()=>({method_type:'bank_account',account_holder_name:'',bank_name:'',account_last_four:'',routing_number_last_four:'',account_type:'checking',paypal_email:''});
function methodDetail(m,t){
 if(m.method_type==='paypal')return m.paypal_email||t('helperPayouts.methods.paypal');
 if(m.method_type==='stripe_connect')return m.stripe_account_id||t('helperPayouts.methods.stripeConnect');
 return [m.bank_name,m.account_last_four?`••${m.account_last_four}`:null].filter(Boolean).join(' · ')||t('helperPayouts.methods.bankAccount');
}
function PayoutMethodsSection({scope,allowed}){
 const {t}=useTranslation();
 const tr=(k,opts)=>t('helperPayouts.methods.'+k,opts);
 const query=useCallback(async()=>{
   const {data}=await api.get('/payouts/payout-methods');
   if(!Array.isArray(data?.payout_methods))throw Error('Invalid payout methods');
   return data.payout_methods;
 },[]);
 const read=useCreditRead(scope,query);
 const methods=read.data||[];
 const active=useActiveAccount();
 const [form,setForm]=useState(initialMethod);
 const [totp,setTotp]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [confirm,setConfirm]=useState(null);
 const lock=useRef(false);
 const describe=err=>err?.response?.data?.code==='totp_stepup_required'?'totpEnroll':err?.response?.data?.code==='totp_stepup_invalid'?'totpInvalid':'actionFailed';
 const mutation=async(fn,doneKey)=>{
   if(lock.current||read.status!=='ready'||!active.current||!allowed)return;
   const code=totp.replace(/[\s-]/g,'');
   if(!code){setError('totpMissing');return;}
   if(!/^[0-9]{6,8}$/.test(code)){setError('totpInvalid');return;}
   lock.current=true;setBusy(true);setError('');setNotice('');
   try{const result=await fn(code);if(result.data?.success!==true)throw Error('Unknown payout method result');if(!active.current)return;setTotp('');setNotice(doneKey);setConfirm(null);await read.refresh();}
   catch(err){if(active.current){setError(describe(err));read.refresh();}}
   finally{lock.current=false;if(active.current)setBusy(false);}
 };
 const addMethod=e=>{
   e.preventDefault();
   const body={method_type:form.method_type};
   if(form.method_type==='bank_account'){
     body.account_holder_name=form.account_holder_name.trim()||undefined;body.bank_name=form.bank_name.trim()||undefined;
     body.account_last_four=form.account_last_four.trim()||undefined;body.routing_number_last_four=form.routing_number_last_four.trim()||undefined;
     body.account_type=form.account_type||undefined;
   }else if(form.method_type==='paypal'){body.account_holder_name=form.account_holder_name.trim()||undefined;body.paypal_email=form.paypal_email.trim()||undefined;}
   else body.account_holder_name=form.account_holder_name.trim()||undefined;
   mutation(code=>api.post('/payouts/payout-methods',{...body,totp_code:code}),'methodAdded');
 };
 const current=confirm&&read.status==='ready'?methods.find(m=>String(m.id)===String(confirm.id)&&m.status===confirm.status&&m.is_primary===confirm.is_primary):null;
 const applyConfirm=()=>{
  if(!current)return;
  if(confirm.action==='primary')return mutation(code=>api.put(`/payouts/payout-methods/${current.id}`,{is_primary:true,totp_code:code}),'methodPrimary');
  if(confirm.action==='deactivate')return mutation(code=>api.put(`/payouts/payout-methods/${current.id}`,{status:'inactive',totp_code:code}),'methodDeactivated');
  if(confirm.action==='remove')return mutation(code=>api.delete(`/payouts/payout-methods/${current.id}`,{data:{totp_code:code}}),'methodDeleted');
 };
 const setField=(k,v)=>setForm(f=>({...f,[k]:v}));
 const field=(key,label,placeholder,type='text')=><label className="credit-experience-label">{tr(label)}<input className="credit-experience-input" type={type} value={form[key]} placeholder={tr(placeholder)} disabled={busy||read.status!=='ready'} onChange={e=>setField(key,e.target.value)}/></label>;
 return <section className="credit-experience-card credit-records-stack">
  <h2 className="credit-experience-section-title">{tr('title')}</h2><p className="credit-experience-muted">{tr('copy')}</p><p className="credit-experience-muted">{t('bonusTender.payoutBoostLine')}</p>
  {notice&&<p role="status" className="credit-experience-success">{tr(notice)}</p>}
  {error&&<div role="alert" className="credit-experience-error">{tr(error)}{error==='totpEnroll'&&<Link to="/settings/2fa" className="credit-experience-secondary">{tr('totpEnrollCta')}</Link>}</div>}
  {read.status==='loading'&&<p role="status" className="credit-experience-loading">{tr('loading')}</p>}
  {['error','not_found'].includes(read.status)&&<SectionLoadError onRetry={read.refresh}/>}
  {read.status==='ready'&&<>
   {methods.length===0?<p className="credit-records-empty">{tr('empty')}</p>:<ul className="credit-records-list">{methods.map(m=><li className="credit-experience-card credit-records-stack" key={m.id}><div className="credit-records-section-head"><strong dir="auto">{methodDetail(m,t)}</strong><div className="credit-records-actions">{m.is_primary&&<span className="credit-records-status" data-status="paid">{tr('primary')}</span>}<span className="credit-records-status" data-status={m.status}>{m.status?t('creditRecords.payoutMethodStatus.'+m.status,{defaultValue:m.status.replace(/_/g,' ')}):'—'}</span></div></div><div className="credit-records-actions">
     {allowed&&!m.is_primary&&['active','verified'].includes(m.status)&&<button type="button" className="credit-experience-secondary" disabled={busy} onClick={()=>setConfirm({...m,action:'primary'})} data-track-private>{tr('setPrimary')}</button>}
     {allowed&&m.status!=='inactive'&&<button type="button" className="credit-experience-secondary" disabled={busy} onClick={()=>setConfirm({...m,action:'deactivate'})} data-track-private>{tr('deactivate')}</button>}
     {allowed&&<button type="button" className="credit-experience-secondary" disabled={busy} onClick={()=>setConfirm({...m,action:'remove'})} data-track-private>{tr('deleteMethod')}</button>}
   </div></li>)}</ul>}
   {allowed?<form className="credit-records-stack" onSubmit={addMethod} data-track-private>
    <div className="credit-records-filter">
     <label className="credit-experience-label">{tr('methodType')}<select className="credit-experience-select" disabled={busy} value={form.method_type} onChange={e=>setField('method_type',e.target.value)}>{['bank_account','paypal','stripe_connect'].map((m,i)=><option value={m} key={m}>{tr(['bankAccount','paypal','stripeConnect'][i])}</option>)}</select></label>
     {field('account_holder_name','holderLabel','holderPlaceholder')}
     {form.method_type==='bank_account'&&<>
      {field('bank_name','bankLabel','bankPlaceholder')}
      {['account_last_four','routing_number_last_four'].map((key,i)=><label key={key} className="credit-experience-label">{tr(i?'routingLastFourLabel':'lastFourLabel')}<input className="credit-experience-input" inputMode="numeric" maxLength={4} value={form[key]} placeholder={tr('lastFourPlaceholder')} disabled={busy} onChange={e=>setField(key,e.target.value.replace(/\D/g,'').slice(0,4))}/></label>)}
      <label className="credit-experience-label">{tr('accountTypeLabel')}<select className="credit-experience-select" value={form.account_type} disabled={busy} onChange={e=>setField('account_type',e.target.value)}><option value="checking">{tr('accountChecking')}</option><option value="savings">{tr('accountSavings')}</option></select></label>
     </>}
     {form.method_type==='paypal'&&field('paypal_email','paypalEmailLabel','paypalEmailPlaceholder','email')}
    </div>
    {form.method_type==='stripe_connect'&&<p className="credit-experience-muted">{tr('stripeNote')}</p>}
    <label className="credit-experience-label">{tr('totpLabel')}<input className="credit-experience-input" required value={totp} autoComplete="one-time-code" inputMode="numeric" spellCheck={false} maxLength={8} disabled={busy} onChange={e=>setTotp(e.target.value.replace(/[\s-]/g,'').slice(0,8))} placeholder={tr('totpPlaceholder')}/><span className="credit-experience-muted">{tr('totpHint')}</span></label>
    <button type="submit" disabled={busy} className="credit-experience-primary" data-track-private>{busy?tr('addingMethod'):tr('addMethod')}</button>
   </form>:<p className="credit-experience-muted">{t('creditRecords.payoutAccessPending')}</p>}
  </>}
  {confirm&&<MethodConfirm busy={busy} onClose={()=>{if(!busy)setConfirm(null);}} onConfirm={applyConfirm} disabled={!current||!totp.trim()||busy||!allowed} title={tr(confirm.action==='primary'?'setPrimary':confirm.action==='deactivate'?'deactivate':'deleteMethod')} message={tr(confirm.action==='primary'?'confirmSetPrimary':confirm.action==='deactivate'?'confirmDeactivate':'confirmDelete',{method:methodDetail(confirm,t)})} error={error?tr(error):null} totp={totp} setTotp={setTotp}/>}
 </section>;
}
function MethodConfirm({busy,onClose,onConfirm,disabled,title,message,error,totp,setTotp}){
 const {t}=useTranslation();const ref=useRef(null);
 useEffect(()=>{const dialog=ref.current;if(dialog&&!dialog.open)dialog.showModal();return()=>{if(dialog?.open)dialog.close();};},[]);
 return <dialog className="credit-records-dialog" ref={ref} aria-labelledby="payout-method-confirm-title" onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===ref.current)onClose();}}><div className="credit-records-stack">
  <h2 id="payout-method-confirm-title">{title}</h2><p>{message}</p>
  <label className="credit-experience-label">{t('helperPayouts.methods.totpLabel')}<input className="credit-experience-input" value={totp} autoComplete="one-time-code" inputMode="numeric" maxLength={8} disabled={busy} onChange={e=>setTotp(e.target.value.replace(/[\s-]/g,'').slice(0,8))}/></label>
  {error&&<p role="alert" className="credit-experience-error">{error}</p>}
  <div className="credit-records-actions"><button type="button" className="credit-experience-secondary" disabled={busy} onClick={onClose} data-track-private>{t('common.cancel')}</button><button type="button" className="credit-experience-primary" disabled={disabled} onClick={onConfirm} data-track-private>{busy?t('common.saving'):t('common.confirm')}</button></div>
 </div></dialog>;
}

function PayoutReadinessChecklist({onboarding,connect,onStartConnect,startingConnect,allowed}){
 const {t}=useTranslation();
 const identityDone=onboarding.data?.id_verified;
 const termsDone=onboarding.data?.terms_accepted;
 const rows=[
  ['identity',identityDone,onboarding.status,identityDone===false&&<Link className="credit-experience-secondary" to="/verify-identity">{t('helperPayouts.readiness.verifyIdentity')}</Link>],
  ['terms',termsDone,onboarding.status,termsDone===false&&<Link className="credit-experience-secondary" to="/jobs">{t('helperPayouts.readiness.acceptTerms')}</Link>],
  ['w9',onboarding.data?.w9_completed,onboarding.status,onboarding.data?.w9_completed===false&&<Link className="credit-experience-secondary" to="/settings?tab=tax">{t('helperPayouts.readiness.completeW9')}</Link>],
  ['connect',connect.data?.connected,connect.status,connect.data?.connected===false&&<button type="button" className="credit-experience-primary" disabled={startingConnect||!allowed||identityDone!==true||termsDone!==true} onClick={onStartConnect} data-track-private>{startingConnect?t('helperPayouts.readiness.startingConnect'):t('helperPayouts.readiness.startConnect')}</button>],
  ['payoutsEnabled',connect.data?.connected===false?false:connect.data?.payouts_enabled,connect.status,null],
 ];
 const allKnown=rows.every(([,done,status])=>status==='ready'&&typeof done==='boolean');
 return <section className="credit-experience-card credit-records-stack" aria-labelledby="payout-readiness-title">
  <h2 id="payout-readiness-title" className="credit-experience-section-title">{t('helperPayouts.readiness.title')}</h2>
  {allKnown&&<p className="credit-experience-muted">{t('helperPayouts.readiness.intro',{done:rows.filter(([,done])=>done===true).length,total:rows.length})}</p>}
  {['error','not_found'].includes(onboarding.status)&&<SectionLoadError onRetry={onboarding.refresh}/>}
  {['error','not_found'].includes(connect.status)&&<SectionLoadError onRetry={connect.refresh}/>}
  <ul className="credit-records-list">{rows.map(([key,done,status,action])=><li key={key} className="credit-records-section-head"><span>{t('helperPayouts.readiness.'+key)}</span><div className="credit-records-actions"><span className="credit-records-status" data-status={done===true?'paid':done===false?'pending':'unknown'}>{status==='loading'?t('common.loading'):done===true?t('helperPayouts.readiness.done'):done===false?t('helperPayouts.readiness.pending'):t('creditRecords.statusUnavailable')}</span>{action}</div></li>)}</ul>
  {connect.status==='ready'&&connect.data?.connected===false&&<p className="credit-experience-muted">{t('helperPayouts.readiness.creditDefault')}</p>}
 </section>;
}

export default function HelperPayoutsPage(){
 const {user,hasHelperAccess}=useAuth();
 return <div className="min-h-screen flex flex-col">
  <Navbar/><PayoutWorkspace key={accountScope(user)} scope={accountScope(user)} helperAccess={hasHelperAccess||user?.role==='helper'}/><Footer/>
 </div>;
}
function PayoutWorkspace({scope,helperAccess}){
 const {t,i18n}=useTranslation();const locale=i18n.resolvedLanguage||i18n.language;
 const active=useActiveAccount();
 const query=useCallback(async()=>{const {data}=await api.get('/payments/payout/balance');if(!data||typeof data.connected!=='boolean')throw Error('Invalid payout balance');return data;},[]);
 const read=useCreditRead(scope,query);
 const onboardingQuery=useCallback(async()=>{const {data}=await api.get('/helper-registration/onboarding/status');if(!data||typeof data.onboarding_step!=='string')throw Error('Missing onboarding status');return data;},[]);
 const connectQuery=useCallback(async()=>{const {data}=await api.get('/payments/connect/status');if(!data||typeof data.connected!=='boolean')throw Error('Missing Connect status');return data;},[]);
 const onboarding=useCreditRead(scope,onboardingQuery),connect=useCreditRead(scope,connectQuery);
 const allowed=helperAccess&&onboarding.status==='ready'&&onboarding.data?.onboarding_step==='active';
 const [outcome,setOutcome]=useState(null);
 const [paying,setPaying]=useState(false),[startingConnect,setStartingConnect]=useState(false),[taxBlocked,setTaxBlocked]=useState(false);
 const payLock=useRef(false),connectLock=useRef(false);
 const d=read.data,currency=currencyCode(d?.currency),amount=exactWhole(d?.instant_payout_amount_cents);
 const money=(value)=>formatMinorExact(value,currency,locale);
 const taxIdentityBlocked=d?.tax_identity?.ready===false;
 useEffect(()=>{if(read.status==='ready'&&d?.tax_identity?.ready===true)setTaxBlocked(false);},[read.status,d]);
 const canInstant=!taxBlocked&&allowed&&read.status==='ready'&&d?.connected===true&&d?.configured===true&&d?.payouts_enabled===true&&d?.tax_identity?.ready===true&&currency==='USD'&&amount!==null&&amount>0n&&amount<=BigInt(Number.MAX_SAFE_INTEGER);
 async function startConnect(){
   if(!active.current||!allowed||connectLock.current||payLock.current)return;
   connectLock.current=true;setStartingConnect(true);
   try{const {data}=await api.post('/payments/connect');if(!active.current)return;const url=data?.onboarding_url||data?.url;if(url)window.location.href=url;else toast.error(t('helperPayouts.readiness.connectStartFailed'));}
   catch{if(active.current)toast.error(t('helperPayouts.readiness.connectStartFailed'));}
   finally{connectLock.current=false;if(active.current)setStartingConnect(false);}
 }
 async function requestInstant(){
   if(!canInstant||payLock.current||connectLock.current)return;
   const requested=Number(amount);
   payLock.current=true;setPaying(true);setOutcome(null);
   try{
     const challengeResponse=await api.post('/payments/payout/instant/stepup-challenges',{amountCents:requested});
     if(!active.current)return;
     const challengeId=challengeResponse.data?.challenge?.id;
     if(!challengeId)throw new Error(t('helperPayouts.stepupFailed'));
     const code=await requestStepUpCode({
       body:challengeResponse.data?.delivery==='totp'?t('helperPayouts.stepupTotpBody',{amount:money(requested)}):t('helperPayouts.stepupEmailBody',{amount:money(requested)}),
       submitLabel:t('helperPayouts.stepupSubmit',{amount:money(requested)}),
     });
     if (!code) return;
     if(!active.current)return;
     const { data } = await api.post('/payments/payout/instant', {
       stepupChallengeId: challengeId,
       stepupCode: code,
     });
     if(!active.current)return;
     setOutcome({status:data?.status,amount:data?.amount_cents,currency});
     if(data?.status==='no_available_balance')toast(t('helperPayouts.noBalance'));
     else if(['failed','canceled','cancelled'].includes(data?.status))toast.error(t('helperPayouts.failed'));
     else if(data?.amount_cents!=null&&data?.status)toast.success(t('helperPayouts.requested',{amount:money(data.amount_cents)}));
     else toast.error(t('creditRecords.statusUnavailable'));
     read.refresh();
   }catch(err){
     if(!active.current)return;
     const code=err.response?.data?.code;
     if(code==='tax_identity_required'){setTaxBlocked(true);toast.error(t('helperPayouts.taxIdentityRequired'));read.refresh();}
     else toast.error(code==='payouts_not_enabled'?t('helperPayouts.notEnabled'):typeof code==='string'&&code.startsWith('credit_stepup_')?t('helperPayouts.stepupFailed'):t('helperPayouts.failed'));
   }finally{payLock.current=false;if(active.current)setPaying(false);}
 }
 return <>
 <PageMeta title={t('helperPayouts.title')} noIndex/>
 <main className="credit-customer-experience credit-records-page" dir={i18n.dir()}>
  <header className="credit-records-header"><h1 className="credit-experience-heading">{t('helperPayouts.title')}</h1><button type="button" className="credit-experience-secondary" disabled={read.status==='loading'||paying||startingConnect} onClick={read.refresh} data-track-private>{t('common.refresh')}</button></header>
  <PayoutReadinessChecklist onboarding={onboarding} connect={connect} allowed={allowed} onStartConnect={startConnect} startingConnect={startingConnect}/>
  {(taxBlocked||taxIdentityBlocked)&&<section className="credit-experience-error credit-records-stack" role="alert"><h2>{t('helperPayouts.taxBlockedTitle')}</h2><p>{t('helperPayouts.taxBlockedCopy')}</p><Link to="/settings?tab=tax" className="credit-experience-secondary">{t('helperPayouts.taxBlockedCta')}</Link></section>}
  <section className="credit-experience-card credit-records-stack">
   <h2 className="credit-experience-section-title">{t('creditRecords.instantPayoutTitle')}</h2>
   {read.status==='loading'&&<p role="status" className="credit-experience-loading">{t('helperPayouts.loading')}</p>}
   {['error','not_found'].includes(read.status)&&<SectionLoadError onRetry={read.refresh}/>}
   {read.status==='ready'&&d?.connected===false&&<><p>{t('helperPayouts.notConnected')}</p></>}
   {read.status==='ready'&&d?.connected===true&&<>
    {d.payouts_enabled===false&&<p role="alert" className="credit-experience-error">{t('helperPayouts.notEnabled')}</p>}
    {d.configured===false?<p className="credit-experience-muted">{t('helperPayouts.unconfigured')}</p>:d.configured===true?<div className="credit-records-metrics">{[['available',d.available_cents],['pending',d.pending_cents],['instantAvailable',d.instant_available_cents]].map(([key,value])=><article className="credit-experience-card credit-records-metric" key={key}><span className="credit-experience-muted">{t('helperPayouts.'+key)}</span><strong>{money(value)}</strong></article>)}</div>:<p>{t('creditRecords.statusUnavailable')}</p>}
    {!currency&&d.configured===true&&<p className="credit-records-currency-note">{t('creditRecords.currencyUnavailable')}</p>}
    {d.configured===true&&exactWhole(d.instant_payout_max_cents)!==null&&currency&&<p className="credit-experience-muted">{t('helperPayouts.limitNote',{max:money(d.instant_payout_max_cents)})}</p>}
    {outcome&&<p role={['failed','canceled','cancelled'].includes(outcome.status)?'alert':'status'} className={['failed','canceled','cancelled'].includes(outcome.status)?'credit-experience-error':'credit-experience-muted'}>{t('creditRecords.payoutResult')}: {outcome.status?t('creditRecords.payoutMethodStatus.'+outcome.status,{defaultValue:outcome.status.replace(/_/g,' ')}):t('creditRecords.statusUnavailable')} {outcome.amount!=null&&formatMinorExact(outcome.amount,outcome.currency,locale)}</p>}
    {canInstant&&<p className="credit-experience-muted">{t('creditRecords.instantAmountNote')}</p>}
    <button type="button" className="credit-experience-primary" disabled={!canInstant||paying||startingConnect} onClick={requestInstant} data-track-private>{paying?t('helperPayouts.requesting'):amount!==null&&currency?t('helperPayouts.instantButton',{amount:money(amount)}):t('creditRecords.instantPayoutTitle')}</button>
   </>}
  </section>
  <HelperPayoutTimeline scope={scope}/>
  <PayoutMethodsSection scope={scope} allowed={allowed}/>
  <section className="credit-experience-card credit-records-stack" aria-labelledby="payout-help-title"><h2 id="payout-help-title" className="credit-experience-section-title">{t('helperPayouts.paymentIssueTitle')}</h2><p className="credit-experience-muted">{t('helperPayouts.paymentIssueBody')}</p><div className="credit-records-actions"><Link className="credit-experience-secondary" to="/helper-dashboard?tab=earnings">{t('helperPayouts.paymentIssueCta')}</Link><Link className="credit-experience-secondary" to="/statements?statementRecord=helperEarnings">{t('helperEarningsV2.statementLink')}</Link></div></section>
 </main>
 </>;
}

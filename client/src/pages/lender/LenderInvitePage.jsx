import { useRef,useState } from 'react';
import { Link,useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import api from '../../api/axios';
import PageShell from '../../components/PageShell';
import { LenderNotice,lenderInputClassName,lenderButtonClassName,lenderSecondaryClassName,lenderScopeKey,useLenderCurrent } from './LenderShared';

const emptyAccount=()=>({firstName:'',lastName:'',password:'',ageConfirmed:false,termsAccepted:false,lenderAgreementAccepted:false});
export default function LenderInvitePage(){
 const [params]=useSearchParams();const {user}=useAuth();const id=params.get('id')||undefined;
 return <InviteBody key={JSON.stringify([id,lenderScopeKey(user)])} id={id}/>;
}
function InviteBody({id}){
 const {t}=useTranslation(),current=useLenderCurrent(),lock=useRef(false);
 const [email,setEmail]=useState(''),[inviteCode,setInviteCode]=useState(''),[proof,setProof]=useState(''),[verifiedEmail,setVerifiedEmail]=useState(''),[verificationCode,setVerificationCode]=useState('');
 const [account,setAccount]=useState(emptyAccount),[step,setStep]=useState('invite'),[message,setMessage]=useState(''),[signInRequired,setSignInRequired]=useState(false),[busy,setBusy]=useState(false);

 async function verify(event){
  event.preventDefault();if(lock.current||!current())return;lock.current=true;setBusy(true);setMessage('');setSignInRequired(false);
  try{
   const {data}=await api.post('/lender-invitations/verify',{id,email:email.trim(),inviteCode:inviteCode.trim()});
   if(!current())return;if(typeof data?.proof!=='string'||!data.proof)throw Error('missing proof');
   setProof(data.proof);setVerifiedEmail(email.trim());setInviteCode('');setStep('email');
  }catch{if(current())setMessage(t('lender.invite.errors.verify'));}
  finally{lock.current=false;if(current())setBusy(false);}
 }
 async function complete(event){
  event.preventDefault();if(!proof||!verifiedEmail||!account.ageConfirmed||!account.termsAccepted||!account.lenderAgreementAccepted||lock.current||!current())return;
  lock.current=true;setBusy(true);setMessage('');setSignInRequired(false);
  try{
   await api.post('/lender-invitations/accept',{email:verifiedEmail,proof,verificationCode:verificationCode.trim(),...account});
   if(!current())return;setProof('');setVerificationCode('');setAccount(emptyAccount());setStep('done');
  }catch(error){if(current()){setSignInRequired(error?.response?.data?.code==='sign_in_required');setMessage(t('lender.invite.errors.verify'));}}
  finally{lock.current=false;if(current())setBusy(false);}
 }
 const field=(name,value)=>setAccount(a=>({...a,[name]:value}));
 const restart=()=>{if(lock.current)return;setStep('invite');setProof('');setVerificationCode('');setVerifiedEmail('');setInviteCode('');setAccount(emptyAccount());setMessage('');setSignInRequired(false);};
 return <PageShell><main className="lender-experience"><div className="lender-shell"><section className="lender-invite lender-card">
 <p className="lender-meta">{t('lender.invite.eyebrow')}</p><h1>{t('lender.invite.title')}</h1>
 <ol className="lender-steps">{['invite','email','done'].map((value,i)=><li key={value} aria-current={step===value?'step':undefined}>{i+1}. {t('lender.invite.steps.'+value)}</li>)}</ol>
 {step==='invite'&&<form onSubmit={verify} className="lender-stack" data-track-private>
  <p className="lender-meta">{t('lender.invite.inviteStepIntro')}</p>
  <label htmlFor="lender-invite-email">{t('lender.invite.emailLabel')}<input id="lender-invite-email" className={lenderInputClassName} disabled={busy} type="email" required autoComplete="email" placeholder={t('lender.invite.emailPlaceholder')} value={email} onChange={e=>setEmail(e.target.value)}/></label>
  <label htmlFor="lender-invite-code">{t('lender.invite.codeLabel')}<input id="lender-invite-code" className={lenderInputClassName} disabled={busy} inputMode="numeric" required placeholder={t('lender.invite.codePlaceholder')} value={inviteCode} onChange={e=>setInviteCode(e.target.value)}/></label>
  <button className={lenderButtonClassName} disabled={busy}>{busy?t('lender.invite.checking'):t('lender.invite.continue')}</button>
 </form>}
 {step==='email'&&<form onSubmit={complete} className="lender-stack" data-track-private>
  <p className="lender-meta">{t('lender.invite.verifyStepIntro',{email:verifiedEmail})}</p>
  <label htmlFor="lender-invite-otp">{t('lender.invite.verificationLabel')}<input id="lender-invite-otp" className={lenderInputClassName} disabled={busy} inputMode="numeric" autoComplete="one-time-code" required placeholder={t('lender.invite.verificationPlaceholder')} value={verificationCode} onChange={e=>setVerificationCode(e.target.value)}/></label>
  <div className="grid gap-3 sm:grid-cols-2">
   <label htmlFor="lender-invite-first">{t('lender.invite.firstName')}<input id="lender-invite-first" className={lenderInputClassName} disabled={busy} required autoComplete="given-name" value={account.firstName} onChange={e=>field('firstName',e.target.value)}/></label>
   <label htmlFor="lender-invite-last">{t('lender.invite.lastName')}<input id="lender-invite-last" className={lenderInputClassName} disabled={busy} required autoComplete="family-name" value={account.lastName} onChange={e=>field('lastName',e.target.value)}/></label>
  </div>
  <label htmlFor="lender-invite-password">{t('lender.invite.passwordLabel')}<input id="lender-invite-password" type="password" minLength={8} required autoComplete="new-password" className={lenderInputClassName} disabled={busy} placeholder={t('lender.invite.passwordPlaceholder')} value={account.password} onChange={e=>field('password',e.target.value)}/></label>
  {['ageConfirmed','termsAccepted','lenderAgreementAccepted'].map((name,i)=><label key={name}><input disabled={busy} type="checkbox" required checked={account[name]} onChange={e=>field(name,e.target.checked)}/>{t('lender.invite.'+['ageConfirm','termsConfirm','lenderAgreementConfirm'][i])}</label>)}
  <button className={lenderButtonClassName} disabled={busy}>{busy?t('lender.invite.creating'):t('lender.invite.createAccount')}</button>
  <button type="button" className={lenderSecondaryClassName} disabled={busy} onClick={restart}>{t('lender.invite.restart')}</button>
 </form>}
 {step==='done'&&<div className="lender-stack"><p>{t('lender.invite.doneIntro')}</p><Link className={lenderButtonClassName} to="/login">{t('lender.invite.signIn')}</Link></div>}
 {message&&<LenderNotice tone="error">{message}</LenderNotice>}
 {signInRequired&&<Link className={lenderSecondaryClassName} to="/login">{t('lender.invite.signInToFinish')}</Link>}
 <p className="lender-meta">{t('lender.invite.noInvite')}</p><Link className={lenderSecondaryClassName} to="/join">{t('lender.invite.createCustomer')}</Link>
 </section></div></main></PageShell>;
}

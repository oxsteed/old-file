import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { listLenderRaises } from '../../api/lender';
import { lenderAccessFromProjection } from '../../utils/lender';
import NotFoundPage from '../NotFoundPage';
import { formatUsdCents,LenderHeader,LenderNav,LenderReadState,lenderButtonClassName,lenderScopeKey,useLenderCurrent,lenderRemaining,exactLenderMinor } from './LenderShared';

export default function LenderRaisesPage(){const {user}=useAuth();return <LenderRaisesBody key={lenderScopeKey(user)} user={user}/>;}
function LenderRaisesBody({user}){
 const {t}=useTranslation(),access=lenderAccessFromProjection(useAccessProjection(user));
 const allowed=access.lenderEnabled&&access.canParticipate,current=useLenderCurrent(allowed),seq=useRef(0);
 const [raises,setRaises]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const load=useCallback(async()=>{
  if(!allowed)return;const mine=++seq.current;setLoading(true);setError('');
  try{const d=await listLenderRaises();if(!current()||mine!==seq.current)return;if(!Array.isArray(d?.raises))throw Error('invalid records');setRaises(d.raises);}
  catch{if(current()&&mine===seq.current)setError(t('lender.common.loadFailed'));}
  finally{if(current()&&mine===seq.current)setLoading(false);}
 },[allowed,t]);
 useEffect(()=>{if(allowed)load();else{seq.current++;setRaises([]);setLoading(true);}return()=>{seq.current++;};},[allowed,load]);
 // #69 (D-1560): a closed Lender page is absent, not explained.
 if (access.settled && !(access.lenderEnabled && access.canParticipate)) return <NotFoundPage />;
 return <PageShell><main className="lender-experience"><div className="lender-shell">
 {allowed&&<><LenderNav/><LenderHeader title={t('lender.dashboard.viewRaises')} detail={t('lender.raises.intro')}/></>}
 <LenderReadState loading={!allowed||loading} error={error} onRetry={load} empty={raises.length===0?t('lender.raises.empty'):null}>
 <div className="lender-grid">{raises.map(r=>{
 const goal=exactLenderMinor(r.goal_cents),funded=exactLenderMinor(r.funded_cents);
 const progress=goal!==null&&goal>0n&&funded!==null&&funded>=0n?Math.min(100,Number(funded*100n/goal)):null;
 return <article key={r.id} className="lender-card lender-stack">
 <span className="lender-status">{t(`lender.raise.status.${r.status}`,{defaultValue:r.status})}</span><h2>{r.title}</h2>
 <p className="lender-meta">{t('lender.raise.terms',{rate:Number.isSafeInteger(Number(r.annual_rate_bps))&&r.annual_rate_bps!=null?(Number(r.annual_rate_bps)/100).toFixed(2):'—',term:r.term_months??'—',goal:formatUsdCents(r.goal_cents)})}</p>
 <p className="lender-amount"><bdi>{formatUsdCents(lenderRemaining(r))}</bdi></p><p className="lender-meta">{t('lender.raise.remaining')}</p>
 {progress!==null&&<div className="lender-progress" role="progressbar" aria-label={t('lender.raise.funded')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{width:progress+'%'}}/></div>}
 <p className="lender-meta">{t('lender.raise.funded')}: <bdi>{formatUsdCents(r.funded_cents)}</bdi></p>
 <Link className={lenderButtonClassName} to={`/lender/raises/${encodeURIComponent(r.id)}`}>{t('lender.dashboard.openRaise')}</Link>
 </article>})}</div></LenderReadState>
 </div></main></PageShell>;
}

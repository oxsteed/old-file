import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import './LenderExperience.css';

export const lenderInputClassName = 'lender-input';
export const lenderButtonClassName = 'lender-button';
export const lenderSecondaryClassName = 'lender-button lender-button--secondary';
export const lenderScopeKey=user=>JSON.stringify([user?.id??null,user?.role??null,currentAuthEpoch()]);

/** Current authenticated session and current authorization are both required. */
export function useLenderCurrent(allowed=true){
  const scope=useRef(currentAuthEpoch()).current,alive=useRef(true),eligible=useRef(allowed);
  eligible.current=allowed;
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  return ()=>alive.current&&eligible.current&&isCurrentAuthEpoch(scope);
}

export function LenderNotice({ tone='info',children }){
 return <div className="lender-notice" data-tone={tone} role={tone==='error'?'alert':'note'}>{children}</div>;
}
export function LenderHeader({title,detail,actions}){
 return <header className="lender-header"><div><h1>{title}</h1>{detail&&<p>{detail}</p>}</div>{actions&&<div className="lender-actions">{actions}</div>}</header>;
}
export function LenderNav(){
 const {t}=useTranslation();return <nav className="lender-nav" aria-label={t('lender.dashboard.title')}><Link className={lenderSecondaryClassName} to="/lender/dashboard">{t('lender.dashboard.title')}</Link><Link className={lenderSecondaryClassName} to="/lender/raises">{t('lender.dashboard.viewRaises')}</Link></nav>;
}
export function LenderReadState({loading,error,onRetry,empty,children}){
 const {t}=useTranslation();
 if(loading)return <div role="status" className="lender-card lender-state">{t('lender.common.loading')}</div>;
 if(error)return <div role="alert" className="lender-card lender-state"><p>{error}</p>{onRetry&&<button type="button" onClick={onRetry} className={lenderSecondaryClassName}>{t('lender.common.retry')}</button>}</div>;
 if(empty)return <div className="lender-card lender-state">{empty}</div>;
 return children;
}
export function exactLenderMinor(value){
 if(typeof value==='bigint')return value;
 if(typeof value==='number')return Number.isSafeInteger(value)?BigInt(value):null;
 if(typeof value==='string'&&/^-?\d+$/.test(value))return BigInt(value);
 return null;
}
export function safeLenderInteger(value,{min=0,max=Number.MAX_SAFE_INTEGER}={}){
 const n=exactLenderMinor(value);
 return n!==null&&n>=BigInt(min)&&n<=BigInt(max)?Number(n):null;
}
export function parseLenderUsdCents(value){
 if(typeof value!=='string'&&typeof value!=='number')return null;
 const input=String(value).trim();
 const match=/^\$?((?:\d{1,3}(?:,\d{3})+|\d+))(?:\.(\d{0,2}))?$/.exec(input);
 if(!match)return null;
 const n=BigInt(match[1].replace(/,/g,''))*100n+BigInt((match[2]||'').padEnd(2,'0'));
 return n>0n&&n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):null;
}
export function lenderRemaining(raise){
 const values=[raise?.goal_cents,raise?.funded_cents,raise?.reserved_cents].map(exactLenderMinor);
 if(values.some(v=>v===null||v<0n))return null;
 const remaining=values[0]-values[1]-values[2];
 return remaining>=0n&&remaining<=BigInt(Number.MAX_SAFE_INTEGER)?Number(remaining):null;
}
export function lenderScheduleInputs(raise,principalCents,intervalMonths,interestStartDate){
 const remaining=lenderRemaining(raise),annualRateBps=safeLenderInteger(raise?.annual_rate_bps,{max:100000}),termMonths=safeLenderInteger(raise?.term_months,{min:1,max:600});
 const payoutIntervalMonths=safeLenderInteger(intervalMonths,{min:1,max:120});
 const minimumSliceCents=raise?.minimum_slice_cents==null?null:safeLenderInteger(raise.minimum_slice_cents,{min:1});
 if(remaining===null||annualRateBps===null||termMonths===null||(raise?.minimum_slice_cents!=null&&minimumSliceCents===null))return null;
 if(principalCents!==null){
  const interest=(BigInt(principalCents)*BigInt(annualRateBps)*BigInt(termMonths)+60000n)/120000n;
  if(BigInt(principalCents)+interest>BigInt(Number.MAX_SAFE_INTEGER))return null;
 }
 return {principalCents,annualRateBps,termMonths,payoutIntervalMonths,interestStartDate,remainingRaiseCents:remaining,minimumSliceCents};
}
export function formatUsdCents(cents,locale){
 const amount=exactLenderMinor(cents);
 if(amount===null)return '—';
 const lang=locale||(typeof document!=='undefined'?document.documentElement.lang:'')||'en',abs=amount<0n?-amount:amount;
 const whole=abs/100n,frac=abs%100n;
 const format=new Intl.NumberFormat(lang,{style:'currency',currency:'USD',currencyDisplay:'code',minimumFractionDigits:2,maximumFractionDigits:2});
 const fraction=new Intl.NumberFormat(lang,{minimumIntegerDigits:2,useGrouping:false}).format(Number(frac));
 return format.formatToParts(amount<0n?(whole===0n?-0:-whole):whole).map(p=>p.type==='fraction'?fraction:p.value).join('');
}

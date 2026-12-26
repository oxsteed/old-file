// Shared presentation and narrow request guards for the existing franchise journeys.
// No new permissions or endpoints. The server remains authoritative.
import { useEffect, useMemo, useRef } from 'react';
import {useTranslation} from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import rawApi from '../api/axios';
import './FranchiseExperience.css';

export function FranchiseSession({ Component, scope, ...props }) {
  const { user } = useAuth();
  return <Component key={JSON.stringify([user?.id ?? null,currentAuthEpoch(),scope ?? null])} {...props}/>;
}

export function useFranchiseApi(scope = '', enabled = true) {
  const epoch = currentAuthEpoch();
  const current = useRef({ scope, enabled });
  current.current = { scope, enabled };
  const mounted = useRef(false);
  const mutation = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  return useMemo(() => {
    const active = () => mounted.current && isCurrentAuthEpoch(epoch) && current.current.scope === scope && current.current.enabled;
    const call = method => async (...args) => {
      if (!active()) throw new Error('Franchise request scope changed');
      const writing = method !== 'get';
      if (writing && mutation.current) throw new Error('Franchise action already in progress');
      if (writing) mutation.current = true;
      try {
        const result = await rawApi[method](...args);
        if (!active()) throw new Error('Franchise request scope changed');
        return result;
      } finally { if (writing) mutation.current = false; }
    };
    return { get:call('get'), post:call('post'), patch:call('patch'), put:call('put'), delete:call('delete'), active };
  }, [scope,epoch]);
}

export function franchiseList(value) {
  if (!Array.isArray(value)) throw new Error('Invalid franchise list response');
  return value;
}

export function franchiseDetail(value,id) {
  if (!value?.application || String(value.application.id) !== String(id)) throw new Error('Franchise detail scope mismatch');
  return value;
}

export function franchiseInteger(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}
const activeLocale=locale=>locale|| (typeof document!=='undefined'?document.documentElement.lang:undefined) || undefined;
export function franchiseCount(value, locale) {
  const amount=franchiseInteger(value);
  return amount===null ? '—' : new Intl.NumberFormat(activeLocale(locale)).format(amount);
}
// Intake capital and initial fees are fixed hundredths by franchise controller
// parseMoney, regardless of stamped currency. Ledger revenue is true minor units.
export function franchiseMoney(value,currency,locale,{fixedHundredths=false}={}) {
  const amount=franchiseInteger(value);
  if(amount===null)return '—';
  const code=/^[A-Za-z]{3}$/.test(String(currency||''))?String(currency).toUpperCase():null;
  if(!code&&!fixedHundredths)return '—';
  try {
    const opts=code?{style:'currency',currency:code,currencyDisplay:'code'}:{style:'decimal'};
    const digits=fixedHundredths?2:new Intl.NumberFormat(activeLocale(locale),opts).resolvedOptions().maximumFractionDigits;
    const fmt=new Intl.NumberFormat(activeLocale(locale),{...opts,minimumFractionDigits:digits,maximumFractionDigits:digits});
    const abs=amount<0n?-amount:amount, scale=10n**BigInt(digits), whole=abs/scale;
    const part=digits?new Intl.NumberFormat(activeLocale(locale),{minimumIntegerDigits:digits,useGrouping:false}).format(Number(abs%scale)):'';
    return fmt.formatToParts(amount<0n?(whole===0n?-0:-whole):whole).map(p=>p.type==='fraction'?part:p.value).join('');
  } catch { return '—'; }
}
export function franchiseDate(value,locale,withTime=false) {
  if(!value)return '—';
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '—';
  return new Intl.DateTimeFormat(activeLocale(locale),{dateStyle:'medium',...(withTime?{timeStyle:'short'}:{}),...(/^\d{4}-\d{2}-\d{2}$/.test(String(value))?{timeZone:'UTC'}:{})}).format(date);
}
export function franchiseDecimal(value) {
  if(value==='')return true;
  if(typeof value!=='string'||!/^\d+(?:\.\d{1,2})?$/.test(value.trim()))return false;
  const [whole,fraction='']=value.trim().split('.');
  const exact=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  const parsed=Math.round(Number(value)*100);
  return Number.isSafeInteger(parsed)&&BigInt(parsed)===exact;
}


// These are existing workflow sections, not new navigation or routes.
// Scope to the current workspace so simultaneous admin/territory surfaces
// cannot steal focus from each other.
export function FranchiseSectionNavigation({sections}) {
  const {t}=useTranslation();
  const nav=useRef(null);
  const visit=name=>{
    const workspace=nav.current?.closest('.fr-detail,.fr-territory-workspace');
    const target=workspace?.querySelector('[data-franchise-section="'+name+'"]');
    if(!target)return;
    const heading=target.querySelector('h2')||target;
    heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true});
    target.scrollIntoView({block:'start',behavior:'auto'});
  };
  return <nav ref={nav} className="fr-section-nav" aria-label={t('adminFranchiseWorkspaceNavigation')}>{sections.map(([name,label])=><button className="fr-btn-ghost" type="button" key={name} onClick={()=>visit(name)} data-track="ui.c514e79cb3.1">{t('dashboards.franchise.'+label)}</button>)}</nav>;
}

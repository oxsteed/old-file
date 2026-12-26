import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock3, ExternalLink, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { classifyStatus, currentStatus, overallStatus } from './statusPageState.js';
import '../styles/ExploreExperience.css';
import './SupportInformation.css';

const CHECKS = [
  { key:'web', labelKey:'statusPage.checkWebLabel', descKey:'statusPage.checkWebDesc', url:'/health', critical:true },
  { key:'api', labelKey:'statusPage.checkApiLabel', descKey:'statusPage.checkApiDesc', url:'/api/health', critical:true },
  { key:'database', labelKey:'statusPage.checkDatabaseLabel', descKey:'statusPage.checkDatabaseDesc', url:'/api/health/probes/database', component:'database', critical:true },
  { key:'payments', labelKey:'statusPage.checkPaymentsLabel', descKey:'statusPage.checkPaymentsDesc', url:'/api/health/probes/payments', component:'payments', critical:false },
  { key:'credit', labelKey:'statusPage.checkCreditLabel', descKey:'statusPage.checkCreditDesc', url:'/api/health/probes/credit', component:'credit', critical:false },
  { key:'verify', labelKey:'statusPage.checkVerifyLabel', descKey:'statusPage.checkVerifyDesc', url:'/api/health/probes/verify', component:'verify', critical:false },
  { key:'search', labelKey:'statusPage.checkSearchLabel', descKey:'statusPage.checkSearchDesc', url:'/api/health/probes/search-maps', component:'search-maps', critical:false },
  { key:'disk', labelKey:'statusPage.checkDiskLabel', descKey:'statusPage.checkDiskDesc', url:'/api/health/probes/disk', component:'disk', critical:false },
];
const STATUS_META = {
  operational:{icon:CheckCircle2,stateKey:'statusPage.stateOperational',titleKey:'statusPage.headlineOperationalTitle',messageKey:'statusPage.headlineOperationalMessage'},
  degraded:{icon:AlertTriangle,stateKey:'statusPage.stateDegraded',titleKey:'statusPage.headlineDegradedTitle',messageKey:'statusPage.headlineDegradedMessage'},
  outage:{icon:XCircle,stateKey:'statusPage.stateOutage',titleKey:'statusPage.headlineOutageTitle',messageKey:'statusPage.headlineOutageMessage'},
  unknown:{icon:AlertTriangle,stateKey:'statusPage.stateUnknown',titleKey:'statusPage.headlineUnknownTitle',messageKey:'statusPage.headlineUnknownMessage'},
  checking:{icon:RefreshCw,stateKey:'statusPage.stateChecking',titleKey:'statusPage.headlineCheckingTitle',messageKey:'statusPage.headlineCheckingMessage'},
};
const freshChecks=()=>CHECKS.map(check=>({...check,status:'checking',latencyMs:null,checkedAt:null,httpCode:null}));
function formatTimestamp(value,notCheckedYet,locale){
  if(!value||!Number.isFinite(Date.parse(value)))return notCheckedYet;
  return new Intl.DateTimeFormat(locale,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'}).format(new Date(value));
}
function StatusBadge({status}){
  const {t}=useTranslation();
  const meta=STATUS_META[status]||STATUS_META.unknown;
  const Icon=meta.icon;
  return <span className={`support-status-badge support-status-badge--${status}`}><Icon size={16} aria-hidden="true"/>{t(meta.stateKey)}</span>;
}

export default function StatusPage(){
  const {t,i18n}=useTranslation();
  const locale=i18n.resolvedLanguage||i18n.language;
  const [checks,setChecks]=useState(freshChecks);
  const [refreshing,setRefreshing]=useState(false);
  const [lastUpdated,setLastUpdated]=useState(null);
  const [nowTick,setNowTick]=useState(Date.now);
  const flight=useRef(null);
  const runChecks=useCallback(async()=>{
    if(flight.current)return;
    const group=new AbortController();
    flight.current=group;
    setRefreshing(true);
    await Promise.all(CHECKS.map(async check=>{
      const startedAt=performance.now();
      const request=new AbortController();
      const abort=()=>request.abort();
      group.signal.addEventListener('abort',abort,{once:true});
      const timer=window.setTimeout(abort,8000);
      let outcome;
      try{
        const response=await fetch(`${check.url}?status_page=1&t=${Date.now()}`,{headers:{Accept:'application/json'},cache:'no-store',signal:request.signal});
        const contentType=response.headers.get('content-type')||'';
        const payload=contentType.includes('application/json')?await response.json().catch(()=>null):null;
        const status=classifyStatus(response,payload,check.component);
        outcome={...check,status,latencyMs:Math.round(performance.now()-startedAt),checkedAt:new Date().toISOString(),httpCode:response.status};
      }catch{
        outcome={...check,status:'unknown',latencyMs:null,checkedAt:new Date().toISOString(),httpCode:null};
      }finally{
        window.clearTimeout(timer);group.signal.removeEventListener('abort',abort);
      }
      if(flight.current===group&&!group.signal.aborted){
        setChecks(previous=>previous.map(item=>item.key===check.key?outcome:item));
      }
    }));
    if(flight.current===group&&!group.signal.aborted){
      const now=Date.now();
      setLastUpdated(new Date(now).toISOString());setNowTick(now);setRefreshing(false);flight.current=null;
    }
  },[]);
  useEffect(()=>{
    runChecks();
    const interval=window.setInterval(runChecks,60_000);
    const tick=window.setInterval(()=>setNowTick(Date.now()),15_000);
    // Check freshness immediately on returning to a previously sleeping tab.
    const visibility=()=>{if(document.visibilityState==='visible'){setNowTick(Date.now());runChecks();}};
    document.addEventListener('visibilitychange',visibility);
    return ()=>{window.clearInterval(interval);window.clearInterval(tick);document.removeEventListener('visibilitychange',visibility);flight.current?.abort();flight.current=null;};
  },[runChecks]);
  const visibleChecks=useMemo(()=>checks.map(c=>currentStatus(c,nowTick)),[checks,nowTick]);
  const status=overallStatus(visibleChecks);
  const overall=STATUS_META[status];
  const OverallIcon=overall.icon;
  const timestamp=value=>formatTimestamp(value,t('statusPage.notCheckedYet'),locale);
  return <PageShell hideNav hideFooter>
    <PageMeta title={t('statusPage.metaTitle')} description={t('statusPage.metaDescription')} url="https://status.oxsteed.com/" noIndex/>
    <div className="support-status ox-explore-container">
      <header className="support-status__masthead">
        <a href="https://oxsteed.com" className="support-status__brand" data-track="ui.e42bf47766.1">
          <img src="/icons/icon-192.png" alt="" width={44} height={44}/><span>{t('statusPage.brand')}</span>
        </a>
        <button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={runChecks} disabled={refreshing} data-track="ui.e42bf47766.2"><RefreshCw size={18} aria-hidden="true" className={refreshing?'support-status__spin':''}/>{t('statusPage.refresh')}</button>
      </header>
      <section className={`ox-explore-hero support-status__hero support-status__hero--${status}`} aria-live="polite">
        <div>
          <StatusBadge status={status}/>
          <h1 className="ox-explore-title">{t(overall.titleKey)}</h1>
          <p className="ox-explore-subtitle">{t(overall.messageKey)}</p>
          <p className="support-status__local-note">{t('statusPage.localCheckNote')}</p>
          {typeof window!=='undefined'&&window.location.hostname!=='status.oxsteed.com'&&<a href="https://status.oxsteed.com/" className="ox-explore-action ox-explore-action--secondary" data-track="ui.e42bf47766.4"><ExternalLink size={18} aria-hidden="true"/>{t('statusPage.independentPage')}</a>}
        </div>
        <div className="support-status__signal" aria-hidden="true"><OverallIcon size={34}/></div>
        <div className="support-status__meta">
          <span><Clock3 size={18} aria-hidden="true"/><span>{t('statusPage.lastUpdated')} <bdi>{timestamp(lastUpdated)}</bdi></span></span>
          <span><Activity size={18} aria-hidden="true"/>{t('statusPage.autoRefresh')}</span>
          <span><ShieldCheck size={18} aria-hidden="true"/>{t('statusPage.checksCount',{count:CHECKS.length})}</span>
        </div>
        {refreshing&&<p className="support-status__refresh-note" role="status">{t('statusPage.refreshing')}</p>}
      </section>
      <section aria-labelledby="support-status-checks" className="support-status__section">
        <h2 id="support-status-checks" className="ox-explore-section-title">{t('statusPage.publicOnly')}</h2>
        <div className="support-status__grid">
          {visibleChecks.map(check=><article key={check.key} className="ox-explore-card support-status__card" data-component={check.key}>
            <div className="support-status__card-title"><h3 className="ox-explore-section-title">{t(check.labelKey)}</h3><StatusBadge status={check.status}/></div>
            <p>{t(check.descKey)}</p>
            <dl className="support-status__details">
              <div><dt>{t('statusPage.endpoint')}</dt><dd><bdi>{check.url}</bdi></dd></div>
              <div><dt>{t('statusPage.latency')}</dt><dd>{check.stale||check.latencyMs===null?t(check.status==='checking'?'statusPage.stateChecking':'statusPage.stateUnknown'):<bdi>{new Intl.NumberFormat(locale).format(check.latencyMs)} ms</bdi>}</dd></div>
              <div><dt>{t('statusPage.detail')}</dt><dd>{check.stale?t('statusPage.staleCheck'):check.status==='checking'?t('statusPage.waitingFirstCheck'):check.httpCode!==null?t('statusPage.detailHttp',{code:check.httpCode}):t('statusPage.couldNotReach')}</dd></div>
              <div><dt>{t('statusPage.lastUpdated')}</dt><dd><bdi>{timestamp(check.checkedAt)}</bdi></dd></div>
            </dl>
          </article>)}
        </div>
      </section>
      <div className="support-status__footer"><span>{t('statusPage.needHelp')} <a className="ox-explore-action ox-explore-action--secondary" href="mailto:support@oxsteed.com" data-track="ui.e42bf47766.3">support@oxsteed.com</a></span><span>{t('statusPage.poweredBy')}</span></div>
    </div>
  </PageShell>;
}

import React, { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  listMarketplaceListings, listReturnCases, createReturnCase,
  listRecurringRoutes, createRecurringRoute, updateRecurringRouteStatus,
} from '../../api/logistics';
import { useAuth } from '../../context/AuthContext';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import SectionLoadError from '../../components/SectionLoadError';
import { actualCount, actualRows, actualNumber, viewerScope, useFulfillmentRead } from '../../components/logistics/fulfillmentReads';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/FulfillmentExperience.css';

const RETURN_REASONS = ['damaged', 'wrong_item', 'quality', 'changed_mind', 'other'];
const CADENCES = ['daily','weekly','biweekly','monthly'];
const PAGE_SIZE = 50;
const defaultRoute = () => ({title:'',origin_label:'',destination_label:'',cadence:'weekly',weekday:'1'});
const defaultReturn = () => ({reason:'damaged',quantity:'1',purchase_order_id:'',supplier_product_id:'',condition_notes:''});
const positive = (v, max = Number.MAX_SAFE_INTEGER) => /^\d+$/.test(String(v)) && Number.isSafeInteger(Number(v)) && Number(v)>0 && Number(v)<=max;
const weekly = c => c==='weekly' || c==='biweekly';

function ReadSection({ read, empty, children }) {
  const { t } = useTranslation();
  if(read.status==='loading') return <div className="lx-loading" role="status"><span className="lx-spinner" aria-hidden="true"/>{t('common.loading')}</div>;
  if(read.status!=='ready') return <SectionLoadError compact onRetry={read.refresh}/>;
  if((read.data?.rows || read.data)?.length===0) return <p className="lx-empty">{empty}</p>;
  return children;
}
function ActionNotice({state}) {
  const {t}=useTranslation();
  if(!state)return null;
  return <p className={state==='success'?'lx-fu-success':'lx-fu-error'} role={state==='success'?'status':'alert'}>{t(state==='success'?'logisticsFulfillment.saved':state==='invalid'?'logisticsFulfillment.invalidValues':'logistics.marketplace.error')}</p>;
}

// Listings, returns, and route templates are independent server reads.
// No dispatch/payment actions or custody transitions are implemented here.
export default function MarketplaceReturnsRoutesPage() {
  const {user}=useAuth();
  const scope=viewerScope(user);
  return <MarketplaceWorkspace key={scope} viewer={scope}/>;
}
function MarketplaceWorkspace({viewer}) {
  const { t,i18n }=useTranslation();
  const tx=(key,opts)=>t('logistics.marketplace.'+key,opts);
  const tr=(key,opts)=>t('logisticsFulfillment.'+key,opts);
  const locale=i18n.resolvedLanguage || i18n.language;
  const [page,setPage]=useState(0);
  const [queryDraft,setQueryDraft]=useState('');
  const [q,setQ]=useState('');
  const [routeForm,setRouteForm]=useState(defaultRoute);
  const [returnForm,setReturnForm]=useState(defaultReturn);
  const [returnBusy,setReturnBusy]=useState(false);
  const [routeBusy,setRouteBusy]=useState(false);
  const [statusBusy,setStatusBusy]=useState(null);
  const [returnNotice,setReturnNotice]=useState(null);
  const [routeNotice,setRouteNotice]=useState(null);
  const [statusNotice,setStatusNotice]=useState(null);
  const locks=useRef({return:false,route:false,status:false});
  const getListings=useCallback(async()=>{
    const r=await listMarketplaceListings({limit:PAGE_SIZE,offset:page*PAGE_SIZE,...(q?{q}: {})});
    return {rows:actualRows(r,'data'),total:actualCount(r.total)};
  },[q,page]);
  const getReturns=useCallback(async()=>actualRows(await listReturnCases(),'data'),[]);
  const getRoutes=useCallback(async()=>actualRows(await listRecurringRoutes(),'data'),[]);
  const listings=useFulfillmentRead(JSON.stringify([viewer,q,page]),getListings);
  const returns=useFulfillmentRead(viewer,getReturns);
  const routes=useFulfillmentRead(viewer,getRoutes);
  const listingRows=listings.data?.rows||[];
  const returnRows=returns.data||[];
  const routeRows=routes.data||[];
  const total=listings.data?.total;
  const submitReturn=async e=>{
    e.preventDefault();
    if(locks.current.return || returns.status!=='ready')return;
    const {reason,quantity,purchase_order_id,supplier_product_id,condition_notes}=returnForm;
    if(!RETURN_REASONS.includes(reason)||!positive(quantity,100000)||(purchase_order_id&&!positive(purchase_order_id))||(supplier_product_id&&!positive(supplier_product_id))){setReturnNotice('invalid');return;}
    const payload={reason,quantity:Number(quantity)};
    if(purchase_order_id)payload.purchase_order_id=Number(purchase_order_id);
    if(supplier_product_id)payload.supplier_product_id=Number(supplier_product_id);
    if(condition_notes.trim())payload.condition_notes=condition_notes.trim();
    locks.current.return=true;setReturnBusy(true);setReturnNotice(null);
    try{const r=await createReturnCase(payload);if(!r?.data?.id)throw new Error('Missing return');setReturnForm(defaultReturn());setReturnNotice('success');returns.refresh();}
    catch{setReturnNotice('error');}
    finally{locks.current.return=false;setReturnBusy(false);}
  };
  const submitRoute=async e=>{
    e.preventDefault();
    if(locks.current.route||routes.status!=='ready')return;
    const {title,origin_label,destination_label,cadence,weekday}=routeForm;
    const clean={title:title.trim(),origin_label:origin_label.trim(),destination_label:destination_label.trim(),cadence};
    if(!clean.title||!clean.origin_label||!clean.destination_label||clean.origin_label.toLowerCase()===clean.destination_label.toLowerCase()||!CADENCES.includes(cadence)||(weekly(cadence)&&!(/^[0-6]$/.test(weekday)))){setRouteNotice('invalid');return;}
    if(weekly(cadence))clean.weekday=Number(weekday);
    locks.current.route=true;setRouteBusy(true);setRouteNotice(null);
    try{const r=await createRecurringRoute(clean);if(!r?.data?.id)throw new Error('Missing route');setRouteForm(defaultRoute());setRouteNotice('success');routes.refresh();}
    catch{setRouteNotice('error');}
    finally{locks.current.route=false;setRouteBusy(false);}
  };
  const toggleRoute=async route=>{
    if(locks.current.status||routes.status!=='ready'||!['active','paused'].includes(route.status))return;
    const next=route.status==='active'?'paused':'active';
    locks.current.status=true;setStatusBusy(route.id);setStatusNotice(null);
    try{
      const r=await updateRecurringRouteStatus(route.id,next);
      if(String(r?.data?.id)!==String(route.id)||r.data.status!==next)throw new Error('Route scope/status mismatch');
      setStatusNotice('success');
    }catch{setStatusNotice('error');}
    finally{routes.refresh();locks.current.status=false;setStatusBusy(null);}
  };
  const weekdayName=n=>Number.isInteger(Number(n))&&String(n).trim()!==''&&Number(n)>=0&&Number(n)<=6 ? new Intl.DateTimeFormat(locale,{weekday:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2024,0,7+Number(n)))):'—';
  const statusText=s=>s?t('logistics.status.'+s,{defaultValue:tr('status.'+s,{defaultValue:s.replace(/_/g,' ')})}):undefined;
  const setReturn=(key,value)=>setReturnForm(f=>({...f,[key]:value}));
  const setRoute=(key,value)=>setRouteForm(f=>({...f,[key]:value}));
  return <LogisticsLayout className="logistics-experience lx-fulfillment" title={tx('title')} subtitle={tx('subtitle')}>
    <div className="lx-fu-stack">
      <section className="logistics-panel lx-fu-stack">
        <div className="lx-fu-section-head"><h2 className="logistics-section">{tx('listings')}</h2>{listings.status==='ready'&&total!=null&&<span className="lx-fu-count">{tr('listingCount',{count:total})}</span>}</div>
        <form className="lx-fu-filter" onSubmit={e=>{e.preventDefault();setQ(queryDraft.trim());setPage(0);}}>
          <label htmlFor="marketplace-query">{tr('searchTitle')}</label><input className="lx-input" id="marketplace-query" value={queryDraft} maxLength={120} onChange={e=>setQueryDraft(e.target.value)}/><button type="submit" className="lx-btn-secondary">{t('common.search')}</button>{q&&<button className="lx-btn-secondary" type="button" onClick={()=>{setQ('');setQueryDraft('');setPage(0);}}>{t('logistics.hub.clearFilters')}</button>}
        </form>
        <ReadSection read={listings} empty={q?tr('noMatchingListings'):tx('listingsEmpty')}>
          <div className="lx-fu-grid">{listingRows.map(l=><article key={l.id} className="lx-fu-item"><h3>{l.title}</h3><p>{l.supplier_name} {l.supplier_country&&`· ${l.supplier_country}`}</p><dl className="lx-fu-mini-grid"><div><dt>{tx('moq')}</dt><dd>{actualNumber(l.moq,locale)} {l.moq_unit||''}</dd></div>{l.category&&<div><dt>{tr('category')}</dt><dd>{l.category}</dd></div>}</dl></article>)}</div>
        </ReadSection>
        {listings.status==='ready'&&(page>0||(total!=null&&(page+1)*PAGE_SIZE<total))&&<div className="lx-fu-pager"><button type="button" className="lx-btn-secondary" onClick={()=>setPage(p=>p-1)} disabled={!page}>{t('common.previous')}</button><button type="button" className="lx-btn-secondary" onClick={()=>setPage(p=>p+1)} disabled={total==null||(page+1)*PAGE_SIZE>=total}>{t('common.next')}</button></div>}
      </section>
      <section className="logistics-panel lx-fu-stack">
        <div><h2 className="logistics-section">{tx('returns')}</h2><p className="logistics-muted">{tx('returnsHint')}</p></div>
        {returns.status==='ready'&&returnRows.length>=100&&<p className="logistics-muted">{tr('latest100')}</p>}
        <div className="lx-fu-split"><div className="lx-fu-stack">
          <ReadSection read={returns} empty={tx('returnsEmpty')}>
            {returnRows.map(r=><article key={r.id} className="lx-fu-item"><div className="lx-fu-section-head"><h3>{r.reference}</h3><LogisticsStatusPill status={r.status} label={statusText(r.status)}/></div><dl className="lx-fu-mini-grid"><div><dt>{tr('quantity')}</dt><dd>{actualNumber(r.quantity,locale)}</dd></div>{r.reason&&<div><dt>{tx('returnReason')}</dt><dd>{tr('reason.'+r.reason,{defaultValue:r.reason})}</dd></div>}{r.disposition&&<div><dt>{tr('disposition')}</dt><dd>{tr('dispositionValue.'+r.disposition,{defaultValue:r.disposition})}</dd></div>}</dl></article>)}
          </ReadSection>
        </div>
        <form className="lx-fu-form" onSubmit={submitReturn}>
          <h3>{tx('startReturn')}</h3><p className="logistics-muted">{tr('optionalReferences')}</p>
          <label htmlFor="ret-reason">{tx('returnReason')}</label><select id="ret-reason" value={returnForm.reason} onChange={e=>setReturn('reason',e.target.value)}>{RETURN_REASONS.map(r=><option value={r} key={r}>{tr('reason.'+r)}</option>)}</select>
          <label htmlFor="ret-quantity">{tr('quantity')}</label><input className="lx-input" required id="ret-quantity" type="number" min="1" max="100000" step="1" value={returnForm.quantity} onChange={e=>setReturn('quantity',e.target.value)}/>
          <label htmlFor="ret-order">{tr('orderId')}</label><input className="lx-input" id="ret-order" type="number" min="1" step="1" value={returnForm.purchase_order_id} onChange={e=>setReturn('purchase_order_id',e.target.value)}/>
          <label htmlFor="ret-product">{tr('productId')}</label><input className="lx-input" id="ret-product" type="number" min="1" step="1" value={returnForm.supplier_product_id} onChange={e=>setReturn('supplier_product_id',e.target.value)}/>
          <label htmlFor="ret-notes">{tr('conditionNotes')}</label><textarea className="lx-input" id="ret-notes" rows="2" maxLength={2000} value={returnForm.condition_notes} onChange={e=>setReturn('condition_notes',e.target.value)}/>
          <button className="lx-btn-primary" type="submit" disabled={returnBusy||returns.status!=='ready'}>{returnBusy?t('common.loading'):tx('startReturn')}</button><ActionNotice state={returnNotice}/>
        </form></div>
      </section>
      <section className="logistics-panel lx-fu-stack">
        <div><h2 className="logistics-section">{tx('routes')}</h2><p className="logistics-muted">{tx('routesHint')}</p></div>
        {routes.status==='ready'&&routeRows.length>=100&&<p className="logistics-muted">{tr('latest100')}</p>}
        <div className="lx-fu-split"><div className="lx-fu-stack"><ActionNotice state={statusNotice}/><ReadSection read={routes} empty={tx('routesEmpty')}>
          {routeRows.map(r=><article className="lx-fu-item" key={r.id}><div className="lx-fu-section-head"><h3>{r.title}</h3><LogisticsStatusPill status={r.status} label={statusText(r.status)}/></div><p>{r.origin_label} → {r.destination_label}</p><p>{tr('cadenceValue.'+r.cadence,{defaultValue:r.cadence})}{r.weekday!=null&&weekly(r.cadence)?' · '+weekdayName(r.weekday):''}</p>
          {['active','paused'].includes(r.status)&&<button type="button" className="lx-btn-secondary" disabled={statusBusy!==null} onClick={()=>toggleRoute(r)}>{r.status==='active'?tx('pause'):tx('resume')}</button>}</article>)}
        </ReadSection></div>
        <form className="lx-fu-form" onSubmit={submitRoute}>
          <h3>{tx('createRoute')}</h3>
          {['title','origin_label','destination_label'].map((key,i)=><React.Fragment key={key}><label htmlFor={'route-'+key}>{tx(['routeTitle','origin','destination'][i])}</label><input className="lx-input" id={'route-'+key} required maxLength={240} value={routeForm[key]} onChange={e=>setRoute(key,e.target.value)}/></React.Fragment>)}
          <label htmlFor="route-cadence">{tr('cadence')}</label><select id="route-cadence" value={routeForm.cadence} onChange={e=>setRoute('cadence',e.target.value)}>{CADENCES.map(c=><option key={c} value={c}>{tr('cadenceValue.'+c)}</option>)}</select>
          {weekly(routeForm.cadence)&&<><label htmlFor="route-weekday">{tr('weekday')}</label><select id="route-weekday" value={routeForm.weekday} onChange={e=>setRoute('weekday',e.target.value)}>{Array.from({length:7},(_,idx)=><option key={idx} value={idx}>{weekdayName(idx)}</option>)}</select></>}
          <button type="submit" className="lx-btn-primary" disabled={routeBusy||routes.status!=='ready'}>{routeBusy?t('common.loading'):tx('createRoute')}</button><ActionNotice state={routeNotice}/>
        </form></div>
      </section>
    </div>
  </LogisticsLayout>;
}

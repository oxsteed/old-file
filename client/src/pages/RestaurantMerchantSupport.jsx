import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import '../styles/FoodExperience.css';
import './RestaurantSupportExperience.css';
import { useEffect,useRef,useState } from 'react';
import { Link, useNavigate,useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import {useAuth} from '../context/AuthContext';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../api/authSessionEpoch';
import PageMeta from '../components/PageMeta';
import { listMyFoodRestaurants } from '../api/food';
import { createMessageRequestId } from '../lib/messageRequestId';
import SectionLoadError from '../components/SectionLoadError';

// Merchant restaurant support surface (finding 7): list and detail for one
// restaurant, calling the merchant endpoints (/:restaurantId/support/cases)
// with respond, assign, offer-resolution, resolve, and escalate actions.
// This is deliberately separate from the customer detail page, which calls
// the customer endpoints and would reject an operator who is not the case's
// customer.
const PAGE_LIMIT = 50;

// D-3152: translated fallback only; raw server English never renders.
function serverErrorMessage(_err, fallback) {
  return fallback;
}

export default function RestaurantMerchantSupport(){
  const {user,loading}=useAuth();
  const {caseId}=useParams();
  const [searchParams]=useSearchParams();
  const requestedRestaurant=searchParams.get('restaurantId')||'';
  return <MerchantSupportWorkspace key={JSON.stringify([user?.id??null,currentAuthEpoch(),requestedRestaurant,caseId??null])} requestedRestaurant={requestedRestaurant} caseId={caseId} authPending={loading||!user}/>;
}

function MerchantSupportWorkspace({requestedRestaurant,caseId,authPending}) {
  const {t}=useTranslation();
  const navigate=useNavigate();
  const [restaurants,setRestaurants]=useState([]);
  const [restaurantsRead,setRestaurantsRead]=useState('loading');
  const [restaurantId,setRestaurantId]=useState(requestedRestaurant);
  const [cases,setCases]=useState([]);
  const [total,setTotal]=useState(null);
  const [offset,setOffset]=useState(0);
  const [status,setStatus]=useState('');
  const [listRead,setListRead]=useState({scope:null,state:'loading'});
  const [detail,setDetail]=useState(null);
  const [detailRead,setDetailRead]=useState('loading');
  const [reply, setReply] = useState('');
  const [assignTo, setAssignTo] = useState('');
  const [offerResolution, setOfferResolution] = useState('');
  const [offerAmount, setOfferAmount] = useState('');
  const [resolveNote, setResolveNote] = useState('');
  const [escalateReason, setEscalateReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const epoch=currentAuthEpoch(),mounted=useRef(false),restaurantsSeq=useRef(0),listSeq=useRef(0),detailSeq=useRef(0),actionLock=useRef(false),replyRetry=useRef(null);
  const active=()=>mounted.current&&isCurrentAuthEpoch(epoch)&&!authPending;
  const selectedRestaurant=restaurantsRead==='ready'?restaurants.find(row=>String(row.id)===String(restaurantId)):null;
  const selected=Boolean(selectedRestaurant);
  const currentListScope=JSON.stringify([restaurantId,status,offset]);
  const listCurrent=useRef(currentListScope);listCurrent.current=currentListScope;
  const selectedCurrent=useRef(selected);selectedCurrent.current=selected;
  const listReady=selected&&listRead.scope===currentListScope&&listRead.state==='ready';
  const validCaseId=!caseId||(/^\d+$/.test(caseId)&&Number.isSafeInteger(Number(caseId))&&Number(caseId)>0);
  const detailReady=selected&&validCaseId&&detailRead==='ready'&&!!detail?.case;
  const supportCase=detailReady?detail.case:null;
  const messages=detailReady?detail.messages:[];
  const knownCurrency=/^[A-Za-z]{3}$/.test(String(supportCase?.currency_code||''))?String(supportCase.currency_code).toUpperCase():null;
  const offerAmountValid=offerAmount===''||Boolean(knownCurrency&&/^\d+$/.test(offerAmount)&&Number.isSafeInteger(Number(offerAmount))&&Number(offerAmount)>=0);
  const from=total===0?0:offset+1,to=total==null?0:Math.min(offset+PAGE_LIMIT,total);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;restaurantsSeq.current++;listSeq.current++;detailSeq.current++;};},[]);

  const loadRestaurants=async()=>{
    if(!active())return;
    const seq=++restaurantsSeq.current;
    setRestaurantsRead('loading');setRestaurants([]);setDetail(null);setCases([]);setTotal(null);
    try{
      const rows=await listMyFoodRestaurants();
      if(!active()||seq!==restaurantsSeq.current)return;
      if(!Array.isArray(rows))throw new Error('Invalid restaurant list');
      setRestaurants(rows);setRestaurantsRead('ready');
      setRestaurantId(current=>requestedRestaurant||String(rows.find(row=>String(row.id)===current)?.id??rows[0]?.id??''));
    }catch{if(active()&&seq===restaurantsSeq.current){setRestaurants([]);setRestaurantsRead('error');}}
  };
  useEffect(()=>{if(!authPending)loadRestaurants();},[authPending]); // current account is keyed above

  const loadList=async(nextOffset)=>{
    if(!active()||!selectedCurrent.current||caseId)return;
    const scope=JSON.stringify([restaurantId,status,nextOffset]),seq=++listSeq.current;
    setCases([]);setTotal(null);setListRead({scope,state:'loading'});
    try{
      const response=await api.get(`/restaurants/${restaurantId}/support/cases`,{timeout:15000,params:{...(status?{status}:{}),limit:PAGE_LIMIT,offset:nextOffset}});
      if(!active()||seq!==listSeq.current||listCurrent.current!==scope||!selectedCurrent.current)return;
      const rows=response.data?.cases,count=response.data?.total;
      if(!Array.isArray(rows)||rows.some(row=>row?.id==null||String(row.restaurant_id)!==String(restaurantId))||!Number.isSafeInteger(count)||count<0)throw new Error('Invalid scoped support list');
      setCases(rows);setTotal(count);setListRead({scope,state:'ready'});
    }catch{if(active()&&seq===listSeq.current&&listCurrent.current===scope){setCases([]);setTotal(null);setListRead({scope,state:'error'});}}
  };

  const loadDetail=async()=>{
    if(!active()||!selectedCurrent.current||!caseId||!validCaseId)return false;
    const seq=++detailSeq.current;setDetail(null);setDetailRead('loading');
    try{
      const response=await api.get(`/restaurants/${restaurantId}/support/cases/${caseId}`,{timeout:15000});
      if(!active()||seq!==detailSeq.current||!selectedCurrent.current)return false;
      if(String(response.data?.case?.id)!==String(caseId)||String(response.data?.case?.restaurant_id)!==String(restaurantId)||!Array.isArray(response.data?.messages))throw new Error('Invalid scoped support case');
      setDetail(response.data);setDetailRead('ready');return true;
    }catch{if(active()&&seq===detailSeq.current){setDetail(null);setDetailRead('error');}return false;}
  };
  useEffect(()=>{if(selected&&!caseId)loadList(offset);return()=>{listSeq.current++;};},[selected,restaurantId,status,offset,caseId]);
  useEffect(()=>{if(selected&&caseId)loadDetail();return()=>{detailSeq.current++;};},[selected,restaurantId,caseId]);

  const runAction=async(path,body,successKey)=>{
    if(actionLock.current||!active()||!detailReady||!selectedCurrent.current)return false;
    if(path==='/offer-resolution'&&!offerAmountValid)return false;
    actionLock.current=true;setBusy(true);setActionError('');setNotice('');
    try{
      let headers;
      if(path==='/respond'){
        const previous=replyRetry.current;
        if(previous?.message!==body.message)replyRetry.current={message:body.message,key:createMessageRequestId()};
        headers={'Idempotency-Key':replyRetry.current.key};
      }
      await api.post(`/restaurants/${restaurantId}/support/cases/${caseId}${path}`,body,headers?{headers}:{});
      if(!active())return false;
      if(path==='/respond'){replyRetry.current=null;setReply(current=>current.trim()===body.message?'':current);}
      setNotice(t(successKey));
      await loadDetail();
      return true;
    }catch(err){
      if(active()){
        setActionError(serverErrorMessage(err,t('restaurantSupport.actionFailed')));
        // A failed transport is not proof no write occurred. Current case
        // evidence must be refreshed before any subsequent action.
        await loadDetail();
      }
      return false;
    }finally{actionLock.current=false;if(active())setBusy(false);}
  };

  return (
    <div className="min-h-screen food-experience food-experience--operator restaurant-support-experience restaurant-support-experience--merchant">
      <PageMeta title={t('restaurantSupport.merchantTitle')} />
      <div className="mx-auto max-w-5xl px-4 py-8">
        {selectedRestaurant && <TenantIdentity name={selectedRestaurant.display_name || selectedRestaurant.name} logoUrl={selectedRestaurant.logo_url} headingLevel={null} size="md" />}
        <h1 className="text-2xl font-bold">{t('restaurantSupport.merchantTitle')}</h1>
        <p className="mt-1 text-sm text-fg-slate-muted">{t('restaurantSupport.merchantSubtitle')}</p>

        {restaurantsRead==="error"&&<div className="mt-4" role="alert"><SectionLoadError compact onRetry={loadRestaurants}/></div>}
        {restaurantsRead==="loading"&&<p role="status">{t("common.loading")}</p>}
        {restaurantsRead==="ready"&&!selected&&<p role="alert">{t(requestedRestaurant?"businessHub.workspaceUnavailableTitle":"restaurantSupport.noRestaurants")}</p>}
        <div className="restaurant-support-filter">
          <select aria-label={t('support.restaurant')} value={restaurantId} disabled={restaurantsRead!=="ready"||busy} onChange={event=>navigate(`/restaurants/merchant/support?restaurantId=${encodeURIComponent(event.target.value)}`)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
            {!selected&&<option value={restaurantId}>—</option>}
            {restaurants.map((restaurant) => (
              <option key={restaurant.id} value={restaurant.id}>{restaurant.display_name || restaurant.name || `#${restaurant.id}`}</option>
            ))}
          </select>
          {!caseId&&<select aria-label={t('restaurantSupport.allStatuses')} value={status} disabled={!selected||!!caseId||busy} onChange={(event)=>{setStatus(event.target.value);setOffset(0);}} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
            <option value="">{t('restaurantSupport.allStatuses')}</option>
            {['new', 'awaiting_restaurant', 'awaiting_customer', 'awaiting_oxsteed', 'investigating', 'resolution_offered', 'resolved', 'closed', 'reopened', 'escalated'].map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>}
        </div>

        {selected&&(caseId ? (
          <div className="mt-6 space-y-6">
            <Link to={`/restaurants/merchant/support?restaurantId=${restaurantId}`} className="text-sm text-fg-orange-muted hover:underline">
              {t('restaurantSupport.backToQueue')}
            </Link>
            {(!validCaseId||detailRead==="error")&&<div role="alert" className="text-sm text-fg-red">{t('restaurantSupport.loadFailed')}{validCaseId&&<button type="button" className="rounded-lg px-3 py-2" onClick={loadDetail}>{t('common.retry')}</button>}</div>}
            {validCaseId&&detailRead==="loading"&&<p role="status" className="text-sm text-fg-slate-muted">{t('common.loading')}</p>}
            {actionError&&<p role="alert" className="rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{actionError}</p>}
            {notice&&<p role="status" className="rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</p>}
            {supportCase && (
              <>
                <div>
                  <h2 className="text-xl font-bold">{supportCase.public_case_number || `#${supportCase.id}`} · {supportCase.title || supportCase.issue_type}</h2>
                  <div className="restaurant-support-case-meta"><span className="restaurant-support-status" data-case-status={supportCase.status}>{String(supportCase.status || "").replace(/_/g, " ")}</span><span className="text-sm text-fg-slate-muted">{supportCase.owner_type}</span></div>
                  <p className="mt-2 text-sm text-fg-slate">{supportCase.description}</p>
                </div>
                <section data-mobile-composer="dock" className="restaurant-support-panel">
                  <h3 className="font-semibold">{t('restaurantSupport.respondTitle')}</h3>
                  <textarea aria-label={t('restaurantSupport.respondTitle')} value={reply} onChange={(event) => setReply(event.target.value)} rows={4} className="mt-2 w-full rounded-lg bg-surf-slate-800 px-3 py-2 text-fg-white" />
                  <button type="button" disabled={busy || !reply.trim() || !detailReady} onClick={()=>runAction('/respond',{message:reply.trim()},'restaurantSupport.responded')} className="mt-2 rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85">
                    {t('restaurantSupport.respond')}
                  </button>
                </section>
                <section className="restaurant-support-panel">
                  <h3 className="font-semibold">{t('restaurantSupport.manageTitle')}</h3>
                  <div className="restaurant-support-action-row">
                    <input aria-label={t('restaurantSupport.assignPlaceholder')} value={assignTo} onChange={(event) => setAssignTo(event.target.value)} placeholder={t('restaurantSupport.assignPlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy||!detailReady} onClick={() => runAction('/assign', { assignedToUserId: assignTo || null }, 'restaurantSupport.assigned')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.assign')}</button>
                  </div>
                  <div className="restaurant-support-action-row">
                    <select aria-label={t('restaurantSupport.offerPlaceholder')} value={offerResolution} onChange={(event) => setOfferResolution(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
                      <option value="">{t('restaurantSupport.offerPlaceholder')}</option>
                      {['refund', 'partial_refund', 'store_credit', 'apology_only', 'replacement'].map((value) => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                    <input aria-label={t('restaurantSupport.amountPlaceholder')+(knownCurrency?' ('+knownCurrency+')':'')} value={offerAmount} onChange={(event)=>setOfferAmount(event.target.value)} placeholder={t('restaurantSupport.amountPlaceholder')+(knownCurrency?' ('+knownCurrency+')':'')} inputMode="numeric" className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy||!offerResolution||!offerAmountValid||!detailReady} onClick={() => runAction('/offer-resolution', { resolution: offerResolution, amountCents: offerAmount ? Number(offerAmount) : null }, 'restaurantSupport.offered')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.offer')}</button>
                  </div>
                  {!offerAmountValid&&<p role="alert" className="text-sm text-fg-red">{t("restaurantSupport.amountMinorInvalid")}</p>}
                  <div className="restaurant-support-action-row">
                    <input aria-label={t('restaurantSupport.resolveNotePlaceholder')} value={resolveNote} onChange={(event) => setResolveNote(event.target.value)} placeholder={t('restaurantSupport.resolveNotePlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy||!detailReady} onClick={() => { if (window.confirm(t('restaurantSupport.confirmResolve'))) runAction('/resolve', { note: resolveNote }, 'restaurantSupport.resolved'); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.resolve')}</button>
                  </div>
                  <div className="restaurant-support-action-row">
                    <input aria-label={t('restaurantSupport.escalatePlaceholder')} value={escalateReason} onChange={(event) => setEscalateReason(event.target.value)} placeholder={t('restaurantSupport.escalatePlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy||!detailReady} onClick={() => { if (window.confirm(t('restaurantSupport.confirmEscalate'))) runAction('/escalate', { reason: escalateReason }, 'restaurantSupport.escalated'); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.escalate')}</button>
                  </div>
                </section>
                <section className="restaurant-support-panel">
                  <h3 className="font-semibold">{t('restaurantSupport.messagesTitle')}</h3>
                  {messages.length === 0 && <p className="mt-2 text-sm text-fg-slate-muted">{t('restaurantSupport.noMessages')}</p>}
                  <div className="mt-2 space-y-3">
                    {messages.map((message) => (
                      <div key={message.id} className="rounded-xl bg-surf-slate-900 p-3">
                        <p className="text-xs text-fg-slate-muted">{message.sender_type}{message.internal_note ? ` · ${t('restaurantSupport.internalNote')}` : ''}</p>
                        <p className="mt-1 text-sm text-fg-slate-strong">{message.message}</p>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>
        ) : (
          <section className="restaurant-support-panel mt-6">
            {(listRead.scope!==currentListScope||listRead.state==="loading")&&<p role="status" className="text-sm text-fg-slate-muted">{t('common.loading')}</p>}
            {listRead.scope===currentListScope&&listRead.state==="error"&&(
              <div>
                <p role="alert" className="text-sm text-fg-red">{t("restaurantSupport.loadFailed")}</p>
                <button type="button" onClick={() => loadList(offset)} className="mt-2 rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('common.retry')}</button>
              </div>
            )}
            {listReady&&cases.length===0 && <p className="text-sm text-fg-slate-muted">{t('restaurantSupport.empty')}</p>}
            {listReady&&cases.length>0 && (
              <div className="space-y-3">
                {cases.map((supportCase) => (
                  <Link key={supportCase.id} to={`/restaurants/merchant/support/cases/${supportCase.id}?restaurantId=${restaurantId}`} className="restaurant-support-record block">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold">{supportCase.public_case_number || `#${supportCase.id}`} · {supportCase.title || supportCase.issue_type}</span>
                      <span className="restaurant-support-status" data-case-status={supportCase.status}>{String(supportCase.status || "").replace(/_/g, " ")}</span>
                    </div>
                    <p className="mt-1 text-sm text-fg-slate-muted">{supportCase.customer_email || ''}</p>
                  </Link>
                ))}
              </div>
            )}
            {listReady&&total>0 && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className="text-sm text-fg-slate-muted">{t('restaurantSupport.showing', { from, to, total })}</span>
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))} className="rounded-lg bg-surf-slate-800 px-3 py-1.5 text-sm font-semibold disabled:opacity-85">{t('common.previous')}</button>
                <button type="button" disabled={offset + PAGE_LIMIT >= total} onClick={() => setOffset(offset + PAGE_LIMIT)} className="rounded-lg bg-surf-slate-800 px-3 py-1.5 text-sm font-semibold disabled:opacity-85">{t('common.next')}</button>
              </div>
            )}
          </section>
        ))}
        <PoweredByOxSteed />
      </div>
    </div>
  );
}

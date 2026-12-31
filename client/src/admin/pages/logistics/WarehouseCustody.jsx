import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Counts, Floor, Notices, Rules } from './WarehouseFloor';
import WarehouseOutbound from './WarehouseOutbound';
import JsBarcode from 'jsbarcode';
import axios from '../../../api/axios';
import { readAssignments, readReceivingSetup } from './warehouseReadiness';
import { useFulfillmentRead } from '../../../components/logistics/fulfillmentReads';
import { Notice, ReadState } from './FulfillmentAdminShared';
import { Catalog, Field, Inspection, Locations, pathOf, Receiving, skuLabel, useWarehouseText } from './WarehouseCustodyForms';
import '../../../styles/logistics/WarehouseCustody.css';

const api='/logistics/warehouse-custody';
const errors=['invalid','quantity','combination','conflict','duplicate','duplicate_line','tracking','expired','changed','policy','scope','pending'];
const floorErrors={manifest:'manifestError',scan:'scanError',review:'independent',asn:'asnMismatch',temperature:'tempError',frozen:'frozen',
  destination:'noBin',unavailable:'unavailable',permission:'permission'};
function Label({code}){
  const ref=useRef(null);
  useEffect(()=>{
    JsBarcode(ref.current,code,{format:'CODE128',displayValue:false,height:36,width:2,margin:8});
  },[code]);
  return <svg ref={ref} className="wms-barcode" role="img" aria-label={code}/>;
}
function LabelDetails({code}){
  const tx=useWarehouseText();
  const [expanded,setExpanded]=useState(false);
  return <details onToggle={e=>setExpanded(e.currentTarget.open)}><summary>{tx('label')}</summary>
    {expanded&&<Label code={code}/>}
  </details>;
}
function Balances({custodyId,busy}){
  const tx=useWarehouseText();
  const {t}=useTranslation();
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [cursorStack,setCursorStack]=useState([null]);
  const after=cursorStack.at(-1);
  // A scanner can finish typing a full code without sending 40 requests.
  useEffect(()=>{
    if(query.trim()===search)return;
    const timer=setTimeout(()=>{setSearch(query.trim());setCursorStack([null]);},220);
    return ()=>clearTimeout(timer);
  },[query,search]);
  const load=useCallback(async()=>{
    const data=(await axios.post(api+'/'+custodyId+'/balances/search',{search,after})).data?.data;
    if(data?.scope?.id!==custodyId || data?.after!==after || !Array.isArray(data.containers) || data.containers.length>50 ||
      typeof data.total!=='string' || !/^\d+$/.test(data.total) ||
      !(data.next_after===null || typeof data.next_after==='string') ||
      !data.containers.every(c=>typeof c?.code==='string'&&Array.isArray(c.lines)&&c.lines.length>0&&c.lines.length<=50&&c.bin))
      throw Error('Invalid balance page');
    if(data.next_after!==null && data.next_after!==data.containers.at(-1)?.code)throw Error('Invalid balance cursor');
    return data;
  },[custodyId,search,after]);
  const read=useFulfillmentRead(JSON.stringify([custodyId,search,after]),load);
  const visibleRead=query.trim()===search?read:{status:'loading'};
  const result=visibleRead.data;
  const previous=()=>setCursorStack(stack=>stack.length>1?stack.slice(0,-1):stack);
  const next=()=>result?.next_after!=null&&setCursorStack(stack=>stack.at(-1)===after?[...stack,result.next_after]:stack);
  return <div className="lx-admin-stack">
    <Field label="search" name="query" type="search" value={query} optional maxLength={100} disabled={busy}
      onChange={e=>setQuery(e.target.value)}/>
    <ReadState read={visibleRead}>
      <fieldset className="wms-panel lx-admin-stack" aria-label={tx('balances')} disabled={busy}>
        {!result?.containers.length&&<p>{search?tx('noMatches'):tx('empty')}</p>}
        {result&&(result.next_after!==null||cursorStack.length>1)&&<div role="status" className="wms-row">
          <span>{t('logisticsAdminFulfillment.showing',{shown:result.containers.length,total:result.total})}</span>
          <bdi>{cursorStack.length}</bdi>
        </div>}
        {result?.containers.map(c=><section key={c.id} className="wms-record">
          <div className="wms-row">
            <div><h3><bdi>{c.code}</bdi> · {tx(c.container)}</h3>
              <bdi dir="ltr">{pathOf(c.bin)}</bdi></div>
            <span className={'wms-badge wms-'+c.bucket}>{tx(c.bucket)}</span>
          </div>
          <LabelDetails code={c.code}/>
          {c.lines.map(b=><div className="wms-item" key={b.line_id}>
            <strong><bdi>{skuLabel(b)} · {b.barcode}</bdi></strong>
            <div className="lx-t-muted">{[['lot',b.lot],['serial',b.serial],['expiry',b.expires_on]].filter(([,v])=>v)
              .map(([k,v])=><span key={k}>{tx(k)} <bdi>{v}</bdi> </span>)}</div>
            {b.picked&&b.picked!=='0'&&<p>{tx('pickedUnits')} <bdi>{b.picked}</bdi> · {tx('inBin')} <bdi>{b.at_bin} {b.base_uom}</bdi></p>}
            <dl className="wms-counts">{['on_hand','reserved','available','quarantine'].map(k=>
              <div key={k}><dt>{tx(k)}</dt><dd><bdi>{k==='quarantine'?(c.bucket==='quarantine'?b.on_hand:'0'):b[k]} {b.base_uom}</bdi></dd></div>)}</dl>
          </div>)}
        </section>)}
        {result&&(result.next_after!==null||cursorStack.length>1)&&<div className="lx-admin-pager">
          <button type="button" className="lx-btn-secondary" onClick={previous} disabled={cursorStack.length===1} data-track-private>{t('logisticsAdminFulfillment.previousPage')}</button>
          <button type="button" className="lx-btn-secondary" onClick={next} disabled={result.next_after===null} data-track-private>{t('logisticsAdminFulfillment.nextPage')}</button>
        </div>}
      </fieldset>
    </ReadState>
  </div>;
}
function itemName(data,lineId){
  const line=data.balances.find(l=>l.line_id===lineId);
  const sku=data.skus.find(s=>s.id===line?.sku_id);
  return [sku?.base_uom,skuLabel(sku),line?.lot,line?.serial].filter(Boolean).join(' · ');
}
function Activity({data}){
  const tx=useWarehouseText();
  const {i18n}=useTranslation();
  const bins=new Map(data.bins.map(b=>[b.id,pathOf(b)]));
  const eventNames={pick:'out_picked',pack:'out_packed',stage:'out_staged',ship:'out_shipped'};
  return <div className="lx-admin-stack"><p>{tx('recent')}</p>
    {!data.movements.length&&<p>{tx('empty')}</p>}
    {data.movements.map(m=><details className="wms-record" key={m.id}>
      <summary><strong><bdi>{m.lpn}</bdi> · {tx(eventNames[m.kind]||m.kind)}</strong> · {new Date(m.created_at).toLocaleString(i18n.language)}</summary>
      {m.reason!==m.kind&&<p>{tx(m.reason)} <bdi>{m.receipt_ref}</bdi></p>}
      <p><bdi dir="ltr">{[bins.get(m.source_bin),bins.get(m.destination_bin)].filter(Boolean).join(' → ')}</bdi></p>
      {m.adjustment_delta!=null&&<p>{tx('adjust')} <bdi>{m.adjustment_delta} {itemName(data,m.adjustment_line)}</bdi></p>}
      {m.temperature_c!=null&&<p>{tx('temperatureC')} <bdi>{m.temperature_c} °C</bdi></p>}
      <p>{tx('event')} <bdi>{m.id}</bdi></p><p>{tx('actor')} <bdi>{m.actor_id}</bdi></p>
    </details>)}
  </div>;
}
const panels={balances:Balances,outbound:WarehouseOutbound,notices:Notices,receive:Receiving,putaway:Inspection,floor:Floor,counts:Counts,
  locations:Locations,items:Catalog,rules:Rules,activity:Activity};

const narrowTab=tab=>['balances','receive','putaway','floor','outbound'].includes(tab);
function Desk({custodyId,locked,setLocked}){
  const tx=useWarehouseText();
  const [tab,setTab]=useState('balances');
  const [balanceRevision,setBalanceRevision]=useState(0);
  const [operationsRevision,setOperationsRevision]=useState(0);
  const [floorRevision,setFloorRevision]=useState(0);
  const load=useCallback(async()=>{
    const data=(await axios.get(api+'/'+custodyId+'/configuration')).data?.data;
    if(data?.scope?.id!==custodyId || !['zones','bins','skus','variants','balances','movements','policies','asns','counts'].every(k=>Array.isArray(data[k]))) {
      throw Error('Invalid custody snapshot');
    }
    return data;
  },[custodyId]);
  const read=useFulfillmentRead(JSON.stringify([custodyId,operationsRevision]),load,!narrowTab(tab));
  const [notice,setNotice]=useState(null);
  const inFlight=useRef(false);
  const [uncertain,setUncertain]=useState(null);
  const [denied,setDenied]=useState(false);
  const live=useRef(true);
  useEffect(()=>{ live.current=true;return ()=>{live.current=false;}; },[]);
  async function submit(command){
    if(inFlight.current)return;
    inFlight.current=true;setLocked(true);setNotice(null);
    try {
      const result=await axios.post(api+'/'+custodyId+'/commands',command);
      if(!result.data?.data?.operationId)throw Error('Missing acknowledgment');
      if(!live.current)return;
      setUncertain(null);
      if(command.kind==='putaway'){setTab('balances');setBalanceRevision(v=>v+1);}
      else if(command.kind==='receive'){setTab('putaway');setFloorRevision(v=>v+1);}
      else if(narrowTab(tab))setFloorRevision(v=>v+1);
      else {await read.refresh();if(!live.current)return;}
      setNotice({kind:'success',key:result.data.data.replay?'replayed':'saved'});
    } catch(err){
      if(!live.current)return;
      const status=err.response?.status;
      const error=err.response?.data?.code?.replace(/^wms_/,'');
      if([401,403,404,428].includes(status)&&error!=='permission'){
        setDenied(true);
        return;
      }
      const ambiguous=!status||status>=500||status===408;
      setUncertain(ambiguous?command:null);
      const key=error==='quantity'?'invalidQuantity':Object.hasOwn(floorErrors,error)?floorErrors[error]:
        errors.includes(error)?error:'invalid';
      setNotice({kind:'error',key:ambiguous?'unknown':key});
    } finally {
      inFlight.current=false;
      if(live.current)setLocked(false);
    }
  }
  if(denied)return <Notice>{tx('scope')}</Notice>;
  const Panel=panels[tab];
  const busy=locked||!!uncertain;
  const switchTab=k=>{
    setNotice(null);
    if(narrowTab(tab)&&!narrowTab(k))setOperationsRevision(v=>v+1);
    setTab(k);
  };
  const refresh=()=>{setNotice(null);if(tab==='balances')setBalanceRevision(v=>v+1);else if(narrowTab(tab))setFloorRevision(v=>v+1);else read.refresh();};
  return <>
    <div className="wms-handheld-nav">
      <Field name="floorPanel" label="operation" choices={Object.keys(panels).map(id=>({id,label:tx(id)}))}
        value={tab} disabled={busy} onChange={e=>{if(e.target.value)switchTab(e.target.value);}}/>
      <button type="button" className="lx-btn-secondary" disabled={busy} onClick={refresh} data-track-private>{tx('refresh')}</button>
    </div>
    <div className="lx-admin-tabs">
      {Object.keys(panels).map(k=><button key={k} type="button" className="lx-btn-secondary"
        disabled={busy} aria-pressed={tab===k} onClick={()=>switchTab(k)} data-track-private>{tx(k)}</button>)}
      <button type="button" className="lx-btn-secondary" disabled={busy} onClick={refresh} data-track-private>{tx('refresh')}</button>
    </div>
    {notice&&<Notice kind={notice.kind}>{tx(notice.key)}</Notice>}
    {uncertain&&<button type="button" className="lx-btn-primary" disabled={locked} onClick={()=>submit(uncertain)} data-track-private>{tx('retry')}</button>}
    {tab==='balances'?<Balances key={balanceRevision} custodyId={custodyId} busy={busy}/>:narrowTab(tab)?
      <fieldset className="wms-panel" aria-label={tx(tab)} disabled={busy} aria-busy={locked}>
        <Panel key={tab==='outbound'?tab:tab+floorRevision} custodyId={custodyId} revision={floorRevision} send={body=>submit({...body,requestId:crypto.randomUUID()})}/>
      </fieldset>:<ReadState read={read}>
      <fieldset className="wms-panel" aria-label={tx(tab)} disabled={busy} aria-busy={locked}>
        {['notices','receive','locations','items'].includes(tab)&&<p className="lx-t-muted">{tx('privacyCodes')}</p>}
        <Panel data={read.data} send={body=>submit({...body,requestId:crypto.randomUUID()})}/>
      </fieldset>
    </ReadState>}
  </>;
}

function PendingSetup({retry}){
  const tx=useWarehouseText();
  return <div className="lx-admin-stack wms-pending" role="status">
    <p>{tx('runtimePending')}</p>
    <button className="lx-btn-secondary" type="button" onClick={retry} data-track-private>{tx('refresh')}</button>
  </div>;
}
function AssignmentDesk({selected,viewerId,locked,setLocked}){
  const tx=useWarehouseText();
  const load=useCallback(()=>readReceivingSetup(axios,selected,viewerId),[selected,viewerId]);
  const setup=useFulfillmentRead(JSON.stringify([viewerId,selected.id]),load);
  const result=setup.data;
  return <ReadState read={setup}>
    {result?.status==='pending'?<PendingSetup retry={setup.refresh}/>:result?.status==='available'&&<>
      <section className="lx-card lx-admin-stack wms-readiness" aria-label={tx('setupStatus')}>
        <h3>{tx('setupStatus')}</h3>
        <p>{tx('setupReadOnly')}</p>
        <dl className="wms-counts">
          <div><dt>{tx('setupPolicyVersion')}</dt><dd>{result.data.policyVersion===null?tx('setupNotConfigured'):<bdi>{result.data.policyVersion}</bdi>}</dd></div>
          <div><dt>{tx('setupReceivingBins')}</dt><dd><bdi>{result.data.receivingBins}</bdi></dd></div>
          <div><dt>{tx('setupOpenNotices')}</dt><dd><bdi>{result.data.openNotices}</bdi></dd></div>
        </dl>
        {(result.data.policyVersion===null||result.data.receivingBins===0)&&<p role="status">{tx('setupIncomplete')}</p>}
      </section>
      <Desk key={selected.id} custodyId={selected.id} locked={locked} setLocked={setLocked}/>
    </>}
  </ReadState>;
}
function SelectDesk({scope,viewerId}){
  const tx=useWarehouseText();
  const [custody,setCustody]=useState('');
  const [locked,setLocked]=useState(false);
  const load=useCallback(()=>readAssignments(axios,viewerId),[viewerId]);
  const assignments=useFulfillmentRead(scope,load);
  const result=assignments.data;
  const rows=result?.status==='available'?result.data:[];
  const choices=rows.map(s=>({id:s.id,label:[s.warehouse_code,s.operator_name,
    s.owner_kind==='merchant'?s.business_name+' · '+s.business_id:tx('house')].join(' / ')}));
  const selected=rows.find(r=>r.id===custody);
  return <ReadState read={assignments}>
    {result?.status==='pending'?<PendingSetup retry={assignments.refresh}/>:
      result?.status==='available'&&(!choices.length?<div className="lx-admin-stack">
        <p>{tx('unassigned')}</p>
        <button className="lx-btn-secondary" type="button" onClick={assignments.refresh} data-track-private>{tx('refresh')}</button>
      </div>:<>
        <Field name="assignment" choices={choices} disabled={locked} value={selected?custody:''} onChange={e=>setCustody(e.target.value)}/>
        {selected&&<>
          <strong className="wms-scope"><bdi>{choices.find(c=>c.id===selected.id)?.label}</bdi></strong>
          <AssignmentDesk key={selected.id} selected={selected} viewerId={viewerId} locked={locked} setLocked={setLocked}/>
        </>}
      </>)}
  </ReadState>;
}
export default function WarehouseCustody({scope,viewerId}){
  const tx=useWarehouseText();
  const [open,setOpen]=useState(false);
  return <section className="lx-card lx-admin-section wms" data-track-private>
    <div className="lx-admin-section-head"><div><h2>{tx('title')}</h2><p className="lx-t-muted">{tx('subtitle')}</p></div>
      {!open&&<button className="lx-btn-primary" type="button" onClick={()=>setOpen(true)} data-track-private>{tx('open')}</button>}
    </div>
    {open&&<SelectDesk scope={scope} viewerId={viewerId}/>}
  </section>;
}

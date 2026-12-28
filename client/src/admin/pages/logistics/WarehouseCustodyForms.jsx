import { useCallback, useEffect, useState } from 'react';
import axios from '../../../api/axios';
import { useFulfillmentRead } from '../../../components/logistics/fulfillmentReads';
import { ReadState } from './FulfillmentAdminShared';
import { useTranslation } from 'react-i18next';

export function useWarehouseText(){
  const {t}=useTranslation();
  return key=>t('logistics.custody.'+key);
}
export const skuLabel=s=>s?.display_label||s?.sku||'';
export const pathOf=b=>[b.zone_code,b.aisle,b.rack,b.level_code,b.code].join(' / ');
const option = (id,label)=>({id,label});
const options = (values,tx)=>values.map(v=>option(v,tx(v)));
const binChoices = (data,bucket)=>data.bins.filter(b=>b.bucket===bucket).map(b=>option(b.id,pathOf(b)));

export function Field({name,label=name,choices,optional=false,...props}){
  const tx=useWarehouseText();
  return <label className="wms-field"><span>{tx(label)}</span>
    {choices ? <select name={name} required={!optional} {...props}>
      <option value="">{tx('choose')}</option>
      {choices.map(c=><option key={c.id} value={c.id} dir="auto">{c.label}</option>)}
    </select> : <input name={name} dir="ltr" required={!optional} maxLength={40} autoComplete="off" {...props}/>}
  </label>;
}
export const temperatureFields=v=>v.temperatureC?{temperatureC:v.temperatureC}:{};
export const bandFields=v=>v.minC||v.maxC?{minC:v.minC,maxC:v.maxC}:{};
export function Temperature({route}){
  return route?.min_c!=null?<div className="wms-row">
    <Field name="temperatureC" inputMode="decimal"/><bdi dir="ltr">{route.min_c} – {route.max_c} °C</bdi>
  </div>:null;
}
export function Check({name,...props}){
  const tx=useWarehouseText();
  return <label className="wms-check"><input type="checkbox" name={name} {...props} data-track-private/>{tx(name)}</label>;
}
export function Action({label,children,send,build,disabled=false}){
  const tx=useWarehouseText();
  return <form className="wms-form" onKeyDown={event=>{
    // A scanner's trailing Enter must never confirm stock movements.
    if(event.key==='Enter'&&event.target.tagName==='INPUT')event.preventDefault();
  }} onSubmit={event=>{
    event.preventDefault();
    if(disabled)return;
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    send(build(fields));
  }} data-track-private>
    {children}<button type="submit" className="lx-btn-primary" disabled={disabled} data-track-private>{tx(label)}</button>
  </form>;
}

export function Locations({data,send}){
  const tx=useWarehouseText();
  return <div className="lx-admin-stack">
    <Action label="createZone" send={send} build={v=>({kind:'zone',code:v.zone})}>
      <Field name="zone"/>
    </Action>
    {data.zones.length>0&&<Action label="createBin" send={send} build={v=>({
      kind:'bin',zoneId:v.zoneId,aisle:v.aisle,rack:v.rack,level:v.level,code:v.bin,bucket:v.bucket,
      coldChain:!!v.coldChain,fastPick:!!v.fastPick,...bandFields(v),
    })}>
      <div className="wms-grid">
        <Field name="zoneId" label="zone" choices={data.zones.map(z=>option(z.id,z.code))}/>
        {['aisle','rack','level','bin'].map(n=><Field key={n} name={n}/>)}
        <Field name="bucket" choices={options(['receiving','stock','quarantine','staging'],tx)}/>
        <Check name="coldChain"/><Check name="fastPick"/>
        <Field name="minC" inputMode="decimal" optional/><Field name="maxC" inputMode="decimal" optional/>
      </div>
    </Action>}
    {data.bins.map(b=><div className="wms-row" key={b.id}>
      <bdi dir="ltr">{pathOf(b).split(' / ').join('|')}</bdi><span>{[tx(b.bucket),b.cold_chain&&tx('coldChain'),b.min_c!=null&&[b.min_c,b.max_c].join(' – ')+' °C',b.fast_pick&&tx('fastPick')].filter(Boolean).join(' · ')}</span>
    </div>)}
  </div>;
}

export function Catalog({data,send}){
  const tx=useWarehouseText();
  const merchant=data.scope.owner_kind==='merchant';
  const variants=data.variants.filter(v=>!data.skus.some(s=>s.variant_id===v.id));
  return <div className="lx-admin-stack">
    {merchant&&!variants.length?<p>{tx('noVariants')}</p>:
    <Action send={send} label="createSku" build={v=>({
      kind:'sku',sku:v.sku||null,variantId:v.variantId||null,barcode:v.barcode,baseUom:v.baseUom,
      lengthMm:v.lengthMm,widthMm:v.widthMm,heightMm:v.heightMm,weightG:v.weightG,
      trackLot:!!v.trackLot,trackSerial:!!v.trackSerial,trackExpiry:!!v.trackExpiry,
      conversions:v.pack ? [{code:v.pack,numerator:v.numerator,denominator:v.denominator}] : [],
    })}>
      <div className="wms-grid">
        {merchant?<Field name="variantId" label="sku" choices={variants.map(v=>option(v.id,[v.name,v.variant_name].join(' · ')))}/>
          :<Field name="sku" maxLength={100}/>}
        <Field name="barcode" maxLength={80}/><Field name="baseUom" defaultValue="EA"/>
        {['lengthMm','widthMm','heightMm','weightG'].map(n=><Field name={n} key={n} inputMode="numeric"/>)}
      </div>
      <div className="wms-grid"><Check name="trackLot"/><Check name="trackSerial"/><Check name="trackExpiry"/></div>
      <p className="lx-t-muted">{tx('packHint')}</p>
      <div className="wms-grid"><Field name="pack" optional/><Field name="numerator" inputMode="numeric" defaultValue="1"/>
        <Field name="denominator" inputMode="numeric" defaultValue="1"/></div>
    </Action>}
    {data.skus.map(s=><section className="wms-record" key={s.id}>
      <h3><bdi>{skuLabel(s)}</bdi> · <bdi>{s.barcode}</bdi></h3>
      <bdi dir="ltr">{s.length_mm} × {s.width_mm} × {s.height_mm} mm · {s.weight_g} g</bdi>
      <p>{s.uoms.map(u=><bdi key={u.code} dir="ltr">{u.code} = {u.numerator}/{u.denominator} {s.base_uom} </bdi>)}</p>
      <p>{[s.track_lot&&tx('lot'),s.track_serial&&tx('serial'),s.track_expiry&&tx('expiry')].filter(Boolean).join(' · ')}</p>
    </section>)}
  </div>;
}

// The receiving directory is shared by all form lines. Each individual
// barcode lookup is independent of the current catalog page.
function useReceiptItemDirectory(custodyId){
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [cursorStack,setCursorStack]=useState([null]);
  const after=cursorStack.at(-1);
  useEffect(()=>{
    if(query.trim()===search)return;
    const timer=setTimeout(()=>{setSearch(query.trim());setCursorStack([null]);},220);
    return ()=>clearTimeout(timer);
  },[query,search]);
  const load=useCallback(async()=>{
    const data=(await axios.post(custodyApi+'/'+custodyId+'/items/directory',{search,after})).data?.data;
    if(data?.scope?.id!==custodyId || data.after!==after || !Array.isArray(data.items) || data.items.length>50 ||
      !data.items.every(s=>['id','sku','barcode','display_label'].every(k=>typeof s?.[k]==='string')) ||
      !(data.next_after===null||data.next_after===data.items.at(-1)?.sku))throw Error('Invalid item directory');
    return data;
  },[custodyId,search,after]);
  const read=useFulfillmentRead(JSON.stringify([custodyId,search,after]),load);
  const visible=query.trim()===search?read:{status:'loading'};
  return {query,setQuery,read:visible,page:cursorStack.length,
    previous:()=>setCursorStack(stack=>stack.length>1?stack.slice(0,-1):stack),
    next:()=>visible.data?.next_after!=null&&setCursorStack(stack=>stack.at(-1)===after?[...stack,visible.data.next_after]:stack)};
}

function ReceiptLine({index,items,custodyId,remove}){
  const tx=useWarehouseText();
  const [typed,setTyped]=useState('');
  const [requested,setRequested]=useState('');
  const [revision,setRevision]=useState(0);
  const rawCode=typed.trim();
  const valid=/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(rawCode);
  const load=useCallback(async()=>{
    const data=(await axios.post(custodyApi+'/'+custodyId+'/items/scan',{barcode:requested})).data?.data;
    const item=data?.item;
    if(data?.scope?.id!==custodyId || item?.barcode!==requested ||
      !['id','sku','base_uom','display_label'].every(k=>typeof item[k]==='string') ||
      !['track_lot','track_serial','track_expiry'].every(k=>typeof item[k]==='boolean') ||
      !Array.isArray(item.uoms)||!item.uoms.some(u=>u.code===item.base_uom))throw Error('Invalid receipt item');
    return item;
  },[custodyId,requested]);
  const read=useFulfillmentRead(JSON.stringify([custodyId,requested,revision]),load,!!requested);
  const sku=read.data;
  const choices=items.filter(s=>s.id!==sku?.id);
  if(sku)choices.push(sku);
  const select=barcode=>{
    const code=barcode.trim().toUpperCase();
    setTyped(code);setRequested(code);setRevision(n=>n+1);
  };
  const field=key=>key+'-'+index;
  return <fieldset className="wms-line"><legend>{tx('line')} {index+1}</legend>
    <div className="wms-scan">
      <Field name={field('scan')} label="scanItem" optional maxLength={120} autoCapitalize="characters" value={typed}
        onChange={e=>{setTyped(e.target.value);setRequested('');}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(valid)select(rawCode);}}}/>
      <button type="button" className="lx-btn-secondary" disabled={!valid} onClick={()=>select(rawCode)} data-track-private>{tx('search')}</button>
    </div>
    {typed&&!valid&&<p role="status">{tx('invalid')}</p>}
    <Field name={field('skuId')} label="sku" choices={choices.map(s=>option(s.id,skuLabel(s)+' · '+s.barcode))}
      value={sku?.id||''} onChange={e=>select(choices.find(s=>s.id===e.target.value)?.barcode||'')}/>
    {requested&&(read.status==='not_found'?<p role="status">{tx('noMatches')}</p>:<ReadState read={read}><></></ReadState>)}
    {sku&&<div key={sku.id+revision} className="wms-grid">
      <Field name={field('quantity')} label="quantity" inputMode="decimal" defaultValue="1"/>
      <Field name={field('uom')} label="uom" defaultValue={sku.base_uom} choices={sku.uoms.map(u=>option(u.code,u.code))}/>
      {sku.track_lot&&<Field name={field('lot')} label="lot"/>}
      {sku.track_serial&&<Field name={field('serial')} label="serial"/>}
      {sku.track_expiry&&<Field name={field('expiry')} label="expiry" type="date"/>}
    </div>}
    {remove&&<button type="button" className="lx-btn-secondary" onClick={remove} data-track-private>{tx('remove')}</button>}
  </fieldset>;
}

function ReceiptForm({custodyId,data,send}){
  const tx=useWarehouseText();
  const {t}=useTranslation();
  const [lines,setLines]=useState([0]);
  const directory=useReceiptItemDirectory(custodyId);
  const items=directory.read.data?.items||[];
  const dock=binChoices(data,'receiving');
  if(!data.scope.policy_version)return <p role="alert">{tx('policy')}</p>;
  if(!dock.length)return <p>{tx('setup')}</p>;
  return <Action label="post" send={send} build={v=>({
    kind:'receive',reference:v.reference,lpn:v.lpn,container:v.container,toBin:v.toBin,
    policyVersion:String(data.scope.policy_version),...(v.asnId?{asnId:v.asnId}:{}),...temperatureFields(v),
    lines:lines.map(i=>Object.fromEntries(['skuId','quantity','uom','lot','serial','expiry'].map(k=>[k,v[k+'-'+i]||null]))),
  })}>
    <p>{tx('intakeHint')}</p>
    <div className="wms-grid">
      <Field name="asnId" label="optionalAsn" optional choices={data.asns.map(a=>option(a.id,a.code))}/>
      <Field name="reference"/><Field name="lpn" onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
      <Temperature route={data.policies[0]}/>
      <Field name="container" choices={options(['pallet','tote','carton'],tx)}/>
      <Field name="toBin" label="receiving" choices={dock}/>
    </div>
    <Field name="receiptItemQuery" label="search" type="search" optional maxLength={100}
      value={directory.query} onChange={e=>directory.setQuery(e.target.value)}/>
    <ReadState read={directory.read}>
      {!items.length&&<p>{tx('noMatches')}</p>}
      {(directory.page>1||directory.read.data?.next_after!=null)&&<div className="lx-admin-pager">
        <button type="button" className="lx-btn-secondary" disabled={directory.page===1} onClick={directory.previous} data-track-private>{t('logisticsAdminFulfillment.previousPage')}</button>
        <bdi>{directory.page}</bdi>
        <button type="button" className="lx-btn-secondary" disabled={directory.read.data?.next_after==null} onClick={directory.next} data-track-private>{t('logisticsAdminFulfillment.nextPage')}</button>
      </div>}
    </ReadState>
    {lines.map(i=><ReceiptLine key={i} index={i} items={items} custodyId={custodyId}
      remove={lines.length>1?()=>setLines(lines.filter(n=>n!==i)):null}/>)}
    {lines.length<50&&<button type="button" className="lx-btn-secondary"
      onClick={()=>setLines([...lines,Math.max(...lines)+1])} data-track-private>{tx('add')}</button>}
  </Action>;
}
export function Receiving({custodyId,send}){
  const tx=useWarehouseText();
  const load=useCallback(async()=>{
    const data=(await axios.get(custodyApi+'/'+custodyId+'/receiving/setup')).data?.data;
    if(data?.scope?.id!==custodyId||!Array.isArray(data.bins)||!Array.isArray(data.asns)||!Array.isArray(data.policies)||
      !data.bins.every(b=>b.bucket==='receiving')||data.policies.length>1||
      (data.scope.policy_version!=null&&data.policies[0]?.version!==data.scope.policy_version))throw Error('Invalid receiving setup');
    return data;
  },[custodyId]);
  const read=useFulfillmentRead(custodyId,load);
  return <ReadState read={read}>
    <p className="lx-t-muted">{tx('privacyCodes')}</p>
    <ReceiptForm custodyId={custodyId} data={read.data} send={send}/>
  </ReadState>;
}

// Bounded operational code directory and exact, current server-side scan.
// A scanner can resolve a code that is not on the visible directory page.
const custodyApi='/logistics/warehouse-custody';
function validRoute(route,custodyId,c) {
  if(route?.custody_id!==custodyId || route?.lpn_id!==c.id || route?.position_event!==c.position_event ||
    !['stock','quarantine','receiving','transfers','bins'].every(k=>Array.isArray(route[k])) ||
    typeof route.asn_pending!=='boolean')return false;
  if(!route.bins.every(b=>['id','zone_code','aisle','rack','level_code','code'].every(k=>typeof b?.[k]==='string')))return false;
  const bins=new Set(route.bins.map(b=>b.id));
  return bins.size===route.bins.length && [...route.stock,...route.quarantine,...route.receiving,...route.transfers].every(id=>bins.has(id));
}
export function useContainerPicker(custodyId,bucket=null){
  const [typed,setTyped]=useState('');
  const [requested,setRequested]=useState('');
  const [revision,setRevision]=useState(0);
  const [cursorStack,setCursorStack]=useState([null]);
  const after=cursorStack.at(-1);
  const loadDirectory=useCallback(async()=>{
    const data=(await axios.post(custodyApi+'/'+custodyId+'/containers/directory',{after,bucket})).data?.data;
    if(data?.scope?.id!==custodyId || data.after!==after || data.bucket!==bucket ||
      !Array.isArray(data.containers) || data.containers.length>50 ||
      !data.containers.every(c=>typeof c?.id==='string'&&typeof c.code==='string'&&(!bucket||c.bucket===bucket)) ||
      !(data.next_after===null || data.next_after===data.containers.at(-1)?.code))throw Error('Invalid container directory');
    return data;
  },[custodyId,after,bucket]);
  const directory=useFulfillmentRead(JSON.stringify([custodyId,bucket,after]),loadDirectory);
  const loadScan=useCallback(async()=>{
    const data=(await axios.post(custodyApi+'/'+custodyId+'/containers/scan',{code:requested,bucket})).data?.data;
    const c=data?.container;
    if(data?.scope?.id!==custodyId || c?.code!==requested || typeof c.id!=='string' ||
      typeof c.position_event!=='string' || typeof c.frozen!=='boolean' ||
      (bucket&&c.bucket!==bucket) || !c.bin || !Array.isArray(c.lines) || !c.lines.length || c.lines.length>50 ||
      !validRoute(data.route,custodyId,c))throw Error('Invalid scanned container');
    return data;
  },[custodyId,requested,bucket]);
  const scan=useFulfillmentRead(JSON.stringify([custodyId,requested,bucket,revision]),loadScan,!!requested);
  const select=code=>{const normalized=code.trim().toUpperCase();setTyped(normalized);setRequested(normalized);setRevision(n=>n+1);};
  const type=value=>{setTyped(value);setRequested('');};
  const previous=()=>setCursorStack(stack=>stack.length>1?stack.slice(0,-1):stack);
  const next=()=>directory.data?.next_after!=null&&setCursorStack(stack=>stack.at(-1)===after?[...stack,directory.data.next_after]:stack);
  return {typed,requested,select,type,directory,scan,previous,next,page:cursorStack.length,bucket};
}

export function ContainerPicker({picker,scanName,selectName,reset}){
  const tx=useWarehouseText();
  const {t}=useTranslation();
  const {directory,scan,requested,typed}=picker;
  const rawCode=typed.trim();
  const valid=/^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$/.test(rawCode);
  const code=rawCode.toUpperCase();
  const options=directory.data?.containers.map(c=>option(c.code,c.code))||[];
  const active=scan.data?.container;
  if(active&&!options.some(o=>o.id===active.code))options.push(option(active.code,active.code));
  const select=value=>{reset();picker.select(value);};
  return <div className="lx-admin-stack">
    <div className="wms-scan">
      <Field name={scanName} label="scanLpn" optional value={typed} maxLength={80} autoCapitalize="characters"
        onChange={e=>{reset();picker.type(e.target.value);}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(valid)select(code);}}}/>
      <button type="button" className="lx-btn-secondary" disabled={!valid} onClick={()=>select(code)} data-track-private>{tx('search')}</button>
    </div>
    {typed&&!valid&&<p role="status">{tx('invalid')}</p>}
    <ReadState read={directory}>
      {options.length?<Field name={selectName} label="lpn" choices={options}
        value={options.some(o=>o.id===requested)?requested:''} onChange={e=>select(e.target.value)}/>:<p>{tx(picker.bucket==='receiving'?'nonePending':'empty')}</p>}
      {(picker.page>1||directory.data?.next_after!=null)&&<div className="lx-admin-pager">
        <button type="button" className="lx-btn-secondary" disabled={picker.page===1} onClick={picker.previous} data-track-private>{t('logisticsAdminFulfillment.previousPage')}</button>
        <bdi>{picker.page}</bdi>
        <button type="button" className="lx-btn-secondary" disabled={directory.data?.next_after==null} onClick={picker.next} data-track-private>{t('logisticsAdminFulfillment.nextPage')}</button>
      </div>}
    </ReadState>
    {requested&&(scan.status==='not_found'?<p role="status">{tx('noMatches')}</p>:<ReadState read={scan}><></></ReadState>)}
  </div>;
}
export function destinationChoices(route,key){
  if(!route||!key)return [];
  const bins=new Map(route.bins.map(b=>[b.id,b]));
  return (route[key]||[]).map(id=>option(id,pathOf(bins.get(id))));
}

export function Inspection({custodyId,send}){
  const tx=useWarehouseText();
  const [reason,setReason]=useState('');
  const picker=useContainerPicker(custodyId,'receiving');
  const data=picker.scan.data;
  const c=data?.container, route=data?.route;
  const bucket=reason==='passed'?'stock':'quarantine';
  const destinations=destinationChoices(route,bucket);
  const pending=route?.asn_pending;
  return <div className="lx-admin-stack">
    <ContainerPicker picker={picker} scanName="scanLpn" selectName="lpnId" reset={()=>setReason('')}/>
    <Action label="move" send={send} disabled={!c||c.frozen||picker.scan.status!=='ready'||!reason||!destinations.length} build={v=>({
      kind:'putaway',lpnId:c.id,positionEvent:c.position_event,fromBin:c.bin.id,toBin:v.toBin,reason,...temperatureFields(v),
    })}>
      <p>{tx('whole')}</p>
      {c&&<div className="lx-admin-stack">
        <strong><bdi>{c.code}</bdi></strong>
        <bdi dir="ltr">{pathOf(c.bin)}</bdi>
        {c.lines.map(line=><div className="wms-row" key={line.line_id}><bdi>{skuLabel(line)} · {line.on_hand} {line.base_uom}</bdi>
          <bdi>{[line.lot,line.serial,line.expires_on].filter(Boolean).join(' · ')}</bdi></div>)}
        {c.frozen?<p role="status">{tx('frozen')}</p>:<>
          <Field name="reason" choices={options(['passed','damaged','expired','review'],tx)}
            value={reason} onChange={e=>setReason(e.target.value)}/>
          {route.directed&&reason==='passed'&&<p>{tx('directed')}</p>}
          <Temperature key={c.position_event} route={route}/>
          {reason&&<Field key={c.position_event+reason} name="toBin" label={reason==='passed'?'stock':'quarantine'} choices={destinations}/>}
          {reason&&!destinations.length&&<p role="alert">{pending&&reason==='passed'?tx('asnPending'):tx('noBin')}</p>}
        </>}
      </div>}
    </Action>
  </div>;
}

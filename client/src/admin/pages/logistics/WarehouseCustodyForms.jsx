import { useCallback, useId, useState } from 'react';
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
export function Scan({name,label,records,onSelect,selected}){
  const list=useId();
  const [value,setValue]=useState('');
  const tx=useWarehouseText();
  const find=v=>records.find(r=>r.code===v.toUpperCase().trim());
  return <div className="wms-scan">
    <Field name={name} label={label} list={list} optional maxLength={80}
      value={selected && find(value)?.id!==selected ? '' : value} autoCapitalize="characters"
      onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}
      onChange={e=>{setValue(e.target.value);onSelect(find(e.target.value)?.id||'');}}/>
    <datalist id={list}>{records.map(r=><option key={r.id} value={r.code}/>)}</datalist>
    {!selected&&value&&!find(value)&&<span role="status">{tx('noMatches')}</span>}
  </div>;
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
  return <label className="wms-check"><input type="checkbox" name={name} {...props}/>{tx(name)}</label>;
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
  }}>
    {children}<button type="submit" className="lx-btn-primary" disabled={disabled}>{tx(label)}</button>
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
        <Field name="bucket" choices={options(['receiving','stock','quarantine'],tx)}/>
        <Check name="coldChain"/><Check name="fastPick"/>
        <Field name="minC" inputMode="decimal" optional/><Field name="maxC" inputMode="decimal" optional/>
      </div>
    </Action>}
    {data.bins.map(b=><div className="wms-row" key={b.id}>
      <bdi dir="ltr">{pathOf(b)}</bdi><span>{[tx(b.bucket),b.cold_chain&&tx('coldChain'),b.min_c!=null&&[b.min_c,b.max_c].join(' – ')+' °C',b.fast_pick&&tx('fastPick')].filter(Boolean).join(' · ')}</span>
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

function ReceiptLine({index,skus,remove}){
  const tx=useWarehouseText();
  const [selected,setSelected]=useState('');
  const sku=skus.find(s=>s.id===selected);
  const field=key=>key+'-'+index;
  return <fieldset className="wms-line"><legend>{tx('line')} {index+1}</legend>
    <Scan name={field('scan')} label="scanItem" selected={selected} records={skus.map(s=>({code:s.barcode,id:s.id}))} onSelect={setSelected}/>
    <Field name={field('skuId')} label="sku" choices={skus.map(s=>option(s.id,skuLabel(s)+' · '+s.barcode))}
      value={selected} onChange={e=>setSelected(e.target.value)}/>
    {sku&&<div key={sku.id} className="wms-grid">
      <Field name={field('quantity')} label="quantity" inputMode="decimal" defaultValue="1"/>
      <Field name={field('uom')} label="uom" defaultValue={sku.base_uom} choices={sku.uoms.map(u=>option(u.code,u.code))}/>
      {sku.track_lot&&<Field name={field('lot')} label="lot"/>}
      {sku.track_serial&&<Field name={field('serial')} label="serial"/>}
      {sku.track_expiry&&<Field name={field('expiry')} label="expiry" type="date"/>}
    </div>}
    {remove&&<button type="button" className="lx-btn-secondary" onClick={remove}>{tx('remove')}</button>}
  </fieldset>;
}

export function Receiving({data,send}){
  const tx=useWarehouseText();
  const [lines,setLines]=useState([0]);
  const dock=binChoices(data,'receiving');
  if(!data.scope.policy_version)return <p role="alert">{tx('policy')}</p>;
  if(!dock.length||!data.skus.length)return <p>{tx('setup')}</p>;
  return <Action label="post" send={send} build={v=>({
    kind:'receive',reference:v.reference,lpn:v.lpn,container:v.container,toBin:v.toBin,
    policyVersion:String(data.scope.policy_version),...(v.asnId?{asnId:v.asnId}:{}),...temperatureFields(v),
    lines:lines.map(i=>Object.fromEntries(['skuId','quantity','uom','lot','serial','expiry'].map(k=>[k,v[k+'-'+i]||null]))),
  })}>
    <p>{tx('intakeHint')}</p>
    <div className="wms-grid">
      <Field name="asnId" label="optionalAsn" optional choices={data.asns.filter(a=>!a.outcome).map(a=>option(a.id,a.code))}/>
      <Field name="reference"/><Field name="lpn" onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
      <Temperature route={data.policies[0]}/>
      <Field name="container" choices={options(['pallet','tote','carton'],tx)}/>
      <Field name="toBin" label="receiving" choices={dock}/>
    </div>
    {lines.map(i=><ReceiptLine key={i} index={i} skus={data.skus}
      remove={lines.length>1?()=>setLines(lines.filter(n=>n!==i)):null}/>)}
    {lines.length<50&&<button type="button" className="lx-btn-secondary"
      onClick={()=>setLines([...lines,Math.max(...lines)+1])}>{tx('add')}</button>}
  </Action>;
}

// Exact selection scopes every async response to the custody and current
// position event. Late responses never supply another container's destinations.
export function useContainerDestinations(custodyId,line){
  const lpnId=line?.lpn_id, event=line?.position_event;
  const load=useCallback(async()=>{
    const path='/logistics/warehouse-custody/'+custodyId+'/containers/'+lpnId+'/destinations/'+event;
    const route=(await axios.get(path)).data?.data;
    if(route?.custody_id!==custodyId || route?.lpn_id!==lpnId || route?.position_event!==event ||
      !['stock','quarantine','receiving','transfers','bins'].every(k=>Array.isArray(route[k])) ||
      typeof route.asn_pending!=='boolean')throw Error('Invalid destination scope');
    if(!route.bins.every(b=>['id','zone_code','aisle','rack','level_code','code'].every(k=>typeof b?.[k]==='string')))
      throw Error('Invalid destination path');
    const bins=new Set(route.bins.map(b=>b.id));
    if(bins.size!==route.bins.length || ![...route.stock,...route.quarantine,...route.receiving,...route.transfers].every(id=>bins.has(id)))
      throw Error('Missing destination path');
    return route;
  },[custodyId,lpnId,event]);
  return useFulfillmentRead(JSON.stringify([custodyId,lpnId,event]),load,!!event);
}

export function destinationChoices(route,key){
  if(!route||!key)return [];
  const bins=new Map(route.bins.map(b=>[b.id,b]));
  return (route[key]||[]).map(id=>option(id,pathOf(bins.get(id))));
}

export function Inspection({data,send}){
  const tx=useWarehouseText();
  const [lpn,setLpn]=useState('');
  const [reason,setReason]=useState('');
  const staged=data.balances.filter(b=>b.bucket==='receiving');
  const choices=[...new Map(staged.map(b=>[b.lpn_id,option(b.lpn_id,b.lpn)])).values()];
  const contents=staged.filter(b=>b.lpn_id===lpn);
  const first=contents[0];
  const routeRead=useContainerDestinations(data.scope.id,first);
  const route=routeRead.data;
  const bucket=reason==='passed'?'stock':'quarantine';
  const destinations=destinationChoices(route,bucket);
  const pending=route?.asn_pending;
  if(!choices.length)return <p>{tx('nonePending')}</p>;
  return <Action label="move" send={send} disabled={!first||routeRead.status!=='ready'||!reason||!destinations.length} build={v=>({
    kind:'putaway',lpnId:lpn,positionEvent:first.position_event,fromBin:first.bin_id,toBin:v.toBin,reason,...temperatureFields(v),
  })}>
    <p>{tx('whole')}</p>
    <Scan name="scanLpn" label="scanLpn" selected={lpn} records={choices.map(c=>({id:c.id,code:c.label}))}
      onSelect={v=>{setLpn(v);setReason('');}}/>
    <Field name="lpnId" label="lpn" choices={choices} value={lpn} onChange={e=>{setLpn(e.target.value);setReason('');}}/>
    {first&&<div className="lx-admin-stack">
      <bdi dir="ltr">{pathOf(data.bins.find(b=>b.id===first.bin_id))}</bdi>
      {contents.map(line=>{
        const item=data.skus.find(s=>s.id===line.sku_id);
        return <div className="wms-row" key={line.line_id}><bdi>{skuLabel(item)} · {line.on_hand} {item.base_uom}</bdi>
          <bdi>{[line.lot,line.serial,line.expires_on].filter(Boolean).join(' · ')}</bdi></div>;
      })}
      <ReadState read={routeRead}>
      <Field name="reason" choices={options(['passed','damaged','expired','review'],tx)}
        value={reason} onChange={e=>setReason(e.target.value)}/>
      {route?.directed&&reason==='passed'&&<p>{tx('directed')}</p>}
      <Temperature key={lpn} route={route}/>
      {reason&&<Field key={lpn+reason} name="toBin" label={reason==='passed'?'stock':'quarantine'} choices={destinations}/>}
      {reason&&!destinations.length&&<p role="alert">{pending&&reason==='passed'?tx('asnPending'):tx('noBin')}</p>}
      </ReadState>
    </div>}
  </Action>;
}

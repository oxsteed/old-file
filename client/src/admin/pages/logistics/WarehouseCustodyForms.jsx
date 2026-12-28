import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export function useWarehouseText(){
  const {t}=useTranslation();
  return key=>t('logistics.custody.'+key);
}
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
function Check({name}){
  const tx=useWarehouseText();
  return <label className="wms-check"><input type="checkbox" name={name}/>{tx(name)}</label>;
}
function Action({label,children,send,build}){
  const tx=useWarehouseText();
  return <form className="wms-form" onSubmit={event=>{
    event.preventDefault();
    const fields=Object.fromEntries(new FormData(event.currentTarget));
    send(build(fields));
  }}>
    {children}<button type="submit" className="lx-btn-primary">{tx(label)}</button>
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
      coldChain:!!v.coldChain,fastPick:!!v.fastPick,
    })}>
      <div className="wms-grid">
        <Field name="zoneId" label="zone" choices={data.zones.map(z=>option(z.id,z.code))}/>
        {['aisle','rack','level','bin'].map(n=><Field key={n} name={n}/>)}
        <Field name="bucket" choices={options(['receiving','stock','quarantine'],tx)}/>
        <Check name="coldChain"/><Check name="fastPick"/>
      </div>
    </Action>}
    {data.bins.map(b=><div className="wms-row" key={b.id}>
      <bdi dir="ltr">{pathOf(b)}</bdi><span>{[tx(b.bucket),b.cold_chain&&tx('coldChain'),b.fast_pick&&tx('fastPick')].filter(Boolean).join(' · ')}</span>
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
        {merchant?<Field name="variantId" label="sku" choices={variants.map(v=>option(v.id,[v.sku,v.name,v.variant_name].join(' · ')))}/>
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
      <h3><bdi>{s.sku}</bdi> · <bdi>{s.barcode}</bdi></h3>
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
    <Field name={field('skuId')} label="sku" choices={skus.map(s=>option(s.id,s.sku+' · '+s.barcode))}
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
    policyVersion:String(data.scope.policy_version),
    lines:lines.map(i=>Object.fromEntries(['skuId','quantity','uom','lot','serial','expiry'].map(k=>[k,v[k+'-'+i]||null]))),
  })}>
    <p>{tx('intakeHint')}</p>
    <div className="wms-grid">
      <Field name="reference"/><Field name="lpn"/>
      <Field name="container" choices={options(['pallet','tote','carton'],tx)}/>
      <Field name="toBin" label="receiving" choices={dock}/>
    </div>
    {lines.map(i=><ReceiptLine key={i} index={i} skus={data.skus}
      remove={lines.length>1?()=>setLines(lines.filter(n=>n!==i)):null}/>)}
    {lines.length<50&&<button type="button" className="lx-btn-secondary"
      onClick={()=>setLines([...lines,Math.max(...lines)+1])}>{tx('add')}</button>}
  </Action>;
}

export function Inspection({data,send}){
  const tx=useWarehouseText();
  const [lpn,setLpn]=useState('');
  const [reason,setReason]=useState('');
  const staged=data.balances.filter(b=>b.bucket==='receiving');
  const choices=[...new Map(staged.map(b=>[b.lpn_id,option(b.lpn_id,b.lpn)])).values()];
  const contents=staged.filter(b=>b.lpn_id===lpn);
  const first=contents[0];
  const destinations=binChoices(data,reason==='passed'?'stock':'quarantine');
  if(!choices.length)return <p>{tx('nonePending')}</p>;
  return <Action label="move" send={send} build={v=>({
    kind:'putaway',lpnId:lpn,positionEvent:first.position_event,fromBin:first.bin_id,toBin:v.toBin,reason,
  })}>
    <p>{tx('whole')}</p>
    <Field name="lpnId" label="lpn" choices={choices} value={lpn} onChange={e=>{setLpn(e.target.value);setReason('');}}/>
    {first&&<div className="lx-admin-stack">
      <bdi dir="ltr">{pathOf(data.bins.find(b=>b.id===first.bin_id))}</bdi>
      {contents.map(line=>{
        const item=data.skus.find(s=>s.id===line.sku_id);
        return <div className="wms-row" key={line.line_id}><bdi>{item.sku} · {line.on_hand} {item.base_uom}</bdi>
          <bdi>{[line.lot,line.serial,line.expires_on].filter(Boolean).join(' · ')}</bdi></div>;
      })}
      <Field name="reason" choices={options(['passed','damaged','expired','review'],tx)}
        value={reason} onChange={e=>setReason(e.target.value)}/>
      {reason&&<Field key={lpn+reason} name="toBin" label={reason==='passed'?'stock':'quarantine'} choices={destinations}/>}
      {reason&&!destinations.length&&<p role="alert">{tx('noBin')}</p>}
    </div>}
  </Action>;
}

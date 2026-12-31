import {createContext,useContext,useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {PackageCheck,RefreshCw,Wallet} from 'lucide-react';
import api from '../../../api/axios';
import DockScheduling from '../DockScheduling';
import {labels} from './hubText';
import './trial.css';

const Hub=createContext(null);
const base='/logistics/hub';
const ref=id=>id?.slice(0,8).toUpperCase();
const iso=value=>new Date(value).toISOString();
const minor=s=>{
  if(!/^(0|[1-9]\d{0,9})([.,]\d{1,2})?$/.test(s))throw Error();
  const [units,fraction='']=s.split(/[.,]/);
  return String(BigInt(units)*100n+BigInt(fraction.padEnd(2,'0')));
};
const price=n=>{
  const value=BigInt(n),abs=value<0n?-value:value;
  return 'HTG '+(value<0n?'−':'')+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0');
};
const each=(units,rate)=>/^\d{1,9}$/.test(units)?String(BigInt(units)*BigInt(rate)):'0';
const byId=(rows,id)=>rows.find(r=>r.id===id);
function Field({name,label=name,options,children,optional=false,...props}) {
  const {l}=useContext(Hub);
  return <label><span>{l(label)}</span>{options?
    <select name={name} required={!optional} defaultValue="" {...props}>
      <option value="">—</option>{options.map(([v,text])=><option key={v} value={v}>{text}</option>)}
    </select>:<input name={name} required={!optional} autoComplete="off" maxLength={80} {...props}/>}
    {children}</label>;
}
function Count({name='units',...props}) {
  return <Field name={name} inputMode="numeric" pattern="[1-9][0-9]{0,8}" defaultValue="1" {...props}/>;
}
function Money(props) {
  return <Field inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" placeholder="HTG" {...props}/>;
}
function Pin() {
  return <Field name="pin" type="password" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="new-password"/>;
}
function Command({kind,input,children,disabled=false,title}) {
  const {send,l,invalid,data}=useContext(Hub);
  const grant=({qualityRelease:'quality_release',pack:'pick',stage:'pick',acceptReturn:'ship'})[kind]||kind;
  if(data.grants?.[grant]===false)return null;
  return <form data-track-private className="hub-command" onSubmit={e=>{
    e.preventDefault();
    try {
      const values=Object.fromEntries(new FormData(e.currentTarget));
      send(kind,typeof input==='function'?input(values):input);
    }catch {invalid();}
  }}>
    {children}<button data-track-private type="submit" disabled={disabled}>{title||l(kind)}</button>
  </form>;
}
function Row({title,amount,status,children}) {
  const {l}=useContext(Hub);
  return <article><header><strong><bdi>{title}</bdi></strong>{status&&<span>{l(status)}</span>}
    {amount!=null&&<bdi>{price(amount)}</bdi>}</header>{children}</article>;
}

function Listing({item}) {
  const {data,l}=useContext(Hub);
  const [units,setUnits]=useState('1');
  const [assisted,assist]=useState(false);
  const total=each(units,item.unit_minor);
  return <Row title={item.name} amount={item.unit_minor}>
    <p>{l('lot')} <bdi>{item.lot}</bdi> · {l('available')} {item.available}</p>
    <Command kind="order" disabled={BigInt(units||0)>BigInt(item.available)||total==='0'}
      input={v=>({stationId:v.station,offerId:item.offer_id,acceptedMinor:total,units,assisted})}>
      <Count onChange={e=>setUnits(e.target.value.replace(/\D/g,''))}/>
      <Field name="station" key={String(assisted)} options={data.stations.filter(s=>!assisted||s.staffed).map(s=>[s.id,s.name])}/>
      {data.clerk&&<label data-track-private className="hub-check"><input data-track-private type="checkbox" checked={assisted}
        onChange={e=>assist(e.target.checked)}/>{l('assisted')}</label>}
      <strong><bdi>{price(total)}</bdi></strong>
    </Command>
  </Row>;
}
function Order({o}) {
  const {data:d,l,time}=useContext(Hub);
  const key={orderId:o.id},state=o.state, pending=o.cancel_requested;
  const expired=o.expires_at && Date.parse(o.expires_at)<=Date.now();
  const parcel=<Field name="packageCode" label="package"/>;
  return <Row title={o.name+' × '+o.units} amount={o.gross_minor} status={state}>
    <p><bdi>{o.station}</bdi> · <bdi>#{ref(o.id)}</bdi>{o.expires_at&&<> · {expired?l('expired'):l('deadline')} {time(o.expires_at)}</>}
      {o.shelf&&<> · {l('shelf')} <bdi>{o.shelf}</bdi></>}</p>
    {o.history?.length>0&&<details>
      <summary>{l('history')}</summary>
      <p><bdi>#{o.id}</bdi></p>
      <ol>{o.history.map((event,i)=><li key={i}>
        <time dateTime={event.at}>{time(event.at)}</time> · {l(event.state)}
      </li>)}</ol>
    </details>}
    {pending&&state!=='cancelled'&&state!=='refunded'&&<p>{l('withdrawn')}</p>}
    {o.mine&&!pending&&<>
      {state==='reserved'&&!expired&&<Command kind="pay" input={({pin})=>({...key,pin,acceptedMinor:o.gross_minor,currency:'HTG'})}><Pin/></Command>}
      {['requested','reserved','funded'].includes(state)&&<Command kind="withdraw" input={key}/>}
      {!expired&&['funded','picking','picked','packed','staged','shipped','ready'].includes(state)&&
        <details><summary>{l('ticket')}</summary><Command kind="ticket" input={({pin})=>({...key,pin})}><Pin/></Command></details>}
      {state==='collected'&&<Command kind="dispute" input={key}/>}
    </>}
    {d.operator&&<>
      {state==='requested'&&!expired&&<Command kind="reserve" input={key}/>}
      {['requested','reserved','funded'].includes(state)&&<Command kind="cancel" input={key}/>}
      {['funded','picking'].includes(state)&&!pending&&o.task_id&&<>
        <p><bdi>{o.path}</bdi> · {o.pick_units} · {l('lot')} <bdi>{o.lot}</bdi></p>
        <Command kind="pick" input={v=>({...key,...v,taskId:o.task_id,serial:null})}>
          <Field name="bin"/><Field name="lpn" label="LPN"/><Field name="barcode"/><Count/><Field name="lot"/>
        </Command></>}
      {['picked','packed','staged'].includes(state)&&
        <Command kind={state==='picked'?'pack':state==='packed'?'stage':'ship'} input={v=>({...key,...v})}>
          {parcel}{state!=='picked'&&<Field name="lane"/>}
        </Command>}
      {state==='return_pending'&&<Command kind="acceptReturn" input={v=>({...key,...v})}>{parcel}</Command>}
    </>}
    {o.counter&&state==='shipped'&&<Command kind="shelve" input={v=>({...key,...v})}>{parcel}<Field name="shelf"/></Command>}
    {o.counter&&!o.mine&&state==='ready'&&!expired&&
      <Command kind="collect" input={v=>({...key,...v,ticket:v.ticket.trim()})}>
        {parcel}<Field name="ticket" label="slip"/><Pin/>
      </Command>}
    {o.counter&&(state==='disputed'||(state==='ready'&&expired))&&
      <Command kind="returnPackage" input={v=>({...key,...v})}>{parcel}</Command>}
  </Row>;
}
function Rate({rate:r}) {
  const {l}=useContext(Hub);
  const [periods,setPeriods]=useState('1'),[units,setUnits]=useState('1');
  const total=each(units,each(periods,r.unit_minor));
  return <Row title={l(r.kind)+' · '+r.period_seconds/60+' min'} amount={r.unit_minor}>
    <p><bdi>{r.valid_from} – {r.valid_until}</bdi></p>
    <Command kind="rent" input={v=>({resourceId:r.id,startsAt:iso(v.start),
      endsAt:iso(Date.parse(v.start)+Number(v.periods)*r.period_seconds*1000),
      rateDraftId:r.draft_id,units:v.units,acceptedMinor:total})}>
      <Field name="start" type="datetime-local"/>
      <Count name="periods" onChange={e=>setPeriods(e.target.value)}/><Count onChange={e=>setUnits(e.target.value)}/>
      <strong><bdi>{price(total)}</bdi></strong>
    </Command>
  </Row>;
}
function Rentals() {
  const {data:d,l,time}=useContext(Hub);
  return <>
    {d.rates?.map(r=><Rate key={r.id+r.draft_id} rate={r}/>)}
    {d.rentals.map(r=>{
      const input={reservationId:r.id};
      return <Row key={r.id} title={l(r.resource_kind)+' × '+r.units+' · '+ref(r.id)} status={r.status} amount={r.price_minor}>
        <p>{time(r.starts_at)} – {time(r.ends_at)}</p>
        {d.operator&&r.status==='held'&&<Command kind={Date.parse(r.expires_at)<=Date.now()?'expire':'confirm'} input={input}/>}
        {d.merchant&&['held','confirmed'].includes(r.status)&&<Command kind="cancelRental" input={input}/>}
        {d.operator&&Date.parse(r.starts_at)<=Date.now()&&Date.now()<Date.parse(r.ends_at)&&r.status==='confirmed'&&<Command kind="occupy" input={input}/>}
        {d.operator&&r.status==='occupied'&&<Command kind="release" input={input}/>}
      </Row>;
    })}
  </>;
}
function Intake() {
  const {data:d,l}=useContext(Hub);
  const items=d.items.map(i=>[i.id,i.barcode+' · '+i.base_uom]);
  const bins=b=>d.bins.filter(i=>i.bucket===b).map(i=>[i.id,i.path]);
  return <>
    {d.operator&&<Row title={l('asn')}>
      <Command kind="asn" input={v=>({code:v.reference,lines:[{skuId:v.input,expected:v.units,extra:'0',lot:v.lot||null,expiry:null}]})}>
        <Field name="reference"/><Field name="input" options={items}/><Count/><Field name="lot" optional/>
      </Command>
    </Row>}
    {d.inbound.map(r=><Row key={r.id} title={r.code}>
      {d.merchant&&!r.window_id&&<Command kind="window" input={v=>({asnId:r.id,startsAt:iso(v.start),endsAt:iso(v.end)})}>
        <Field name="start" type="datetime-local"/><Field name="end" type="datetime-local"/>
      </Command>}
      {d.operator&&r.window_id&&!r.grant_id&&<Command kind="invite" input={v=>({windowId:r.window_id,grantId:v.carrier})}>
        <Field name="carrier" options={d.carriers.map(c=>[c.id,c.carrier_name])}/>
      </Command>}
      {d.operator&&d.gate&&r.booked_id&&!r.appointment_id&&<Command kind="arrival"
        input={{expected:r.event_id,appointmentId:r.booked_id}}/>}
      {d.operator&&r.appointment_id&&<>
        <Command kind="receive" input={v=>({appointmentId:r.appointment_id,palletId:v.pallet,receipt:{
          reference:v.reference,lpn:v.lpn,toBin:v.bin,policyVersion:d.policy,
          lines:[{skuId:v.input,quantity:v.units,uom:byId(d.items,v.input).base_uom,lot:v.lot||null,serial:null,expiry:null}]}})}>
          <Field name="pallet" options={d.rentals.filter(x=>x.resource_kind==='pallet'&&x.status==='occupied').map(x=>[x.id,ref(x.id)])}/>
          <Field name="lpn" label="LPN"/><Field name="reference"/><Field name="bin" options={bins('receiving')}/>
          <Field name="input" options={items}/><Count/><Field name="lot" optional/>
        </Command>
        {r.last_receipt&&<Command kind="reconcile" input={{asnId:r.id,lastReceipt:r.last_receipt,outcome:'exact'}}/>}
      </>}
    </Row>)}
    {d.stock.map(r=><Row key={r.line_id} title={[byId(d.items,r.sku_id)?.barcode,r.lpn,r.lot].filter(Boolean).join(' · ')}>
      <p>{l('units')} {r.on_hand} · {l('available')} {r.available}</p>
      {d.operator&&r.bucket==='receiving'&&<Command kind="putaway" input={v=>({
        lpnId:r.lpn_id,positionEvent:r.position_event,fromBin:r.bin_id,toBin:v.bin,reason:'passed'})}>
        <Field name="bin" options={bins('stock')}/>
      </Command>}
    </Row>)}
  </>;
}

function Factory() {
  const {data:d,l,time}=useContext(Hub);
  const label=id=>byId(d.items,id)?.barcode;
  const items=d.items.map(i=>[i.id,i.barcode]);
  const bins=b=>d.bins.filter(i=>i.bucket===b).map(i=>[i.id,i.path]);
  return <>
    {d.merchant&&d.grants.recipe&&<Row title={l('recipe')}>
      <Command kind="recipe" input={v=>({outputSkuId:v.product,outputUnits:v.outputUnits,
        components:items.filter(([id])=>v["sku-"+id]).map(([skuId])=>({skuId,units:v["sku-"+skuId]})),checks:['weight','seal']})}>
        <Field name="product" options={d.items.filter(i=>i.track_lot).map(i=>[i.id,i.barcode])}/>
        <Count name="outputUnits" label="units"/>
        {items.map(([id,name])=><Field key={id} name={"sku-"+id} label={l('input')+' · '+name} optional inputMode="numeric" pattern="[1-9][0-9]*"/>)}
      </Command>
    </Row>}
    {d.recipes.map(r=><Row key={r.id} title={label(r.output_sku_id)+' × '+r.output_units_per_batch+' · '+ref(r.id)}>
      <p>{r.components.map(c=>label(c.sku)+' × '+c.units).join(' + ')} · {r.checks.map(l).join(', ')}</p>
      {d.operator&&!r.version&&<Command kind="approve" input={{draftId:r.id,version:String((r.latest||0)+1)}}/>}
      {d.merchant&&r.version&&r.latest===r.version&&<Command kind="plan" input={v=>({
        bomDraftId:r.id,workstationReservationId:v.workstation,batchCount:v.batches,jobId:v.job||null,
        materialsMinor:minor(v.materials),laborMinor:minor(v.labor||'0'),
        inputs:r.components.map(c=>({lineId:v[c.sku],units:each(v.batches,c.units)}))})}>
        <Field name="workstation" options={d.rentals.filter(x=>x.resource_kind==='workstation'&&['confirmed','occupied'].includes(x.status))
          .map(x=>[x.id,time(x.starts_at)+' · '+ref(x.id)])}/>
        <Count name="batches"/>
        {r.components.map(c=><Field key={c.sku} name={c.sku} label={label(c.sku)}
          options={d.stock.filter(x=>x.sku_id===c.sku&&x.bucket==='stock'&&BigInt(x.available)>0n).map(x=>[x.line_id,[x.lot,ref(x.line_id),x.available].filter(Boolean).join(' · ')])}/>)}
        <Money name="materials"/><Field name="job" optional options={d.jobs.map(j=>[j.id,j.title])}/><Money name="labor" optional/>
      </Command>}
    </Row>)}
    {d.batches.map(b=>{
      const r=byId(d.recipes,b.bom_draft_id);
      const planId=b.id;
      return <Row key={planId} title={ref(planId)+' · '+b.output_units} status={b.state}>
        {d.operator&&b.state==='planned'&&<Command kind="issue" input={{planId}}/>}
        {d.operator&&b.state==='issued'&&<Command kind="output" input={v=>({planId,quarantineBinId:v.bin,
          lines:[{units:b.output_units,lot:v.lot,serial:null,expiry:null}]})}>
          <Field name="lot"/><Field name="bin" options={bins('quarantine')}/>
        </Command>}
        {d.operator&&b.state==='quarantine'&&r&&<Command kind="review" input={v=>({
          planId,checks:r.checks.map(checkCode=>({checkCode,passed:v[checkCode]==='yes'}))})}>
          {r.checks.map(k=><Field name={k} key={k} options={[[ 'yes',l('passed')],['no',l('failed')]]}/>)}
        </Command>}
        {d.operator&&b.state==='passed'&&<Command kind="qualityRelease" input={v=>({
          planId,positionEvent:b.position_event,destinationBinId:v.bin})}>
          <Field name="bin" options={bins('stock')}/>
        </Command>}
        {d.merchant&&b.state==='released'&&<Command kind="publish" input={v=>({
          planId,expectedRevision:b.revision,unitMinor:minor(v.price)})}><Money name="price"/></Command>}
      </Row>;
    })}
  </>;
}

function Statement() {
  const {data,l,time}=useContext(Hub);
  return <>
    {data.reconciliation&&<section role={data.reconciliation.issues?'alert':'status'}>
      <strong>{data.reconciliation.issues?l('unmatched'):l('matched')} · {data.reconciliation.issues||data.reconciliation.total}</strong>
      {data.reconciliation.errors?.map(e=><p key={e.reference_id+e.kind}>
        <bdi>#{ref(e.reference_id)}</bdi> · {l(e.kind)} · {l(e.result)}
      </p>)}
    </section>}
    {data.report&&<dl>{Object.entries(data.report).map(([k,v])=>
      <div key={k}><dt>{l(k)}</dt><dd><bdi>{price(v)}</bdi></dd></div>)}</dl>}
    {data.ledger?.map(r=><Row key={r.reference_id+r.kind} title={l(r.kind)+' · '+ref(r.reference_id)} amount={r.amount}>
      <time>{time(r.created_at)}</time>
    </Row>)}
  </>;
}

function Workspace({site,l,time,shopOnly}) {
  const [data,update]=useState(null),[error,setError]=useState(false),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(''),[retry,setRetry]=useState(null),[slip,setSlip]=useState(null);
  const [selected,select]=useState(''),[version,bump]=useState(0);
  const active=useRef(false),lock=useRef(false);
  const path=base+'/'+site;
  const invalid=()=>setError('error');
  useEffect(()=>{
    const abort=new AbortController();
    active.current=true;
    api.get(path,{signal:abort.signal}).then(r=>{
      if(abort.signal.aborted)return;
      const result=r.data.data;
      update(result);
      setSlip(old=>old&&result.orders.some(o=>o.id===old.id&&!o.cancel_requested&&
        ['funded','picking','picked','packed','staged','shipped','ready'].includes(o.state))?old:null);
    }).catch(()=>{if(!abort.signal.aborted){setSlip(null);invalid();}});
    return ()=>{active.current=false;abort.abort();};
  },[path,version]);
  function refresh(){
    setError(false);
    update(null);
    bump(i=>i+1);
  }
  async function send(kind,input,requestId=crypto.randomUUID()) {
    if(lock.current)return;
    lock.current=true;
    setBusy(true);setError(false);setNotice('');
    const gate=kind==='arrival';
    try {
      const result=await api.post(gate?'/logistics/dock-scheduling/operator/'+data.gate+'/arrival':path+'/commands',
        gate?{requestId,...input}:{kind,input,requestId});
      if(!active.current)return;
      const receipt=result.data.data;
      if(receipt.ticket)setSlip({id:receipt.id,token:receipt.ticket,station:byId(data.orders,receipt.id)?.station});
      if(kind==='withdraw'||kind==='dispute')setSlip(old=>old?.id===receipt.id?null:old);
      setNotice([l('saved'),ref(receipt.id||receipt.eventId)].filter(Boolean).join(' · '));
      setRetry(null);
      refresh();
    }catch(e) {
      if(!active.current)return;
      const code=e.response?.data?.code;
      setError(['hub_pickup','hub_balance','hub_quote','hub_inventory','hub_capacity','hub_expired'].includes(code)?code:'error');
      if(!e.response || e.response.status>=500)setRetry({kind,input,requestId});
      else setRetry(null);
    }finally{
      lock.current=false;
      if(active.current)setBusy(false);
    }
  }
  const tabs=data?[
    ...(data.shopper&&!data.merchant?['market']:[]),'orders',
    ...(!shopOnly&&(data.operator||data.merchant)?['rentals','intake','factory']:[]),
    ...(data.shopper||data.merchant?['ledger']:[])]:[];
  const tab=tabs.includes(selected)?selected:tabs[0];
  return <Hub.Provider value={{data,l,send,invalid,time}}>
    {slip&&<section className="hub-slip" role="status">
      <strong>{l('slip')} · {slip.station} · #{ref(slip.id)}</strong>
      <bdi dir="ltr">{slip.token}</bdi><p>{l('keep')}</p>
      <button data-track-private type="button" onClick={()=>window.print()}>{l('print')}</button>
      <button data-track-private type="button" onClick={()=>setSlip(null)}>{l('close')}</button>
    </section>}
    {notice&&<p role="status">{notice}</p>}
    {error&&<p role="alert">{l(error)}</p>}
    {retry&&<button data-track-private type="button" disabled={busy} onClick={()=>send(retry.kind,retry.input,retry.requestId)}>{l('retry')}</button>}
    <div className="hub-heading">
      {data?.balance!=null&&<strong><Wallet size={18}/>{l('balance')} · <bdi>{price(data.balance)}</bdi></strong>}
      <button data-track-private type="button" disabled={busy} onClick={refresh}><RefreshCw size={15}/>{l('refresh')}</button>
    </div>
    {!data&&!error&&<p role="status">{l('wait')}</p>}
    {data&&<fieldset disabled={busy||!!retry} aria-busy={busy}>
      {tab!=='orders'&&data.orders.filter(o=>o.mine&&o.state==='ready'&&Date.parse(o.expires_at)>Date.now())
        .map(o=><p key={o.id} role="status">
          <button data-track-private type="button" onClick={()=>select('orders')}>
            {l('ready')} · <bdi>{o.name} × {o.units}</bdi> · <bdi>{o.station}</bdi> · {time(o.expires_at)}
          </button>
        </p>)}
      <div className="hub-tabs">{tabs.map(k=><button data-track-private key={k} type="button" aria-pressed={tab===k} onClick={()=>select(k)}>{l(k)}</button>)}</div>
      {tab==='market'&&(data.listings.length?data.listings.map(item=><Listing key={item.offer_id} item={item}/>):<p>{l('none')}</p>)}
      {tab==='orders'&&(data.orders.length?data.orders.map(o=><Order key={o.id} o={o}/>):<p>{l('none')}</p>)}
      {tab==='rentals'&&<Rentals/>}
      {tab==='intake'&&<Intake/>}
      {tab==='factory'&&<Factory/>}
      {tab==='ledger'&&<Statement/>}
    </fieldset>}
  </Hub.Provider>;
}

export default function HubTrial({shopOnly=false}) {
  const {i18n}=useTranslation();
  const locale=i18n.resolvedLanguage||i18n.language||'en';
  const l=labels(locale);
  const time=value=>new Date(value).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'});
  const [sites,setSites]=useState(null),[site,choose]=useState(''),[mode,setMode]=useState('');
  const [retry,again]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    api.get(base,{signal:abort.signal}).then(r=>{
      if(!abort.signal.aborted) {
        setSites(r.data.data);
        if(r.data.data.length===1)choose(r.data.data[0].id);
      }
    }).catch(()=>{if(!abort.signal.aborted)setSites(false);});
    return ()=>abort.abort();
  },[retry]);
  return <section className="hub-trial" data-track-private aria-label={l('trial')}>
    <h2><PackageCheck size={22}/> {l('trial')}</h2>
    {sites===false&&<button data-track-private type="button" onClick={()=>again(n=>n+1)}>{l('refresh')}</button>}
    {sites===null&&<p role="status">{l('wait')}</p>}
    {sites?.length===0&&<p>{l('none')}</p>}
    {sites?.length>0&&<label>{l('site')}
      <select value={site} onChange={e=>choose(e.target.value)}>
        <option value="">—</option>{sites.map(s=><option key={s.id} value={s.id}>{s.business_name} · {s.warehouse}</option>)}
      </select>
    </label>}
    {site&&<Workspace key={site} {...{site,l,time,shopOnly}}/>}
    {!shopOnly&&<details><summary>{l('dock')}</summary>
      <div className="hub-tabs">{['carrier','operator'].map(k=><button data-track-private key={k} type="button" aria-pressed={mode===k} onClick={()=>setMode(k)}>{l(k)}</button>)}</div>
      {mode&&<DockScheduling mode={mode}/>}
    </details>}
  </section>;
}

import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from '../../../api/axios';
import { useFulfillmentRead } from '../../../components/logistics/fulfillmentReads';
import { windowText } from '../../../pages/logistics/warehouseWindow';
import { ReadState } from './FulfillmentAdminShared';
import { Action, Check, ContainerPicker, Field, Temperature, bandFields, destinationChoices, pathOf, skuLabel, temperatureFields, useContainerPicker, useWarehouseText } from './WarehouseCustodyForms';

const options=(keys,tx)=>keys.map(id=>({id,label:tx(id)}));
const item=(data,id)=>data.skus.find(s=>s.id===id);
const bin=(data,id)=>data.bins.find(b=>b.id===id);
const lineName=(data,l)=>[skuLabel(item(data,l.sku_id)),l.lot,l.serial,l.expires_on].filter(Boolean).join(' · ');

export function Notices({data,send}){
  const tx=useWarehouseText();
  const {t}=useTranslation();
  const site=data.scope.id;
  const [show,setShow]=useState(false);
  const load=useCallback(async()=>{
    const result=(await axios.get('/logistics/warehouse-custody/'+site+'/inbound-windows')).data?.data;
    if(result?.custody_id!==site||!Array.isArray(result.windows)||result.windows.some(w=>!w.asn_id||
      ![w.starts_at,w.ends_at].every(v=>typeof v==='string'&&Number.isFinite(Date.parse(v)))))throw Error('Invalid windows');
    return new Map(result.windows.map(w=>[w.asn_id,w]));
  },[site]);
  const requests=useFulfillmentRead(site,load,show);
  const [lines,setLines]=useState([0]);
  const choices=data.skus.map(s=>({id:s.id,label:skuLabel(s)+' · '+s.base_uom}));
  return <div className="lx-admin-stack">
    {!data.asns.length&&<p>{tx('noAsn')}</p>}
    {!!data.asns.length&&<button className="lx-btn-secondary" type="button" onClick={()=>show?requests.refresh():setShow(true)} data-track-private>
      {t('logistics.wmsClient.loadWindows')}
    </button>}
    {show&&<ReadState read={requests}>
      <p role="status">{t(requests.data?.size?'logistics.wmsClient.handoff':'logistics.wmsClient.noWindows')}</p>
    </ReadState>}
    {data.asns.map(a=><section className="wms-record" key={a.id}>
      <div className="wms-row"><strong><bdi>{a.code}</bdi></strong>
        <span className="wms-badge">{a.outcome?tx('closed')+' · '+tx(a.outcome):tx('openAsn')}</span>
      </div>
      {requests.data?.has(a.id)&&<p>{t('logistics.wmsClient.requested')} <bdi dir="ltr">{windowText(requests.data.get(a.id))}</bdi></p>}
      {a.lines.map(l=><div className="wms-row" key={l.sku_id}>
        <bdi>{[skuLabel(item(data,l.sku_id)),l.lot,l.expiry].filter(Boolean).join(' · ')}</bdi>
        <span>{tx('received')} / {tx('expected')} <bdi dir="ltr">{l.received} / {l.expected} {item(data,l.sku_id).base_uom}</bdi> · {tx('extra')} {l.extra}</span>
      </div>)}
      {!a.outcome&&a.last_receipt&&<>
        <strong>{tx(a.variance)}</strong>
        {data.scope.can_review&&<Action label="reconcile" send={send} build={()=>({
          kind:'reconcile',asnId:a.id,lastReceipt:a.last_receipt,outcome:a.variance,
        })}><p>{tx('closeHint')}</p></Action>}
      </>}
    </section>)}
    {choices.length?<Action label="newAsn" send={send} build={v=>({
      kind:'asn',code:v.noticeCode,lines:lines.map(i=>({skuId:v['sku'+i],expected:v['expected'+i],
        extra:v['extra'+i]||'0',lot:v['lot'+i]||null,expiry:v['expiry'+i]||null})),
    })}>
      <Field name="noticeCode"/>
      {lines.map((i,index)=><fieldset key={i} className="wms-line">
        <legend>{tx('line')} {index+1}</legend>
        <div className="wms-grid">
          <Field name={'sku'+i} label="sku" choices={choices}/>
          <Field name={'expected'+i} label="expected" inputMode="numeric"/>
          {data.scope.can_review&&<Field name={'extra'+i} label="extra" defaultValue="0" inputMode="numeric"/>}
          <Field name={'lot'+i} label="optionalLot" optional/>
          <Field name={'expiry'+i} label="optionalExpiry" type="date" optional/>
        </div>
        {lines.length>1&&<button className="lx-btn-secondary" type="button"
          onClick={()=>setLines(lines.filter(x=>x!==i))} data-track-private>{tx('remove')}</button>}
      </fieldset>)}
      {lines.length<Math.min(50,choices.length)&&<button className="lx-btn-secondary" type="button"
        onClick={()=>setLines([...lines,Math.max(...lines)+1])} data-track-private>{tx('add')}</button>}
    </Action>:<p>{tx('setup')}</p>}
  </div>;
}

export function Floor({custodyId,send}){
  const tx=useWarehouseText();
  const [kind,choose]=useState('');
  const picker=useContainerPicker(custodyId);
  const data=picker.scan.data;
  const c=data?.container, route=data?.route;
  const choices=['transfer'];
  if(c?.bucket==='receiving')choices.push('inspect');
  if(c?.bucket!=='quarantine')choices.push('hold');
  else if(data?.scope.can_review)choices.push('release');
  const targets=destinationChoices(route,{transfer:'transfers',hold:'quarantine',release:'receiving'}[kind]);
  return <div className="lx-admin-stack">
    <ContainerPicker picker={picker} scanName="floorScan" selectName="floorLpn" reset={()=>choose('')}/>
    {c&&<section className="wms-record">
      <strong><bdi>{c.code}</bdi> · {tx(c.bucket)}</strong>
      <bdi dir="ltr">{pathOf(c.bin)}</bdi>
      {c.lines.map(l=><div key={l.line_id} className="wms-row">
        <bdi>{[skuLabel(l),l.lot,l.serial,l.expires_on].filter(Boolean).join(' · ')}</bdi>
        <bdi>{l.on_hand} {l.base_uom}</bdi></div>)}
      {c.frozen?<p role="status">{tx('frozen')}</p>:<>
        <Field name="operation" choices={options(choices,tx)} value={kind} onChange={e=>choose(e.target.value)}/>
        {kind&&(kind==='inspect'||targets.length?<Action key={c.position_event+kind} label="confirmFloor" send={send} build={v=>({
          kind,lpnId:c.id,fromBin:c.bin.id,positionEvent:c.position_event,
          toBin:kind==='inspect'?c.bin.id:v.toBin,...(kind==='hold'?{reason:v.reason}:{}),...temperatureFields(v),
        })}>
          {kind==='hold'&&<Field name="reason" choices={options(['damaged','expired','review','temperature'],tx)}/>}
          {kind==='release'&&<p>{tx('returnDock')}</p>}
          {kind!=='inspect'&&<Field name="toBin" label="destination" choices={targets}/>}
          <Temperature route={route}/>
        </Action>:<p>{tx('noBin')}</p>)}
      </>}
    </section>}
  </div>;
}

function CountRecord({c,data,send}){
  const tx=useWarehouseText();
  const line=data.balances.find(b=>b.line_id===c.line_id);
  const reviewer=data.scope.can_review&&data.scope.user_id!==c.observer_id;
  const ref={countId:c.id,observationId:c.observation_id};
  return <section className="wms-record">
    <div className="wms-row"><strong><bdi>{line.lpn} · {lineName(data,line)}</bdi></strong>
      <span className="wms-badge">{tx(c.status)}</span></div>
    {c.status==='counting'&&<Action label="recordCount" send={send}
      build={v=>({kind:'observe',countId:c.id,observed:v.observed})}>
      <Field name="observed" inputMode="numeric"/>
    </Action>}
    {c.observed!=null&&<p>{tx('expected')} <bdi>{c.expected}</bdi> · {tx('observed')} <bdi>{c.observed}</bdi> · {tx('variance')} <bdi>{String(BigInt(c.observed)-BigInt(c.expected))} {item(data,line.sku_id).base_uom}</bdi></p>}
    {c.status==='variance'&&(reviewer?
      <Action label="approve" send={send} build={()=>({kind:'adjust',...ref})}><p>{tx('approveHint')}</p></Action>
      :<p>{tx('independent')}</p>)}
    {reviewer&&['counting','variance'].includes(c.status)&&<Action label="cancel_count" send={send}
      build={v=>({kind:'cancel_count',...ref,reason:v.cancelReason})}>
      <Field name="cancelReason" label="adjustReason" choices={options(['recount','interrupted'],tx)}/>
    </Action>}
    {c.reason&&<span>{tx(c.reason)}</span>}
  </section>;
}

export function Counts({data,send}){
  const tx=useWarehouseText();
  const [selected,setSelected]=useState('');
  const active=data.counts.filter(c=>['counting','variance'].includes(c.status));
  const lines=data.balances.filter(b=>!active.some(c=>c.lpn_id===b.lpn_id));
  const l=lines.find(b=>b.line_id===selected);
  const target=l&&{lineId:l.line_id,positionEvent:l.position_event};
  return <div className="lx-admin-stack">
    {!active.length&&<p>{tx('noCounts')}</p>}
    {active.map(c=><CountRecord key={c.id} c={c} data={data} send={send}/>)}
    {!!lines.length&&<>
      <Field name="countLine" choices={lines.map(b=>({id:b.line_id,label:b.lpn+' · '+lineName(data,b)}))}
        value={selected} onChange={e=>setSelected(e.target.value)}/>
      {l&&<div className="lx-admin-stack" key={selected}>
        <bdi dir="ltr">{pathOf(bin(data,l.bin_id))}</bdi>
        <Action label="startCount" send={send} build={()=>({kind:'count',...target})}><p>{tx('freezeHint')}</p></Action>
        {data.scope.can_adjust&&<Action label="adjust" send={send} build={v=>({
          kind:'adjust',...target,reason:v.adjustReason,delta:(v.adjustReason==='found'?'':'-')+v.amount,
        })}>
          <Field name="adjustReason" choices={options(['found','damage','loss'],tx)}/>
          <Field name="amount" inputMode="numeric" pattern="[1-9][0-9]*"/>
        </Action>}
      </div>}
    </>}
    {data.counts.length>active.length&&<details><summary>{tx('pastCounts')}</summary>
      {data.counts.filter(c=>!active.includes(c)).map(c=><CountRecord key={c.id} c={c} data={data} send={send}/>)}
    </details>}
  </div>;
}

export function Rules({data,send}){
  const tx=useWarehouseText();
  const current=data.policies[0];
  const [cold,setCold]=useState(!!current?.cold_chain);
  if(!current)return <p>{tx('policy')}</p>;
  return <div className="lx-admin-stack">
    <h3>{tx('version')} {current.version} · {tx(current.directed?'directed':'undirected')}</h3>
    <p>{tx('ruleHint')}</p>
    {data.scope.can_configure&&<Action label="publish" send={send} build={v=>({
      kind:'policy',version:String(current.version),directed:!!v.directed,stockZone:v.stockZone||null,
      requireLot:!!v.requireLot,minimumDays:v.minimumDays||null,fastPick:!!v.fastPick,coldChain:!!v.coldChain,...bandFields(v),
    })}>
      <div className="wms-grid">
        <Check name="directed" defaultChecked={current.directed}/>
        <Check name="fastPick" defaultChecked={current.fast_pick}/>
        <Check name="requireLot" defaultChecked={current.require_lot}/>
        <Field name="minimumDays" optional inputMode="numeric" defaultValue={current.minimum_days??''}/>
        <Field name="stockZone" optional defaultValue={current.stock_zone||''} choices={data.zones.map(z=>({id:z.id,label:z.code}))}/>
        <Check name="coldChain" checked={cold} onChange={e=>setCold(e.target.checked)}/>
        {cold&&<><Field name="minC" inputMode="decimal" defaultValue={current.min_c??''}/>
          <Field name="maxC" inputMode="decimal" defaultValue={current.max_c??''}/></>}
      </div>
    </Action>}
    {data.policies.map(p=><div className="wms-record" key={p.version}>
      <strong>{tx('version')} {p.version} · {tx(p.directed?'directed':'undirected')}</strong>
      <span>{[p.fast_pick&&tx('fastPick'),p.require_lot&&tx('requireLot'),
        p.stock_zone&&data.zones.find(z=>z.id===p.stock_zone)?.code,
        p.minimum_days!=null&&tx('minimumDays')+' '+p.minimum_days,p.cold_chain&&tx('coldChain'),
        p.min_c!=null&&p.min_c+' – '+p.max_c+' °C'].filter(Boolean).join(' · ')}</span>
    </div>)}
  </div>;
}

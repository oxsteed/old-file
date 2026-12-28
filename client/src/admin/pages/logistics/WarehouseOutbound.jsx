import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from '../../../api/axios';
import { useFulfillmentRead } from '../../../components/logistics/fulfillmentReads';
import { ReadState, Notice } from './FulfillmentAdminShared';
import { Action, Field, Temperature, temperatureFields, useWarehouseText } from './WarehouseCustodyForms';

const states=['new','allocated','picking','picked','packed','staged','shipped','cancelled'];
const header='order,barcode,units,lot,serial';

function ImportAndWave({send}){
  const tx=useWarehouseText();
  return <div className="wms-out-actions">
    <details className="wms-record">
      <summary>{tx('importOrders')}</summary>
      <Action label="importCsv" send={send} build={v=>({kind:'out_import',csv:v.csv})}>
        <p>{tx('csvHint')}</p>
        <label className="wms-field">{tx('csvLabel')}
          <textarea name="csv" dir="ltr" required rows={5} maxLength={24000} spellCheck={false} defaultValue={header+'\n'}/>
        </label>
      </Action>
    </details>
    <details className="wms-record">
      <summary>{tx('wave')}</summary>
      <Action label="allocate" send={send} build={v=>({kind:'out_wave',wave:v.waveCode,
        orders:v.orderList.split(',').map(code=>code.trim())})}>
        <Field name="waveCode"/><Field name="orderList" maxLength={500}/>
      </Action>
    </details>
  </div>;
}

// Isolate units and trace codes from surrounding RTL punctuation. Give
// the quantity its own wrap opportunity before splitting the value itself.
function Amount({line}){
  return <bdi className="wms-amount" dir="ltr">{line.units} {line.base_uom}</bdi>;
}

function Pick({task,wave,send}){
  const tx=useWarehouseText();
  return <Action label="confirmPick" send={send} build={v=>({
    kind:'out_pick',taskId:task.id,wave,order:v.pickOrder,bin:v.pickBin,lpn:v.pickLpn,
    barcode:v.pickItem,units:v.pickAmount,lot:v.pickLot||null,serial:v.pickSerial||null,...temperatureFields(v),
  })}>
    <h4>{tx('nextPick')} · <bdi>{wave}</bdi></h4>
    <p>{tx('orderCode')} <bdi>{task.order_code}</bdi> · {tx('lpn')} <bdi>{task.lpn}</bdi></p>
    <strong dir="ltr">{task.path}</strong>
    <div className="wms-row">
      <bdi dir="ltr">{[task.barcode,task.lot,task.serial,task.expires_on].filter(Boolean).join(' · ')}</bdi>
      <strong><Amount line={task}/></strong>
    </div>
    <div className="wms-grid">
      <Field name="pickOrder" label="scanOrder"/><Field name="pickBin" label="scanBin" maxLength={204}/>
      <Field name="pickLpn" label="scanLpn"/><Field name="pickItem" label="scanItem" maxLength={80}/>
      {task.lot&&<Field name="pickLot" label="lot"/>}
      {task.serial&&<Field name="pickSerial" label="serial"/>}
      <Field name="pickAmount" label="baseUnits" inputMode="numeric"/>
    </div>
    <Temperature route={task}/>
  </Action>;
}

function Detail({data,send}){
  const tx=useWarehouseText();
  const o=data.orders[0];
  const {permissions:g,task,contents,lines}=data;
  const phase={picked:'pack',packed:'stage',staged:'ship'}[o.state];
  const cold=contents.filter(c=>c.min_c!=null);
  const min=cold.length?Math.max(...cold.map(c=>Number(c.min_c))):null;
  const max=cold.length?Math.min(...cold.map(c=>Number(c.max_c))):null;
  return <section className="wms-record" aria-label={o.code}>
    <div className="wms-row"><h3><bdi>{o.code}</bdi> · {o.strategy}</h3>
      <span className="wms-badge">{tx('out_'+o.state)}</span></div>
    {o.wave_code&&<p>{tx('waveCode')} <bdi>{o.wave_code}</bdi></p>}
    {o.package_code&&<p>{tx('packageCode')} <bdi>{o.package_code}</bdi></p>}
    {o.lane&&<p>{tx('staging')} <bdi dir="ltr">{o.lane}</bdi></p>}
    <details><summary>{tx('orderLines')} ({lines.length})</summary>
      {lines.map((l,i)=><p key={i}><bdi dir="ltr">{[l.barcode,l.lot,l.serial].filter(Boolean).join(' · ')}</bdi> · <Amount line={l}/></p>)}
    </details>
    {contents.length>0&&o.state!=='cancelled'&&<div>
      <h4>{tx('contents')}</h4>
      {contents.map((l,i)=><div className="wms-row" key={i}>
        <bdi dir="ltr">{[l.lpn,l.barcode,l.lot,l.serial,l.expires_on].filter(Boolean).join(' · ')}</bdi>
        <strong><Amount line={l}/> · {tx(o.state==='shipped'?'out_shipped':l.picked?'out_picked':'reserved')}</strong>
      </div>)}
    </div>}
    {task&&<Pick key={task.id} wave={o.wave_code} task={task} send={send}/>}
    {phase&&(phase==='ship'?g.can_ship:g.can_pick)&&<Action label={phase==='pack'?'confirmPack':phase} send={send} build={v=>({
      kind:'out_'+phase,orderId:o.id,order:v.scanOrder,packageCode:v.parcelCode,
      ...(phase==='pack'?{}:{lane:v.lane}),...temperatureFields(v),
    })}>
      <Field name="scanOrder"/>
      <Field name="parcelCode" label={phase==='pack'?'packageCode':'scanPackage'}/>
      {phase!=='pack'&&<Field name="lane" label="scanLane" maxLength={204}/>}
      <Temperature route={{min_c:min,max_c:max}}/>
      {phase==='ship'&&<p>{tx('shipHint')}</p>}
    </Action>}
    {g.can_plan&&['new','allocated'].includes(o.state)&&<details>
      <summary>{tx('cancelDispatch')}</summary>
      <Action label="confirmCancel" send={send} build={v=>({
        kind:'out_cancel',order:v.cancelCode,orderId:o.id,reason:v.cancelWhy,
      })}>
        <Field name="cancelCode" label="scanOrder"/>
        <Field name="cancelWhy" label="adjustReason" choices={['withdrawn','duplicate','shortage'].map(id=>({
          id,label:tx('cancel_'+id),
        }))}/>
      </Action>
    </details>}
  </section>;
}

export default function WarehouseOutbound({custodyId,send,revision}){
  const tx=useWarehouseText();
  const {t}=useTranslation();
  const [order,setOrder]=useState(null);
  const [pages,setPages]=useState([null]);
  const after=order?null:pages.at(-1);
  const load=useCallback(async()=>{
    let data;
    try{
      data=(await axios.post('/logistics/warehouse-custody/'+custodyId+'/outbound/search',{order,after})).data?.data;
    }catch(error){
      if(error.response?.status===403)return {denied:true};
      throw error;
    }
    if(data?.custody_id!==custodyId||data.after!==after||!Array.isArray(data.orders)||data.orders.length>25||
      !['can_plan','can_pick','can_ship'].every(k=>typeof data.permissions?.[k]==='boolean')||
      !data.orders.every(o=>o.id&&o.code&&states.includes(o.state))||
      (data.next!==null&&data.next!==data.orders.at(-1)?.code)||
      (order&&data.orders.length&&(data.orders.length!==1||data.orders[0].code!==order||
        !Array.isArray(data.lines)||!Array.isArray(data.contents))))throw Error('Invalid dispatch read');
    return data;
  },[custodyId,order,after]);
  const read=useFulfillmentRead(JSON.stringify([custodyId,order,after,revision]),load);
  const data=read.data;
  if(data?.denied)return <Notice>{tx('permission')}</Notice>;
  return <div className="lx-admin-stack wms-outbound">
    <form className="wms-row" key={order||'list'} onSubmit={e=>{
      e.preventDefault();
      const value=new FormData(e.currentTarget).get('findOrder').toUpperCase();
      if(value===order)read.refresh();else setOrder(value);
    }} data-track-private>
      <Field name="findOrder" label="orderCode" defaultValue={order||''} pattern="[A-Za-z0-9][A-Za-z0-9._\x2F\x2D]*"/>
      <button type="submit" className="lx-btn-secondary" data-track-private>{tx('findOrder')}</button>
      {order&&<button type="button" className="lx-btn-secondary" onClick={()=>setOrder(null)} data-track-private>{tx('orderListAll')}</button>}
    </form>
    <ReadState read={read}>
      {data&&!data.orders.length&&<p role="status">{tx(order?'noMatches':'noOrders')}</p>}
      {data&&!order&&<>
        {data.permissions.can_plan&&<ImportAndWave key={revision} send={send}/>}
        {data.orders.map(o=><button key={o.id} type="button" className="wms-order lx-btn-secondary" onClick={()=>setOrder(o.code)} data-track-private>
          <bdi>{o.code}</bdi><span>{tx('out_'+o.state)}</span>
        </button>)}
        <div className="wms-row">
          {pages.length>1&&<button type="button" className="lx-btn-secondary" onClick={()=>setPages(p=>p.slice(0,-1))} data-track-private>{t('logisticsAdminFulfillment.previousPage')}</button>}
          {data.next&&<button type="button" className="lx-btn-secondary" onClick={()=>setPages(p=>[...p,data.next])} data-track-private>{t('logisticsAdminFulfillment.nextPage')}</button>}
        </div>
      </>}
      {data&&order&&data.orders.length===1&&<Detail key={order+revision} data={data} send={send}/>}
    </ReadState>
  </div>;
}

import {useCallback,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import axios from '../../api/axios';
import {useFulfillmentRead} from '../../components/logistics/fulfillmentReads';
import {Fact} from './FulfillmentWorkspacePanels';
import {windowText} from './warehouseWindow';
import '../../styles/logistics/WarehouseClient.css';

const base='/logistics/warehouse-clients';
function useLabels(){
  const {t}=useTranslation();
  return {label:k=>t('logistics.wmsClient.'+k),stock:k=>t('logistics.custody.'+k),t};
}
function Result({read,children}){
  const {t}=useLabels();
  if(read.status==='loading')return <p role="status">{t('logistics.modal.loading')}</p>;
  if(read.status!=='ready')return <div className="lx-fulfillment-error" role="alert">
    <p>{t('logistics.warehousing.error')}</p>
    <button type="button" className="lx-btn-secondary" onClick={read.refresh} data-track="ui.3675c4f79c.1">{t('logistics.workspace.dataError.retry')}</button>
  </div>;
  return children;
}

const uint=v=>typeof v==='string'&&/^(0|[1-9]\d*)$/.test(v);
const states=['new','allocated','picking','picked','packed','staged','shipped','cancelled'];
const meters=['receive_lpn','putaway_lpn','pick_unit','pack_order','ship_order','on_hand_lpn_day'];
// Quantities and extended rates can exceed Number.MAX_SAFE_INTEGER.
// Keep the signed-off minor-unit exponent and avoid floating-point conversion.
export function nativeAmount(value,{currency,decimals}){
  if(!uint(value)||typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency)||![0,2,3].includes(decimals))return null;
  const v=value.padStart(decimals+1,'0');
  return (decimals?v.slice(0,-decimals)+'.'+v.slice(-decimals):v)+' '+currency;
}
function valid(section,row){
  if(!row?.id)return false;
  if(section==='charges')return meters.includes(row.meter)&&uint(row.quantity)&&
    nativeAmount(row.unit_minor,row)&&nativeAmount(row.amount_minor,row)&&row.service_day&&row.version;
  if(section==='inventory')return row.lpn&&row.barcode&&row.base_uom&&['receiving','stock','quarantine'].includes(row.bucket)&&
    ['on_hand','reserved','available','picked'].every(k=>uint(row[k]));
  return row.code&&Array.isArray(row.items)&&row.items.length>0&&row.items.every(i=>i.barcode&&i.uom&&uint(i.units)
    &&(section!=='inbound'||uint(i.received)))&&(section==='orders'?states.includes(row.state):
    typeof row.started==='boolean'&&((row.starts_at===null&&row.ends_at===null)||
    [row.starts_at,row.ends_at].every(v=>typeof v==='string'&&Number.isFinite(Date.parse(v)))));
}
export function WarehouseClientRecord({section,row,canRequest,busy,submit}){
  const {label,stock}=useLabels();
  const item=section==='inventory',charge=section==='charges',inbound=section==='inbound';
  const status=inbound?row.outcome?'closed':row.started?'started':'openAsn':null;
  return <article className="lx-fulfillment-record">
    <header><div className="lx-fulfillment-title">
      <p>{charge?row.service_day:item?stock(row.bucket):inbound?status==='started'?label(status):stock(status):stock('out_'+row.state)}</p>
      <h2><bdi>{charge?label(row.meter):item?row.sku:row.code}</bdi></h2>
    </div></header>
    {item&&<>
      <div>{stock('lpn')} <bdi dir="ltr">{row.lpn}</bdi></div>
      <bdi dir="ltr">{[row.barcode,row.lot,row.serial,row.expires_on].filter(Boolean).join(' · ')}</bdi>
      <dl className="lx-fulfillment-facts">
        {['on_hand','available','reserved','picked'].map(k=><Fact key={k} label={stock(k==='picked'?'pickedUnits':k)}>
          <bdi dir="ltr">{row[k]} {row.base_uom}</bdi>
        </Fact>)}
      </dl>
    </>}
    {charge&&row.reference&&<bdi dir="ltr">{row.reference}</bdi>}
    {charge&&<dl className="lx-fulfillment-facts">
      <Fact label={stock('quantity')}><bdi>{row.quantity}</bdi></Fact>
      <Fact label={label('unitRate')}><bdi dir="ltr">{nativeAmount(row.unit_minor,row)}</bdi></Fact>
      <Fact label={label('unbilled')}><bdi dir="ltr">{nativeAmount(row.amount_minor,row)}</bdi></Fact>
      <Fact label={label('cardVersion')}><bdi>{row.version}</bdi></Fact>
    </dl>}
    {(inbound||section==='orders')&&<ul>{row.items.map((line,i)=><li key={i}>
      <bdi dir="ltr">{[line.barcode,line.lot,line.serial,line.expiry].filter(Boolean).join(' · ')}</bdi>
      <div>{inbound&&<>{stock('received')} / {stock('expected')} </>}
        <bdi dir="ltr">{inbound?line.received+' / ':''}{line.units} {line.uom}</bdi>
      </div>
    </li>)}</ul>}
    {inbound&&row.starts_at&&<p>{label('requested')} <bdi dir="ltr">{windowText(row)}</bdi></p>}
    {inbound&&!row.starts_at&&!row.started&&!row.outcome&&canRequest&&
      <details>
        <summary>{label('request')}</summary>
        <p>{label('handoff')}</p>
        <form onSubmit={e=>{
          e.preventDefault();
          const fields=new FormData(e.currentTarget);
          submit({asnId:row.id,requestId:crypto.randomUUID(),startsAt:fields.get('startsAt')+':00.000Z',
            endsAt:fields.get('endsAt')+':00.000Z'});
        }} data-track="ui.3675c4f79c.2">
          {['startsAt','endsAt'].map(name=><label key={name}>{label(name)}
            <input dir="ltr" type="datetime-local" required name={name} step="60"/>
          </label>)}
          <button className="lx-btn-primary" disabled={busy} type="submit" data-track="ui.3675c4f79c.3">{label('submit')}</button>
        </form>
      </details>}
  </article>;
}

function ClientRecords({scope,busy,setBusy,pending,setPending}){
  const {label,stock,t}=useLabels();
  const [section,setSection]=useState('inventory');
  const [cursors,setCursors]=useState([null]);
  const [notice,setNotice]=useState(null);
  const active=useRef(false);
  const after=cursors.at(-1);
  const load=useCallback(async()=>{
    const data=(await axios.post(base+'/'+scope.id+'/search',{section,after})).data?.data;
    if(data?.scope?.id!==scope.id||data.section!==section||data.after!==after||!Array.isArray(data.records)
      ||data.records.length>25||!data.records.every(r=>valid(section,r))
      ||(data.next!==null&&(!data.next||data.next!==data.records.at(-1)?.id)))
      throw Error('Invalid client projection');
    return data;
  },[scope.id,section,after]);
  const read=useFulfillmentRead(JSON.stringify([scope.id,section,after]),load);
  const data=read.data;
  async function send(body){
    if(active.current)return;
    active.current=true;setBusy(true);setNotice(null);
    try{
      const result=(await axios.post(base+'/'+scope.id+'/windows',body)).data?.data;
      if(!result?.id||typeof result.replay!=='boolean')throw Error('Missing window acknowledgement');
      setPending(null);setNotice('sent');
      await read.refresh();
    }catch(error){
      const status=error.response?.status;
      const uncertain=!status||status>=500||status===408;
      setPending(uncertain?body:null);
      setNotice(uncertain?'uncertain':status===400?'invalidWindow':'refused');
      if(!uncertain&&status!==400)await read.refresh();
    }finally{active.current=false;setBusy(false);}
  }
  return <>
    <div className="wms-client-tools">
      <label>{label('view')}<select name="clientView" disabled={busy||!!pending} value={section}
        onChange={e=>{setNotice(null);setCursors([null]);setSection(e.target.value);}}>
        {['inventory','orders','inbound',...(scope.can_read_charges?['charges']:[])].map(k=>
          <option key={k} value={k}>{label(k)}</option>)}
      </select></label>
      <button className="lx-btn-secondary" type="button" onClick={read.refresh} disabled={busy||!!pending} data-track="ui.3675c4f79c.4">{stock('refresh')}</button>
    </div>
    {section==='charges'&&<p>{label('provisional')}</p>}
    {notice&&<p role={notice==='sent'?'status':'alert'}>{label(notice)}</p>}
    {pending&&<button className="lx-btn-primary" type="button" disabled={busy} onClick={()=>send(pending)} data-track="ui.3675c4f79c.5">{stock('retry')}</button>}
    <Result read={read}>
      {data&&!data.records.length&&<p role="status">{label('empty')}</p>}
      {data&&<fieldset disabled={busy||!!pending} aria-label={label(section)} className="lx-fulfillment-grid">
        {data.records.map(row=><WarehouseClientRecord row={row} section={section} key={row.id}
          canRequest={data.scope.can_request===true} submit={send} busy={busy}/>)}
      </fieldset>}
      {data&&(cursors.length>1||data.next)&&<nav className="lx-fulfillment-pagination" aria-label={t('logistics.fulfillment.pagination')}>
        {cursors.length>1&&<button type="button" disabled={busy||!!pending} className="lx-btn-secondary"
          onClick={()=>setCursors(c=>c.slice(0,-1))} data-track="ui.3675c4f79c.6">{t('logistics.fulfillment.previous')}</button>}
        {data.next&&<button type="button" disabled={busy||!!pending} className="lx-btn-secondary"
          onClick={()=>setCursors(c=>[...c,data.next])} data-track="ui.3675c4f79c.7">{t('common.next')}</button>}
      </nav>}
    </Result>
  </>;
}

async function loadScopes(){
  const rows=(await axios.get(base)).data?.data;
  if(!Array.isArray(rows)||!rows.every(r=>r?.id&&r.business_name&&r.warehouse_code&&r.operator_name
    &&typeof r.can_read_charges==='boolean'&&typeof r.can_request==='boolean'))throw Error('Invalid client list');
  return rows;
}
export default function WarehouseClient(){
  const {label,stock}=useLabels();
  const [id,setId]=useState('');
  const [busy,setBusy]=useState(false);
  const [pending,setPending]=useState(null);
  const read=useFulfillmentRead('warehouse-clients',loadScopes);
  const selected=read.data?.find(row=>row.id===id);
  const title=row=>[row.business_name,row.operator_name,row.warehouse_code,row.warehouse_name].join(' / ');
  return <section className="wms-client" data-track-private aria-label={label('title')}>
    <Result read={read}>
      {read.data?.length?<><label>{label('choose')}
        <select name="clientSite" value={id} disabled={busy||!!pending} onChange={e=>setId(e.target.value)}>
          <option value="">{stock('choose')}</option>
          {read.data.map(row=><option key={row.id} dir="auto" value={row.id}>{title(row)}</option>)}
        </select>
      </label>
      {selected&&<><strong><bdi>{title(selected)}</bdi></strong>
        <ClientRecords key={id} scope={selected} busy={busy} setBusy={setBusy} pending={pending} setPending={setPending}/>
      </>}</>:<p role="status">{label('noSites')}</p>}
    </Result>
  </section>;
}

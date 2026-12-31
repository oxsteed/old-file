import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import axios from '../../api/axios';
import { useFulfillmentRead, viewerScope } from '../../components/logistics/fulfillmentReads';
import DockPlanEditor from './DockPlanEditor';
import HubDockActions,{useHubDockText} from './hub/HubDockActions';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/DockScheduling.css';

const endpoint='/logistics/dock-scheduling/';
const labels= t => key => t('logistics.dock.'+key);
const localDay=zone=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone||'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const pretty=(value,zone,lang)=>new Intl.DateTimeFormat(lang,{timeZone:zone,hourCycle:'h23',
  hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset'}).format(new Date(value));
const timeRange=(v,zone,lang)=>pretty(v.start,zone,lang)+' – '+pretty(v.end,zone,lang);
const hasTime=row=>[row?.start,row?.end].every(v=>typeof v==='string'&&Number.isFinite(Date.parse(v)));

function Read({state,children}) {
  const {t}=useTranslation();
  if (state.status==='loading') return <p role="status">{t('logistics.modal.loading')}</p>;
  if (state.status!=='ready') return <div role="alert">
    <p>{t('logistics.warehousing.error')}</p>
    <button data-track-private type="button" className="lx-btn-secondary" onClick={state.refresh}>{t('logistics.custody.retry')}</button>
  </div>;
  return children;
}

export function DayGrid({board,mode,choose,chooseOperations}) {
  const {t,i18n}=useTranslation();
  const l=labels(t),op=useHubDockText();
  const staff=mode==='operator';
  const doors=[...new Set([...(staff?board.doors:[]),...board.appointments.map(a=>a.door)])];
  return <section className="dy-day" aria-label={l('calendar')}>
    <h3>{l('calendar')}</h3>
    {!board.appointments.length&&<p role="status">{l('empty')}</p>}
    <div className="dy-grid">
      {doors.map(door=><section className="dy-column" key={door}>
        <h4>{l('door')} <bdi>{door}</bdi></h4>
        {board.appointments.filter(a=>a.door===door).map(row=><article key={row.id} className="dy-card">
          <strong><bdi>{timeRange(row,board.zone,i18n.language)}</bdi></strong>
          <div><bdi>{row.load}</bdi> · <bdi>{row.carrier}</bdi></div>
          {chooseOperations&&<div className="dy-actions"><button data-track-private type="button" className="lx-btn-secondary" onClick={()=>chooseOperations(row)}>{op('actions')}</button></div>}
          {row.future&&<div className="dy-actions">
            {[staff?'reassign':'reschedule','cancel'].map(kind=><button data-track-private type="button" className="lx-btn-secondary"
              key={kind} onClick={()=>choose({kind,row})}>{l(kind)}</button>)}
          </div>}
        </article>)}
      </section>)}
    </div>
  </section>;
}

// Large read-only schedule signage. Never infer physical truck presence,
// dwell or no-shows from a reservation; no carrier or request IDs displayed.
export function FloorDisplay({snapshot,warehouse}) {
  const {t,i18n}=useTranslation();
  const l=labels(t);
  const observed=new Intl.DateTimeFormat(i18n.language,{timeZone:snapshot.zone||'UTC',
    dateStyle:'medium',timeStyle:'medium'}).format(new Date(snapshot.asOf));
  return <section className="dy-floor" aria-label={l('floorTitle')}>
    <header className="dy-floor-heading">
      <h3>{l('floorTitle')}</h3>
      <p>{l('floorReadOnly')}{warehouse&&<> · <bdi>{warehouse}</bdi></>}</p>
      <p role="status">{l('floorAsOf')}: <bdi>{observed}</bdi> · <bdi dir="ltr">{snapshot.zone||'UTC'}</bdi></p>
    </header>
    <p className="dy-floor-hint">{l('floorHint')}</p>
    {!snapshot.hasPlan&&<p role="status">{l('closed')}</p>}
    {!snapshot.appointments.length&&<p role="status">{l('floorEmpty')}</p>}
    <div className="dy-floor-grid">
      {snapshot.doors.map(door=><section className="dy-floor-door" key={door}>
        <h4>{l('door')} <bdi>{door}</bdi></h4>
        {snapshot.appointments.filter(row=>row.door===door).map(row=><article
          className="dy-floor-card" key={JSON.stringify([row.door,row.start,row.end])}>
          <strong><bdi>{timeRange(row,snapshot.zone,i18n.language)}</bdi></strong>
          <div><bdi>{row.load}</bdi></div>
          <span className={'dy-floor-window dy-floor-'+row.window}>{l('floor_'+row.window)}</span>
        </article>)}
        {!snapshot.appointments.some(row=>row.door===door)&&<p>{l('floorEmpty')}</p>}
      </section>)}
    </div>
    <p className="dy-floor-hint">{l('floorMetricsUnavailable')}</p>
  </section>;
}

function FloorRoom({scope}) {
  const {t}=useTranslation();
  const l=labels(t);
  const base=endpoint+'operator/'+scope.id;
  const load=useCallback(async()=>{
    const data=(await axios.post(base+'/floor',{}, {timeout:8000})).data?.data;
    if (data?.id!==scope.id || typeof data.hasPlan!=='boolean' ||
      typeof data.day!=='string' || typeof data.asOf!=='string' || !Number.isFinite(Date.parse(data.asOf)) ||
      (data.zone!==null&&typeof data.zone!=='string') ||
      !Array.isArray(data.doors)||!data.doors.every(d=>typeof d==='string')||
      !Array.isArray(data.appointments)||!data.appointments.every(row=>hasTime(row)&&
        typeof row.door==='string'&&typeof row.load==='string'&&data.doors.includes(row.door)&&
        ['upcoming','reserved','elapsed'].includes(row.window)&&Date.parse(row.end)>Date.parse(row.start))) throw Error('Invalid floor display');
    if ((!data.zone&&(data.hasPlan||data.appointments.length))) throw Error('Missing warehouse zone');
    if (data.zone) new Intl.DateTimeFormat('en',{timeZone:data.zone});
    return data;
  },[base,scope.id]);
  const state=useFulfillmentRead(base,load);
  const {status,refresh}=state;
  const [lastReady,setLastReady]=useState(null);
  useEffect(()=>{
    if (status==='ready') setLastReady(state.data);
    else if (status!=='loading') setLastReady(null);
  },[status,state.data]);
  // Preserve a visibly timestamped snapshot briefly while polling; any
  // failed response clears it. This room is keyed by grant and viewer.
  const snapshot=status==='ready'?state.data:status==='loading'?lastReady:null;
  // Schedule the next read only after the previous read has settled. Scope
  // changes unmount this room and useFulfillmentRead discards old responses.
  useEffect(()=>{
    if (status==='loading') return undefined;
    const timer=setTimeout(refresh,30000);
    return ()=>clearTimeout(timer);
  },[status,refresh]);
  return <>
    <div className="dy-toolbar">
      <p>{l('floorRefreshHint')}</p>
      <button data-track-private type="button" className="lx-btn-secondary" disabled={status==='loading'} onClick={refresh}>
        {t('logistics.custody.refresh')}
      </button>
    </div>
    {snapshot?<div aria-busy={status==='loading'}>
      {status==='loading'&&<p role="status">{t('logistics.modal.loading')}</p>}
      <FloorDisplay snapshot={snapshot} warehouse={scope.warehouse}/>
    </div>:<Read state={state}/>}
  </>;
}

function Slots({base,board,action,load,day,windowId,send}) {
  const {t,i18n}=useTranslation();
  const l=labels(t);
  const {row,kind}=action;
  const [start,setStart]=useState('');
  const [door,setDoor]=useState('');
  const readSlots=useCallback(async()=>{
    const data=(await axios.post(base+'/slots',{load,day,windowId,appointmentId:row?.id||null})).data?.data;
    if (data?.id!==board.id || data.day!==day || data.load!==load || data.zone!==board.zone ||
      !Array.isArray(data.slots)||!data.slots.every(s=>s?.planId&&s.door&&hasTime(s))) throw Error('Invalid slots');
    return data.slots;
  },[base,board.id,board.zone,day,load,row,windowId]);
  const state=useFulfillmentRead(JSON.stringify([base,day,load,windowId,row?.expected]),readSlots);
  const options=state.data||[];
  const times=[...new Map(options.map(slot=>[slot.start,slot])).values()];
  const selected=options.find(s=>s.start===start&&s.door===door);
  return <Read state={state}>
    {!options.length?<p role="status">{l('noSlots')}</p>:<>
      <div className="dy-fields">
        <label>{l('time')}
          <select name="start" value={start} onChange={e=>{setStart(e.target.value);setDoor('');}}>
            <option value="">—</option>
            {times.map(s=><option key={s.start} value={s.start}>{timeRange(s,board.zone,i18n.language)}</option>)}
          </select>
        </label>
        <label>{l('door')}
          <select name="door" disabled={!start} value={door} onChange={e=>setDoor(e.target.value)}>
            <option value="">—</option>
            {options.filter(s=>s.start===start).map(s=><option key={s.door} value={s.door}>{s.door}</option>)}
          </select>
        </label>
      </div>
      {selected&&<p><bdi>{day} · {timeRange(selected,board.zone,i18n.language)} · {door}</bdi></p>}
      <button data-track-private type="button" className="lx-btn-primary" disabled={!selected} onClick={()=>send({
        kind,day,load,start,door,planId:selected.planId,...(row?{appointmentId:row.id,expected:row.expected}:{windowId}),
      })}>{l(kind)}</button>
    </>}
  </Read>;
}

function Change({base,board,action,send,close}) {
  const {t,i18n}=useTranslation();
  const l=labels(t);
  const {row,kind}=action;
  const [day,setDay]=useState(board.day);
  const [load,setLoad]=useState(row?.load||'');
  const [windowId,setWindow]=useState(row?.windowId||null);
  const heading=useRef(null);
  useEffect(()=>{heading.current?.focus();},[]);
  const inbound=board.loads.find(v=>v.code===load)?.flow==='inbound';
  return <section className="dy-change">
    <h3 ref={heading} tabIndex={-1}>{l(kind)}</h3>
    {row&&<p><bdi>{row.carrier} · {row.load} · {row.door} · {timeRange(row,board.zone,i18n.language)}</bdi></p>}
    {kind==='cancel'?<>
      <p>{l('cancelHint')}</p>
      <button data-track-private type="button" className="lx-btn-primary"
        onClick={()=>send({kind,appointmentId:row.id,expected:row.expected})}>{l('confirm')}</button>
    </>:<>
      {kind==='reschedule'&&<label>{l('newDay')}
        <input type="date" required name="newDay" value={day} onChange={e=>setDay(e.target.value)}/></label>}
      {kind==='book'&&<label>{l('load')}
        <select name="load" value={load} onChange={e=>{setLoad(e.target.value);setWindow(null);}}>
          <option value="">—</option>
          {board.loads.map(v=><option value={v.code} key={v.code}>{v.code} · {l(v.flow)} · {v.minutes} {l('min')}</option>)}
        </select>
      </label>}
      {kind==='book'&&inbound&&board.intents.length>0&&<label>{l('intent')}
        <select name="intent" value={windowId||''} onChange={e=>setWindow(e.target.value||null)}>
          <option value="">{l('independent')}</option>
          {board.intents.map(v=><option value={v.id} key={v.id}>{v.code} · {timeRange(v,board.zone,i18n.language)}</option>)}
        </select>
      </label>}
      {day&&load&&<Slots key={JSON.stringify([day,load,windowId])} {...{base,board,action,day,load,windowId,send}}/>}
    </>}
    <button data-track-private className="lx-btn-secondary" type="button" onClick={close}>{l('back')}</button>
  </section>;
}

function Schedule({scope,mode,locked,setLocked,initialDay,operational=false}) {
  const {t}=useTranslation();
  const l=labels(t);
  const base=endpoint+mode+'/'+scope.id;
  const [day,setDay]=useState(()=>initialDay||localDay(scope.zone));
  const [action,choose]=useState(null);
  const [opsContext,setOpsContext]=useState(null);
  const [message,notify]=useState('');
  const [pending,retain]=useState(null);
  const sending=useRef(false);
  const fetchDay=useCallback(async()=>{
    const data=(await axios.post(base+'/board',{day})).data?.data;
    if (data?.id!==scope.id||data.day!==day||!['appointments','intents','doors','loads'].every(k=>Array.isArray(data[k]))
      || !data.appointments.every(a=>a?.id&&a.expected&&a.door&&hasTime(a)) || !data.intents.every(hasTime)
      || (data.planId&&!data.zone)) throw Error('Invalid calendar');
    if (operational&&mode==='operator'&&(!data.operational||!['canArrive','canOperate','canStageYard'].every(k=>typeof data.operational[k]==='boolean')||!Array.isArray(data.operational.spots)||!data.operational.spots.every(v=>typeof v==='string')||!Array.isArray(data.operational.arrivals)||!data.operational.arrivals.every(a=>a.appointmentId&&a.arrivalId&&a.placementId&&typeof a.recordedAt==='string'&&Number.isFinite(Date.parse(a.recordedAt))))) throw Error('Invalid operational board');
    return data;
  },[base,scope.id,day,operational,mode]);
  const read=useFulfillmentRead(base+day,fetchDay,!!day);
  const board=read.data;
  async function send(values) {
    if (sending.current) return;
    const body=values.requestId?values:{...values,requestId:crypto.randomUUID()};
    sending.current=true;setLocked(true);notify('');
    try {
      const ack=(await axios.post(base+'/commands',body)).data?.data;
      if (!ack?.eventId||typeof ack.replay!=='boolean') throw Error('Missing response');
      retain(null);choose(null);notify('saved');
      const next=body.day||(body.kind==='publish'?body.first:day);
      if (day===next) await read.refresh();
      else setDay(next);
      setLocked(false);
    } catch (error) {
      const status=error.response?.status;
      if (!status || status>=500 || status===408) {
        retain(body);notify('uncertain');
      } else {
        retain(null);notify(status===400?'check':'changed');
        if (status!==400) {choose(null);await read.refresh();}
        setLocked(false);
      }
    } finally {sending.current=false;}
  }
  const openOperations=row=>{setOpsContext({board,row});setLocked(true);};
  const closeOperations=()=>{setOpsContext(null);setLocked(false);read.refresh();};
  return <>
    {message&&<p role={message==='saved'?'status':'alert'}>{l(message)}</p>}
    {pending&&<button data-track-private type="button" className="lx-btn-primary" onClick={()=>send(pending)}>{t('logistics.custody.retry')}</button>}
    <fieldset disabled={locked} className="dy-main" aria-label={l('calendar')}>
      <div className="dy-toolbar">
        <label>{l('day')}<input name="day" type="date" value={day}
          onChange={e=>{setDay(e.target.value);choose(null);notify('');}}/></label>
        <button data-track-private type="button" className="lx-btn-secondary" disabled={!day} onClick={()=>{choose(null);read.refresh();}}>
          {t('logistics.custody.refresh')}
        </button>
      </div>
      {day&&<Read state={read}>
        {board&&<>
          {board.zone&&<p>{l('local')} · <bdi dir="ltr">{board.zone}</bdi></p>}
          {!board.planId&&<p role="status">{l('closed')}</p>}
          {board.setup&&<DockPlanEditor key={board.revision} board={board} send={send}/>}
          {!action&&mode==='carrier'&&board.loads.length>0&&
            <button data-track-private type="button" className="lx-btn-primary" onClick={()=>choose({kind:'book'})}>{l('new')}</button>}
          {action?<Change {...{base,board,action,send}} close={()=>choose(null)}/>:
            <DayGrid board={board} mode={mode} choose={choose} chooseOperations={operational&&mode==='operator'&&board.operational?.canArrive?openOperations:undefined}/>}
        </>}
      </Read>}
    </fieldset>
    {opsContext&&<HubDockActions key={opsContext.row.id} base={base} {...opsContext} setLocked={()=>{}} close={closeOperations}/>}
  </>;
}

function Workspace({mode,initialDay,operational}) {
  const {t}=useTranslation();
  const l=labels(t);
  const [grant,setGrant]=useState('');
  const [locked,setLocked]=useState(false);
  const [floor,setFloor]=useState(false);
  const load=useCallback(async()=>{
    const rows=(await axios.get(endpoint+mode)).data?.data;
    if (!Array.isArray(rows)||!rows.every(r=>r.id&&r.warehouse&&r.operator_name)) throw Error('Invalid access list');
    return rows;
  },[mode]);
  const read=useFulfillmentRead(mode,load);
  const scope=read.data?.find(r=>r.id===grant);
  return <section className="dy-room logistics-experience" data-track-private aria-label={l(mode)}>
    <h2>{l(mode)}</h2>
    <Read state={read}>
      {read.data?.length?!(floor&&scope&&mode==='operator')&&<label>{l('scope')}
        <select name="grant" value={grant} disabled={locked} onChange={e=>{setGrant(e.target.value);setFloor(false);}}>
          <option value="">—</option>
          {read.data.map(r=><option key={r.id} value={r.id} dir="auto">
            {[r.warehouse,r.operator_name,r.client_name||t('logistics.custody.house'),r.carrier_name].filter(Boolean).join(' / ')}
          </option>)}
        </select>
      </label>:<p role="status">{l('none')}</p>}
      {scope&&mode==='operator'&&<div className="dy-toolbar">
        <button data-track-private type="button" className="lx-btn-secondary" disabled={locked}
          onClick={()=>setFloor(v=>!v)}>{floor?l('floorExit'):l('floorEnter')}</button>
      </div>}
      {scope&&(floor&&mode==='operator'?<FloorRoom key={grant} scope={scope}/>:
        <Schedule key={grant} {...{scope,mode,locked,setLocked,initialDay,operational}}/>)}
    </Read>
  </section>;
}

// Caller selects the surface only. The authenticated API grants access.
// Keep out of navigation and route tables pending isolated acceptance.
export default function DockScheduling({mode,initialDay,operational=false}) {
  const {user}=useAuth();
  if (!user?.id||!['carrier','operator'].includes(mode)) return null;
  return <Workspace key={JSON.stringify([viewerScope(user),user.country,mode])} mode={mode} initialDay={initialDay} operational={operational}/>;
}

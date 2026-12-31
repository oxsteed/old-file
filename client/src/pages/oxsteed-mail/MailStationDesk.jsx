import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {useAuth} from '../../context/AuthContext';
import SectionLoadError from '../../components/SectionLoadError';
const base='/parcels/mail/station';
export default function MailStationDesk({mode='operator'}){
  const {user}=useAuth();
  if(mode==='admin'&&!['admin','super_admin'].includes(user?.role))return null;
  return <Desk key={(user?.id||'none')+':'+mode} adminMode={mode==='admin'}/>;
}
function Desk({adminMode}){
  const {t}=useTranslation();
  const tr=(key,opts)=>t('mailStation.'+key,opts);
  const [stations,setStations]=useState(null),[selected,setSelected]=useState(''),[desk,setDesk]=useState(null),[err,setErr]=useState(false),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [codes,setCodes]=useState(''),[attest,setAttest]=useState(false),[choices,setChoices]=useState({}),[confirm,setConfirm]=useState({}),[intake,setIntake]=useState({}),[pickup,setPickup]=useState({}),[proposals,setProposals]=useState(null),[adminCursor,setAdminCursor]=useState(null);
  const generation=useRef(0),running=useRef(false);
  const loadStations=async()=>{try{const {data}=await api.get(base);setStations(data.stations);setErr(false);}catch{setErr(true);}};
  useEffect(()=>{if(!adminMode)loadStations();},[adminMode]);
  async function load(id=selected,after=null,version=generation.current){
    if(!id)return;
    try{const {data}=await api.get(base+'/'+id,{params:{after}});
      if(version!==generation.current)return;
      setDesk(prev=>after&&prev?{...data,queue:[...prev.queue,...data.queue.filter(r=>!prev.queue.some(p=>p.id===r.id))]}:data);
      if(!after){setCodes((data.proposal?.slot_codes||data.slots.filter(s=>s.active).map(s=>s.code)).join('\n'));setAttest(false);}
      setErr(false);
    }catch{if(version===generation.current)setErr(true);}
  }
  useEffect(()=>{generation.current++;setDesk(null);setChoices({});setConfirm({});setIntake({});setPickup({});setNotice('');setErr(false);if(selected)load(selected,null,generation.current);},[selected]);
  async function loadProposals(after=null){
    try{const {data}=await api.get(base+'/admin/proposals',{params:{after}});
      setProposals(prev=>after?[...(prev||[]),...data.proposals]:data.proposals);setAdminCursor(data.nextCursor);setErr(false);
    }catch{setErr(true);}
  }
  useEffect(()=>{if(adminMode)loadProposals();},[adminMode]);
  async function mutate(path,body,refresh){
    if(running.current)return;running.current=true;setBusy(true);setNotice('');
    const v=generation.current;
    try{await api.post(path,body);if(v===generation.current){setNotice(tr('saved'));await refresh();}}
    catch(e){if(v===generation.current)setNotice(tr('errors.'+(e.response?.data?.code||'failed'),{defaultValue:tr('failed')}));}
    finally{running.current=false;setBusy(false);}
  }
  const canonical=(row,name,body={})=>mutate('/parcels/shipments/'+row.id+'/'+name,body,async()=>{setPickup(prev=>({...prev,[row.id]:''}));setIntake(prev=>({...prev,[row.id]:{}}));await load(selected);});
  const action=(name,body)=>mutate(base+'/'+selected+'/'+name,body,()=>load(selected));
  const invalidSlot=desk?.slots?.filter(s=>s.active&&!s.placement_id)||[];
  return <section className="parcel-panel" aria-label={tr('title')} data-track-private>
    <h2>{tr('title')}</h2><p>{tr('scope')}</p>
    {notice&&<p role="status">{notice}</p>}
    {err&&<SectionLoadError onRetry={()=>adminMode?loadProposals():selected?load():loadStations()}/>}
    {adminMode?<div>
      <h3>{tr('pendingProposals')}</h3>
      {proposals?.length===0&&<p>{tr('none')}</p>}
      {proposals?.map(p=><article key={p.id}><h4>{p.name} · {p.tier}</h4><p>{p.territory} · {tr('capacity',{count:p.slot_codes.length})}</p>
        <p>{p.slot_codes.join(', ')}</p><label><input type="checkbox" checked={!!confirm[p.id]} onChange={e=>setConfirm(c=>({...c,[p.id]:e.target.checked}))}/>{tr('verifyReadiness')}</label>
        <button type="button" disabled={busy||!p.verified||!confirm[p.id]} onClick={()=>mutate(base+'/admin/'+p.station_id+'/proposals/'+p.id+'/decision',{approve:true,readinessVerified:true},()=>loadProposals())}>{tr('approve')}</button>
        <button type="button" disabled={busy} onClick={()=>mutate(base+'/admin/'+p.station_id+'/proposals/'+p.id+'/decision',{approve:false},()=>loadProposals())}>{tr('reject')}</button>
      </article>)}{adminCursor&&<button type="button" disabled={busy} onClick={()=>loadProposals(adminCursor)}>{tr('more')}</button>}
    </div>:<>
      <label>{tr('chooseStation')}<select aria-label={tr('chooseStation')} value={selected} disabled={busy||!stations} onChange={e=>setSelected(e.target.value)}><option value="">{tr('chooseStation')}</option>{stations?.map(s=><option key={s.id} value={s.id}>{s.name} · {s.tier}</option>)}</select></label>
      {stations?.length===0&&<p>{tr('noStations')}</p>}
      {selected&&!desk&&!err&&<p role="status">{tr('loading')}</p>}
      {desk&&<>
        <h3>{desk.station.name} · {desk.station.tier}</h3>
        <p>{tr('capacity',{count:desk.capacity})} · {tr('occupied',{count:desk.occupied})}</p>
        <p>{desk.proposal?tr('proposalStatus',{status:tr('proposal.'+desk.proposal.status)}):tr('notApproved')}</p>
        <form onSubmit={e=>{e.preventDefault();action('proposals',{revision:desk.proposal?.revision||0,slotCodes:codes.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),readinessAttested:attest});}}>
          <label>{tr('slotCodes')}<textarea value={codes} disabled={busy||!desk.canPropose} onChange={e=>setCodes(e.target.value)} rows={4} maxLength={64000} placeholder="R1/S1/01"/></label>
          <label><input type="checkbox" checked={attest} disabled={busy||!desk.canPropose} onChange={e=>setAttest(e.target.checked)}/>{tr('attestReadiness')}</label>
          <button type="submit" disabled={busy||!attest||!codes.trim()||!desk.canPropose}>{tr('propose')}</button>
        </form>
        <h3>{tr('queueTitle')}</h3>
        {desk.queue.length===0&&<p>{tr('none')}</p>}
        {desk.queue.map(row=><article key={row.id}>
          <strong>{row.tracking_code}</strong> · {tr('queue.'+row.queue)} {row.storage_hold_expired&&<strong role="status"> · {tr('holdExpired')}</strong>}
          {row.canPlace&&<><label>{tr('slot')}<select aria-label={tr('slot')} value={choices[row.id]||''} onChange={e=>setChoices(c=>({...c,[row.id]:e.target.value}))} disabled={busy}><option value="">{tr('slot')}</option>{invalidSlot.map(s=><option key={s.id} value={s.id}>{s.code}</option>)}</select></label><button type="button" disabled={busy||!choices[row.id]} onClick={()=>action('place',{shipmentId:row.id,slotId:choices[row.id],currentPlacementId:row.placement_id||null})}>{tr(row.placement_id?'move':'assign')}</button></>}
          {!row.canPlace&&row.placement_id&&<><label><input type="checkbox" checked={!!confirm[row.placement_id]} onChange={e=>setConfirm(c=>({...c,[row.placement_id]:e.target.checked}))}/>{tr('confirmRemoval')}</label><button type="button" disabled={busy||!confirm[row.placement_id]} onClick={()=>action('release',{placementId:row.placement_id,physicalRemovalConfirmed:true})}>{tr('release')}</button></>}
          {row.queue==='intake'&&<fieldset><legend>{tr('intakeTitle')}</legend>
            <label>{tr('weightGrams')}<input type="number" min="1" max="500000" step="1" value={intake[row.id]?.weight||''} onChange={e=>setIntake(p=>({...p,[row.id]:{...p[row.id],weight:e.target.value}}))}/></label>
            <label><input type="checkbox" checked={!!intake[row.id]?.inspected} onChange={e=>setIntake(p=>({...p,[row.id]:{...p[row.id],inspected:e.target.checked}}))}/>{tr('inspectParcel')}</label>
            <button type="button" disabled={busy||!intake[row.id]?.inspected||!Number.isInteger(Number(intake[row.id]?.weight))||Number(intake[row.id]?.weight)<1||Number(intake[row.id]?.weight)>500000} onClick={()=>canonical(row,'intake',{actualWeightGrams:Number(intake[row.id].weight),contentsCategory:row.contents_category})}>{tr('intakeAction')}</button>
          </fieldset>}
          {['receipt','dispatch'].includes(row.queue)&&<button type="button" disabled={busy} onClick={()=>canonical(row,'confirm-handoff')}>{tr(row.queue==='receipt'?'confirmReceipt':'confirmDispatch')}</button>}
          {row.queue==='pickup'&&!row.pending_handoff&&<fieldset><legend>{tr('pickupTitle')}</legend><label>{tr('pickupCode')}<input type="password" autoComplete="off" data-track-private maxLength={32} value={pickup[row.id]||''} onChange={e=>setPickup(p=>({...p,[row.id]:e.target.value}))}/></label><button type="button" disabled={busy||!pickup[row.id]?.trim()} onClick={()=>canonical(row,'deliver',{pickupCode:pickup[row.id].trim()})}>{tr('completePickup')}</button></fieldset>}
          {row.queue==='exception'&&<p>{tr('canonicalActions')}</p>}
        </article>)}{desk.nextCursor&&<button type="button" disabled={busy} onClick={()=>load(selected,desk.nextCursor)}>{tr('more')}</button>}
        <h3>{tr('storageTitle')}</h3>
        {desk.slots.map(s=><article key={s.id}><strong>{s.code}</strong> · {tr(s.placement_id?'slotOccupied':'slotAvailable')}
          {s.placement_id&&<><p>{tr('observed',{state:tr('observation.'+(s.observed_state||'unchecked'))})}</p>
            <button type="button" disabled={busy} onClick={()=>action('observe',{placementId:s.placement_id,state:'present'})}>{tr('present')}</button>
            <button type="button" disabled={busy} onClick={()=>action('observe',{placementId:s.placement_id,state:'missing'})}>{tr('missing')}</button></>}
        </article>)}
        <h3>{tr('releasesTitle')}</h3>{desk.releases.map(r=><p key={r.id}>{r.tracking_code} · {r.code} · {tr('releaseReason.'+r.release_reason)} · {new Date(r.released_at).toLocaleString()}</p>)}
      </>}
    </>}
  </section>;
}

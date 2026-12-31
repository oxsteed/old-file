import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../../api/axios';
const keys=['actions','arrival','recordArrival','physical','arrived','scheduled','dock','yard','door_assigned','at_door','in_progress','completed','departed','spot_assigned','parked','spot_cleared','spot','noSpots','refresh','retry','saved','uncertain','changed','closed','attested','arrivalTime','dwell','service','parking','seconds'];
const copy={
 en:['Physical operations','Gate arrival','Record observed arrival','Record only a physical event you personally observed. A booking is not arrival evidence.','Arrived','Scheduled only','Dock operation','Yard staging','Assign booked door','At door','Start service','Complete service','Record departure','Assign yard spot','Record parked','Record spot cleared','Provisioned yard spot','No yard spots are configured','Refresh','Retry the same operation','Recorded','Result uncertain. Retry the same request before changing appointments.','Could not record. Refresh and check current evidence.','Close','Staff-attested evidence','Arrival recorded','Dwell','Service time','Parking time','seconds'],
 fr:['Opérations physiques','Arrivée au portail','Enregistrer l’arrivée observée','Enregistrez uniquement un événement physique observé personnellement. Une réservation ne prouve pas l’arrivée.','Arrivé','Planifié uniquement','Opération au quai','Mise en attente dans la cour','Attribuer la porte réservée','Au quai','Commencer le service','Terminer le service','Enregistrer le départ','Attribuer une place','Enregistrer le stationnement','Enregistrer la libération de la place','Place configurée','Aucune place de cour configurée','Actualiser','Réessayer la même opération','Enregistré','Résultat incertain. Réessayez la même demande avant de changer de rendez-vous.','Échec de l’enregistrement. Actualisez et vérifiez les preuves.','Fermer','Preuve attestée par le personnel','Arrivée enregistrée','Temps de présence','Temps de service','Temps stationné','secondes'],
 ht:['Operasyon fizik','Arive nan baryè','Anrejistre arive ou obsève','Anrejistre sèlman yon evènman fizik ou te wè pèsonèlman. Rezèvasyon pa prèv arive.','Rive','Sèlman pwograme','Operasyon waf','Estasyònman nan lakou','Bay pòt waf rezève a','Nan pòt waf la','Kòmanse sèvis','Fini sèvis','Anrejistre depa','Bay plas lakou','Anrejistre pakin','Anrejistre plas libere','Plas lakou prepare','Pa gen plas lakou konfigire','Rafrechi','Re-eseye menm operasyon an','Anrejistre','Rezilta ensèten. Re-eseye menm demann lan anvan chanje randevou.','Pa t ka anrejistre. Rafrechi epi verifye prèv aktyèl la.','Fèmen','Prèv anplwaye ateste','Arive anrejistre','Tan pase','Tan sèvis','Tan pake','segonn'],
 es:['Operaciones físicas','Llegada a la entrada','Registrar llegada observada','Registra solo el evento físico que observaste personalmente. Una reserva no prueba la llegada.','Llegó','Solo programado','Operación de muelle','Espera en patio','Asignar puerta reservada','En la puerta','Iniciar servicio','Completar servicio','Registrar salida','Asignar plaza del patio','Registrar estacionado','Registrar plaza liberada','Plaza configurada','No hay plazas de patio configuradas','Actualizar','Reintentar la misma operación','Registrado','Resultado incierto. Reintenta la misma solicitud antes de cambiar de cita.','No se pudo registrar. Actualiza y verifica las pruebas.','Cerrar','Evidencia atestiguada por el personal','Llegada registrada','Tiempo de permanencia','Tiempo de servicio','Tiempo estacionado','segundos'],
 ar:['العمليات الفعلية','الوصول إلى البوابة','سجّل الوصول المرصود','سجّل فقط حدثًا فعليًا شاهدته بنفسك. الحجز ليس دليل وصول.','وصل','مجدول فقط','عملية الرصيف','الانتظار في الساحة','عيّن الباب المحجوز','عند الباب','ابدأ الخدمة','أكمل الخدمة','سجّل المغادرة','عيّن موقف الساحة','سجّل الوقوف','سجّل إخلاء الموقف','موقف مجهز','لا توجد مواقف ساحة مجهزة','تحديث','أعد محاولة العملية نفسها','تم التسجيل','النتيجة غير مؤكدة. أعد محاولة الطلب نفسه قبل تغيير الموعد.','تعذر التسجيل. حدّث وتحقق من الأدلة الحالية.','إغلاق','دليل يشهد به الموظف','تم تسجيل الوصول','مدة البقاء','مدة الخدمة','مدة الوقوف','ثانية']
};
export function useHubDockText(){const {i18n}=useTranslation(),lang=(i18n.resolvedLanguage||i18n.language||'en').split('-')[0];return k=>(copy[lang]||copy.en)[keys.indexOf(k)]||k;}
const doorNext={arrived:'door_assigned',door_assigned:'at_door',at_door:'in_progress',in_progress:'completed',completed:'departed'};
const yardNext={arrived:'spot_assigned',spot_assigned:'parked',parked:'spot_cleared'};
export default function HubDockActions({base,board,row,setLocked,onChanged,close}){
 const l=useHubDockText(),caps=board.operational;
 const [arrival,setArrival]=useState(()=>caps.arrivals.find(a=>a.appointmentId===row.id&&a.placementId===row.expected)||null);
 const [door,setDoor]=useState(null),[yard,setYard]=useState(null),[spot,setSpot]=useState('');
 const [status,setStatus]=useState(''),[pending,setPending]=useState(null),[busy,setBusy]=useState(false),[version,refresh]=useState(0);
 const running=useRef(false),alive=useRef(false);
 useEffect(()=>{const a=new AbortController();alive.current=true;setDoor(null);setYard(null);
  const get=async(type,expected,set)=>{try{const r=(await api.post(base+'/'+type+'-summary',{appointmentId:row.id},{signal:a.signal})).data.data;
    if(!a.signal.aborted&&r.id===board.id&&r.appointmentId===row.id&&r.placementId===row.expected&&expected.includes(r.state))set(r);
  }catch{if(!a.signal.aborted)setStatus('changed')}};
  if(caps.canOperate)get('operation',['scheduled','arrived','door_assigned','at_door','in_progress','completed','departed'],setDoor);
  if(caps.canStageYard)get('yard',['scheduled','arrived','spot_assigned','parked','spot_cleared'],setYard);
  return()=>{alive.current=false;a.abort()};
 },[base,row.id,row.expected,board.id,caps.canOperate,caps.canStageYard,version]);
 async function send(route,body){
  if(running.current)return;running.current=true;setBusy(true);setLocked(true);setStatus('');
  try{const ack=(await api.post(base+'/'+route,body)).data.data;
   if(ack?.appointmentId!==row.id||ack?.placementId!==row.expected||typeof ack.replay!=='boolean'||!ack.eventId)throw Error('uncertain');
   if(!alive.current)return;
   if(route==='arrival')setArrival({appointmentId:row.id,placementId:row.expected,arrivalId:ack.eventId,recordedAt:ack.recordedAt});
   setPending(null);setStatus('saved');refresh(n=>n+1);await onChanged?.();setLocked(false);
  }catch(e){if(!alive.current)return;const code=e.response?.status;
   if(!code||code>=500||code===408){setPending({route,body});setStatus('uncertain');}
   else{setPending(null);setStatus('changed');refresh(n=>n+1);await onChanged?.();setLocked(false);}
  }finally{running.current=false;if(alive.current)setBusy(false)}
 }
 const next=(type,state,event,extra)=>{if(!state||!door&&!yard)return;send(type,{requestId:crypto.randomUUID(),appointmentId:row.id,arrivalId:state.arrivalId,expected:state.expected,stage:event,...extra})};
 const currentArrival=arrival||[door,yard].find(s=>s?.arrivalId&&s?.state!=='scheduled');
 const nextDoor=doorNext[door?.state],nextYard=yardNext[yard?.state];
 const yardBlocking=['spot_assigned','parked'].includes(yard?.state);
 const doorBlocking=door&&door.state!=='scheduled'&&door.state!=='arrived';
 return <section data-track-private className="dy-change" aria-label={l('actions')}><h3>{l('actions')}</h3>
 <p><bdi>{row.carrier} · {row.load} · {row.door}</bdi></p><p>{l('physical')}</p>
 {status&&<p role={status==='saved'?'status':'alert'}>{l(status)}</p>}
 {pending&&<button data-track-private type="button" className="lx-btn-primary" disabled={busy} onClick={()=>send(pending.route,pending.body)}>{l('retry')}</button>}
 <fieldset disabled={busy||!!pending}>
 <h4>{l('arrival')}</h4>
 {currentArrival?<p role="status">{l('attested')} · {l('arrived')} · <time>{currentArrival.recordedAt||currentArrival.arrivalRecordedAt}</time></p>:<>
 <p>{l('scheduled')}</p>{caps.canArrive&&<button data-track-private type="button" className="lx-btn-primary" onClick={()=>send('arrival',{requestId:crypto.randomUUID(),appointmentId:row.id,expected:row.expected})}>{l('recordArrival')}</button>}</>}
 {caps.canStageYard&&<section><h4>{l('yard')}</h4>
 {yard&&<><p role="status">{l(yard.state)} {yard.spot&&<bdi>· {yard.spot}</bdi>}</p>
 {yard.parkingSeconds!==null&&<p>{l('parking')} · <bdi>{yard.parkingSeconds} {l('seconds')}</bdi></p>}
 {nextYard==='spot_assigned'&&!doorBlocking&&<label>{l('spot')}<select value={spot} onChange={e=>setSpot(e.target.value)}><option value="">—</option>{caps.spots.map(s=><option key={s}>{s}</option>)}</select></label>}
 {nextYard==='spot_assigned'&&!doorBlocking&&!caps.spots.length&&<p>{l('noSpots')}</p>}
 {nextYard&&!doorBlocking&&<button data-track-private type="button" className="lx-btn-primary" disabled={nextYard==='spot_assigned'&&!spot} onClick={()=>next('yard-operation',yard,nextYard,{spot:nextYard==='spot_assigned'?spot:yard.spot})}>{l(nextYard)}</button>}</>}
 </section>}
 {caps.canOperate&&<section><h4>{l('dock')}</h4>
 {door&&<><p role="status">{l(door.state)} · <bdi>{door.assignedDoor||row.door}</bdi></p>
 {door.dwellSeconds!==null&&<p>{l('dwell')} · <bdi>{door.dwellSeconds} {l('seconds')}</bdi></p>}{door.serviceSeconds!==null&&<p>{l('service')} · <bdi>{door.serviceSeconds} {l('seconds')}</bdi></p>}
 {nextDoor&&!yardBlocking&&<button data-track-private type="button" className="lx-btn-primary" onClick={()=>next('operation',door,nextDoor,{door:door.assignedDoor||row.door})}>{l(nextDoor)}</button>}</>}
 </section>}
 <button data-track-private type="button" className="lx-btn-secondary" onClick={()=>{refresh(n=>n+1);onChanged?.();}}>{l('refresh')}</button>
 <button data-track-private type="button" className="lx-btn-secondary" onClick={close}>{l('closed')}</button>
 </fieldset></section>
}

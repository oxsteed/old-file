import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../../../hooks/useAuth';
import api from '../../../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../../../api/authSessionEpoch';
import {collectAdminActionStepup} from '../../../lib/adminActionStepup';

const path='/pricing/admin/pilot-plans';
const keys=['title','intro','service','minimum','maximum','draft','confirm','review','pending','reviewed','stale','self','refresh','error','saved','history','suggested','cost','dock_standalone','pick_pack_order','powered_workstation_hour','procurement_fee_bps','packaging_markup_bps','labor_markup_bps','credit_print_markup_bps','HTG_minor_per_visit','HTG_minor_per_order','HTG_minor_per_hour','basis_points'];
const labels={
 en:['Haiti pilot pricing worksheet','Planning only. Nothing here activates prices, modifies accepted contracts, authorizes payment or adds a charge. Use the independent canonical pricing editors for live terms. Dock and pick/pack scenarios must not double-charge included services.','Service','Minimum','Maximum','Save exact planning draft','I reviewed these exact planning amounts and units; no payment or activation.','Independently review exact draft','Awaiting independent review','Reviewed planning only','Superseded draft','The author cannot review their own draft.','Refresh','Outcome unconfirmed. Refresh before a new action; an exact retry uses the same request ID.','Saved and confirmed by the server','History (latest 20 versions per service)','Unapproved suggested range','Actual cost only; zero markup does not mean a free service.','Standalone dock','Pick and pack / order','Powered workstation / hour','Procurement service fee','Packaging markup','Labor markup','Credit physical print markup','HTG centimes per visit','HTG centimes per order','HTG centimes per hour','Basis points (100 = 1%)'],
 fr:['Feuille de tarification pilote Haïti','Planification uniquement. Rien ici n’active de prix, ne modifie de contrat accepté, n’autorise de paiement ni n’ajoute de frais. Utilisez les éditeurs canoniques pour les tarifs réels. Ne refacturez pas les services de quai ou de préparation déjà inclus.','Service','Minimum','Maximum','Enregistrer le projet exact','J’ai vérifié ces montants et unités ; aucun paiement ni activation.','Examiner indépendamment le projet exact','En attente de validation indépendante','Planification examinée uniquement','Projet remplacé','L’auteur ne peut examiner son propre projet.','Actualiser','Résultat non confirmé. Actualisez avant une nouvelle action ; une relance exacte conserve le même identifiant.','Enregistré et confirmé par le serveur','Historique (20 dernières versions par service)','Fourchette suggérée non approuvée','Coût réel uniquement ; une marge nulle ne signifie pas service gratuit.','Quai seul','Préparation et emballage / commande','Poste équipé / heure','Frais de service d’achat','Marge emballage','Marge main-d’œuvre','Marge impression physique Crédit','Centimes HTG par visite','Centimes HTG par commande','Centimes HTG par heure','Points de base (100 = 1 %)'],
 ht:['Fèy pri pilòt Ayiti','Pou planifikasyon sèlman. Anyen isit la pa aktive pri, chanje kontra aksepte, otorize peman oswa ajoute frè. Sèvi ak editè pri ofisyèl pou kondisyon reyèl. Pa faktire sèvis waf oswa preparasyon ki deja enkli de fwa.','Sèvis','Minimòm','Maksimòm','Anrejistre pwojè egzak','Mwen verifye montan ak inite sa yo; pa gen peman oswa aktivasyon.','Revize pwojè egzak endepandamman','Ap tann revizyon endepandan','Planifikasyon revize sèlman','Pwojè ranplase','Otè a pa ka revize pwòp pwojè li.','Rafrechi','Rezilta pa konfime. Rafrechi anvan nouvo aksyon; menm demann lan kenbe idantifyan li.','Sèvè a anrejistre epi konfime','Istwa (20 dènye vèsyon pou chak sèvis)','Ranje sijere ki pa apwouve','Pri reyèl sèlman; zewo maj pa vle di sèvis gratis.','Waf apa','Preparasyon ak anbalaj / kòmann','Pòs ak kouran / èdtan','Frè sèvis acha','Maj anbalaj','Maj travay','Maj enprime fizik Kredi','Santim HTG pa vizit','Santim HTG pa kòmann','Santim HTG pa èdtan','Pwen baz (100 = 1%)'],
 es:['Hoja de precios piloto de Haití','Solo planificación. Nada activa precios, cambia contratos aceptados, autoriza pagos ni añade cargos. Use los editores canónicos para tarifas reales. No cobre dos veces los servicios incluidos de muelle o preparación.','Servicio','Mínimo','Máximo','Guardar borrador exacto','He revisado los importes y unidades exactos; sin pago ni activación.','Revisar independientemente el borrador exacto','Pendiente de revisión independiente','Solo planificación revisada','Borrador sustituido','El autor no puede revisar su propio borrador.','Actualizar','Resultado no confirmado. Actualice antes de otra acción; el reintento exacto conserva el identificador.','Guardado y confirmado por el servidor','Historial (últimas 20 versiones por servicio)','Rango sugerido no aprobado','Solo coste real; margen cero no significa servicio gratis.','Muelle independiente','Preparación y embalaje / pedido','Puesto con energía / hora','Comisión de servicio de compra','Margen de embalaje','Margen de mano de obra','Margen de impresión física Crédito','Céntimos HTG por visita','Céntimos HTG por pedido','Céntimos HTG por hora','Puntos básicos (100 = 1 %)'],
 ar:['ورقة تخطيط أسعار هايتي التجريبية','للتخطيط فقط. لا يتم تفعيل أسعار أو تعديل عقود مقبولة أو تفويض دفع أو إضافة رسوم هنا. استخدم محررات الأسعار المعتمدة للشروط الفعلية. لا تضاعف رسوم خدمات الرصيف أو التجهيز المشمولة.','الخدمة','الحد الأدنى','الحد الأقصى','احفظ مسودة التخطيط الدقيقة','راجعت المبالغ والوحدات الدقيقة؛ لا دفع أو تفعيل.','راجع المسودة الدقيقة بشكل مستقل','بانتظار مراجعة مستقلة','تمت مراجعة التخطيط فقط','مسودة مستبدلة','لا يمكن للمؤلف مراجعة مسودته.','تحديث','النتيجة غير مؤكدة. حدّث قبل إجراء جديد؛ تستخدم إعادة المحاولة المطابقة المعرف نفسه.','تم الحفظ والتأكيد من الخادم','السجل (آخر 20 إصدارًا لكل خدمة)','نطاق مقترح غير معتمد','التكلفة الفعلية فقط؛ هامش صفري لا يعني خدمة مجانية.','رصيف مستقل','تجهيز وتعبئة / طلب','محطة مزودة بالطاقة / ساعة','رسوم خدمة المشتريات','هامش التغليف','هامش العمالة','هامش طباعة الائتمان المادية','سنتيم HTG لكل زيارة','سنتيم HTG لكل طلب','سنتيم HTG لكل ساعة','نقاط أساس (100 = 1%)']
};
const integer=s=>typeof s==='string'&&/^(0|[1-9][0-9]{0,8})$/.test(s)?Number(s):null;
export default function PilotPlanningPanel(){
 const {user}=useAuth(),{i18n,t:translate}=useTranslation();const t=k=>(labels[(i18n.language||'en').split('-')[0]]||labels.en)[keys.indexOf(k)]||k;
 const authEpoch=currentAuthEpoch();
 return user?.id&&user.role==='super_admin'?<Workspace key={user.id+':'+authEpoch} actor={user.id} {...{authEpoch,t,translate}}/>:null;
}
function Workspace({actor,authEpoch,t,translate}){
 const [data,setData]=useState(null),[service,setService]=useState(''),[min,setMin]=useState(''),[max,setMax]=useState(''),[confirm,setConfirm]=useState(false),[review,setReview]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const active=useRef(true),epoch=useRef(0),locked=useRef(false),retry=useRef(new Map());
 const current=()=>active.current&&isCurrentAuthEpoch(authEpoch);
 async function load(){const n=++epoch.current;try{
  const r=(await api.get(path,{_authEpoch:authEpoch})).data.data;
  if(n!==epoch.current||!current())return null;
  if(r?.country!=='HT'||r.mode!=='planning_only'||r.activationAllowed!==false||!Array.isArray(r.records)||!r.terms)throw Error();
  setData(r);return r;
 }catch{if(n===epoch.current&&current()){setData(null);setMessage('error');}return null;}}
 useEffect(()=>{active.current=true;load();return()=>{active.current=false;epoch.current++;};},[]);
 const choose=k=>{setService(k);const term=data?.terms[k],latest=data?.records.find(r=>r.serviceKey===k&&r.isLatest);setMin(term?String(latest?.minValue??term.suggestedMin):'');setMax(term?String(latest?.maxValue??term.suggestedMax):'');setConfirm(false);};
 const term=data?.terms[service],lower=integer(min),upper=integer(max);
 const ready=!!term&&confirm&&lower!==null&&upper!==null&&upper>=lower&&upper<=term.max;
 async function act(url,payload,verify){
  if(locked.current||!current())return;locked.current=true;setBusy(true);setMessage('');
  const key=JSON.stringify([url,payload]);let requestId=retry.current.get(key);
  if(!requestId){requestId=crypto.randomUUID();retry.current.set(key,requestId);}
  try{
   const stepup=await collectAdminActionStepup(api,'/pricing/admin/stepup-challenges',translate);
   if(!current())return;
   const r=(await api.post(url,{...payload,requestId,...stepup},{_authEpoch:authEpoch})).data.data;
   if(!current())return;
   const refreshed=await load();if(!current())return;
   if(!refreshed||!r?.id||!verify(r,refreshed.records))throw Error();
   retry.current.delete(key);setMessage('saved');setConfirm(false);setReview('');
  }catch{if(current()){setMessage('error');await load();}}finally{locked.current=false;if(current())setBusy(false);}
 }
 return <section data-track-private aria-label={t('title')} className="border border-gray-300 dark:border-gray-700 rounded p-4 my-6 space-y-3">
 <h2 className="font-semibold">{t('title')}</h2><p>{t('intro')}</p>
 <button type="button" disabled={busy} onClick={()=>{setMessage('');load();}}>{t('refresh')}</button>
 {message&&<p role={message==='saved'?'status':'alert'}>{t(message)}</p>}
 {data&&<fieldset disabled={busy} className="space-y-3">
 <form data-track-private onSubmit={e=>{e.preventDefault();if(ready)act(path+'/drafts',{serviceKey:service,minValue:lower,maxValue:upper},(x,records)=>records.some(r=>r.id===x.id&&r.createdBy===actor&&r.serviceKey===service&&r.minValue===lower&&r.maxValue===upper&&r.activationAllowed===false));}}>
 <label>{t('service')}<select required value={service} onChange={e=>choose(e.target.value)}><option value="">—</option>{Object.keys(data.terms).map(k=><option key={k} value={k}>{t(k)}</option>)}</select></label>
 {term&&<><p>{t('suggested')}: <bdi>{term.suggestedMin} – {term.suggestedMax}</bdi> · {t(term.unit)}</p>
 {term.max===0&&<p>{t('cost')}</p>}
 <div className="grid gap-2 sm:grid-cols-2"><label>{t('minimum')} · {t(term.unit)}<input inputMode="numeric" required readOnly={term.max===0} value={min} onChange={e=>{setMin(e.target.value);setConfirm(false);}}/></label>
 <label>{t('maximum')} · {t(term.unit)}<input inputMode="numeric" required readOnly={term.max===0} value={max} onChange={e=>{setMax(e.target.value);setConfirm(false);}}/></label></div>
 <label><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>{t('confirm')}</label><button type="submit" disabled={!ready}>{t('draft')}</button></>}
 </form><h3>{t('history')}</h3>
 {data.records.map(r=><article key={r.id} className="border-t border-gray-300 dark:border-gray-700 py-3">
 <p>{t(r.serviceKey)} · <bdi>#{r.revision}</bdi> · {r.stage==='reviewed_planning_only'?t('reviewed'):r.isLatest?t('pending'):t('stale')}</p>
 <p><bdi>{r.minValue} – {r.maxValue}</bdi> · {t(r.unit)}</p>
 {r.stage==='draft'&&r.isLatest&&(r.createdBy===actor?<p>{t('self')}</p>:<><label><input type="checkbox" checked={review===r.id} onChange={e=>setReview(e.target.checked?r.id:'')}/>{t('confirm')}</label><button type="button" disabled={review!==r.id} onClick={()=>act(path+'/drafts/'+r.id+'/approve',{},(x,records)=>records.some(y=>y.id===r.id&&y.id===x.id&&y.revision===r.revision&&y.minValue===r.minValue&&y.maxValue===r.maxValue&&y.approvedBy===actor&&y.stage==='reviewed_planning_only'&&y.activationAllowed===false))}>{t('review')}</button></>)}
 </article>)}</fieldset>}
 </section>;
}

import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../../../hooks/useAuth';
import api from '../../../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch,assertCurrentAuthEpoch} from '../../../../api/authSessionEpoch';
import {collectAdminActionStepup} from '../../../lib/adminActionStepup';

const base='/pricing/admin/operational-policies';
const words={
 en:['Operational price book','Only reviewed, effective terms with the release gate enabled are used for new operational quotes. Accepted quotes retain their original terms.','Release gate enabled','Release gate paused; existing baseline prices remain in use','Select a service','Current source','Legacy baseline','Reviewed effective price','Planning only: this proposal cannot become a charge.','New price draft','Effective from (your local time; optional)','Field','Current','Proposed','Unit','Save draft','Confirm exact terms and scope','Review history','Approve exact draft','The author cannot approve their own draft.','Calculate nonbinding preview','Preview only — no charge or booking','Request outcome unconfirmed; refresh before another action.','Refresh','Loading price book…','No verified current data','Draft saved','Review recorded','Preview input'],
 fr:['Tarifs opérationnels','Seules les conditions approuvées et effectives, avec le contrôle de publication activé, sont utilisées pour les nouveaux devis. Les devis acceptés gardent leurs conditions.','Publication activée','Publication suspendue ; les tarifs existants restent utilisés','Choisir le service','Source actuelle','Tarif de référence','Tarif approuvé en vigueur','Planification uniquement : cette proposition ne peut pas devenir un débit.','Nouveau projet tarifaire','Début (heure locale ; facultatif)','Champ','Actuel','Proposé','Unité','Enregistrer le projet','Confirmer les conditions et le périmètre','Historique des révisions','Approuver le projet exact','L’auteur ne peut approuver son propre projet.','Calculer une estimation non contraignante','Estimation uniquement — aucun débit ni réservation','Résultat non confirmé ; actualiser avant une nouvelle action.','Actualiser','Chargement des tarifs…','Données actuelles non confirmées','Projet enregistré','Révision enregistrée','Données de simulation'],
 ht:['Liv tarif operasyonèl','Sèl kondisyon ki apwouve epi ki antre an vigè, avèk kontwòl piblikasyon aktive, sèvi pou nouvo devi. Devi aksepte yo kenbe kondisyon yo.','Piblikasyon aktive','Piblikasyon kanpe; pri referans yo toujou sèvi','Chwazi sèvis','Sous aktyèl','Pri referans','Pri apwouve an vigè','Planifikasyon sèlman: pwopozisyon sa a pa ka vin yon chaj.','Nouvo pwojè tarif','Kòmansman (lè lokal; si ou vle)','Chan','Aktyèl','Pwopoze','Inite','Anrejistre pwojè','Konfime kondisyon ak limit yo','Istwa revizyon','Apwouve pwojè egzak','Otè a pa ka apwouve pwòp pwojè li.','Kalkile yon estimasyon san angajman','Estimasyon sèlman — pa gen chaj ni rezèvasyon','Rezilta pa konfime; rafrechi anvan yon lòt aksyon.','Rafrechi','Ap chaje tarif yo…','Done aktyèl pa konfime','Pwojè anrejistre','Revizyon anrejistre','Done estimasyon'],
 es:['Tarifas operativas','Solo las condiciones revisadas y vigentes con la publicación habilitada se usan para nuevas cotizaciones. Las aceptadas conservan sus condiciones.','Publicación habilitada','Publicación pausada; se mantienen los precios base','Seleccionar servicio','Fuente actual','Precio base','Precio revisado vigente','Solo planificación: esta propuesta no se puede cobrar.','Nuevo borrador de precio','Inicio (hora local; opcional)','Campo','Actual','Propuesto','Unidad','Guardar borrador','Confirmar condiciones y alcance','Historial de revisiones','Aprobar borrador exacto','El autor no puede aprobar su borrador.','Calcular estimación no vinculante','Solo estimación — sin cargos ni reservas','Resultado sin confirmar; actualizar antes de otra acción.','Actualizar','Cargando tarifas…','Datos actuales sin verificar','Borrador guardado','Revisión registrada','Datos de simulación'],
 ar:['دفتر الأسعار التشغيلية','لا تُستخدم في عروض الأسعار الجديدة إلا الشروط المراجعة والنافذة مع تفعيل بوابة النشر. تحتفظ العروض المقبولة بشروطها الأصلية.','النشر مفعّل','النشر متوقف؛ تُستخدم الأسعار الأساسية الحالية','اختر الخدمة','المصدر الحالي','السعر الأساسي','السعر المراجع النافذ','للتخطيط فقط: لا يمكن تحصيل هذه المقترحات.','مسودة أسعار جديدة','بدء النفاذ (التوقيت المحلي؛ اختياري)','الحقل','الحالي','المقترح','الوحدة','حفظ المسودة','تأكيد الشروط والنطاق بالضبط','سجل المراجعة','اعتماد المسودة بالضبط','لا يمكن للمؤلف اعتماد مسودته.','احسب تقديرًا غير ملزم','تقدير فقط — لا دفع أو حجز','النتيجة غير مؤكدة؛ حدّث قبل إجراء آخر.','تحديث','جارٍ تحميل الأسعار…','البيانات الحالية غير مؤكدة','تم حفظ المسودة','تم تسجيل المراجعة','مدخلات المحاكاة']
};
function text(locale){return words[String(locale||'en').split('-')[0]]||words.en;}
const integer=v=>typeof v==='string'&&/^\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
const previewInteger=v=>typeof v==='string'&&/^-?\d+$/.test(v)&&Number.isSafeInteger(Number(v))?Number(v):null;
function initialValues(p){return Object.fromEntries(p.fields.map(f=>[f.key,String(p.current.values[f.key]??'')]));}
function initialInput(p){return Object.fromEntries((p.previewFields||[]).map(f=>[f.key,String(f.defaultValue??'')]));}
const token=()=>crypto.randomUUID();
function Workspace({user,locale,t}){
 const w=text(locale),epoch=currentAuthEpoch(),alive=useRef(true),seq=useRef(0),attempt=useRef(null);
 const [data,setData]=useState(null),[ready,setReady]=useState(false),[key,setKey]=useState(''),[values,setValues]=useState({}),[effective,setEffective]=useState(''),[confirmed,setConfirmed]=useState(false),[review,setReview]=useState(''),[input,setInput]=useState({}),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const current=()=>alive.current&&isCurrentAuthEpoch(epoch);
 const panel=data?.policies.find(p=>p.key===key);
 const select=p=>{setKey(p?.key||'');setValues(p?initialValues(p):{});setInput(p?initialInput(p):{});setEffective('');setConfirmed(false);setPreview(null);setReview('');attempt.current=null;};
 const reset=()=>{setConfirmed(false);setPreview(null);attempt.current=null;};
 async function load(selected=key){const n=++seq.current;setReady(false);try{const r=await api.get(base,{_authEpoch:epoch});if(!current()||n!==seq.current)return;
  const x=r.data?.data;if(!Array.isArray(x?.policies)||!Array.isArray(x?.records)||typeof x.gateEnabled!=='boolean')throw Error('response');
  const next=x.policies.find(p=>p.key===selected)||x.policies[0];if(!next)throw Error('response');
  setData(x);select(next);setReady(true);setError('');
 }catch{if(current()&&n===seq.current)setError(w[25]);}}
 useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;seq.current++;};},[]); // actor-keyed wrapper
 const numeric=panel&&Object.fromEntries(panel.fields.map(f=>[f.key,integer(values[f.key])]));
 const valid=panel&&panel.fields.every(f=>numeric[f.key]!==null&&numeric[f.key]>=(f.min??0)&&numeric[f.key]<=f.max);
 const parsedEffective=effective&&!panel?.planningOnly?new Date(effective):null;
 const validEffective=!parsedEffective||Number.isFinite(parsedEffective.getTime());
 const effectiveFrom=parsedEffective&&validEffective?parsedEffective.toISOString():null;
 async function mutate(path,body,kind){
  if(!ready||busy||!current())return;setBusy(true);setMessage('');setError('');
  const signature=JSON.stringify([path,body]);
  if(attempt.current?.signature!==signature)attempt.current={signature,requestId:token()};
  const requestId=attempt.current.requestId;
  try{
   const scopedApi={post:(url,body,options={})=>api.post(url,body,{...options,_authEpoch:epoch})};
   const step=await collectAdminActionStepup(scopedApi,'/pricing/admin/stepup-challenges',t);
   assertCurrentAuthEpoch(epoch);if(!current())return;
   const response=await scopedApi.post(path,{...body,requestId,...step});
   if(!current())return;
   if(!response.data?.data?.id)throw Error('unconfirmed');
   attempt.current=null;setMessage(kind==='draft'?w[26]:w[27]);await load(key);
  }catch{if(current())setError(w[22]);}finally{if(current())setBusy(false);}
 }
 async function simulate(){
  if(!valid||!ready||busy||!current()||!panel.hasPreview)return;
  const vars={};
  for(const f of panel.previewFields||[]){const v=input[f.key];vars[f.key]=f.type==='text'?v:previewInteger(v);if(vars[f.key]===null||f.min!=null&&vars[f.key]<f.min||f.max!=null&&vars[f.key]>f.max)return;}
  const n=++seq.current;setBusy(true);setPreview(null);setError('');
  try{const r=await api.post(base+'/preview',{policyKey:key,values:numeric,input:vars},{_authEpoch:epoch});if(current()&&seq.current===n&&r.data?.data?.mode==='nonbinding_preview')setPreview(r.data.data.result);}
  catch{if(current()&&seq.current===n)setError(w[22]);}finally{if(current()&&seq.current===n)setBusy(false);}
 }
 const currentRows=data?.records.filter(r=>r.policyKey===key)||[];
 const latest=Math.max(0,...currentRows.map(r=>r.version));
 return <div className="space-y-4">
  <h2 className="text-xl font-semibold">{w[0]}</h2><p>{w[1]}</p>
  {data&&<p role="status" className="text-sm">{data.gateEnabled?w[2]:w[3]}</p>}
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  <button type="button" disabled={busy} onClick={()=>load()} data-track-private>{w[23]}</button>
  {!data&&!error&&<p role="status">{w[24]}</p>}
  {panel&&<fieldset disabled={!ready||busy} className="space-y-3">
   <label>{w[4]}<select className="block rounded border p-2" value={key} onChange={e=>select(data.policies.find(p=>p.key===e.target.value))} data-track-private>{data.policies.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</select></label>
   <p>{w[5]}: {panel.current.source==='legacy'?w[6]:w[7]+' v'+panel.current.version}</p>
   {panel.planningOnly&&<p role="status">{w[8]}</p>}
   <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(valid&&validEffective&&confirmed)mutate(base+'/drafts',{policyKey:key,values:numeric,effectiveFrom},'draft');}}>
    <h3 className="font-semibold">{w[9]}</h3>
    {!panel.planningOnly&&<label>{w[10]}<input type="datetime-local" value={effective} onChange={e=>{setEffective(e.target.value);reset();}} data-track-private />{effectiveFrom&&<span className="block text-sm">{effectiveFrom}</span>}</label>}
    <div className="grid gap-2 sm:grid-cols-2">{panel.fields.map(f=><label key={f.key} className="border rounded p-2">{f.label} · {f.unit}<span className="block text-sm">{w[12]}: {panel.current.values[f.key]}</span><span>{w[13]}</span><input className="block w-full rounded border p-2" inputMode="numeric" value={values[f.key]??''} onChange={e=>{setValues(v=>({...v,[f.key]:e.target.value}));reset();}} data-track-private /></label>)}</div>
    <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} data-track-private /> {w[16]}</label>
    <button type="submit" disabled={!valid||!validEffective||!confirmed} data-track-private>{w[15]}</button>
   </form>
   {panel.hasPreview&&<section><h3>{w[28]}</h3>{(panel.previewFields||[]).map(f=><label key={f.key}>{f.label}<input value={input[f.key]??''} inputMode={f.type==='text'?'text':'numeric'} onChange={e=>{setInput(v=>({...v,[f.key]:e.target.value}));setPreview(null);}} data-track-private /></label>)}<button type="button" disabled={!valid} onClick={simulate} data-track-private>{w[20]}</button>
    {preview&&<div><p>{w[21]}</p><pre className="whitespace-pre-wrap break-all" data-track-private>{JSON.stringify(preview,null,2)}</pre></div>}</section>}
   <h3 className="font-semibold">{w[17]}</h3>
   {currentRows.map(r=><article key={r.id} className="border-t py-3"><p>v{r.version} · {r.status} {r.effectiveFrom?new Date(r.effectiveFrom).toLocaleString(locale):''}</p>
    <dl>{panel.fields.map(f=><div key={f.key}><dt>{f.label} · {f.unit}</dt><dd>{r.values[f.key]}</dd></div>)}</dl>
    {r.status==='draft'&&r.version===latest&&(r.createdBy===user.id?<p>{w[19]}</p>:<><label><input type="checkbox" checked={review===r.id} onChange={e=>{setReview(e.target.checked?r.id:'');attempt.current=null;}} data-track-private /> {w[16]}</label><button type="button" disabled={review!==r.id} onClick={()=>mutate(base+'/drafts/'+r.id+'/approve',{confirmed:true},'approve')} data-track-private>{w[18]}</button></>)}
   </article>)}
  </fieldset>}
 </div>;
}
export default function OperationalPricingPanel(){
 const {user,loading,verificationUnavailable}=useAuth();const {i18n,t}=useTranslation();
 if(!user?.id||user.role!=='super_admin'||loading||verificationUnavailable)return null;
 return <Workspace key={JSON.stringify([user.id,user.role,currentAuthEpoch()])} user={user} locale={i18n.resolvedLanguage||i18n.language} t={t}/>;
}

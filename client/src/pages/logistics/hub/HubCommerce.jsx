import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../../api/axios';
import {retailStationCopy,retailBridgeCopy} from './retailStationCopy';
import {formatMoney} from '../../../shared/money.js';
const root='/logistics/hub-commerce';
const labels={
 en:['Station checkout (HTG)','Select pickup Station','Quantity','Review exact quote','Order request','Seller pays shipping. No residential address needed.','Tax','Total','Confirm order request (no charge yet)','Request saved; warehouse allocation and your Credit authorization are still required.','Hub orders','Reload','Unavailable; check current status before retrying.','Authorize exact Credit hold','Funds are held, not paid. Collection captures payment; an expired hold needs your explicit renewal.','Renew expired hold','Allocate WMS inventory','Parcel weight (grams)','Review seller-paid parcel quote','Confirm parcel charge and create shipment','Pick','Pack','Stage','Ship','Cancel allocation','Task ID','Bin','LPN','Barcode','Lot','Package code','Lane','Shelf','Place on shelf','Request return','Quote return parcel','Create return parcel','Confirm returned package','Open parcel receipt / pickup code','Publish QA-approved inventory','Custody ID','Product ID','Variant ID','QA plan ID','Unit price (HTG minor units)','Expected offer revision','Publish','Confirm exact amount','Close','Pickup code is available to the signed-in recipient through the private parcel screen. Customers without a smartphone can sign in privately on a separate Station device.','Credit hold expires','Order status','Return shipping is quoted separately; the sender must explicitly approve it.','Create shipment only after reviewing the exact current amount.','Order reference'],
 fr:['Paiement au retrait en station (HTG)','Choisir la station de retrait','Quantité','Vérifier le devis exact','Demande de commande','Le vendeur paie l’expédition. Aucune adresse résidentielle requise.','Taxe','Total','Confirmer la demande (aucun débit à ce stade)','Demande enregistrée ; l’allocation en entrepôt et votre autorisation Credit sont encore nécessaires.','Commandes Hub','Actualiser','Indisponible ; vérifiez l’état actuel avant de réessayer.','Autoriser la réservation Credit exacte','Fonds bloqués, non payés. Le paiement est encaissé au retrait ; un blocage expiré nécessite votre renouvellement explicite.','Renouveler le blocage expiré','Allouer le stock WMS','Poids du colis (grammes)','Vérifier le devis d’expédition payé par le vendeur','Confirmer les frais et créer l’expédition','Prélever','Emballer','Préparer au quai','Expédier','Annuler l’allocation','Identifiant de tâche','Emplacement','LPN','Code-barres','Lot','Code colis','Zone de départ','Étagère','Placer sur l’étagère','Demander un retour','Devis du colis de retour','Créer le colis de retour','Confirmer le colis retourné','Ouvrir le reçu / code de retrait','Publier le stock validé par le contrôle qualité','Identifiant de garde','Identifiant produit','Identifiant variante','Identifiant plan qualité','Prix unitaire (unités mineures HTG)','Révision d’offre attendue','Publier','Confirmer le montant exact','Fermer','Le code de retrait est accessible au destinataire connecté sur l’écran privé des colis. Sans smartphone, le client peut se connecter en privé sur un appareil distinct à la station.','Expiration du blocage Credit','Statut de commande','Le retour fait l’objet d’un devis séparé ; l’expéditeur doit l’approuver explicitement.','Créer l’expédition uniquement après avoir vérifié le montant exact actuel.','Référence de commande'],
 ht:['Peman ak retrè nan estasyon (HTG)','Chwazi estasyon pou vin pran pakè','Kantite','Verifye pri egzak la','Demann kòmann','Vandè a peye ekspedisyon. Pa bezwen adrès kay.','Taks','Total','Konfime demann kòmann (poko gen debi)','Demann nan anrejistre; depo a dwe rezève stock la epi ou dwe bay otorizasyon Credit ou.','Kòmann Hub','Rafrechi','Pa disponib; verifye estati a anvan ou eseye ankò.','Otorize rezèvasyon Credit egzak la','Lajan an rezève, li poko peye. Peman fèt lè ou pran pakè a; yon rezèvasyon ekspire bezwen otorizasyon ou ankò.','Renouvle rezèvasyon ekspire a','Rezève stock WMS','Pwa pakè a (gram)','Verifye pri ekspedisyon vandè a peye','Konfime frè pakè a epi kreye ekspedisyon','Pran nan stock','Anbale','Mete nan zòn ekspedisyon','Ekspedye','Anile rezèvasyon stock','ID travay','Kote stock','LPN','Kòd ba','Lo','Kòd pakè','Zòn depa','Etajè','Mete sou etajè','Mande retou','Verifye pri pakè retou a','Kreye pakè retou','Konfime pakè ki retounen','Louvri resi pakè / kòd retrè','Pibliye stock kalite apwouve','ID gad machandiz','ID pwodwi','ID varyant','ID plan kalite','Pri inite (pi piti inite HTG)','Revizyon òf yo atann','Pibliye','Konfime montan egzak la','Fèmen','Kòd retrè disponib pou moun k ap resevwa a ki konekte nan ekran prive pakè. Kliyan san telefòn entelijan ka konekte an prive sou yon aparèy apa nan estasyon an.','Rezèvasyon Credit ekspire','Estati kòmann','Ekspedisyon retou gen pri apa; moun k ap voye a dwe apwouve li klèman.','Kreye ekspedisyon sèlman apre ou verifye montan egzak aktyèl la.','Referans kòmann'],
 es:['Pago con recogida en estación (HTG)','Elige la estación de recogida','Cantidad','Revisar cotización exacta','Solicitud de pedido','El vendedor paga el envío. No se requiere dirección residencial.','Impuesto','Total','Confirmar solicitud (sin cargo todavía)','Solicitud guardada; aún se requieren la asignación del almacén y tu autorización de Credit.','Pedidos Hub','Recargar','No disponible; verifica el estado actual antes de volver a intentarlo.','Autorizar retención exacta de Credit','Fondos retenidos, no pagados. El cobro se realiza al recoger; una retención caducada requiere tu renovación expresa.','Renovar retención caducada','Asignar inventario WMS','Peso del paquete (gramos)','Revisar cotización de envío a cargo del vendedor','Confirmar cargo y crear envío','Recoger del almacén','Empaquetar','Preparar salida','Enviar','Cancelar asignación','ID de tarea','Ubicación','LPN','Código de barras','Lote','Código de paquete','Zona de salida','Estante','Colocar en estante','Solicitar devolución','Cotizar envío de devolución','Crear envío de devolución','Confirmar paquete devuelto','Abrir recibo / código de recogida','Publicar existencias aprobadas por calidad','ID de custodia','ID de producto','ID de variante','ID del plan de calidad','Precio unitario (unidades menores HTG)','Revisión esperada de la oferta','Publicar','Confirmar importe exacto','Cerrar','El código de recogida está disponible para el destinatario autenticado en la pantalla privada de paquetes. Los clientes sin teléfono inteligente pueden iniciar sesión de forma privada en un dispositivo separado de la estación.','Vencimiento de la retención Credit','Estado del pedido','El envío de devolución se cotiza por separado; el remitente debe aprobarlo expresamente.','Crea el envío solo después de revisar el importe actual exacto.','Referencia del pedido'],
 ar:['الدفع للاستلام من المحطة (HTG)','اختر محطة الاستلام','الكمية','راجع عرض السعر الدقيق','طلب شراء','يدفع البائع تكاليف الشحن. لا حاجة إلى عنوان سكني.','الضريبة','الإجمالي','أكد طلب الشراء (لم يتم الخصم بعد)','تم حفظ الطلب؛ لا يزال تخصيص المخزون وتفويض Credit مطلوبين.','طلبات Hub','تحديث','غير متاح؛ تحقق من الحالة الحالية قبل إعادة المحاولة.','فوّض حجز Credit بالمبلغ الدقيق','الأموال محجوزة وليست مدفوعة. يُحصّل المبلغ عند الاستلام؛ ويحتاج الحجز المنتهي إلى تجديد صريح منك.','جدد الحجز المنتهي','خصّص مخزون WMS','وزن الطرد (غرام)','راجع عرض الشحن الذي يدفعه البائع','أكد رسوم الطرد وأنشئ الشحنة','التقط من المخزون','غلّف','جهّز للشحن','اشحن','ألغِ تخصيص المخزون','معرف المهمة','الموقع','LPN','الباركود','الدفعة','رمز الطرد','منطقة الشحن','الرف','ضع على الرف','اطلب إرجاعًا','احصل على عرض سعر طرد الإرجاع','أنشئ طرد الإرجاع','أكد استلام الطرد المرتجع','افتح إيصال الطرد / رمز الاستلام','انشر المخزون المعتمد من الجودة','معرف العهدة','معرف المنتج','معرف المتغير','معرف خطة الجودة','سعر الوحدة (أصغر وحدات HTG)','المراجعة المتوقعة للعرض','انشر','أكد المبلغ الدقيق','إغلاق','رمز الاستلام متاح للمستلم بعد تسجيل الدخول إلى شاشة الطرود الخاصة. ويمكن للعميل الذي لا يملك هاتفًا ذكيًا تسجيل الدخول بسرية على جهاز منفصل في المحطة.','انتهاء حجز Credit','حالة الطلب','يتم تسعير شحن الإرجاع بشكل منفصل؛ ويجب أن يوافق المرسل عليه صراحةً.','أنشئ الشحنة فقط بعد مراجعة المبلغ الحالي الدقيق.','مرجع الطلب']
};
const keys=['title','station','quantity','quote','request','sellerShipping','tax','total','confirmRequest','saved','orders','reload','error','authorize','held','renew','allocate','weight','parcelQuote','parcelCreate','pick','pack','stage','ship','cancel','task','bin','lpn','barcode','lot','package','lane','shelf','shelve','return','returnQuote','returnCreate','acceptReturn','pickup','publishTitle','custody','product','variant','plan','price','revision','publish','confirm','close','privatePickup','expires','status','returnShipping','confirmParcel','reference'];
const stateKeys=['requested','allocated','funds_held','picking','picked','packed','staged','shipped','at_station','collected','cancelled','return_requested','return_received','refunded','open','return_authorized','dismissed','damaged','not_as_described','wrong_item','other','merchant','operator'];
const stateCopy={
 en:['Requested','Stock allocated','Funds held (not paid)','Picking','Picked','Packed','Staged','Dispatched','At pickup Station','Collected and paid','Cancelled','Return authorized','Return received','Refunded','Under review','Return authorized','Dismissed','Damaged','Not as described','Wrong item','Other','Merchant','Operator'],
 fr:['Demandé','Stock alloué','Fonds bloqués (non payés)','Prélèvement en cours','Prélevé','Emballé','Préparé','Expédié','À la station de retrait','Retiré et payé','Annulé','Retour autorisé','Retour reçu','Remboursé','En cours d’examen','Retour autorisé','Rejeté','Endommagé','Non conforme à la description','Mauvais article','Autre','Commerçant','Opérateur'],
 ht:['Demann fèt','Stock rezève','Lajan rezève (poko peye)','Ap pran nan stock','Pran nan stock','Anbale','Prepare pou ekspedisyon','Ekspedye','Nan estasyon retrè','Pran epi peye','Anile','Retou otorize','Retou resevwa','Ranbouse','Ap verifye','Retou otorize','Rejte','Domaje','Pa menm ak deskripsyon','Move atik','Lòt','Machann','Operatè'],
 es:['Solicitado','Inventario asignado','Fondos retenidos (no pagado)','Preparando artículos','Recogido del almacén','Empaquetado','Preparado','Enviado','En estación de recogida','Recogido y pagado','Cancelado','Devolución autorizada','Devolución recibida','Reembolsado','En revisión','Devolución autorizada','Desestimado','Dañado','No coincide con la descripción','Artículo equivocado','Otro','Comerciante','Operador'],
 ar:['تم الطلب','تم تخصيص المخزون','الأموال محجوزة (غير مدفوعة)','جارٍ التقاط الأصناف','تم الالتقاط','تم التغليف','تم التجهيز','تم الشحن','في محطة الاستلام','تم الاستلام والدفع','ملغى','تمت الموافقة على الإرجاع','تم استلام المرتجع','تم رد المبلغ','قيد المراجعة','تمت الموافقة على الإرجاع','مرفوض','تالف','لا يطابق الوصف','صنف خاطئ','أخرى','تاجر','مشغّل']
};
const statusText=(key,l)=>(stateCopy[l]||stateCopy.en)[stateKeys.indexOf(key)]||'—';
function useText(){const {i18n}=useTranslation(),l=(i18n?.resolvedLanguage||i18n?.language||'en').split('-')[0];return {text:k=>(labels[l]||labels.en)[keys.indexOf(k)]||k,language:l};}
const post=async(path,payload)=>(await api.post(root+path,payload)).data.data;
const read=async path=>(await api.get(root+path)).data.data;
const id=()=>crypto.randomUUID();
const money=(minor,l)=>formatMoney(Number(minor),'HTG',l);
export function HubStationCheckout({product,quantity=1,onClose,onAddToGroup,retailOption}){
 const {text:t,language}=useText(),[stations,setStations]=useState([]),[station,setStation]=useState(''),[mailBoxPickup,setMailBoxPickup]=useState(false),[qty,setQty]=useState(quantity),[quote,setQuote]=useState(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false),[saved,setSaved]=useState(false);
 const request=useRef(null),running=useRef(false),alive=useRef(true);
 const retailCopy=retailStationCopy(language),mailStation=retailOption?.mailBoxStation;
 const canUseMail=Boolean(mailStation&&stations.some(st=>st.id===mailStation.stationId));
 useEffect(()=>{alive.current=true;read('/products/'+product.id+'/stations').then(s=>{if(alive.current)setStations(s);}).catch(()=>{if(alive.current)setError(true);});return()=>{alive.current=false;};},[product.id]);
 function clear(){setQuote(null);setConfirmed(false);request.current=null;}
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setError(false);try{await fn();}catch{if(alive.current)setError(true);}finally{running.current=false;if(alive.current)setBusy(false);}}
 return <section className="ox-explore-panel" data-track-private aria-label={t('title')}>
 <h2>{t('title')}</h2><p>{product.name}</p><p>{t('sellerShipping')}</p>
 {error&&<p role="alert">{t('error')}</p>}{saved?<p role="status">{t('saved')}</p>:<>
 <form onSubmit={e=>{e.preventDefault();run(async()=>{const q=await post('/quote',{productId:product.id,stationId:station,quantity:Number(qty),...(retailOption?{retailSourceProductId:retailOption.retailSourceProductId,retailVariantId:retailOption.retailVariantId,retailBridgeId:retailOption.retailBridgeId}:{}),...(mailBoxPickup?{mailBoxPickup:true,mailBoxRevision:mailStation.revision}:{})});if(alive.current){setQuote(q);setConfirmed(false);request.current=null;}});}} data-track-private>
 <label>{t('station')}<select value={station} required disabled={busy} onChange={e=>{setStation(e.target.value);setMailBoxPickup(false);clear();}}><option value="">{t('station')}</option>{stations.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
 {canUseMail&&<label><input type="checkbox" checked={mailBoxPickup} disabled={busy} onChange={e=>{setMailBoxPickup(e.target.checked);if(e.target.checked)setStation(mailStation.stationId);clear();}} data-track-private/>{retailCopy.mailBox} · {mailStation.name}</label>}
 {mailBoxPickup&&<p>{retailCopy.stationOnly}</p>}
 <label>{t('quantity')}<input type="number" min="1" max="10000" required value={qty} disabled={busy} onChange={e=>{setQty(e.target.value);clear();}}/></label>
 <button disabled={busy} data-track-private>{t('quote')}</button>{onAddToGroup&&<button type="button" disabled={busy||!Number.isSafeInteger(Number(qty))||Number(qty)<1||Number(qty)>10000} onClick={()=>onAddToGroup(product,Number(qty))} data-track-private>{groupCopy(language).add}</button>}</form>
 {quote&&<div><p>{quote.stationName} · {quote.quantity}</p><p>{t('tax')}: {money(quote.taxMinor,language)}</p><p>{t('total')}: <strong>{money(quote.totalMinor,language)}</strong></p>
 <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)} data-track-private/>{t('confirm')}</label>
 <button disabled={busy||!confirmed} onClick={()=>run(async()=>{request.current||=id();await post('/orders',{productId:quote.productId,offerId:quote.offerId,stationId:quote.stationId,quantity:quote.quantity,totalMinor:quote.totalMinor,requestId:request.current,confirmed:true,...(quote.retailSourceProductId?{retailSourceProductId:quote.retailSourceProductId,retailVariantId:quote.retailVariantId,retailBridgeId:quote.retailBridgeId}:{}),...(quote.mailBoxPickup?{mailBoxPickup:true,mailBoxRevision:quote.mailBoxRevision}:{})});if(alive.current)setSaved(true);})} data-track-private>{t('confirmRequest')}</button>
 </div>}</>}
 <button type="button" disabled={busy} onClick={onClose} data-track-private>{t('close')}</button></section>;
}
const fieldNames={pick:['taskId','bin','lpn','barcode','units','lot'],pack:['packageCode'],stage:['packageCode','lane'],ship:['packageCode','lane'],shelve:['shelfCode','packageCode'],acceptReturn:['packageCode']};
const nameKey={taskId:'task',bin:'bin',lpn:'lpn',barcode:'barcode',units:'quantity',lot:'lot',packageCode:'package',lane:'lane',shelfCode:'shelf'};
function OrderCommand({action,order,t,run}){
 const form=useRef(null),request=useRef(id());
 const defaults={taskId:order.task_id,bin:order.path,units:order.pick_units,lot:order.lot,packageCode:order.package_code};
 return <form ref={form} onSubmit={e=>{e.preventDefault();const input=Object.fromEntries(new FormData(e.currentTarget));if(action==='pick')input.serial=null;
 run(async()=>{const p='/orders/'+order.id;if(action==='shelve')await post(p+'/shelve',input);else if(action==='acceptReturn')await post(p+'/return/accept',input);else await post(p+'/dispatch',{action,requestId:request.current,input});request.current=id();});}} data-track-private>
 {(fieldNames[action]||[]).map(k=><label key={k}>{t(nameKey[k])}<input name={k} defaultValue={defaults[k]||''} required onChange={()=>{request.current=id();}}/></label>)}
 <button data-track-private>{t(action)}</button></form>;
}
function ParcelForm({order,t,language,run,reverse=false}){
 const [weight,setWeight]=useState(''),[quote,setQuote]=useState(null),[confirmed,setConfirmed]=useState(false);
 return <div><p>{reverse?t('returnShipping'):t('sellerShipping')}</p>
 <form onSubmit={e=>{e.preventDefault();run(async()=>{setQuote(await post('/orders/'+order.id+'/parcel/quote',{weightGrams:Number(weight),reverse}));setConfirmed(false);});}} data-track-private>
 <label>{t('weight')}<input type="number" min="1" max="500000" required value={weight} onChange={e=>{setWeight(e.target.value);setQuote(null);setConfirmed(false);}}/></label><button data-track-private>{t(reverse?'returnQuote':'parcelQuote')}</button></form>
 {quote&&<><p>{money(quote.totalMinor,language)}</p><p>{t('confirmParcel')}</p><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} data-track-private/>{t('confirm')}</label><button disabled={!confirmed} onClick={()=>run(()=>post('/orders/'+order.id+'/parcel',{weightGrams:Number(weight),reverse,expectedMinor:quote.totalMinor,confirmed:true,...(quote.mailQuoteHash?{mailQuoteHash:quote.mailQuoteHash,mailBoxRevision:quote.mailBoxRevision}:{})}))} data-track-private>{t(reverse?'returnCreate':'parcelCreate')}</button></>}
 </div>;
}
const cancelCopy={
 en:['Cancel order request','Only an unallocated request can be cancelled here. If allocation has started, refresh and check the order.','I confirm cancellation of this unallocated request.'],
 fr:['Annuler la demande de commande','Seule une demande sans allocation peut être annulée ici. Si l’allocation a commencé, actualisez et vérifiez la commande.','Je confirme l’annulation de cette demande non allouée.'],
 ht:['Anile demann kòmann','Se sèlman demann ki poko gen stock rezève ou ka anile isit la. Si rezèvasyon kòmanse, rafrechi epi verifye kòmann nan.','Mwen konfime anilasyon demann sa a ki poko gen stock rezève.'],
 es:['Cancelar solicitud de pedido','Aquí solo se puede cancelar una solicitud no asignada. Si se inició la asignación, actualiza y verifica el pedido.','Confirmo la cancelación de esta solicitud sin asignar.'],
 ar:['إلغاء طلب الشراء','يمكن إلغاء الطلب غير المخصص فقط هنا. إذا بدأ التخصيص، حدّث الحالة وتحقق من الطلب.','أؤكد إلغاء هذا الطلب غير المخصص.'],
};
function RetailBridgeManager({admin=false}){
 const {text:t,language}=useText(),{t:common}=useTranslation(),copy=retailBridgeCopy(language);
 const [rows,setRows]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const alive=useRef(true),running=useRef(false),request=useRef(null);
 async function load(){const data=await read(admin?'/admin/retail-bridges':'/retail-bridges');if(!Array.isArray(data))throw Error('Invalid bridge list');if(alive.current)setRows(data);}
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function run(operation){if(running.current)return;running.current=true;setBusy(true);setError(false);try{await operation();await load();}catch{if(alive.current)setError(true);}finally{running.current=false;if(alive.current)setBusy(false);}}
 const submit=(e,operation)=>{e.preventDefault();const form=e.currentTarget,values=Object.fromEntries(new FormData(form));run(async()=>{try{await operation(values);}finally{delete values.currentPassword;delete values.totpCode;form.querySelectorAll('input[type=password]').forEach(el=>el.value='');}});};
 return <details onToggle={e=>{if(e.currentTarget.open&&rows===null&&!busy)run(async()=>{});}} data-track-private><summary>{copy.title}</summary>
 {error&&<p role="alert">{t('error')}</p>}
 <button type="button" disabled={busy} onClick={()=>run(async()=>{})} data-track-private>{t('reload')}</button>
 {!admin&&<form onSubmit={e=>submit(e,async v=>{
  const tuple=JSON.stringify([v.retailProductId,v.retailVariantId,v.hubProductId,v.hubVariantId]);
  if(!request.current||request.current.tuple!==tuple)request.current={tuple,id:id()};
  await post('/retail-bridges',{...v,confirmed:v.confirm==='on',requestId:request.current.id});request.current=null;
 })} data-track-private>
 {['retailProductId','retailVariantId','hubProductId','hubVariantId'].map((key,i)=><label key={key}>{i<2?'Marketplace':'Hub'} · {t(i%2?'variant':'product')}<input name={key} required disabled={busy}/></label>)}
 <label><input name="confirm" type="checkbox" required disabled={busy} data-track-private/>{copy.attest}</label>
 <button disabled={busy} data-track-private>{copy.propose}</button></form>}
 {rows?.map(row=><article key={row.id}><strong>{row.business_name}</strong><p>Marketplace: {row.retail_name} · {row.retail_variant_name}</p><p>Hub: {row.hub_name} · {row.hub_variant_name}</p><p>{copy[row.status]}</p>
 {row.status!=='revoked'&&<form onSubmit={e=>submit(e,v=>post(admin?'/admin/retail-bridges/'+row.id+'/decision':'/retail-bridges/'+row.id+'/revoke',
  {...(admin?{decision:v.decision,currentPassword:v.currentPassword,totpCode:v.totpCode}:{}),confirmed:v.confirm==='on'}))} data-track-private>
 {admin&&row.status==='proposed'&&<label>{common('common.review')}<select name="decision"><option value="approved">{copy.approve}</option><option value="revoked">{copy.revoke}</option></select></label>}
 {admin&&row.status==='approved'&&<input type="hidden" name="decision" value="revoked"/>}
 {admin&&<><label>{common('oxsteedVerify.currentPassword')}<input type="password" name="currentPassword" autoComplete="current-password"/></label><label>{common('oxsteedVerify.totpCode')}<input type="password" name="totpCode" autoComplete="one-time-code" inputMode="numeric"/></label></>}
 <label><input type="checkbox" name="confirm" required disabled={busy} data-track-private/>{copy.attest}</label><button disabled={busy} data-track-private>{admin?common('common.confirm'):copy.revoke}</button>
 </form>}</article>)}
 </details>;
}
export function HubCommerceDesk({operatorTools=false,focusOrderId}){
 const {text:t,language}=useText(),[rows,setRows]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(false),[checks,setChecks]=useState({}),[cancelChecks,setCancelChecks]=useState({}),[historyEpoch,setHistoryEpoch]=useState(0),alive=useRef(true),running=useRef(false),publishId=useRef(id());
 async function load(){const data=await read('/orders'+(focusOrderId?'?orderId='+encodeURIComponent(focusOrderId):''));if(alive.current){setRows(data);setChecks({});setCancelChecks({});setHistoryEpoch(x=>x+1);}}
 useEffect(()=>{alive.current=true;setRows(null);load().catch(()=>{if(alive.current)setError(true);});return()=>{alive.current=false;};},[focusOrderId]);
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setError(false);try{await fn();await load();}catch{if(alive.current)setError(true);}finally{running.current=false;if(alive.current)setBusy(false);}}
 const cancellation=cancelCopy[language]||cancelCopy.en;
 function cancelRequested(o){if(!o.mine||o.state!=='requested'||o.can_cancel_request!==true||!cancelChecks[o.id]||error)return;
  setCancelChecks(c=>({...c,[o.id]:false}));run(async()=>{try{await post('/orders/'+o.id+'/cancel',{confirmed:true});}catch(e){await load().catch(()=>{});throw e;}});
 }
 return <section className="ox-explore-panel" data-track-private aria-label={t('orders')}><h2>{t('orders')}</h2>
 {focusOrderId&&<a href="/products?hubOrders=1" data-track-private>{retailStationCopy(language).allOrders}</a>}
 <button disabled={busy} onClick={()=>run(async()=>{})} data-track-private>{t('reload')}</button>{error&&<p role="alert">{t('error')}</p>}
 <HubGroupHistory key={historyEpoch} ids={[...new Set((rows||[]).filter(o=>o.mine&&o.checkout_group_id).map(o=>o.checkout_group_id))]}/>
 {operatorTools&&<RetailBridgeManager/>}
 {operatorTools&&<details><summary>{t('publishTitle')}</summary><form onSubmit={e=>{e.preventDefault();const v=Object.fromEntries(new FormData(e.currentTarget));run(async()=>{await post('/publish',{...v,unitMinor:Number(v.unitMinor),expectedRevision:Number(v.expectedRevision),requestId:publishId.current});publishId.current=id();});}} data-track-private>
 {['custodyId','productId','variantId','planId','unitMinor','expectedRevision'].map((k,i)=><label key={k}>{t(['custody','product','variant','plan','price','revision'][i])}<input required name={k} type={i>3?'number':'text'} min={i===4?1:0} disabled={busy} onChange={()=>{publishId.current=id();}}/></label>)}<button disabled={busy} data-track-private>{t('publish')}</button></form></details>}
 {rows?.map(o=><article key={o.id} className="ox-explore-panel"><h3>{o.product_name} × {o.quantity}</h3><p>{t('reference')}: {o.id}</p><p>{o.station_name} · {money(o.total_minor,language)} · {t('status')}: {statusText(o.state,language)}</p>
 <fieldset disabled={busy}>
 {o.mine&&o.state==='requested'&&o.can_cancel_request===true&&<div data-track-private><p>{cancellation[1]}</p>
 <label><input type="checkbox" checked={!!cancelChecks[o.id]} disabled={error} onChange={e=>setCancelChecks(c=>({...c,[o.id]:e.target.checked}))} data-track-private/>{cancellation[2]}</label>
 <button type="button" disabled={error||!cancelChecks[o.id]} onClick={()=>cancelRequested(o)} data-track-private>{cancellation[0]}</button></div>}
 {o.mine&&['allocated','funds_held','picking','picked','packed','staged','shipped','at_station'].includes(o.state)&&<>
 <p>{t(o.state==='allocated'?'saved':'held')}</p><p>{t('expires')}: {new Date(o.expires_at).toLocaleString(language)}</p><label><input type="checkbox" checked={!!checks[o.id]} onChange={e=>setChecks(c=>({...c,[o.id]:e.target.checked}))} data-track-private/>{t('confirm')}</label>
 <button disabled={!checks[o.id]||(o.state!=='allocated'&&new Date(o.expires_at)>new Date())} onClick={()=>run(()=>post('/orders/'+o.id+(o.state==='allocated'?'/authorize':'/renew'),{totalMinor:Number(o.total_minor),confirmed:true}))} data-track-private>{t(o.state==='allocated'?'authorize':'renew')}</button></>}
 {o.mine&&/^[1-9]\d{0,18}$/.test(String(o.canonical_marketplace_order_id||''))&&<a href={`/marketplace/orders/${encodeURIComponent(o.canonical_marketplace_order_id)}`} data-track-private>{t('orderReference')} #{o.canonical_marketplace_order_id}</a>}
 {o.mine&&o.shipment_id&&<p>{t('privatePickup')} <a href={(o.mail_box_pickup?'/parcels/mail':'/parcels')+'?shipment='+encodeURIComponent(o.shipment_id)} data-track-private>{t('pickup')}</a></p>}
 {o.mine&&o.state==='collected'&&!o.dispute_state&&<form onSubmit={e=>{e.preventDefault();const reasonCode=new FormData(e.currentTarget).get('reasonCode');run(()=>post('/orders/'+o.id+'/return',{reasonCode}));}} data-track-private><select name="reasonCode" aria-label={t('return')}>{['damaged','not_as_described','wrong_item','other'].map(k=><option key={k} value={k}>{statusText(k,language)}</option>)}</select><button data-track-private>{t('return')}</button></form>}
 {o.mine&&o.return_shipment_id&&<p><a href={'/parcels?shipment='+encodeURIComponent(o.return_shipment_id)} data-track-private>{t('return')}</a></p>}
 {o.mine&&o.state==='return_requested'&&!o.return_shipment_id&&<ParcelForm order={o} t={t} language={language} run={run} reverse/>}
 {operatorTools&&o.operator_role&&o.state==='requested'&&<button onClick={()=>run(()=>post('/orders/'+o.id+'/allocate',{}))} data-track-private>{t('allocate')}</button>}
 {operatorTools&&o.operator_role&&['allocated','funds_held'].includes(o.state)&&<OrderCommand action="cancel" order={o} t={t} run={run}/>}
 {operatorTools&&o.operator_role&&['funds_held','picking'].includes(o.state)&&<OrderCommand action="pick" order={o} t={t} run={run}/>}
 {operatorTools&&o.operator_role&&o.state==='picked'&&<OrderCommand action="pack" order={o} t={t} run={run}/>}
 {operatorTools&&o.merchant&&['packed','staged'].includes(o.state)&&!o.shipment_id&&<ParcelForm order={o} t={t} language={language} run={run}/>}
 {operatorTools&&o.operator_role&&o.state==='packed'&&<OrderCommand action="stage" order={o} t={t} run={run}/>}
 {operatorTools&&o.operator_role&&o.state==='staged'&&o.shipment_id&&<OrderCommand action="ship" order={o} t={t} run={run}/>}
 {operatorTools&&o.station_clerk&&o.state==='shipped'&&<OrderCommand action="shelve" order={o} t={t} run={run}/>}
 {operatorTools&&o.operator_role&&o.state==='return_requested'&&o.return_shipment_id&&<OrderCommand action="acceptReturn" order={o} t={t} run={run}/>}
 </fieldset></article>)}</section>;
}
export function HubCommerceAdmin(){
 const {text:t,language}=useText(),[rows,setRows]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState(false),running=useRef(false);
 const adminCopy={
  en:['Hub Station configuration','Origin Station ID','Destination Station ID','Shelf capacity','Approve verified route','Commerce grant','Account ID','Grant kind','Enable grant','Disable grant','Disputes','Authorize return','Dismiss dispute','Approve verified refund','Current password (if configured)','Fresh authenticator code','Confirm approved change'],
  fr:['Configuration des stations Hub','Identifiant station d’origine','Identifiant station de destination','Capacité des étagères','Approuver la route vérifiée','Autorisation commerciale','Identifiant du compte','Type d’autorisation','Activer l’autorisation','Désactiver l’autorisation','Litiges','Autoriser le retour','Rejeter le litige','Approuver le remboursement vérifié','Mot de passe actuel (si configuré)','Nouveau code d’authentification','Confirmer la modification approuvée'],
  ht:['Konfigirasyon estasyon Hub','ID estasyon depa','ID estasyon destinasyon','Kapasite etajè','Apwouve wout verifye a','Otorizasyon komès','ID kont','Kalite otorizasyon','Aktive otorizasyon','Dezaktive otorizasyon','Kontestasyon','Otorize retou','Rejte kontestasyon','Apwouve ranbousman verifye','Modpas aktyèl (si konfigire)','Nouvo kòd otantifikatè','Konfime chanjman apwouve a'],
  es:['Configuración de estaciones Hub','ID de estación de origen','ID de estación de destino','Capacidad de estantes','Aprobar ruta verificada','Permiso comercial','ID de cuenta','Tipo de permiso','Habilitar permiso','Deshabilitar permiso','Disputas','Autorizar devolución','Desestimar disputa','Aprobar reembolso verificado','Contraseña actual (si está configurada)','Código de autenticación nuevo','Confirmar cambio aprobado'],
  ar:['إعداد محطات Hub','معرف محطة المنشأ','معرف محطة الوجهة','سعة الرفوف','اعتماد المسار الموثّق','صلاحية التجارة','معرف الحساب','نوع الصلاحية','تفعيل الصلاحية','تعطيل الصلاحية','النزاعات','الموافقة على الإرجاع','رفض النزاع','اعتماد الاسترداد الموثّق','كلمة المرور الحالية (إن كانت معيّنة)','رمز مصادقة جديد','تأكيد التغيير المعتمد']
 }[language]||['Hub Station configuration','Origin Station ID','Destination Station ID','Shelf capacity','Approve verified route','Commerce grant','Account ID','Grant kind','Enable grant','Disable grant','Disputes','Authorize return','Dismiss dispute','Approve verified refund','Current password (if configured)','Fresh authenticator code','Confirm approved change'];
 const a=i=>adminCopy[i];
 async function load(){setRows(await read('/disputes'));}
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setError(false);try{await fn();await load();}catch{setError(true);}finally{setBusy(false);running.current=false;}}
 const authFields=<><label>{a(14)}<input type="password" name="currentPassword" autoComplete="current-password"/></label><label>{a(15)}<input type="password" name="totpCode" autoComplete="off" inputMode="numeric"/></label><label><input type="checkbox" name="confirm" required data-track-private/>{a(16)}</label></>;
 const submit=(e,fn)=>{e.preventDefault();const f=e.currentTarget,v=Object.fromEntries(new FormData(f));run(async()=>{try{await fn(v);}finally{f.reset();delete v.currentPassword;delete v.totpCode;}});};
 return <section className="ox-explore-panel" data-track-private>
 <h2>{a(0)}</h2>{error&&<p role="alert">{t('error')}</p>}
 <fieldset disabled={busy}><form onSubmit={e=>submit(e,v=>post('/admin/sites',{custodyId:v.custodyId,originStationId:v.originStationId,destinations:[{stationId:v.stationId,capacity:Number(v.capacity)}],confirmed:true,currentPassword:v.currentPassword,totpCode:v.totpCode}))} data-track-private>
 <label>{t('custody')}<input name="custodyId" required/></label><label>{a(1)}<input name="originStationId" required/></label><label>{a(2)}<input name="stationId" required/></label><label>{a(3)}<input name="capacity" required type="number" min="1" max="10000"/></label>{authFields}<button data-track-private>{a(4)}</button></form></fieldset>
 <h3>{a(5)}</h3><fieldset disabled={busy}><form onSubmit={e=>submit(e,v=>post('/admin/grants',{custodyId:v.custodyId,actorId:v.actorId,kind:v.kind,enabled:v.enabled==='true',confirmed:true,currentPassword:v.currentPassword,totpCode:v.totpCode}))} data-track-private>
 <label>{t('custody')}<input name="custodyId" required/></label><label>{a(6)}<input name="actorId" required/></label><label>{a(7)}<select name="kind"><option value="merchant">{statusText('merchant',language)}</option><option value="operator">{statusText('operator',language)}</option></select></label><select name="enabled" aria-label={a(7)}><option value="true">{a(8)}</option><option value="false">{a(9)}</option></select>{authFields}<button data-track-private>{t('confirm')}</button></form></fieldset>
 <RetailBridgeManager admin/>
 <h3>{a(10)}</h3><button disabled={busy} onClick={()=>run(async()=>{})} data-track-private>{t('reload')}</button>
 {rows.map(d=><fieldset key={d.order_id} disabled={busy}><legend>{d.order_id}</legend><p>{statusText(d.reason_code,language)} · {statusText(d.state,language)} · {statusText(d.order_state,language)} · {money(d.total_minor,language)}</p>
 {d.state==='open'&&<form onSubmit={e=>submit(e,v=>post('/disputes/'+d.order_id+'/review',{decision:v.decision,currentPassword:v.currentPassword,totpCode:v.totpCode}))} data-track-private><select name="decision" aria-label={a(10)}><option value="authorize_return">{a(11)}</option><option value="dismiss">{a(12)}</option></select>{authFields}<button data-track-private>{t('confirm')}</button></form>}
 {d.state==='return_authorized'&&d.order_state==='return_received'&&<form onSubmit={e=>submit(e,v=>post('/disputes/'+d.order_id+'/refund',{confirmed:true,currentPassword:v.currentPassword,totpCode:v.totpCode}))} data-track-private>{authFields}<button data-track-private>{a(13)}</button></form>}</fieldset>)}
 </section>;
}

// Separate Hub basket. Group confirmation creates only independent order
// requests, never a combined charge, inventory promise, or parcel.
const groupWords={
 en:{add:'Add to Hub basket',basket:'Hub basket',title:'Grouped Station checkout (HTG)',split:'Each listing is a separate order, even for the same seller. Stock allocation, Credit authorization, shipment, pickup and any cancellation or refund happen independently. Requests are submitted together; no funds are charged now.',minimum:'Add at least two different items (maximum 12).',remove:'Remove',seller:'Seller',lot:'Batch',review:'Review exact split quote',confirm:'I approve these specific separate order requests, quantities, Stations and totals. No payment now.',submit:'Confirm separate order requests',requested:'All order requests saved. Stock and payment are not confirmed.',unknown:'The request outcome is not yet confirmed. Check or retry the same request; do not submit another group.',retry:'Retry exact request',check:'Check saved group',stale:'The quote changed; review a new exact quote.',history:'Grouped order history',view:'View group status',total:'Requested total (not a payment receipt)',individual:'Use each individual order below for its own authorization, pickup or return.',requestedCount:'Separate orders',unavailable:'Some Stations or products are unavailable. Retry or remove those items.'},
 fr:{add:'Ajouter au panier Hub',basket:'Panier Hub',title:'Commande groupée avec retrait en station (HTG)',split:'Chaque annonce constitue une commande séparée, même pour le même vendeur. Allocation, autorisation Credit, expédition, retrait, annulation et remboursement sont indépendants. Les demandes sont transmises ensemble, sans débit maintenant.',minimum:'Ajoutez au moins deux articles différents (12 maximum).',remove:'Retirer',seller:'Vendeur',lot:'Lot',review:'Vérifier le devis exact des commandes séparées',confirm:'J’approuve ces demandes séparées, quantités, stations et montants exacts. Aucun paiement maintenant.',submit:'Confirmer les demandes séparées',requested:'Toutes les demandes sont enregistrées. Stock et paiement non confirmés.',unknown:'Le résultat reste incertain. Vérifiez ou réessayez la même demande ; ne créez pas un autre groupe.',retry:'Réessayer la demande exacte',check:'Vérifier le groupe enregistré',stale:'Le devis a changé ; vérifiez un nouveau devis exact.',history:'Historique des groupes de commandes',view:'Voir le statut du groupe',total:'Total demandé (pas un reçu de paiement)',individual:'Utilisez chaque commande ci-dessous pour son autorisation, retrait ou retour.',requestedCount:'Commandes séparées',unavailable:'Certaines stations ou certains produits sont indisponibles. Réessayez ou retirez-les.'},
 ht:{add:'Ajoute nan panye Hub',basket:'Panye Hub',title:'Kòmann gwoupe ak retrè nan estasyon (HTG)',split:'Chak òf se yon kòmann apa, menm pou menm vandè a. Rezèvasyon stock, otorizasyon Credit, ekspedisyon, retrè, anilasyon ak ranbousman fèt apa. Nou voye demann yo ansanm; pa gen debi kounye a.',minimum:'Ajoute omwen de atik diferan (12 maksimòm).',remove:'Retire',seller:'Vandè',lot:'Lo',review:'Verifye pri egzak kòmann apa yo',confirm:'Mwen apwouve demann apa sa yo, kantite, estasyon ak montan egzak. Pa gen peman kounye a.',submit:'Konfime demann kòmann apa yo',requested:'Tout demann yo anrejistre. Stock ak peman poko konfime.',unknown:'Rezilta demann nan poko konfime. Verifye oswa eseye menm demann nan ankò; pa kreye yon lòt gwoup.',retry:'Eseye menm demann nan ankò',check:'Verifye gwoup ki anrejistre a',stale:'Pri a chanje; verifye yon nouvo pri egzak.',history:'Istwa gwoup kòmann yo',view:'Gade estati gwoup la',total:'Total demann (se pa resi peman)',individual:'Itilize chak kòmann apa anba a pou otorizasyon, retrè oswa retou li.',requestedCount:'Kòmann apa',unavailable:'Gen estasyon oswa atik ki pa disponib. Eseye ankò oswa retire yo.'},
 es:{add:'Añadir a la cesta Hub',basket:'Cesta Hub',title:'Pago agrupado con recogida en estación (HTG)',split:'Cada publicación es un pedido separado, incluso del mismo vendedor. La asignación, autorización de Credit, envío, recogida, cancelación y reembolso son independientes. Las solicitudes se envían juntas, sin cobrar ahora.',minimum:'Añade al menos dos artículos distintos (máximo 12).',remove:'Quitar',seller:'Vendedor',lot:'Lote',review:'Revisar cotización exacta separada',confirm:'Apruebo estas solicitudes separadas, cantidades, estaciones e importes exactos. Sin pago ahora.',submit:'Confirmar solicitudes separadas',requested:'Todas las solicitudes guardadas. Existencias y pago no confirmados.',unknown:'El resultado aún no está confirmado. Comprueba o reintenta la misma solicitud; no crees otro grupo.',retry:'Reintentar la solicitud exacta',check:'Comprobar grupo guardado',stale:'La cotización cambió; revisa una nueva cotización exacta.',history:'Historial de pedidos agrupados',view:'Ver estado del grupo',total:'Total solicitado (no es recibo de pago)',individual:'Usa cada pedido individual de abajo para su autorización, recogida o devolución.',requestedCount:'Pedidos separados',unavailable:'Algunas estaciones o productos no están disponibles. Reintenta o retíralos.'},
 ar:{add:'إضافة إلى سلة Hub',basket:'سلة Hub',title:'طلبات مجمّعة للاستلام من المحطة (HTG)',split:'كل عرض يشكّل طلبًا منفصلًا حتى عند البائع نفسه. تخصيص المخزون وتفويض Credit والشحن والاستلام والإلغاء والاسترداد عمليات مستقلة. تُرسل الطلبات معًا دون خصم أي مبلغ الآن.',minimum:'أضف صنفين مختلفين على الأقل (12 كحد أقصى).',remove:'إزالة',seller:'البائع',lot:'الدفعة',review:'مراجعة عروض الأسعار المنفصلة الدقيقة',confirm:'أوافق على هذه الطلبات المنفصلة والكميات والمحطات والإجماليات المحددة. لا دفع الآن.',submit:'تأكيد الطلبات المنفصلة',requested:'تم حفظ جميع الطلبات. لم يؤكد المخزون أو الدفع.',unknown:'لم يتم تأكيد نتيجة الطلب بعد. تحقق أو أعد إرسال الطلب نفسه؛ لا تنشئ مجموعة أخرى.',retry:'إعادة الطلب نفسه',check:'التحقق من المجموعة المحفوظة',stale:'تغير عرض السعر؛ راجع عرضًا دقيقًا جديدًا.',history:'سجل الطلبات المجمعة',view:'عرض حالة المجموعة',total:'الإجمالي المطلوب (ليس إيصال دفع)',individual:'استخدم كل طلب منفصل أدناه للتفويض أو الاستلام أو الإرجاع.',requestedCount:'طلبات منفصلة',unavailable:'بعض المحطات أو السلع غير متاحة. أعد المحاولة أو أزلها.'}
};
const groupCopy=l=>groupWords[l]||groupWords.en;
const paymentKeys=['not_authorized','held','authorization_expired','released','paid','partial_refund','refunded','review_required'];
const paymentCopy={
 en:['Payment status','Not authorized','Held, not paid','Authorization expired or released; renew explicitly','Hold released','Paid','Partially refunded','Refunded','Payment proof requires review','Held amount','Posted payment','Posted refund'],
 fr:['Statut de paiement','Non autorisé','Fonds bloqués, non payés','Autorisation expirée ou libérée ; renouveler explicitement','Blocage libéré','Payé','Partiellement remboursé','Remboursé','Preuve de paiement à vérifier','Montant bloqué','Paiement comptabilisé','Remboursement comptabilisé'],
 ht:['Estati peman','Poko otorize','Lajan rezève, poko peye','Otorizasyon ekspire oswa libere; renouvle li klèman','Rezèvasyon libere','Peye','Ranbouse yon pati','Ranbouse','Prèv peman bezwen verifikasyon','Montan rezève','Peman anrejistre','Ranbousman anrejistre'],
 es:['Estado de pago','No autorizado','Retenido, no pagado','Autorización caducada o liberada; renueva expresamente','Retención liberada','Pagado','Reembolso parcial','Reembolsado','Prueba de pago pendiente de revisión','Importe retenido','Pago contabilizado','Reembolso contabilizado'],
 ar:['حالة الدفع','لم يتم التفويض','محجوز، غير مدفوع','انتهى التفويض أو تم تحريره؛ جدده صراحةً','تم تحرير الحجز','مدفوع','تم رد جزء من المبلغ','تم رد المبلغ','إثبات الدفع بحاجة إلى مراجعة','المبلغ المحجوز','الدفع المثبت','الاسترداد المثبت']
};
const paymentText=(l,state)=>(paymentCopy[l]||paymentCopy.en)[paymentKeys.indexOf(state)+1]|| (paymentCopy[l]||paymentCopy.en)[8];

const GROUP_LIMIT=12;
const validQty=v=>Number.isSafeInteger(Number(v))&&Number(v)>=1&&Number(v)<=10000;
const moneyLine=(q,l)=>money(q.totalMinor,l);
const quoteMinor=n=>Number.isSafeInteger(n)&&n>=0;
const groupUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const isGroupQuote=(q,items)=>!!q&&q.splitMode==='per_listing'&&q.currency==='HTG'&&/^[a-f0-9]{64}$/.test(q.quoteFingerprint||'')
 &&[q.totalMinor,q.subtotalMinor,q.taxMinor].every(quoteMinor)&&q.totalMinor===q.subtotalMinor+q.taxMinor&&Array.isArray(q.items)&&q.items.length===items.length
 &&q.items.every((o,i)=>o.productId===items[i].productId&&o.stationId===items[i].stationId&&o.quantity===items[i].quantity&&groupUuid(o.offerId)&&typeof o.sellerName==='string'&&typeof o.productName==='string'&&typeof o.stationName==='string'&&typeof o.lot==='string'&&o.currency==='HTG'&&o.shippingMinor===0&&[o.totalMinor,o.taxMinor,o.subtotalMinor,o.unitMinor].every(quoteMinor)&&o.unitMinor>0&&o.subtotalMinor===o.unitMinor*o.quantity&&o.totalMinor===o.subtotalMinor+o.taxMinor)
 &&q.items.reduce((n,o)=>n+o.totalMinor,0)===q.totalMinor&&q.items.reduce((n,o)=>n+o.taxMinor,0)===q.taxMinor;

function GroupReceipt({group}){const {text:t,language:l}=useText(),c=groupCopy(l),p=paymentCopy[l]||paymentCopy.en;
 return <section className="ox-explore-panel" data-track-private aria-label={c.history} style={{minWidth:0,overflowWrap:'anywhere'}}>
 <p><strong>{c.requestedCount}: {group.itemCount}</strong> · {c.total}: <bdi>{money(group.totalMinor,l)}</bdi></p>
 <p>{t('reference')}: <bdi>{group.id}</bdi></p><p>{c.split}</p>
 {group.orders.map(o=><article key={o.id} className="ox-explore-panel" style={{minWidth:0}}><h3>{o.productName} × {o.quantity}</h3>
  <p>{c.seller}: {o.sellerName} · {o.stationName}{o.lot?<> · {c.lot}: {o.lot}</>:null}</p>
  <p>{t('tax')}: <bdi>{money(o.taxMinor,l)}</bdi> · {c.total}: <bdi>{moneyLine(o,l)}</bdi></p>
  <p>{t('status')}: <strong>{o.state==='funds_held'&&o.paymentState!=='held'?statusText('allocated',l):statusText(o.state,l)}</strong>{o.disputeState?<> · {statusText(o.disputeState,l)}</>:null} · <bdi>{o.id}</bdi></p>
  <p>{p[0]}: <strong>{paymentKeys.includes(o.paymentState)?paymentText(l,o.paymentState):p[8]}</strong></p>
  {Number.isSafeInteger(o.heldMinor)&&o.heldMinor>0&&<p>{p[9]}: <bdi>{money(o.heldMinor,l)}</bdi>{o.expiresAt?<> · {t('expires')}: {new Date(o.expiresAt).toLocaleString(l)}</>:null}</p>}
  {Number.isSafeInteger(o.paidMinor)&&o.paidMinor>0&&<p>{p[10]}: <bdi>{money(o.paidMinor,l)}</bdi></p>}
  {Number.isSafeInteger(o.refundedMinor)&&o.refundedMinor>0&&<p>{p[11]}: <bdi>{money(o.refundedMinor,l)}</bdi></p>}
 </article>)}<p>{c.individual}</p></section>;
}
export function HubBasketButton({count,pending,onClick}){const {language:l}=useText(),c=groupCopy(l);return <button type="button" data-track-private className="ox-explore-action ox-explore-action--secondary" onClick={onClick}>{c.basket}{count?<> ({count})</>:null}{pending?<> · {c.check}</>:null}</button>;}
export function HubGroupCheckout({basket,onBasketChange,pending,onPending,onSaved,onClose}){
 const {text:t,language:l}=useText(),c=groupCopy(l);
 const [stationLists,setStations]=useState({}),[quote,setQuote]=useState(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(null),[retry,setRetry]=useState(0);
 const alive=useRef(true),running=useRef(false);
 const identities=basket.map(i=>i.product.id).join(',');
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{
  if(pending||!basket.length)return;
  let live=true;setStations({});
  Promise.allSettled(basket.map(async i=>[i.product.id,await read('/products/'+i.product.id+'/stations')])).then(results=>{
   if(!live)return;const data={};results.forEach((r,i)=>{data[basket[i].product.id]=r.status==='fulfilled'&&Array.isArray(r.value[1])?r.value[1]:[];});
   setStations(data);if(results.some(r=>r.status==='rejected'||!Array.isArray(r.value?.[1])||!r.value[1].length))setError('stations');
  });return()=>{live=false;};
 },[identities,retry,!!pending]);
 function edit(next){if(running.current||pending)return;onBasketChange(next);setQuote(null);setConfirmed(false);setError('');}
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setError('');try{await fn();}catch(e){if(alive.current)setError(e?.response?.data?.code==='hub_commerce_group_quote'?'stale':'unknown');}finally{running.current=false;if(alive.current)setBusy(false);}}
 const valid=basket.length>=2&&basket.length<=GROUP_LIMIT&&basket.every(i=>validQty(i.quantity)&&stationLists[i.product.id]?.some(s=>s.id===i.stationId));
 const bodyItems=basket.map(i=>({productId:i.product.id,stationId:i.stationId,quantity:Number(i.quantity)}));
 function acceptReceipt(g,expected){
  // A malformed success is still uncertain; never clear the retry key
  // without exact group/child evidence.
  if(!g||g.id!==expected.requestId||g.splitMode!=='per_listing'||g.currency!=='HTG'||g.totalMinor!==expected.totalMinor||g.itemCount!==expected.items.length||!Array.isArray(g.orders)||g.orders.length!==expected.items.length||new Set(g.orders.map(o=>o.id)).size!==expected.items.length||!g.orders.every((o,i)=>groupUuid(o.id)&&o.productId===expected.items[i].productId&&o.stationId===expected.items[i].stationId&&o.quantity===expected.items[i].quantity&&stateKeys.slice(0,14).includes(o.state)&&paymentKeys.includes(o.paymentState)&&quoteMinor(o.totalMinor)&&quoteMinor(o.taxMinor)&&quoteMinor(o.unitMinor)&&o.totalMinor===o.unitMinor*o.quantity+o.taxMinor)||g.orders.reduce((n,o)=>n+o.totalMinor,0)!==expected.totalMinor)throw Error('group outcome unverified');
  if(alive.current){setSaved(g);onSaved(g);}
 }
 async function submit(exact){
  try{acceptReceipt(await post('/groups',exact),exact);}
  catch(e){
   // A specific re-quote rejection guarantees no new group request was
   // committed. All other errors retain the prior idempotency key.
   if(alive.current&&e?.response?.data?.code==='hub_commerce_group_quote'){onPending(null);setQuote(null);setConfirmed(false);}
   throw e;
  }
 }
 return <section className="ox-explore-panel" data-track-private aria-label={c.title} style={{minWidth:0,overflowWrap:'anywhere'}}>
 <h2>{c.title}</h2><p>{c.split}</p>
 {saved?<><p role="status">{c.requested}</p><GroupReceipt group={saved}/></>:pending?<><p role="alert">{c.unknown}</p><p>{c.requestedCount}: {pending.items.length} · {c.total}: <bdi>{money(pending.totalMinor,l)}</bdi></p>
  <button disabled={busy} type="button" data-track-private onClick={()=>run(()=>submit(pending))}>{c.retry}</button>
  <button disabled={busy} type="button" data-track-private onClick={()=>run(async()=>acceptReceipt(await read('/groups/'+pending.requestId),pending))}>{c.check}</button>
 </>:<>
  {basket.length<2&&<p role="status">{c.minimum}</p>}
  <form onSubmit={e=>{e.preventDefault();if(!valid)return;run(async()=>{const q=await post('/groups/quote',{items:bodyItems});if(alive.current){if(!isGroupQuote(q,bodyItems))throw Error('group quote invalid');setQuote(q);setConfirmed(false);}});}} data-track-private>
   {basket.map((item,i)=><fieldset key={item.product.id} disabled={busy} style={{minWidth:0}}><legend>{item.product.name}</legend>
    <label>{t('station')}<select required value={item.stationId||''} style={{maxWidth:'100%'}} onChange={e=>edit(basket.map((x,j)=>j===i?{...x,stationId:e.target.value}:x))}>
     <option value="">{t('station')}</option>{(stationLists[item.product.id]||[]).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <label>{t('quantity')}<input required type="number" min="1" max="10000" value={item.quantity} onChange={e=>edit(basket.map((x,j)=>j===i?{...x,quantity:e.target.value}:x))}/></label>
    <button type="button" disabled={busy} onClick={()=>edit(basket.filter((_,j)=>j!==i))} data-track-private>{c.remove}</button>
   </fieldset>)}
   <button disabled={!valid||busy} data-track-private>{c.review}</button>
   {error==='stations'&&<button type="button" disabled={busy} data-track-private onClick={()=>setRetry(x=>x+1)}>{t('reload')}</button>}
  </form>
  {quote&&<div><h3>{c.review}</h3>{quote.items.map(q=><article key={q.productId} className="ox-explore-panel"><h4>{q.productName} × {q.quantity}</h4><p>{c.seller}: {q.sellerName} · {q.stationName} · {c.lot}: {q.lot}</p><p>{t('tax')}: <bdi>{money(q.taxMinor,l)}</bdi> · {t('total')}: <bdi>{moneyLine(q,l)}</bdi></p></article>)}
   <p><strong>{c.total}: <bdi>{money(quote.totalMinor,l)}</bdi></strong> · {t('tax')}: <bdi>{money(quote.taxMinor,l)}</bdi></p><p>{t('sellerShipping')}</p>
   <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)} data-track-private/>{c.confirm}</label>
   <button disabled={busy||!confirmed} type="button" data-track-private onClick={()=>{if(running.current||!confirmed)return;const exact={requestId:id(),items:bodyItems,quoteFingerprint:quote.quoteFingerprint,totalMinor:quote.totalMinor,currency:'HTG',splitMode:'per_listing',confirmed:true};onPending(exact);run(()=>submit(exact));}}>{c.submit}</button>
  </div>}
 </>}
 {error&&<p role="alert">{error==='stale'?c.stale:error==='stations'?c.unavailable:pending?c.unknown:t('error')}</p>}
 <button type="button" disabled={busy} onClick={onClose} data-track-private>{t('close')}</button></section>;
}
const historyWords={
 en:['Load saved groups','Load earlier groups','No saved groups','No earlier groups'],
 fr:['Charger les groupes enregistrés','Charger les groupes précédents','Aucun groupe enregistré','Aucun groupe précédent'],
 ht:['Chaje gwoup ki anrejistre yo','Chaje gwoup ki pi ansyen yo','Pa gen gwoup anrejistre','Pa gen gwoup pi ansyen'],
 es:['Cargar grupos guardados','Cargar grupos anteriores','No hay grupos guardados','No hay grupos anteriores'],
 ar:['تحميل المجموعات المحفوظة','تحميل المجموعات السابقة','لا مجموعات محفوظة','لا مجموعات سابقة']
};
function HubGroupHistory({ids}){
 const {text:t,language:l}=useText(),c=groupCopy(l),w=historyWords[l]||historyWords.en,[detail,setDetail]=useState(null),[pageIds,setPageIds]=useState([]),[cursor,setCursor]=useState(null),[loaded,setLoaded]=useState(false),[more,setMore]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false),alive=useRef(true),running=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 async function run(fn){if(running.current)return;running.current=true;setBusy(true);setError(false);setDetail(null);try{await fn();}catch{if(alive.current)setError(true);}finally{running.current=false;if(alive.current)setBusy(false);}}
 async function check(gid){return run(async()=>{const g=await read('/groups/'+gid);if(alive.current){if(g?.id!==gid||!Array.isArray(g.orders))throw Error('group');setDetail(g);}});}
 async function load(earlier=false){return run(async()=>{const groups=await read('/groups'+(earlier?'?before='+encodeURIComponent(cursor):''));if(!alive.current)return;
  if(!Array.isArray(groups)||groups.length>20||groups.some(g=>!groupUuid(g?.id))||new Set(groups.map(g=>g.id)).size!==groups.length||(earlier&&groups.some(g=>pageIds.includes(g.id))))throw Error('groups');
  setLoaded(true);setPageIds(p=>earlier?[...p,...groups.map(g=>g.id)]:groups.map(g=>g.id));setMore(groups.length===20);setCursor(groups.at(-1)?.id||null);
 });}
 const all=[...new Set([...ids,...pageIds])];
 return <section className="ox-explore-panel" data-track-private aria-label={c.history} style={{minWidth:0,overflowWrap:'anywhere'}}><h3>{c.history}</h3>
 <button disabled={busy} type="button" onClick={()=>load()} data-track-private>{w[0]}</button>
 {all.map(gid=><p key={gid}><button disabled={busy} type="button" onClick={()=>check(gid)} data-track-private>{c.view}</button> <bdi>{gid}</bdi></p>)}
 {loaded&&all.length===0&&<p role="status">{w[2]}</p>}
 {more&&cursor&&<button disabled={busy} type="button" onClick={()=>load(true)} data-track-private>{w[1]}</button>}
 {loaded&&all.length>0&&!more&&<p>{w[3]}</p>}
 {error&&<p role="alert">{t('error')}</p>}{detail&&<GroupReceipt group={detail}/>}</section>;
}

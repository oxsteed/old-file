import {useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../../api/axios';

const labels={
 en:{title:'Procurement fee planning',intro:'Planning only. Supplier cost and the existing FX fee stay separate from the proposed service fee (0–2% of HTG principal). No additional fee, payment or tax is authorized.',quote:'Based on your current exact Credit quote; not a posted payment.',manual:'Illustrative inputs only, not verified supplier or FX evidence.',currency:'Supplier currency',supplier:'Supplier amount (minor units)',principal:'HTG principal (centimes)',fx:'FX fee (HTG centimes)',rate:'Proposed fee (basis points, 100 = 1%)',show:'Calculate preview',source:'Supplier principal + FX fee (HTG)',service:'Proposed service fee (HTG)',total:'Hypothetical total (HTG)',actual:'Additional fee charged (HTG)',error:'Preview unavailable. No payment was made.'},
 fr:{title:'Simulation des frais d’achat',intro:'Simulation uniquement. Le coût fournisseur et les frais de change restent distincts des frais de service proposés (0–2 % du principal HTG). Aucun frais, paiement ou impôt supplémentaire n’est autorisé.',quote:'Selon votre devis Crédit exact et actuel ; paiement non effectué.',manual:'Valeurs illustratives uniquement, sans preuve du fournisseur ni du change.',currency:'Devise fournisseur',supplier:'Montant fournisseur (unités mineures)',principal:'Principal HTG (centimes)',fx:'Frais de change (centimes HTG)',rate:'Frais proposés (points de base, 100 = 1 %)',show:'Calculer la simulation',source:'Principal fournisseur + change (HTG)',service:'Frais de service proposés (HTG)',total:'Total hypothétique (HTG)',actual:'Frais supplémentaires débités (HTG)',error:'Simulation indisponible. Aucun paiement effectué.'},
 ht:{title:'Planifikasyon frè acha',intro:'Pou planifikasyon sèlman. Pri founisè ak frè echanj la rete separe ak frè sèvis pwopoze a (0–2% kapital HTG). Pa gen okenn frè, peman oswa taks anplis ki otorize.',quote:'Baze sou devis Kredi egzak ou genyen kounye a; pa yon peman anrejistre.',manual:'Chif egzanp sèlman, pa prèv founisè oswa echanj verifye.',currency:'Lajan founisè',supplier:'Montan founisè (inite minè)',principal:'Kapital HTG (santim)',fx:'Frè echanj (santim HTG)',rate:'Frè pwopoze (pwen baz, 100 = 1%)',show:'Kalkile estimasyon',source:'Kapital founisè + frè echanj (HTG)',service:'Frè sèvis pwopoze (HTG)',total:'Total ipotetik (HTG)',actual:'Frè anplis debite (HTG)',error:'Estimasyon pa disponib. Pa gen peman ki fèt.'},
 es:{title:'Planificación de comisiones de compra',intro:'Solo planificación. El coste del proveedor y la comisión de cambio se separan de la comisión propuesta (0–2 % del principal HTG). No se autoriza ninguna comisión, pago ni impuesto adicional.',quote:'Basado en tu cotización Crédito exacta vigente; no es un pago contabilizado.',manual:'Datos ilustrativos, no prueban el proveedor ni la conversión.',currency:'Moneda del proveedor',supplier:'Importe del proveedor (unidades menores)',principal:'Principal HTG (céntimos)',fx:'Comisión de cambio (céntimos HTG)',rate:'Comisión propuesta (puntos básicos, 100 = 1 %)',show:'Calcular simulación',source:'Principal + comisión de cambio (HTG)',service:'Comisión propuesta (HTG)',total:'Total hipotético (HTG)',actual:'Comisión adicional cobrada (HTG)',error:'Simulación no disponible. No se realizó ningún pago.'},
 ar:{title:'تخطيط رسوم المشتريات',intro:'للتخطيط فقط. تبقى تكلفة المورد ورسوم الصرف منفصلة عن رسوم الخدمة المقترحة (0–2% من أصل مبلغ HTG). لا توجد موافقة على رسوم أو دفع أو ضريبة إضافية.',quote:'استنادًا إلى عرض الائتمان الدقيق الحالي؛ ليس دفعة مسجلة.',manual:'مدخلات توضيحية فقط ولا تثبت المورد أو الصرف.',currency:'عملة المورد',supplier:'مبلغ المورد (أصغر الوحدات)',principal:'أصل مبلغ HTG (سنتيم)',fx:'رسوم الصرف (سنتيم HTG)',rate:'الرسوم المقترحة (نقاط أساس، 100 = 1%)',show:'احسب المعاينة',source:'أصل مبلغ المورد ورسوم الصرف (HTG)',service:'رسوم الخدمة المقترحة (HTG)',total:'المجموع الافتراضي (HTG)',actual:'الرسوم الإضافية المحصلة (HTG)',error:'المعاينة غير متاحة. لم يتم الدفع.'}
};
function money(value){try{const n=BigInt(value);return 'HTG '+(n/100n)+'.'+String(n%100n).padStart(2,'0');}catch{return '—';}}
export default function ProcurementPricingPreview({site,custodyId,sourceId,quoteId}){
 const {i18n}=useTranslation();
 const t=labels[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||labels.en;
 const selected=site||custodyId;
 if(!selected)return null;
 return <Preview key={[selected,sourceId,quoteId].join(':')} site={selected} {...{sourceId,quoteId,t}}/>;
}
function Preview({site,sourceId,quoteId,t}){
 const [currency,setCurrency]=useState('USD'),[result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const locked=useRef(false);
 const exact=Boolean(sourceId&&quoteId);
 const change=()=>{setResult(null);setError(false);};
 async function submit(e){
  e.preventDefault();if(locked.current)return;locked.current=true;setBusy(true);setResult(null);setError(false);
  try{
   const f=e.currentTarget.elements,serviceRateBps=Number(f.rate.value);
   const body=exact?{quoteId:String(quoteId),serviceRateBps}:{supplierCurrency:currency,supplierMinor:f.supplier.value,verifiedTargetMinor:f.supplier.value,
    fxSourcePrincipalMinor:currency==='HTG'?f.supplier.value:f.principal.value,fxFeeMinor:currency==='HTG'?'0':f.fx.value,serviceRateBps};
   const path='/logistics/hub-materials/'+site+(exact?'/supplier/'+sourceId+'/pricing-preview':'/procurement-pricing-preview');
   const r=await api.post(path,body);const data=r?.data?.data;
   if(data?.mode!=='simulation_only'||data.activationAllowed!==false||data.actualFeeMinor!=='0'||data.quoteEvidenceVerified!==exact)throw Error('Preview contract');
   setResult(data);
  }catch{setError(true);}finally{locked.current=false;setBusy(false);}
 }
 return <details className="hub-panel" data-track-private={true} open={exact||undefined}><summary>{t.title}</summary><p>{t.intro}</p><p>{exact?t.quote:t.manual}</p>
 <form onSubmit={submit} onChange={change} data-track-private>
 {!exact&&<><label>{t.currency}<select value={currency} onChange={e=>{setCurrency(e.target.value);change();}} disabled={busy}><option>USD</option><option>HTG</option></select></label>
 <label>{t.supplier}<input name="supplier" inputMode="numeric" pattern="[1-9][0-9]{0,9}" required disabled={busy}/></label>
 {currency==='USD'&&<><label>{t.principal}<input name="principal" inputMode="numeric" pattern="[1-9][0-9]{0,9}" required disabled={busy}/></label>
 <label>{t.fx}<input name="fx" inputMode="numeric" pattern="0|[1-9][0-9]{0,9}" required disabled={busy}/></label></>}</>}
 <label>{t.rate}<input name="rate" type="number" min="0" max="200" step="1" defaultValue="0" required disabled={busy}/></label><button disabled={busy} data-track-private>{t.show}</button>
 </form>{error&&<p role="alert">{t.error}</p>}{result&&<dl aria-live="polite">
 <dt>{t.source}</dt><dd><bdi>{money(result.sourceCostMinor)}</bdi></dd>
 <dt>{t.service}</dt><dd><bdi>{money(result.proposedServiceFeeMinor)}</bdi></dd>
 <dt>{t.total}</dt><dd><bdi>{money(result.hypotheticalTotalHtgMinor)}</bdi></dd>
 <dt>{t.actual}</dt><dd><bdi>{money(result.actualFeeMinor)}</bdi></dd>
 </dl>}</details>;
}

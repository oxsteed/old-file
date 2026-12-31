import React,{useEffect,useRef,useState} from 'react';
import QRCodeStyling from 'qr-code-styling';
import PrintedCreditScanner from './PrintedCreditScanner';
import {decodeLocalFrame} from './printedQrScanner';

// Fixed dense noncredential QR: it deliberately cannot match an edition
// token or a sale UUID. No user, terminal, customer or wallet data.
const MARKER='OXSTEED-CALIBRATION-NOT-CREDIT-'+('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-'.repeat(8));
const accept=value=>value===MARKER;
const copy={
 en:['Printer and scanner calibration','Test only. No card, PIN, balance or payment. Print at 100% and measure the 50 mm line. Scan the printed test QR using your actual camera or reader.','Print test sheet','50 mm reference line','Test QR read correctly. Check the physical line and print quality separately.','Test QR did not match. Try again with better light, focus or the local photo option.','Test keyboard-style QR reader','Check test code','Calibration image unavailable. Reopen this panel.','Test sheet — not a Credit card'],
 fr:['Calibrage de l’imprimante et du lecteur','Test uniquement. Aucune carte, aucun PIN, solde ou paiement. Imprimez à 100 % et mesurez la ligne de 50 mm. Scannez le QR imprimé avec votre caméra ou lecteur réel.','Imprimer la feuille de test','Ligne de référence de 50 mm','QR de test lu correctement. Vérifiez séparément la ligne physique et la qualité d’impression.','QR de test non reconnu. Réessayez avec plus de lumière, une meilleure mise au point ou la photo locale.','Tester le lecteur QR de type clavier','Vérifier le code de test','Image de calibrage indisponible. Rouvrez ce panneau.','Feuille de test — pas une carte Credit'],
 ht:['Kalibrasyon enprimant ak lektè','Tès sèlman. Pa gen kat, PIN, balans ni peman. Enprime a 100% epi mezire liy 50 mm nan. Eskane QR enprime a ak kamera oswa lektè ou.','Enprime fèy tès','Liy referans 50 mm','QR tès la li kòrèkteman. Tcheke liy fizik la ak kalite enpresyon apa.','QR tès la pa koresponn. Eseye ankò ak plis limyè, bon fokus oswa foto lokal.','Teste lektè QR ki sèvi tankou klavye','Tcheke kòd tès','Imaj kalibrasyon pa disponib. Louvri panèl la ankò.','Fèy tès — se pa yon kat Credit'],
 es:['Calibración de impresora y lector','Solo prueba. Sin tarjeta, PIN, saldo ni pago. Imprime al 100 % y mide la línea de 50 mm. Escanea el QR impreso con tu cámara o lector real.','Imprimir hoja de prueba','Línea de referencia de 50 mm','QR de prueba leído correctamente. Comprueba por separado la línea física y la calidad de impresión.','El QR no coincide. Intenta con mejor luz, enfoque o una foto local.','Probar lector QR de teclado','Comprobar código de prueba','Imagen de calibración no disponible. Vuelve a abrir este panel.','Hoja de prueba — no es una tarjeta Credit'],
 ar:['معايرة الطابعة وقارئ الرموز','اختبار فقط. لا بطاقة ولا رقم PIN ولا رصيد ولا دفع. اطبع بنسبة 100٪ وقِس خط 50 مم. امسح رمز الاختبار المطبوع بالكاميرا أو القارئ الفعلي.','طباعة ورقة الاختبار','خط مرجعي 50 مم','تمت قراءة رمز الاختبار. تحقق من الخط الفعلي وجودة الطباعة بشكل منفصل.','الرمز غير مطابق. أعد المحاولة بإضاءة أو تركيز أفضل أو بصورة محلية.','اختبار قارئ رمز يعمل كلوحة مفاتيح','فحص رمز الاختبار','صورة المعايرة غير متاحة. أعد فتح اللوحة.','ورقة اختبار — ليست بطاقة Credit']
};
function Sheet({t,c}){
 const node=useRef(null),sheet=useRef(null),reader=useRef(null);
 const [ready,setReady]=useState(false),[failure,setFailure]=useState(false),[result,setResult]=useState(null);
 useEffect(()=>{
  const target=node.current;let live=true;
  const qr=new QRCodeStyling({width:640,height:640,type:'canvas',margin:50,data:MARKER,
   qrOptions:{errorCorrectionLevel:'M'},dotsOptions:{color:'#000'},backgroundOptions:{color:'#fff'}});
  qr.append(target);
  qr.getRawData('png').then(async blob=>{
   if(!live)return;
   if(!blob||!accept(await decodeLocalFrame(target.querySelector('canvas'))))throw Error();
   if(live)setReady(true);
  }).catch(()=>{if(live)setFailure(true);});
  return()=>{live=false;target.replaceChildren();};
 },[]);
 const read=value=>setResult(accept(value));
 return <>
  <p>{c[1]}</p>
  <div ref={sheet} className="pc-calibration-sheet">
   <b>{c[9]}</b><div ref={node} aria-hidden="true"/><span>{c[3]}</span><div className="pc-calibration-ruler" aria-hidden="true"/>
  </div>
  <button type="button" disabled={!ready||failure} data-track-private onClick={()=>{
   const element=sheet.current;element.classList.add('pc-print');
   try{window.print();}finally{element.classList.remove('pc-print');}
  }}>{c[2]}</button>
  {failure&&<p role="alert">{c[8]}</p>}
  <PrintedCreditScanner t={{...t,scanInvalid:c[5],scanImageFailed:c[5]}} canStart={()=>true} read={read} accept={accept}/>
  <label>{c[6]}<input ref={reader} type="password" maxLength={1024} autoComplete="off" dir="ltr" data-track-private
   onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();read(e.currentTarget.value.trim());e.currentTarget.value='';}}}/></label>
  <button type="button" data-track-private onClick={()=>{read(reader.current.value.trim());reader.current.value='';}}>{c[7]}</button>
  {result!==null&&<p role="status">{c[result?4:5]}</p>}
 </>;
}
export default function PrintedCreditCalibration({lang,t,onOpenChange}){
 const c=copy[lang?.split('-')[0]]||copy.en;
 const [open,setOpen]=useState(false);
 return <details data-track-private onToggle={e=>{setOpen(e.currentTarget.open);onOpenChange(e.currentTarget.open);}}>
  <summary>{c[0]}</summary>{open&&<Sheet {...{c,t}}/>}
 </details>;
}

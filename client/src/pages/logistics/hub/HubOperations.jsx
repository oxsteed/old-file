import {createContext,useContext,useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../../api/axios';
import {labels} from './hubText';
import {HubCommerceDesk,HubCommerceAdmin} from './HubCommerce';
import HubFinancialStatement from './HubFinancialStatement';
import HubMerchantFees,{HubMerchantFeeAdmin} from './HubMerchantFees';
import HubMeterInvoices,{HubMeterQuote,meterQuoteValid,useMeterText,HubMeterAdmin} from './HubMeterInvoices';
import HubRentalDeposit,{HubDepositQuote,depositTermsValid,HubDepositAdmin} from './HubDeposits';
import HubQualityDisposition from './HubQualityDisposition';
import HubReworkSuccessor from './HubReworkSuccessor';
import {useSafeguardText} from './HubSafeguardControls';
import HubMaterialProcurement from './HubMaterialProcurement';
import DockScheduling from '../DockScheduling';
import './trial.css';
const Hub=createContext(null);
const base='/logistics/hub-operations';
const ref=id=>id?.slice(0,8).toUpperCase();
const iso=value=>new Date(value).toISOString();
const minor=s=>{
  if(!/^(0|[1-9]\d{0,9})([.,]\d{1,2})?$/.test(s))throw Error();
  const [units,fraction='']=s.split(/[.,]/);
  return String(BigInt(units)*100n+BigInt(fraction.padEnd(2,'0')));
};
const price=n=>{
  const value=BigInt(n),abs=value<0n?-value:value;
  return 'HTG '+(value<0n?'−':'')+String(abs/100n)+'.'+String(abs%100n).padStart(2,'0');
};
const each=(units,rate)=>/^\d{1,9}$/.test(units)?String(BigInt(units)*BigInt(rate)):'0';
const byId=(rows,id)=>rows.find(r=>r.id===id);
function Field({name,label=name,options,children,optional=false,...props}) {
  const {l}=useContext(Hub);
  return <label><span>{l(label)}</span>{options?
    <select name={name} required={!optional} defaultValue="" {...props}>
      <option value="">—</option>{options.map(([v,text])=><option key={v} value={v}>{text}</option>)}
    </select>:<input name={name} required={!optional} autoComplete="off" maxLength={80} {...props}/>}
    {children}</label>;
}
function Count({name='units',...props}) {
  return <Field name={name} inputMode="numeric" pattern="[1-9][0-9]{0,8}" defaultValue="1" {...props}/>;
}
function Money(props) {
  return <Field inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" placeholder="HTG" {...props}/>;
}
function Command({kind,input,children,disabled=false,title}) {
  const {send,l,invalid,data}=useContext(Hub);
  const grant=({qualityRelease:'quality_release',pack:'pick',stage:'pick',acceptReturn:'ship'})[kind]||kind;
  if(data.grants?.[grant]===false)return null;
  return <form data-track-private className="hub-command" onSubmit={e=>{
    e.preventDefault();
    try {
      const values=Object.fromEntries(new FormData(e.currentTarget));
      send(kind,typeof input==='function'?input(values):input);
    }catch {invalid();}
  }}>
    {children}<button data-track-private type="submit" disabled={disabled}>{title||l(kind)}</button>
  </form>;
}
function Row({title,amount,status,children}) {
  const {l}=useContext(Hub);
  return <article><header><strong><bdi>{title}</bdi></strong>{status&&<span>{l(status)}</span>}
    {amount!=null&&<bdi>{price(amount)}</bdi>}</header>{children}</article>;
}

function Rate({rate:r}) {
  const {l,queryQuote,busy}=useContext(Hub);
  const [quote,setQuote]=useState(null);
  const [terms,setTerms]=useState(null),[confirmed,setConfirmed]=useState(false);const {t:termsText}=useSafeguardText();
  const [error,setError]=useState(false),[quoting,setQuoting]=useState(false);const epoch=useRef(0);
  return <Row title={l(r.kind)+' · '+r.period_seconds/60+' min'} amount={r.unit_minor}>
    <p><bdi>{r.valid_from} – {r.valid_until}</bdi></p>
    <form className="hub-command" onChange={()=>{epoch.current++;setQuote(null);setTerms(null);setConfirmed(false);setQuoting(false)}} onSubmit={async e=>{
      e.preventDefault();const current=++epoch.current;setQuoting(true);setError(false);setQuote(null);setConfirmed(false);const v=Object.fromEntries(new FormData(e.currentTarget));
      try {const input={resourceId:r.id,startsAt:iso(v.start),endsAt:iso(Date.parse(v.start)+Number(v.periods)*r.period_seconds*1000),units:v.units};
        const q=await queryQuote(input);if(epoch.current===current){setQuote(q);setTerms(input);}
      }catch{if(epoch.current===current)setError(true)}finally{if(epoch.current===current)setQuoting(false)}
    }} data-track-private>
      <Field name="start" type="datetime-local"/><Count name="periods"/><Count/>
      <button type="submit" disabled={busy||quoting} data-track-private>{l('quote')}</button>
    </form>
    {error&&<p role="alert">{l('error')}</p>}
    {quote&&<><p role="status"><bdi>{price(quote.priceMinor)}</bdi> · {l('available')} {quote.availableUnits}</p>
      <HubMeterQuote quote={quote}/><HubDepositQuote terms={quote.depositTerms}/>
      {(quote.metered||quote.depositTerms.required)&&<label><input type="checkbox" data-track-private checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{termsText('confirm')}</label>}
      <Command kind="rent" input={{...terms,rateDraftId:quote.rateDraftId,acceptedMinor:quote.priceMinor,...(quote.metered?{meterPolicyDigest:quote.meterPolicy.digest}:{}),...(quote.depositTerms.required?{acceptedDepositMinor:quote.depositTerms.depositMinor}:{})}} disabled={!quote.requestedAvailable||((quote.metered||quote.depositTerms.required)&&!confirmed)}/></>}
  </Row>;
}
function Rentals() {
  const {data:d,l,time,fund,busy}=useContext(Hub);
  return <>
    {d.rates?.map(r=><Rate key={r.id+r.draft_id} rate={r}/>)}
    {d.rentals.map(r=>{
      const input={reservationId:r.id};
      return <Row key={r.id} title={l(r.resource_kind)+' × '+r.units+' · '+ref(r.id)} status={r.status} amount={r.price_minor}>
        <p>{time(r.starts_at)} – {time(r.ends_at)}</p>
        {d.merchant&&r.status==='held'&&!r.funding_state&&Date.parse(r.expires_at)>Date.now()&&<button type="button" disabled={busy} onClick={()=>fund(r)} data-track-private>{l('fundRental')} · {price(r.price_minor)}</button>}
        {r.funding_state&&<p>{l(r.funding_state)}</p>}
        <HubRentalDeposit reservationId={r.id} mode={d.merchant?'merchant':'operator'}/>
        {d.operator&&r.status==='held'&&(Date.parse(r.expires_at)<=Date.now()||r.funding_state==='paid')&&<Command kind={Date.parse(r.expires_at)<=Date.now()?'expire':'confirm'} input={input}/>}
        {d.operator&&['held','confirmed'].includes(r.status)&&<Command kind="operatorCancel" input={input}/>}
        {d.merchant&&['held','confirmed'].includes(r.status)&&<Command kind="cancelRental" input={input}/>}
        {d.operator&&Date.parse(r.starts_at)<=Date.now()&&Date.now()<Date.parse(r.ends_at)&&r.status==='confirmed'&&r.funding_state==='paid'&&<Command kind="occupy" input={input}/>}
        {d.operator&&r.status==='occupied'&&<Command kind="release" input={input}/>}
      </Row>;
    })}
  </>;
}
function ReceiptInspection({line}) {
  const {data:d,l}=useContext(Hub);
  const [reason,setReason]=useState('');
  const cleared=['exact','short'].includes(line.receipt_outcome);
  const choices=[...(cleared?['passed']:[]),'damaged','expired','review'];
  const bucket=reason==='passed'?'stock':'quarantine';
  const bins=(d.bins||[]).filter(b=>b.bucket===bucket).map(b=>[b.id,b.code]);
  return <Command kind="putaway" title={l('recordInspection')} disabled={!choices.includes(reason)||!bins.length}
    input={v=>({lpnId:line.lpn_id,positionEvent:line.position_event,fromBin:line.bin_id,toBin:v.bin,reason:v.reason})}>
    {!cleared&&<p>{l('reconcileFirst')}</p>}
    <Field name="reason" label="inspectionResult" onChange={e=>setReason(e.target.value)}
      options={choices.map(k=>[k,l(k==='review'?'needsReview':k)])}/>
    {reason&&(bins.length?<Field key={reason} name="bin" label={bucket==='stock'?'stockBin':'quarantineBin'} options={bins}/>
      :<p role="alert">{l('noMatchingBin')}</p>)}
  </Command>;
}

function Intake() {
  const {data:d,l}=useContext(Hub);
  const items=d.items.map(i=>[i.id,i.barcode+' · '+i.base_uom]);
  const bins=b=>(d.bins||[]).filter(i=>i.bucket===b).map(i=>[i.id,i.code]);
  return <>
    {d.operator&&<Row title={l('asn')}>
      <Command kind="asn" input={v=>({code:v.reference,lines:[{skuId:v.input,expected:v.units,extra:'0',lot:v.lot||null,expiry:null}]})}>
        <Field name="reference"/><Field name="input" options={items}/><Count/><Field name="lot" optional/>
      </Command>
    </Row>}
    {d.inbound.map(r=><Row key={r.id} title={r.code}>
      {d.merchant&&!r.window_id&&<Command kind="window" input={v=>({asnId:r.id,startsAt:iso(v.start),endsAt:iso(v.end)})}>
        <Field name="start" type="datetime-local"/><Field name="end" type="datetime-local"/>
      </Command>}
      {d.operator&&r.window_id&&!r.grant_id&&<Command kind="invite" input={v=>({windowId:r.window_id,grantId:v.carrier})}>
        <Field name="carrier" options={d.carriers.map(c=>[c.id,c.carrier_name])}/>
      </Command>}
      {d.operator&&r.booked_id&&!r.appointment_id&&<p>{l('gateRequired')}</p>}
      {d.operator&&r.appointment_id&&<>
        <Command kind="receive" input={v=>({appointmentId:r.appointment_id,palletId:v.pallet,receipt:{
          reference:v.reference,lpn:v.lpn,toBin:v.bin,policyVersion:d.policy,
          lines:[{skuId:v.input,quantity:v.units,uom:byId(d.items,v.input).base_uom,lot:v.lot||null,serial:null,expiry:null}]}})}>
          <Field name="pallet" options={d.rentals.filter(x=>x.resource_kind==='pallet'&&x.status==='occupied').map(x=>[x.id,ref(x.id)])}/>
          <Field name="lpn" label="LPN"/><Field name="reference"/><Field name="bin" options={bins('receiving')}/>
          <Field name="input" options={items}/><Count/><Field name="lot" optional/>
        </Command>
        {r.last_receipt&&<>
          {r.lines?.map(line=><p key={line.sku_id}><bdi>{byId(d.items,line.sku_id)?.barcode}</bdi>
            {' · '}{l('expectedQty')} {line.expected} · {l('receivedQty')} {line.received}</p>)}
          {r.can_reconcile&&['exact','short','over','mixed'].includes(r.variance)
            ?<Command kind="reconcile" title={l(r.variance==='exact'?'reconcile':'variance_'+r.variance)}
              input={{asnId:r.id,lastReceipt:r.last_receipt,outcome:r.variance}}/>
            :<p>{l('independentReview')}</p>}
        </>}
      </>}
    </Row>)}
    {d.stock.map((r,index)=><Row key={r.line_id} title={[byId(d.items,r.sku_id)?.barcode,r.lpn,r.lot].filter(Boolean).join(' · ')}>
      <p>{l('units')} {r.on_hand} · {l('available')} {r.available}</p>
      {d.operator&&r.bucket==='receiving'&&r.lpn_id&&d.stock.findIndex(x=>x.lpn_id===r.lpn_id)===index&&
        <ReceiptInspection key={r.position_event} line={r}/>}
    </Row>)}
  </>;
}

function Factory() {
  const {data:d,l,time}=useContext(Hub);
  const label=id=>byId(d.items,id)?.barcode;
  const items=d.items.map(i=>[i.id,i.barcode]);
  const bins=b=>(d.bins||[]).filter(i=>i.bucket===b).map(i=>[i.id,i.code]);
  return <>
    {d.merchant&&<Row title={l('recipe')}>
      <Command kind="recipe" input={v=>({outputSkuId:v.product,outputUnits:v.outputUnits,
        components:items.filter(([id])=>v["sku-"+id]).map(([skuId])=>({skuId,units:v["sku-"+skuId]})),checks:['weight','seal']})}>
        <Field name="product" options={d.items.filter(i=>i.track_lot).map(i=>[i.id,i.barcode])}/>
        <Count name="outputUnits" label="units"/>
        {items.map(([id,name])=><Field key={id} name={"sku-"+id} label={l('input')+' · '+name} optional inputMode="numeric" pattern="[1-9][0-9]*"/>)}
      </Command>
    </Row>}
    {d.recipes.map(r=><Row key={r.id} title={label(r.output_sku_id)+' × '+r.output_units_per_batch+' · '+ref(r.id)}>
      <p>{r.components.map(c=>label(c.sku)+' × '+c.units).join(' + ')} · {r.checks.map(l).join(', ')}</p>
      {d.operator&&!r.version&&<Command kind="approve" input={{draftId:r.id,version:String(Number(r.latest||0)+1)}}/>}
      {d.merchant&&r.version&&r.latest===r.version&&<Command kind="plan" input={v=>({
        bomDraftId:r.id,workstationReservationId:v.workstation,batchCount:v.batches,jobId:v.job||null,

        inputs:r.components.map(c=>({lineId:v[c.sku],units:each(v.batches,c.units)}))})}>
        <Field name="workstation" options={d.rentals.filter(x=>x.resource_kind==='workstation'&&['confirmed','occupied'].includes(x.status))
          .map(x=>[x.id,time(x.starts_at)+' · '+ref(x.id)])}/>
        <Count name="batches"/>
        {r.components.map(c=><Field key={c.sku} name={c.sku} label={label(c.sku)}
          options={d.stock.filter(x=>x.sku_id===c.sku&&x.bucket==='stock'&&BigInt(x.available)>0n).map(x=>[x.line_id,[x.lot,ref(x.line_id),x.available].filter(Boolean).join(' · ')])}/>)}
        <Field name="job" optional options={d.jobs.map(j=>[j.id,j.title])}/>
      </Command>}
    </Row>)}
    {d.batches.map(b=>{
      const r=byId(d.recipes,b.bom_draft_id);
      const planId=b.id;
      return <Row key={planId} title={ref(planId)+' · '+b.output_units} status={b.state}>
        {d.operator&&b.state==='planned'&&<Command kind="issue" input={{planId}}/>}
        {d.operator&&b.state==='issued'&&<Command kind="output" input={v=>({planId,quarantineBinId:v.bin,
          lines:[{units:b.output_units,lot:v.lot,serial:null,expiry:null}]})}>
          <Field name="lot"/><Field name="bin" options={bins('quarantine')}/>
        </Command>}
        {d.operator&&b.state==='quarantine'&&r&&<Command kind="review" input={v=>({
          planId,checks:r.checks.map(checkCode=>({checkCode,passed:v[checkCode]==='yes'}))})}>
          {r.checks.map(k=><Field name={k} key={k} options={[[ 'yes',l('passed')],['no',l('failed')]]}/>)}
        </Command>}
        {d.operator&&b.state==='passed'&&<Command kind="qualityRelease" input={v=>({
          planId,positionEvent:b.position_event,destinationBinId:v.bin})}>
          <Field name="bin" options={bins('stock')}/>
        </Command>}
        {d.operator&&b.state==='failed'&&<Command kind="qualityDisposition" input={v=>({planId,disposition:v.disposition})}><Field name="disposition" options={['hold','rework_requested','disposal_requested'].map(k=>[k,l(k)])}/></Command>}
      </Row>;
    })}
  </>;
}

const additional={operations:'OxSteed Hub operations',merchant:'Merchant',fundRental:'Authorize exact rental payment',gateRequired:'Record the arrival in Dock scheduling before receiving',operatorCancel:'Cancel reservation',qualityDisposition:'Record quarantine disposition request',disposition:'Disposition',hold:'Keep in quarantine',rework_requested:'Request rework (does not release inventory)',disposal_requested:'Request disposal (does not remove inventory)',quote:'Check availability and exact quote',paid:'Paid',refunded:'Refunded',noSites:'No approved operational custody available',fundWarning:'Authorize Credit debit at the displayed amount?',operator:'Operator',materials:'Material procurement',onboarding:'Request Hub custody',business:'Business',warehouse:'Warehouse',requestAccess:'Request access',adminOnboarding:'Review Hub custody requests',attach:'Attach provisioned custody (paused)',reject:'Reject request',totp:'Authenticator code',pending:'Pending review',provisioned:'Provisioned, activation separate',rejected:'Rejected',noCandidates:'No matching provisioned custody; physical site setup required'};

const translations={
 fr:['Opérations OxSteed Hub','Commerçant','Autoriser le paiement exact de la location','Enregistrez l’arrivée au quai avant la réception','Annuler la réservation','Enregistrer la demande de traitement de la quarantaine','Traitement','Maintenir en quarantaine','Demander une reprise (stock non libéré)','Demander l’élimination (stock non retiré)','Vérifier la disponibilité et le prix exact','Payé','Remboursé','Aucune garde opérationnelle approuvée','Autoriser le débit Credit du montant affiché ?','Opérateur','Approvisionnement en matériaux','Demander une garde Hub','Entreprise','Entrepôt','Demander l’accès','Examiner les demandes de garde Hub','Associer une garde préparée (en pause)','Refuser la demande','Code d’authentification','En attente d’examen','Préparé, activation séparée','Refusé','Aucune garde préparée correspondante ; installation physique requise'],
 ht:['Operasyon OxSteed Hub','Komèsan','Otorize peman egzak lokasyon an','Anrejistre arive nan waf la anvan resepsyon','Anile rezèvasyon an','Anrejistre demann tretman karantèn','Tretman','Kenbe nan karantèn','Mande retravay (stock poko libere)','Mande eliminasyon (stock poko retire)','Verifye disponiblite ak pri egzak','Peye','Ranbouse','Pa gen gad operasyonèl apwouve','Otorize debi Credit pou montan ki afiche a?','Operatè','Achte materyèl','Mande gad Hub','Biznis','Depo','Mande aksè','Revize demann gad Hub','Asosye gad prepare (an poz)','Rejte demann','Kòd otantifikasyon','Ap tann revizyon','Prepare, aktivasyon separe','Rejte','Pa gen gad prepare ki koresponn; bezwen prepare sit fizik la'],
 es:['Operaciones OxSteed Hub','Comerciante','Autorizar pago exacto del alquiler','Registra la llegada en el muelle antes de recibir','Cancelar la reserva','Registrar solicitud de disposición de cuarentena','Disposición','Mantener en cuarentena','Solicitar reprocesamiento (sin liberar existencias)','Solicitar eliminación (sin retirar existencias)','Consultar disponibilidad y precio exacto','Pagado','Reembolsado','No hay custodia operativa aprobada','¿Autorizar el débito Credit por el importe mostrado?','Operador','Compra de materiales','Solicitar custodia Hub','Empresa','Almacén','Solicitar acceso','Revisar solicitudes de custodia Hub','Vincular custodia preparada (en pausa)','Rechazar solicitud','Código de autenticación','Pendiente de revisión','Preparada, activación separada','Rechazada','No hay custodia preparada correspondiente; se requiere instalación física'],
 ar:['عمليات OxSteed Hub','التاجر','فوّض دفع مبلغ الإيجار المحدد','سجّل الوصول في الرصيف قبل الاستلام','إلغاء الحجز','سجّل طلب معالجة الحجر','المعالجة','إبقاء المخزون في الحجر','طلب إعادة معالجة (دون تحرير المخزون)','طلب التخلص (دون إزالة المخزون)','تحقق من التوفر والسعر المحدد','مدفوع','مسترد','لا توجد عهدة تشغيلية معتمدة','هل تفوّض خصم Credit بالمبلغ المعروض؟','المشغّل','شراء المواد','طلب عهدة Hub','الشركة','المستودع','طلب الوصول','مراجعة طلبات عهدة Hub','ربط عهدة مجهزة (متوقفة)','رفض الطلب','رمز المصادقة','قيد المراجعة','مجهّزة، التفعيل منفصل','مرفوضة','لا توجد عهدة مجهزة مطابقة؛ يلزم تجهيز الموقع الفعلي']
};
const localized=Object.fromEntries(Object.entries(translations).map(([lang,values])=>[lang,Object.fromEntries(Object.keys(additional).map((k,i)=>[k,values[i]]))]));
function Onboarding({l}){
 const [data,setData]=useState(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[revision,refresh]=useState(0);
 const pending=useRef(null),lock=useRef(false);
 useEffect(()=>{const a=new AbortController();api.get(base+'/onboarding',{signal:a.signal}).then(r=>{if(!a.signal.aborted)setData(r.data.data)}).catch(()=>{if(!a.signal.aborted)setError(true)});return()=>a.abort()},[revision]);
 const request=async e=>{e.preventDefault();if(lock.current)return;const v=Object.fromEntries(new FormData(e.currentTarget));const payload={businessId:Number(v.business),warehouseId:Number(v.warehouse)};const fingerprint=JSON.stringify(payload);if(pending.current?.fingerprint!==fingerprint)pending.current={fingerprint,id:crypto.randomUUID()};
  lock.current=true;setBusy(true);setError(false);try{await api.post(base+'/onboarding',{...payload,requestId:pending.current.id});pending.current=null;refresh(v=>v+1)}catch{setError(true)}finally{lock.current=false;setBusy(false)}};
 return <details><summary>{l('onboarding')}</summary>{error&&<p role="alert">{l('error')}</p>}{data&&<><form className="hub-command" onSubmit={request} data-track-private>
 <label>{l('business')}<select name="business" defaultValue="" required><option value="">—</option>{data.businesses.map(b=><option key={b.id} value={b.id}>{b.business_name}</option>)}</select></label>
 <label>{l('warehouse')}<select name="warehouse" defaultValue="" required><option value="">—</option>{data.warehouses.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select></label>
 <button type="submit" disabled={busy} data-track-private>{l('requestAccess')}</button></form>{data.requests.map(r=><p key={r.id}><bdi>{ref(r.id)}</bdi> · {l(r.status)}</p>)}</>}</details>;
}
function AdminOnboarding({l}){
 const [data,setData]=useState(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[revision,refresh]=useState(0),[open,setOpen]=useState(false);
 const lock=useRef(false);
 useEffect(()=>{if(!open)return;const a=new AbortController();api.get(base+'/admin/onboarding',{signal:a.signal}).then(r=>{if(!a.signal.aborted)setData(r.data.data)}).catch(()=>{if(!a.signal.aborted)setError(true)});return()=>a.abort()},[revision,open]);
 async function decide(e,row){e.preventDefault();if(lock.current)return;const form=e.currentTarget,v=Object.fromEntries(new FormData(form)),decision=e.nativeEvent.submitter.value;
  lock.current=true;setBusy(true);setError(false);try{await api.post(base+'/admin/stepup',{purpose:'hub_onboarding_review',code:v.totp});form.elements.totp.value='';await api.post(base+'/admin/onboarding/'+row.id,{decision,custodyId:decision==='attach'?v.custody:null});refresh(v=>v+1)}catch{setError(true)}finally{form.elements.totp.value='';lock.current=false;setBusy(false)}}
 return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>{l('adminOnboarding')}</summary>{error&&<p role="alert">{l('error')}</p>}{data?.requests?.map(r=><article key={r.id}><h3>{r.business_name} · {r.warehouse_name}</h3>
 <form className="hub-command" data-track-private onSubmit={e=>decide(e,r)}>{r.candidates.length?<select name="custody" aria-label={l('site')}>{r.candidates.map(c=><option key={c}>{c}</option>)}</select>:<p>{l('noCandidates')}</p>}
 <label>{l('totp')}<input name="totp" required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}/></label>
 <button type="submit" value="attach" disabled={busy||!r.candidates.length} data-track-private>{l('attach')}</button><button type="submit" value="reject" disabled={busy} data-track-private>{l('reject')}</button></form></article>)}</details>;
}

function Workspace({site,mode,l,time}) {
 const path=base+'/'+mode+'/'+site,meterText=useMeterText();
 const [data,setData]=useState(null),[error,setError]=useState(false),[busy,setBusy]=useState(false),[retry,setRetry]=useState(null),[notice,setNotice]=useState(false),[version,refresh]=useState(0),[tab,setTab]=useState('rentals');
 const alive=useRef(false),locked=useRef(false);
 useEffect(()=>{const abort=new AbortController();alive.current=true;
  setData(null);api.get(path,{signal:abort.signal}).then(r=>{if(!abort.signal.aborted)setData({...r.data.data,merchant:mode==='merchant',operator:mode==='operator'})}).catch(()=>{if(!abort.signal.aborted)setError(true)});
  return()=>{alive.current=false;abort.abort()};
 },[path,version,mode]);
 async function run(fn,onError){if(locked.current)return;locked.current=true;setBusy(true);setError(false);setNotice(false);
  try{await fn();if(alive.current){setRetry(null);setNotice(true);refresh(v=>v+1)}}catch(e){if(alive.current){setError(true);onError?.(e)}}finally{locked.current=false;if(alive.current)setBusy(false)}
 }
 const send=(kind,input,requestId=crypto.randomUUID())=>run(()=>api.post(path+'/commands',{kind,input,requestId}),e=>{if(!e.response||e.response.status>=500)setRetry({kind,input,requestId});else setRetry(null)});
 const queryQuote=async input=>{const quote=(await api.post(path+'/availability',input)).data.data;if(!meterQuoteValid(quote))throw Error('Unverified meter terms');const depositTerms={currency:quote.currency||'HTG',depositMinor:quote.depositMinor,required:quote.depositRequired};if(!depositTermsValid(depositTerms))throw Error('Unverified deposit terms');return {...quote,depositTerms};};
 const fund=r=>{if(window.confirm(l('fundWarning')+' '+price(r.price_minor)))run(()=>api.post('/logistics/hub-finance/rentals/'+r.id+'/fund',{acceptedMinor:r.price_minor,currency:'HTG'}))};
 return <Hub.Provider value={{data,l,time,send,queryQuote,fund,busy,invalid:()=>setError(true)}}>
 {error&&<p role="alert">{l('error')}</p>}{notice&&<p role="status">{l('saved')}</p>}
 {retry&&<button type="button" disabled={busy} onClick={()=>send(retry.kind,retry.input,retry.requestId)} data-track-private>{l('retry')}</button>}
 <button type="button" disabled={busy||!!retry} onClick={()=>{setError(false);refresh(v=>v+1)}} data-track-private>{l('refresh')}</button>
 {!data&&!error&&<p role="status">{l('wait')}</p>}
 {data&&<fieldset disabled={busy||!!retry} aria-busy={busy}><div className="hub-tabs">{['rentals','intake','factory','materials','meters',...(mode==='merchant'?['ledger']:[])].map(k=><button key={k} type="button" aria-pressed={tab===k} onClick={()=>setTab(k)} data-track-private>{k==='meters'?meterText('title'):l(k)}</button>)}</div>
 {tab==='rentals'&&<Rentals/>}{tab==='intake'&&<Intake/>}{tab==='factory'&&<><Factory/>{mode==='operator'&&<HubQualityDisposition site={site} mode={mode}/>}<HubReworkSuccessor site={site} mode={mode} onChanged={()=>refresh(v=>v+1)}/></>}{tab==='materials'&&<HubMaterialProcurement site={site} mode={mode} onChanged={()=>refresh(v=>v+1)}/>}
 {tab==='meters'&&<HubMeterInvoices site={site} mode={mode}/>}
 {tab==='ledger'&&mode==='merchant'&&<><HubFinancialStatement custodyId={site} version={version}/>{import.meta.env.VITE_HUB_MERCHANT_FEE_PREVIEWS==='true'&&<HubMerchantFees custodyId={site}/>}</>}</fieldset>}
 </Hub.Provider>;
}
export default function HubOperations({operatorTools=false,adminTools=false,commerceAdminTools=false}){
 const {i18n}=useTranslation(); const locale=i18n.resolvedLanguage||i18n.language||'en';const legacy=labels(locale);
 const l=k=>additional[k]?(localized[locale.split('-')[0]]?.[k]||additional[k]):legacy(k);
 const time=value=>new Date(value).toLocaleString(locale,{dateStyle:'short',timeStyle:'short'});
 const [mode,setMode]=useState('merchant'),[site,setSite]=useState(''),[sites,setSites]=useState(null),[version,refresh]=useState(0),[dockMode,setDockMode]=useState('');
 useEffect(()=>{const abort=new AbortController();setSite('');setSites(null);api.get(base+'/'+mode,{signal:abort.signal}).then(r=>{if(!abort.signal.aborted){const rows=r.data.data.sites;setSites(rows);if(rows.length===1)setSite(rows[0].id)}}).catch(()=>{if(!abort.signal.aborted)setSites(false)});return()=>abort.abort()},[mode,version]);
 return <section className="hub-trial" data-track-private aria-label={l('operations')}><h2>{l('operations')}</h2>
 {operatorTools&&<div className="hub-tabs">{['merchant','operator'].map(k=><button key={k} type="button" aria-pressed={mode===k} onClick={()=>setMode(k)} data-track-private>{l(k)}</button>)}</div>}
 {sites===false&&<p role="alert">{l('error')} <button type="button" onClick={()=>refresh(v=>v+1)} data-track-private>{l('refresh')}</button></p>}
 {sites===null&&<p role="status">{l('wait')}</p>}{sites?.length===0&&<p>{l('noSites')}</p>}
 {sites?.length>0&&<label>{l('site')}<select value={site} onChange={e=>setSite(e.target.value)}><option value="">—</option>{sites.map(s=><option key={s.id} value={s.id}>{s.business_name} · {s.warehouse_name}</option>)}</select></label>}
 {site&&<Workspace key={mode+site} {...{site,mode,l,time}}/>}
 {mode==='merchant'&&<Onboarding l={l}/>}{adminTools&&<AdminOnboarding l={l}/>}
 {import.meta.env.VITE_HUB_COMMERCE==='true'&&<HubCommerceDesk operatorTools={operatorTools}/>}
 {commerceAdminTools&&import.meta.env.VITE_HUB_COMMERCE==='true'&&<HubCommerceAdmin/>}
 {commerceAdminTools&&<><HubMeterAdmin/><HubDepositAdmin/>{import.meta.env.VITE_HUB_MERCHANT_FEE_PREVIEWS==='true'&&<HubMerchantFeeAdmin/>}</>}
 <details><summary>{l('dock')}</summary><div className="hub-tabs">{['carrier',...(operatorTools?['operator']:[])].map(k=><button key={k} type="button" aria-pressed={dockMode===k} onClick={()=>setDockMode(k)} data-track-private>{l(k)}</button>)}</div>{dockMode&&<DockScheduling key={dockMode} mode={dockMode} operational/>}</details>
 </section>
}

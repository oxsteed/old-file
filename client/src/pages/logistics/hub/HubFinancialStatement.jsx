import {useEffect,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../../api/axios';
import {labels} from './hubText';

// Route-local copy. Core public startup and global translation bundles
// are unaffected. Haiti's primary operational languages are included.
const copy={
 title:['Hub financial statement','Relevé financier Hub','Relve finansye Hub','Estado financiero Hub','كشف حساب Hub المالي'],
 lifetime:['All activity for this business and warehouse','Toute l’activité de cette entreprise et de cet entrepôt','Tout aktivite pou biznis ak depo sa a','Toda la actividad del negocio y almacén','كل نشاط هذه الشركة والمستودع'],
 unknown:['Not yet verified','Pas encore vérifié','Poko verifye','Aún no verificado','لم يتم التحقق بعد'],
 grossMinor:['Collected gross','Total encaissé','Total lajan kolekte','Total cobrado','إجمالي المقبوضات'],
 productSubtotalCapturedMinor:['Product subtotal collected','Sous-total produits encaissé','Total pwodwi san taks','Subtotal de productos cobrado','المجموع الفرعي للمنتجات'],
 taxCapturedMinor:['Tax collected','Taxe encaissée','Taks kolekte','Impuesto cobrado','الضريبة المحصلة'],
 refundedMinor:['Canonical refunds','Remboursements comptabilisés','Ranbousman anrejistre','Reembolsos contabilizados','المبالغ المستردة المسجلة'],
 merchantReceiptsMinor:['Net receipts including remaining tax','Recettes nettes avec taxe restante','Resi nèt ak taks ki rete','Cobros netos con impuesto restante','صافي المقبوضات بعد الاسترداد مع الضريبة المتبقية'],
 netSaleEarningsMinor:['Sales earnings excluding tax','Revenus des ventes hors taxe','Revni lavant san taks','Ingresos por ventas sin impuesto','إيرادات المبيعات دون الضريبة'],
 heldMinor:['Buyer funds reserved, not collected','Fonds clients réservés, non encaissés','Lajan kliyan rezève, poko kolekte','Fondos reservados, no cobrados','أموال العملاء المحجوزة غير المحصلة'],
 taxLiabilityMinor:['Net tax collected (not proof of remittance)','Taxe nette encaissée (versement non attesté)','Taks nèt kolekte (pa prèv remèt taks)','Impuesto neto cobrado (no prueba de remisión)','صافي الضريبة المحصلة (ليس إثبات التحويل)'],
 accruedFeeMinor:['Accrued fees, not posted','Frais courus non comptabilisés','Frè akimile, poko anrejistre','Comisiones devengadas no contabilizadas','رسوم مستحقة غير مسجلة'],
 postedFeeMinor:['Posted fees','Frais comptabilisés','Frè anrejistre','Comisiones contabilizadas','الرسوم المسجلة'],
 rentalMinor:['Net rental payments','Paiements de location nets','Peman lokasyon nèt','Pagos netos de alquiler','صافي مدفوعات الإيجار'],
 shippingMinor:['Seller shipping cash cost','Coût de transport payé par vendeur','Frè livrezon vandè peye','Coste de envío pagado por vendedor','تكلفة الشحن التي دفعها البائع'],
 laborMinor:['Verified labor payment','Main-d’œuvre payée et vérifiée','Peman travay verifye','Mano de obra pagada y verificada','مدفوعات العمالة الموثقة'],
 materialsMinor:['Verified materials used','Matières utilisées vérifiées','Materyèl itilize verifye','Materiales utilizados y verificados','المواد المستخدمة الموثقة'],
 recognizedCostMinor:['Recognized cost of goods sold','Coût reconnu des biens vendus','Pri machandiz vann anrejistre','Coste reconocido de ventas','تكلفة البضاعة المباعة المعترف بها'],
 remainingInventoryCostMinor:['Remaining inventory cost','Coût du stock restant','Pri envantè ki rete','Coste del inventario restante','تكلفة المخزون المتبقي'],
 meterPaidMinor:['Metered services paid','Services mesurés payés','Sèvis mezire peye','Servicios medidos pagados','الخدمات المقاسة المدفوعة'],
 meterUnpaidMinor:['Metered invoices unpaid (liability, not paid)','Factures mesurées impayées (passif, non payées)','Fakti sèvis mezire poko peye (dèt, pa peman)','Facturas medidas impagadas (pasivo, no pagado)','فواتير الخدمات المقاسة غير المدفوعة (التزام غير مدفوع)'],
 depositReservedMinor:['Deposits reserved (not an expense)','Dépôts réservés (pas une dépense)','Depo garanti rezève (pa yon depans)','Depósitos reservados (no son un gasto)','الودائع المحجوزة (ليست مصروفًا)'],
 depositDeductedMinor:['Verified deposit deductions','Déductions de dépôts vérifiées','Dediksyon depo garanti verifye','Deducciones de depósitos verificadas','الخصومات الموثقة من الودائع'],
 dispositionLossMinor:['Verified inventory disposition loss','Perte de stock après traitement vérifié','Pèt stock apre tretman verifye','Pérdida de inventario por disposición verificada','خسارة المخزون الناتجة عن المعالجة الموثقة'],
 profitMinor:['Hub operating margin (verified scope)','Marge d’exploitation Hub (périmètre vérifié)','Maj operasyon Hub (sa ki verifye)','Margen operativo Hub (alcance verificado)','هامش تشغيل Hub (النطاق الموثق)'],
 feePolicy:['Only zero-fee orders are enabled until a fee and reversal policy is approved.','Seules les commandes sans frais sont autorisées avant approbation d’une politique de frais et d’annulation.','Se sèlman kòmann san frè ki disponib jiskaske yo apwouve règleman frè ak ranvèsman.','Solo se permiten pedidos sin comisión hasta aprobar una política de comisiones y reversión.','لا تتاح إلا الطلبات دون رسوم حتى اعتماد سياسة الرسوم والإلغاء.'],
 batch:['Batch','Lot de fabrication','Pakèt pwodiksyon','Lote','دفعة'],
 produced:['Produced','Produites','Pwodui','Producidas','منتجة'],
 sold:['Collected units','Unités remises','Inite kliyan resevwa','Unidades recogidas','وحدات مستلمة'],
 stock:['On hand','En stock','Nan depo','En inventario','في المخزون'],
 transit:['In transit','En transit','Sou wout','En tránsito','قيد النقل'],
 balances:['Current canonical partner balances (all activity, not only Hub)','Soldes partenaires actuels (toute activité, pas seulement Hub)','Balans patnè aktyèl (tout aktivite, pa Hub sèlman)','Saldos actuales de socios (toda actividad, no solo Hub)','أرصدة الشركاء الحالية (كل النشاط وليس Hub فقط)'],
 debt:['Negative balance is partner debt after settlement/refund.','Un solde négatif représente une dette après règlement/remboursement.','Yon balans negatif se dèt patnè apre règleman/ranbousman.','Un saldo negativo es deuda del socio tras liquidación/reembolso.','الرصيد السالب يمثل دين الشريك بعد التسوية أو الاسترداد.'],
 blockers:['Margin cannot yet be verified because evidence is missing.','La marge ne peut pas encore être vérifiée faute de justificatifs.','Nou poko ka verifye maj la paske prèv manke.','No se puede verificar el margen porque faltan pruebas.','لا يمكن التحقق من الهامش بعد لغياب الأدلة.'],
 material_cost_evidence_missing:['Material cost evidence missing','Justificatifs des matières manquants','Prèv pri materyèl manke','Falta justificar materiales','أدلة تكلفة المواد مفقودة'],
 labor_settlement_evidence_missing:['Labor settlement evidence missing','Justificatif de paiement de la main-d’œuvre manquant','Prèv règleman travay manke','Falta justificar pago de mano de obra','أدلة تسوية العمالة مفقودة'],
 inventory_disposition_reconciliation_required:['Inventory or return disposition unresolved','Sort du stock ou retour non résolu','Eta envantè oswa retou poko rezoud','Destino de inventario o devolución pendiente','مصير المخزون أو المرتجعات لم يحسم'],
 partial_refund_tax_allocation_required:['Partial refund tax allocation unresolved','Répartition fiscale du remboursement partiel non résolue','Pataj taks ranbousman pasyèl poko rezoud','Asignación fiscal del reembolso parcial pendiente','توزيع ضريبة الاسترداد الجزئي لم يحسم'],
 canonical_reconciliation_required:['Canonical financial reconciliation required','Rapprochement financier requis','Rekonsilyasyon finansye nesesè','Conciliación financiera requerida','تجب المطابقة المالية'],
 meter_reconciliation_required:['Metered invoice reconciliation required','Rapprochement des factures mesurées requis','Rekonsilyasyon fakti sèvis mezire nesesè','Conciliación de facturas medidas necesaria','تجب مطابقة فواتير الخدمات المقاسة'],
 deposit_reconciliation_required:['Deposit liability reconciliation required','Rapprochement du passif des dépôts requis','Rekonsilyasyon dèt depo garanti nesesè','Conciliación del pasivo de depósitos necesaria','تجب مطابقة التزامات الودائع'],
 disposition_reconciliation_required:['Inventory disposition loss reconciliation required','Rapprochement de la perte de stock requis','Rekonsilyasyon pèt stock apre tretman nesesè','Conciliación de pérdida de inventario necesaria','تجب مطابقة خسارة المخزون'],
 pendingRental:['Rental refund pending actual journal posting','Remboursement de location en attente d’écriture','Ranbousman lokasyon ap tann anrejistreman','Reembolso de alquiler pendiente de contabilizar','استرداد الإيجار في انتظار التسجيل'],
};
const keys=['grossMinor','productSubtotalCapturedMinor','taxCapturedMinor','refundedMinor','merchantReceiptsMinor','netSaleEarningsMinor','heldMinor','taxLiabilityMinor','accruedFeeMinor','postedFeeMinor','rentalMinor','shippingMinor','laborMinor','materialsMinor','recognizedCostMinor','remainingInventoryCostMinor','meterPaidMinor','meterUnpaidMinor','depositReservedMinor','depositDeductedMinor','dispositionLossMinor','profitMinor'];
const shortId=id=>String(id||'').slice(0,8).toUpperCase();
function price(n,unknown){if(n==null)return unknown;const v=BigInt(n),a=v<0n?-v:v;return 'HTG '+(v<0n?'−':'')+String(a/100n)+'.'+String(a%100n).padStart(2,'0');}
export default function HubFinancialStatement({custodyId,version=0}){
 const {i18n}=useTranslation();const locale=(i18n.resolvedLanguage||i18n.language||'en').split('-')[0];
 const i=Math.max(0,['en','fr','ht','es','ar'].indexOf(locale)),legacy=labels(locale),l=k=>copy[k]?.[i]||legacy(k);
 const [data,setData]=useState(null),[error,setError]=useState(false),[refresh,reload]=useState(0);
 useEffect(()=>{const abort=new AbortController();setData(null);setError(false);
  api.get('/logistics/hub-finance/statements/'+custodyId,{signal:abort.signal}).then(r=>{if(!abort.signal.aborted)setData(r.data.data);}).catch(()=>{if(!abort.signal.aborted)setError(true);});
  return()=>abort.abort();},[custodyId,version,refresh]);
 return <section aria-label={l('title')} data-track-private><h3>{l('title')}</h3>
  <p>{l('lifetime')}</p><button type="button" onClick={()=>reload(v=>v+1)} data-track-private>{legacy('refresh')}</button>
  {error&&<p role="alert">{legacy('error')}</p>}{!data&&!error&&<p role="status">{legacy('wait')}</p>}
  {data&&<><dl>{keys.map(k=><div key={k}><dt>{l(k)}</dt><dd><bdi>{price(data.totals?.[k],l('unknown'))}</bdi></dd></div>)}</dl>
    <p>{l('feePolicy')}</p>
    {!!data.blockers?.length&&<div role="status"><p>{l('blockers')}</p><ul>{['material_cost_evidence_missing','labor_settlement_evidence_missing','inventory_disposition_reconciliation_required','partial_refund_tax_allocation_required','canonical_reconciliation_required','meter_reconciliation_required','deposit_reconciliation_required','disposition_reconciliation_required'].filter(k=>data.blockers.includes(k)).map(k=><li key={k}>{l(k)}</li>)}</ul></div>}
    {data.batches?.map(b=><article key={b.plan_id}><h4>{l('batch')} <bdi>{shortId(b.plan_id)}</bdi></h4><dl>
      <div><dt>{l('produced')}</dt><dd>{b.produced_units}</dd></div><div><dt>{l('sold')}</dt><dd>{b.sold_units}</dd></div>
      <div><dt>{l('stock')}</dt><dd>{b.on_hand_units}</dd></div><div><dt>{l('transit')}</dt><dd>{b.in_transit_units}</dd></div>
    </dl></article>)}
    {data.rentals?.filter(r=>r.state==='paid'&&['cancelled','expired'].includes(r.status)).map(r=><p role="status" key={r.reservation_id}>{l('pendingRental')} · <bdi>{shortId(r.reservation_id)}</bdi></p>)}
    {!!data.partnerBalances?.length&&<><h4>{l('balances')}</h4>{data.partnerBalances.map(b=><p key={b.account_id}><bdi>{price(b.balance_minor,l('unknown'))}</bdi>{BigInt(b.balance_minor)<0n?' · '+l('debt'):''}</p>)}</>}
  </>}
 </section>;
}

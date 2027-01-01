'use strict';
const crypto=require('node:crypto');
const {AppError}=require('../middleware/errorHandler');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const {isInvoicePayer}=require('../utils/businessInvoiceHelpers');
const {evaluateInvoiceCreditEligibility,resolveInvoiceParticipantRef,syncInvoicePaidFromCreditLedger}=require('./businessInvoiceCreditPayService');
const {convertCustomerCreditInTransaction}=require('./oxsteedCreditCurrencyConversionService');
const {spendWithCreditInTransaction}=require('./creditSpendAdapter');
const {hasCreditWalletCapability}=require('./creditWalletCapability');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function need(ok,code='unavailable',status=409){if(!ok)throw new AppError('Supplier material request refused',status,'hub_supplier_'+code);}
function uuid(v){need(typeof v==='string'&&UUID.test(v),'input',400);return v.toLowerCase();}
function integer(v,zero=false){need(typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&Number.isSafeInteger(Number(v))&&(zero||v!=='0'),'input',400);return v;}
function shape(v,keys){need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join()===keys.slice().sort().join(),'input',400);}
const hash=v=>crypto.createHash('sha256').update(v,'utf8').digest('hex');
function packageDigest(v){need(typeof v==='string'&&v.length>=1&&v.length<=160&&!/[\x00-\x1f\x7f]/.test(v),'package',400);return hash(v);}
async function one(db,sql,args){const {rows}=await db.query(sql,args);return rows.length===1?rows[0]:null;}
async function scope(db,custodyId,actor,mode){
 assertHubOperationsEnabled();uuid(actor);uuid(custodyId);
 const x=await one(db,'SELECT hub_ops_lock_site($1,$2,$3) AS ok',[custodyId,actor,mode]);
 need(x?.ok,'scope',403);
 const s=await one(db,"SELECT owner_id FROM wms_merchant_scopes WHERE id=$1 AND country='HT'",[custodyId]);
 need(s&&(mode!=='merchant'||s.owner_id===actor),'scope',403);return s.owner_id;
}
async function invoice(db,id,user,lock=false){
 const i=await one(db,'SELECT id,user_id,business_id,client_email,status,total,amount_paid,currency_code,line_items,invoice_number FROM business_invoices WHERE id=$1'+(lock?' FOR UPDATE':''),[id]);
 need(i&&isInvoicePayer(i,user),'scope',404);return i;
}
// The same row lock is used by canonical card intent creation/payment.
// Check fresh after acquiring it: amount_paid=0 is not sufficient when
// another rail has an unresolved intent, proof or matched payment.
async function assertUnfundedInvoice(db,i){
 need(['sent','overdue'].includes(i.status)&&Number(i.amount_paid)===0,'invoice');
 const x=await one(db,"SELECT (stripe_payment_intent_id IS NULL AND payment_proof_submitted_at IS NULL AND payment_proof_reference IS NULL AND payment_proof_attachment IS NULL AND NOT EXISTS(SELECT 1 FROM business_invoice_payment_links l WHERE l.invoice_id=i.id) AND NOT EXISTS(SELECT 1 FROM oxsteed_credit_transactions t WHERE t.reference_type='business_invoice' AND t.reference_id=i.id::text AND t.transaction_type='purchase')) AS clear FROM business_invoices i WHERE i.id=$1",[i.id]);
 need(x?.clear,'external_payment');
}
async function invoiceTerms(db,id){
 return one(db,'SELECT invoice_id::text,supplier_user_id,supplier_business_id,quantity::text,original_minor::text,invoice_digest FROM hub_supplier_invoice_terms($1)',[id]);
}
async function proof(db,id,payer){
 return one(db,'SELECT f.purchase_id,f.conversion_id,p.material_minor::text,p.original_minor::text,p.quote_id::text,p.rate_numerator::text,p.rate_denominator::text,p.fee_minor::text FROM hub_supplier_material_funding f JOIN hub_supplier_material_proof($1,$2,f.conversion_id,f.purchase_id) p ON true WHERE f.source_id=$1',[id,payer]);
}
async function candidates(db,{custodyId,user,body}){
 await scope(db,custodyId,user.id,'merchant');shape(body,['invoiceId']);const id=integer(body.invoiceId);
 const i=await invoice(db,id,user);const t=await invoiceTerms(db,id);
 need(t,'invoice');await assertUnfundedInvoice(db,i);
 const {rows}=await db.query("SELECT a.asn_id,a.sku_id,a.lot,n.code,x.barcode FROM wms_asn_lines a JOIN wms_asns n ON n.id=a.asn_id AND n.custody_id=a.custody_id JOIN wms_custody_items x ON x.id=a.sku_id AND x.custody_id=a.custody_id WHERE a.custody_id=$1 AND a.expected=$2 AND a.extra=0 AND a.lot IS NOT NULL AND x.base_uom='EA' AND x.track_lot AND NOT x.track_serial AND (SELECT count(*) FROM wms_asn_lines z WHERE z.asn_id=a.asn_id)=1 AND NOT EXISTS(SELECT 1 FROM wms_lpns z WHERE z.asn_id=a.asn_id) AND NOT EXISTS(SELECT 1 FROM wms_reconciliations z WHERE z.asn_id=a.asn_id) AND NOT EXISTS(SELECT 1 FROM hub_material_sources z WHERE z.asn_id=a.asn_id) AND NOT EXISTS(SELECT 1 FROM hub_supplier_material_sources z WHERE z.asn_id=a.asn_id) ORDER BY n.code LIMIT 100",[custodyId,t.quantity]);
 const supplier=await one(db,'SELECT business_name FROM businesses WHERE id=$1',[t.supplier_business_id]);
 return {invoiceId:id,invoiceNumber:i.invoice_number,itemDescription:i.line_items?.[0]?.description||null,originalMinor:t.original_minor,currency:'USD',quantity:t.quantity,invoiceDigest:t.invoice_digest,supplierName:supplier?.business_name||null,eligibleAsns:rows};
}
async function propose(db,{custodyId,user,body}){
 await scope(db,custodyId,user.id,'merchant');shape(body,['invoiceId','asnId','skuId','invoiceDigest','acceptedOriginalMinor','confirmed']);
 need(body.confirmed===true,'terms',400);const id=integer(body.invoiceId),asn=uuid(body.asnId),sku=uuid(body.skuId);
 const i=await invoice(db,id,user,true);const t=await invoiceTerms(db,id);
 need(t&&body.invoiceDigest===t.invoice_digest&&integer(body.acceptedOriginalMinor)===t.original_minor,'terms');
 const old=await one(db,'SELECT * FROM hub_supplier_material_sources WHERE invoice_id=$1 FOR UPDATE',[id]);
 if(old){need(old.custody_id===custodyId&&old.payer_user_id===user.id&&old.asn_id===asn&&old.sku_id===sku&&old.invoice_digest===body.invoiceDigest,'changed');return {sourceId:old.id,replayed:true};}
 await assertUnfundedInvoice(db,i);
 const a=await one(db,'SELECT lot FROM wms_asn_lines WHERE asn_id=$1 AND custody_id=$2 AND sku_id=$3',[asn,custodyId,sku]);need(a?.lot,'asn');
 const s=await one(db,'INSERT INTO hub_supplier_material_sources(invoice_id,custody_id,asn_id,sku_id,payer_user_id,supplier_user_id,supplier_business_id,invoice_digest,quantity,original_minor,lot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',[id,custodyId,asn,sku,user.id,t.supplier_user_id,t.supplier_business_id,t.invoice_digest,t.quantity,t.original_minor,a.lot]);
 return {sourceId:s.id,replayed:false};
}
async function supplierList(db,{user,businessId}){
 assertHubOperationsEnabled();
 const {rows}=await db.query("SELECT s.id AS source_id,s.invoice_id::text,s.invoice_digest,s.quantity::text,s.original_minor::text,s.lot,s.created_at,a.attested_at,f.funded_at,i.invoice_number,i.line_items->0->>'description' AS item_description,(NOT (i.status IN ('sent','overdue') AND coalesce(i.amount_paid,0)=0) AND f.source_id IS NULL) AS unavailable FROM hub_supplier_material_sources s JOIN business_invoices i ON i.id=s.invoice_id JOIN businesses b ON b.id=s.supplier_business_id AND b.user_id=s.supplier_user_id AND b.is_active AND b.deleted_at IS NULL LEFT JOIN hub_supplier_material_attestations a ON a.source_id=s.id LEFT JOIN hub_supplier_material_funding f ON f.source_id=s.id WHERE s.supplier_user_id=$1 AND ($2::integer IS NULL OR s.supplier_business_id=$2) ORDER BY s.created_at DESC LIMIT 100",[user.id,businessId?integer(String(businessId)):null]);return {sources:rows};
}
async function attest(db,{sourceId,user,body}){
 assertHubOperationsEnabled();shape(body,['invoiceDigest','packageCode','confirmed']);need(body.confirmed===true,'terms',400);
 const s=await one(db,'SELECT * FROM hub_supplier_material_sources WHERE id=$1 AND supplier_user_id=$2 FOR UPDATE',[uuid(sourceId),user.id]);need(s,'scope',404);
 const t=await invoiceTerms(db,s.invoice_id);need(t&&t.supplier_user_id===user.id&&t.invoice_digest===s.invoice_digest&&body.invoiceDigest===s.invoice_digest,'terms');
 const digest=packageDigest(body.packageCode);
 const prior=await one(db,'SELECT * FROM hub_supplier_material_attestations WHERE source_id=$1',[s.id]);
 if(prior){need(prior.package_digest===digest,'changed');return {sourceId:s.id,replayed:true};}
 await db.query('INSERT INTO hub_supplier_material_attestations(source_id,supplier_user_id,package_digest) VALUES($1,$2,$3)',[s.id,user.id,digest]);return {sourceId:s.id,replayed:false};
}
async function list(db,{custodyId,user,mode}){
 need(['merchant','operator'].includes(mode),'input',400);const payer=await scope(db,custodyId,user.id,mode);
 const {rows}=await db.query("SELECT s.*,a.attested_at,f.conversion_id,f.purchase_id,r.line_id,r.lpn_id,r.confirmed_at FROM hub_supplier_material_sources s LEFT JOIN hub_supplier_material_attestations a ON a.source_id=s.id LEFT JOIN hub_supplier_material_funding f ON f.source_id=s.id LEFT JOIN hub_supplier_material_allocations r ON r.source_id=s.id WHERE s.custody_id=$1 AND s.payer_user_id=$2 ORDER BY s.created_at DESC LIMIT 100",[custodyId,payer]);
 const sources=[];
 for(const s of rows){
  const p=s.purchase_id?await proof(db,s.id,payer):null;
  const current=!s.purchase_id?await one(db,"SELECT (i.status IN ('sent','overdue') AND coalesce(i.amount_paid,0)=0 AND i.stripe_payment_intent_id IS NULL AND i.payment_proof_submitted_at IS NULL AND i.payment_proof_reference IS NULL AND i.payment_proof_attachment IS NULL AND NOT EXISTS(SELECT 1 FROM business_invoice_payment_links l WHERE l.invoice_id=i.id) AND t.invoice_digest=$2) AS eligible FROM business_invoices i JOIN hub_supplier_invoice_terms(i.id) t ON true WHERE i.id=$1",[s.invoice_id,s.invoice_digest]):null;
  const receipt=mode==='operator'&&p&&!s.line_id?await one(db,"SELECT r.id AS line_id,l.code AS lpn_code,r.lot,r.book_delta::text AS quantity FROM wms_receipt_lines r JOIN wms_lpns l ON l.id=r.lpn_id AND l.custody_id=r.custody_id JOIN wms_reconciliations q ON q.asn_id=l.asn_id AND q.custody_id=l.custody_id AND q.outcome='exact' WHERE l.asn_id=$1 AND r.custody_id=$2 AND r.sku_id=$3 AND r.book_delta=$4 AND r.lot=$5 AND (SELECT count(*) FROM wms_lpns z JOIN wms_receipt_lines y ON y.lpn_id=z.id AND y.custody_id=z.custody_id WHERE z.asn_id=l.asn_id)=1",[s.asn_id,custodyId,s.sku_id,s.quantity,s.lot]):null;
  sources.push({sourceId:s.id,invoiceId:mode==='merchant'?String(s.invoice_id):undefined,quantity:String(s.quantity),lot:s.lot,state:(s.purchase_id&&!p||!s.purchase_id&&!current?.eligible)?'source_unverified':s.line_id?'allocated':p?'awaiting_receipt':s.attested_at?'awaiting_payment':'awaiting_supplier',eligibleReceipt:receipt,...(mode==='merchant'?{invoiceDigest:s.invoice_digest,originalMinor:String(s.original_minor),currency:'USD',valuation:p?{materialMinor:p.material_minor,quoteId:p.quote_id,rateNumerator:p.rate_numerator,rateDenominator:p.rate_denominator,feeMinor:p.fee_minor}:null}:{})});
 }
 return {sources};
}
async function quoteScope(db,{custodyId,user,sourceId}){
 await scope(db,custodyId,user.id,'merchant');need(hasCreditWalletCapability(user.role),'wallet',403);
 const s=await one(db,'SELECT s.* FROM hub_supplier_material_sources s JOIN hub_supplier_material_attestations a ON a.source_id=s.id WHERE s.id=$1 AND s.custody_id=$2 AND s.payer_user_id=$3',[uuid(sourceId),custodyId,user.id]);need(s,'scope',404);
 const i=await invoice(db,s.invoice_id,user),t=await invoiceTerms(db,s.invoice_id);
 need(t&&t.invoice_digest===s.invoice_digest,'invoice');await assertUnfundedInvoice(db,i);
 const e=await evaluateInvoiceCreditEligibility(i,user);need(e.eligible&&String(e.balanceCents)===String(s.original_minor)&&e.resolution==='invoice_seller','eligibility');
 return {targetMinor:String(s.original_minor),sourceId:s.id};
}
async function quotePreview(db,{custodyId,user,sourceId,body}){
 await scope(db,custodyId,user.id,'merchant');shape(body,['quoteId']);
 const s=await one(db,'SELECT s.* FROM hub_supplier_material_sources s JOIN hub_supplier_material_attestations a ON a.source_id=s.id WHERE s.id=$1 AND s.custody_id=$2 AND s.payer_user_id=$3',[uuid(sourceId),custodyId,user.id]);need(s,'scope',404);
 const i=await invoice(db,s.invoice_id,user);await assertUnfundedInvoice(db,i);
 const q=await one(db,"SELECT id::text,source_amount_minor_units::text,target_amount_minor_units::text,fee_amount_minor_units::text,rate_numerator::text,rate_denominator::text,expires_at FROM oxsteed_credit_currency_quotes WHERE id=$1 AND customer_id=$2 AND status='open' AND expires_at>clock_timestamp() AND source_currency_code='HTG' AND target_currency_code='USD' AND target_amount_minor_units=$3",[integer(body.quoteId),user.id,s.original_minor]);need(q,'quote');
 return {quoteId:q.id,sourceMinor:q.source_amount_minor_units,targetMinor:q.target_amount_minor_units,feeMinor:q.fee_amount_minor_units,totalHtgMinor:(BigInt(q.source_amount_minor_units)+BigInt(q.fee_amount_minor_units)).toString(),rateNumerator:q.rate_numerator,rateDenominator:q.rate_denominator,expiresAt:q.expires_at,invoiceDigest:s.invoice_digest};
}
// Preview-only supplier pricing. The existing quote is validated afresh by
// the same scoped source and canonical quote reader as payment review. Never
// invoke quote creation, conversion, funding or invoice sync from this route.
async function pricingPreview(db,{custodyId,user,sourceId,body}){
 const {procurementPreview}=require('./hubPricingAccountingPreview');
 if(sourceId){
  shape(body,['quoteId','serviceRateBps']);
  const q=await quotePreview(db,{custodyId,user,sourceId,body:{quoteId:body.quoteId}});
  return {...procurementPreview({supplierMinor:q.targetMinor,supplierCurrency:'USD',fxSourcePrincipalMinor:q.sourceMinor,
   fxFeeMinor:q.feeMinor,verifiedTargetMinor:q.targetMinor,serviceRateBps:body.serviceRateBps}),
   quoteEvidenceVerified:true,quoteId:q.quoteId,quoteExpiresAt:q.expiresAt};
 }
 await scope(db,custodyId,user.id,'merchant');
 return {...procurementPreview(body),quoteEvidenceVerified:false};
}
async function fund(db,{custodyId,user,sourceId,body,requestIp}){
 await scope(db,custodyId,user.id,'merchant');need(hasCreditWalletCapability(user.role),'wallet',403);
 shape(body,['quoteId','sourceMinor','targetMinor','feeMinor','invoiceDigest','confirmed']);
 need(body.confirmed===true,'terms',400);const qid=integer(body.quoteId),src=integer(body.sourceMinor),target=integer(body.targetMinor),fee=integer(body.feeMinor,true);
 const s=await one(db,'SELECT s.* FROM hub_supplier_material_sources s JOIN hub_supplier_material_attestations a ON a.source_id=s.id WHERE s.id=$1 AND s.custody_id=$2 AND s.payer_user_id=$3 FOR UPDATE OF s',[uuid(sourceId),custodyId,user.id]);need(s,'scope',404);
 need(s.invoice_digest===body.invoiceDigest&&String(s.original_minor)===target,'terms');
 const prior=await one(db,'SELECT f.*,c.quote_id::text,c.source_amount_minor_units::text,c.target_amount_minor_units::text,c.fee_amount_minor_units::text FROM hub_supplier_material_funding f JOIN oxsteed_credit_currency_conversions c ON c.id=f.conversion_id WHERE f.source_id=$1',[s.id]);
 if(prior){need(prior.quote_id===qid&&prior.source_amount_minor_units===src&&prior.target_amount_minor_units===target&&prior.fee_amount_minor_units===fee,'changed');return {sourceId:s.id,replayed:true,valuation:await proof(db,s.id,user.id)};}
 const i=await invoice(db,s.invoice_id,user,true),t=await invoiceTerms(db,s.invoice_id);
 need(t&&t.invoice_digest===s.invoice_digest,'invoice');await assertUnfundedInvoice(db,i);
 const elig=await evaluateInvoiceCreditEligibility(i,user);need(elig.eligible&&elig.currency==='USD'&&String(elig.balanceCents)===target,'eligibility');
 const participant=await resolveInvoiceParticipantRef(i,db);need(participant?.resolution==='invoice_seller'&&!participant.legacyPartner&&String(participant.participantRef.subjectId)===String(s.supplier_business_id),'supplier');
 const q=await one(db,"SELECT id::text,source_amount_minor_units::text,target_amount_minor_units::text,fee_amount_minor_units::text FROM oxsteed_credit_currency_quotes WHERE id=$1 AND customer_id=$2 AND status='open' AND expires_at>clock_timestamp() AND source_currency_code='HTG' AND target_currency_code='USD' FOR UPDATE",[qid,user.id]);
 need(q&&q.source_amount_minor_units===src&&q.target_amount_minor_units===target&&q.fee_amount_minor_units===fee,'quote');
 const conversion=await convertCustomerCreditInTransaction(db,{customerId:user.id,quoteId:qid,sourceAmountMinorUnits:src,idempotencyKey:'hub-supplier-fx:'+s.id,actorUserId:user.id,requestIp,metadata:{hubSupplierSourceId:s.id}});
 need(!conversion.replayed,'conversion');
 const spend=await spendWithCreditInTransaction(db,{participantRef:participant.participantRef,customerId:user.id,amountCents:Number(target),currency:'USD',referenceType:'business_invoice',referenceId:String(s.invoice_id),idempotencyKey:'hub-supplier-pay:'+s.id,actorUserId:user.id,orderType:'service',category:'business_invoice',surface:'invoices',mode:'debit',requestIp,metadata:{invoiceId:String(s.invoice_id),payerUserId:user.id,businessId:s.supplier_business_id,issuerUserId:s.supplier_user_id,hubSupplierSourceId:s.id}});
 need(!spend.purchase?.replayed&&spend.purchase?.transaction?.id,'payment');
 await syncInvoicePaidFromCreditLedger(db,s.invoice_id,{incrementCents:Number(target)});
 await db.query('INSERT INTO hub_supplier_material_funding(source_id,conversion_id,purchase_id) VALUES($1,$2,$3)',[s.id,conversion.conversion.id,spend.purchase.transaction.id]);
 return {sourceId:s.id,replayed:false,valuation:await proof(db,s.id,user.id)};
}
async function allocate(db,{custodyId,user,sourceId,body}){
 shape(body,['lineId','packageCode','confirmed']);need(body.confirmed===true,'terms',400);const payer=await scope(db,custodyId,user.id,'operator');
 const s=await one(db,'SELECT s.*,a.package_digest FROM hub_supplier_material_sources s JOIN hub_supplier_material_attestations a ON a.source_id=s.id WHERE s.id=$1 AND s.custody_id=$2 AND s.payer_user_id=$3 FOR SHARE OF s',[uuid(sourceId),custodyId,payer]);
 need(s&&user.id!==payer&&user.id!==s.supplier_user_id&&s.package_digest===packageDigest(body.packageCode),'scope',404);need(await proof(db,s.id,payer),'payment');
 const lineId=uuid(body.lineId),old=await one(db,'SELECT * FROM hub_supplier_material_allocations WHERE source_id=$1',[s.id]);
 if(old){need(old.line_id===lineId&&old.operator_user_id===user.id,'changed');return {sourceId:s.id,lineId,replayed:true};}
 const r=await one(db,'SELECT id,lpn_id FROM wms_receipt_lines WHERE id=$1 AND custody_id=$2',[lineId,custodyId]);need(r,'receipt',404);
 await db.query('INSERT INTO hub_supplier_material_allocations(source_id,custody_id,line_id,lpn_id,operator_user_id,package_digest) VALUES($1,$2,$3,$4,$5,$6)',[s.id,custodyId,lineId,r.lpn_id,user.id,s.package_digest]);return {sourceId:s.id,lineId,replayed:false};
}
module.exports={candidates,propose,supplierList,attest,list,quoteScope,quotePreview,pricingPreview,fund,allocate,proof};

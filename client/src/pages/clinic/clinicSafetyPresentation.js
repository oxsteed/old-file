// Scope-limited client presentation helpers. Server authorization and
// approved launch/readiness remain authoritative.
export const CLINICAL_ROLES = Object.freeze(['owner','admin','clinician','nurse']);
export const FRONT_DESK_ROLES = Object.freeze([...CLINICAL_ROLES,'receptionist']);
const FRONT_FIELDS = ['firstName','lastName','phone','secondaryPhone','address',
  'emergencyContactName','emergencyContactPhone','sex','dateOfBirth','ageYears'];
const CLINICAL_FIELDS = ['bloodType','allergies','chronicConditions','notes'];

export function patientPayload(form,role,update=false) {
  if (!FRONT_DESK_ROLES.includes(role)) return null;
  const payload={};
  const fields=CLINICAL_ROLES.includes(role)?[...FRONT_FIELDS,...CLINICAL_FIELDS]:FRONT_FIELDS;
  for (const key of fields) {
    if (!Object.hasOwn(form||{},key)) continue;
    const value=form[key];
    if (value===''||value==null) {
      if(update)payload[key]=null;
    } else payload[key]=key==='ageYears'?Number(value):value;
  }
  return payload;
}

export function reminderMessageFor(role,message) {
  return CLINICAL_ROLES.includes(role) && typeof message==='string' ? message : null;
}
export function reminderWhatsAppUrl(phone) {
  // Actual clinic identity uses canonical Haitian E.164. Never add a
  // message, name, clinic identifier, note or any query string to the URL.
  if (typeof phone!=='string'||!/^\+509[234]\d{7}$/.test(phone)) return null;
  return 'https://wa.me/'+phone.slice(1);
}
export function cashTenderFor(currency) {
  return currency==='HTG'?'cash_htg':currency==='USD'?'cash_usd':null;
}
export function invoiceSettlementKnown(invoice) {
  const nativeAmount=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
  return invoice?.settlementVerified===true && invoice.requiresReconciliation===false
    && ['draft','issued','partially_paid','paid','voided'].includes(invoice.status)
    && nativeAmount(invoice.amountPaid) && nativeAmount(invoice.balance)
    && (!Object.hasOwn(invoice,'payments')||(Array.isArray(invoice.payments)&&invoice.payments.every(p=>p.status!=='completed'
      || (p.settlementVerified===true&&p.settlementMethod==='cash_recorded'
        && (p.tender==='cash_htg'||p.tender==='cash_usd')))));
}
export function paymentRecordedUnverified(payment) {
  return payment?.tender==='oxsteed_credit' || payment?.settlementMethod==='manual_unverified'
    || (payment?.status==='completed'&&payment?.settlementVerified!==true);
}
export function canVoidPaymentRecord(invoice,payment) {
  if(payment?.status!=='completed')return false;
  if(invoiceSettlementKnown(invoice))return payment?.settlementVerified===true
    && payment.settlementMethod==='cash_recorded' && payment.tender===cashTenderFor(invoice.currency);
  return invoice?.requiresReconciliation===true&&invoice.settlementVerified===false
    &&payment.tender==='oxsteed_credit'&&payment.settlementVerified===false&&payment.settlementMethod==='manual_unverified';
}
export function reconciliationSettlementKnown(recon) {
  return Array.isArray(recon?.invoices)&&Array.isArray(recon.tenders)&&Array.isArray(recon.outstanding)
    && Array.isArray(recon.unverifiedOutstanding)
    && recon.unverifiedOutstanding.every(r=>r?.settlementVerified===false&&r.balance===null)
    && [...recon.invoices,...recon.tenders].every(r=>typeof r?.settlementVerified==='boolean');
}
